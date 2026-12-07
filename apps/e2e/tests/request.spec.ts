import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequest } from "@fidant/transfer/request";
import type { Page } from "@playwright/test";
import {
  type Cli,
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  needsCliAfter,
  startCli,
} from "../src/cli.ts";
import {
  choose,
  delivered,
  expect,
  test as harness,
  makeName,
  type Observed,
  openTraces,
  recipientRow,
} from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { download, makeFile, openSender, sha256Hex, test } from "../src/transfer.ts";

// The Request a file page at /request (decisions 0063, 0074 and 0084) and the senders that submit to it:
// the real CLI, `fidant submit` (FID-645), the send page's "Submit to a request link" field and
// the request link's own page, /s/<link ID>, which is the send page in request mode.
// The CLI is a Node process, so as in cli-send.spec.ts its `--origin` is a recording proxy in
// front of the stack (decision 0049): its floor check and every signaling frame both ways are
// recorded, leak-checked and shape-checked, and its stdout and stderr are scanned in memory once
// it has exited. The page shows its request link at the stack's origin, so the spec hands the
// CLI the same path and key at the proxy's origin. The CLI prints its key fingerprint on
// stderr, which the spec reads and types into the page's fingerprint field.
//
// No test here holds the job's private key or reads the request's derived secret or ECDH shared
// bits, so neither is watched as class K: the CLI and the send page keep them in memory and
// say nothing of them. That is 0071's "Key capture" gap, which FID-645 accepts (decision 0063).
// The file and the sender's typed name are watched as canaries, and the public keys and the
// fingerprint are not secret (0071).

type Message = Record<string, unknown> & { t: string };

/** The page's signaling messages one way, parsed. */
async function pageFrames(
  observed: (name: string) => Observed,
  direction: "frame-sent" | "frame-received",
): Promise<Message[]> {
  return (await observed("recipient").records()).flatMap((record) =>
    record.type === direction && !record.base64 && record.url.endsWith("/signal")
      ? [JSON.parse(record.payload) as Message]
      : [],
  );
}

/** Whether every signaling socket the page opened has closed. */
async function socketsClosed(observed: (name: string) => Observed): Promise<boolean> {
  const records = await observed("recipient").records();
  const count = (type: string) =>
    records.filter((record) => record.type === type && record.url.endsWith("/signal")).length;
  return count("websocket-open") > 0 && count("websocket-close") === count("websocket-open");
}

/** Opens /a and returns the request link it shows, once it has made one. */
async function ask(page: Page): Promise<string> {
  await page.goto("/request");
  const shown = page.getByRole("status", { name: "Your request link" });
  await expect(shown).toHaveText(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
  await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();
  return (await shown.textContent()) ?? "";
}

/** The fingerprint field and its result line. */
const fingerprint = (page: Page) => page.getByLabel("Key fingerprint (optional)");
const result = (page: Page, text: string) => page.getByText(text, { exact: false });
const NO_SENDER = "No sender yet.";
const MATCH = "It matches:";
const NO_MATCH = "It doesn't match";

/** A fingerprint of the right length that isn't `actual`. */
const wrong = (actual: string) => `${actual.slice(0, -1)}${actual.endsWith("A") ? "B" : "A"}`;

/** A raw public key, as the job sends it unsealed in its first relay of each attempt. */
const RAW_KEY = /^[A-Za-z0-9_-]{87}$/;

/** Resolves with the fingerprint the CLI prints on stderr, or rejects if it exits first. */
function fingerprintOf(cli: Cli): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const read = (data: Buffer) => {
      text += data.toString();
      const found = /^Key fingerprint: ([A-Za-z0-9_-]{22})$/m.exec(text)?.[1];
      if (found) {
        cli.child.stderr?.off("data", read);
        resolve(found);
      }
    };
    cli.child.stderr?.on("data", read);
    void cli.exited.then((ended) =>
      reject(new Error(`the CLI exited with ${ended.code}: ${ended.stderr}`)),
    );
  });
}

test.describe("submitting to a request with the CLI", () => {
  // fidant submit is new after 0.5.0, the newest release without it (decision 0076).
  needsCliAfter("0.5.0");

  /** The CLIs a test started and the names it passed, for the scan once each has exited. */
  const started: { cli: Cli; names: string[] }[] = [];
  let dir = "";
  test.beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  });
  test.afterEach(async ({ leaks }) => {
    for (const { cli, names } of started.splice(0)) {
      cli.child.kill();
      // In memory only, never written to observations/. The CLI prints no link; the typed
      // name is the sender's own, allowed in its stdout and stderr (decision 0079).
      leaks.capture(cliOutputCaptures("cli", await cli.exited, undefined, names));
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** Starts `fidant submit <link at origin> --from <from> <file>` through the proxy at `origin`. */
  async function submit(
    proxy: { origin: string; cert: string },
    link: string,
    file: { name: string; bytes: Uint8Array },
    from: string,
  ): Promise<{ cli: Cli; fingerprint: Promise<string> }> {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const { pathname, hash } = new URL(link);
    const cli = startCli(proxy.origin, proxy.cert, path, {
      yes: false,
      args: ["submit", new URL(pathname + hash, proxy.origin).href, "--from", from],
    });
    started.push({ cli, names: [from] });
    return { cli, fingerprint: fingerprintOf(cli) };
  }

  test("fidant submit sends a file to the Request a file page", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 300_001);
    const from = makeName(leaks, canary, "Build");
    const page = await demo.open("recipient");
    const link = await ask(page);
    // Before any sender, a typed fingerprint has nothing to compare with.
    await fingerprint(page).fill("A".repeat(22));
    await expect(result(page, NO_SENDER)).toBeVisible();

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = await submit(proxy, link, file, from);
    const shown = await job.fingerprint;

    // The offer names the CLI's typed name, marked as not verified.
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await expect(page.getByText(file.name)).toBeVisible();
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    await expect(page.getByText("not verified", { exact: true })).toBeVisible();

    // A wrong fingerprint holds the file back; the one the CLI printed lets it through.
    await fingerprint(page).fill(wrong(shown));
    await expect(result(page, NO_MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeDisabled();
    await fingerprint(page).fill(shown);
    await expect(result(page, MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();

    const bytes = await download(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    expect(ended.stdout, "nothing on stdout").toBe("");

    // The request is used: the page closed its socket, and offers a new request instead.
    await expect(page.getByRole("button", { name: "Request another file" })).toBeVisible();
    await expect.poll(() => socketsClosed(observed)).toBe(true);

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    const records = await observed("cli").records();
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
    const received = framesOf(records, proxy.origin, "frame-received") as Message[];
    expect(
      received.filter((message) => message.t === "joined"),
      "pairings",
    ).toHaveLength(1);
    // The wire rule: the CLI's first relay is its raw public key, and no later one is.
    const relays = (framesOf(records, proxy.origin, "frame-sent") as Message[]).filter(
      (message) => message.t === "relay",
    );
    expect(String(relays[0]?.data), "the first relay is the job's key").toMatch(RAW_KEY);
    expect(
      relays.slice(1).filter((message) => RAW_KEY.test(String(message.data))),
      "later relays",
    ).toEqual([]);

    const sent = await pageFrames(observed, "frame-sent");
    const joins = sent.filter((message) => message.t === "join");
    expect(joins, "the page's joins").toHaveLength(1);
    expect(joins[0]?.wait, "the page's join waits for a sender").toBe(true);
    expect(
      (await pageFrames(observed, "frame-received")).filter((message) => message.t === "refused"),
      "a waiting join is never refused",
    ).toEqual([]);
  });

  test("the page pairs only with the CLI it first connected to, until told to wait for a new one", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 28);
    const from = makeName(leaks, canary, "Build");
    const page = await demo.open("recipient");
    const link = await ask(page);

    // CLI A is offered; its fingerprint matching shows the page pinned its key.
    const proxyA = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const a = await submit(proxyA, link, file, from);
    const fingerprintA = await a.fingerprint;
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await fingerprint(page).fill(fingerprintA);
    await expect(result(page, MATCH)).toBeVisible();
    // A stops before the file goes: the page waits for its sender again.
    a.cli.child.kill("SIGTERM");
    expect((await a.cli.exited).code, "SIGTERM's exit code").toBe(143);
    await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();

    // CLI B, with another key, is refused: the page leaves the pairing without answering.
    const proxyB = await recordingProxy("cli-b", {
      sends: ["host", "relay", "refuse", "path"],
    });
    const b = await submit(proxyB, link, file, from);
    const fingerprintB = await b.fingerprint;
    expect(fingerprintB).not.toBe(fingerprintA);
    await expect(
      page.getByRole("heading", { name: "Another sender connected to this request" }),
    ).toBeVisible();
    const receivedByB = async () =>
      framesOf(await observed("cli-b").records(), proxyB.origin, "frame-received") as Message[];
    await expect.poll(async () => (await receivedByB()).some((m) => m.t === "left")).toBe(true);
    expect(
      (await receivedByB()).filter((message) => message.t === "relay"),
      "relays from the page to the refused sender",
    ).toEqual([]);

    // Waiting for a new sender clears the pin, and B gets through.
    await page.getByRole("button", { name: "Wait for a new sender" }).click();
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    // A's fingerprint, still in the field, is no match for B.
    await expect(result(page, NO_MATCH)).toBeVisible();
    await fingerprint(page).fill(fingerprintB);
    await expect(result(page, MATCH)).toBeVisible();
    const bytes = await download(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    const ended = await b.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);

    // B sent its key first on each of its two attempts, and only then.
    const records = await observed("cli-b").records();
    expectRecorded(records, proxyB.origin);
    const sentByB = framesOf(records, proxyB.origin, "frame-sent") as Message[];
    const keys = sentByB.filter((m) => m.t === "relay" && RAW_KEY.test(String(m.data)));
    const attempts = new Set(
      (await receivedByB()).filter((m) => m.t === "joined").map((m) => m.attempt),
    );
    expect(attempts.size, "B's attempts").toBe(2);
    expect(keys, "B's key relays").toHaveLength(2);
  });

  test.describe("requesting with the CLI", () => {
    // fidant request is new after 0.6.0, the newest release without it (decision 0106).
    needsCliAfter("0.6.0");

    /**
     * Starts `fidant request --origin <proxy> <folder>` into a new folder, which the CLI names by
     * its real path. Its output holds the file's name and the sender's `from`, as the page shows
     * them (0106 point 9), so both are masked in the scan.
     */
    async function request(
      proxy: { origin: string; cert: string },
      names: string[],
    ): Promise<{ cli: Cli; folder: string }> {
      const folder = await realpath(await mkdtemp(join(dir, "in-")));
      const cli = startCli(proxy.origin, proxy.cert, folder, { yes: false, args: ["request"] });
      started.push({ cli, names });
      return { cli, folder };
    }

    /** Checks a run that saved `file` in `folder`, and returns the fingerprint it printed. */
    async function expectSaved(
      ended: { code: number | null; stdout: string; stderr: string },
      folder: string,
      file: { name: string; bytes: Uint8Array },
    ): Promise<string> {
      expect(ended.code, ended.stderr).toBe(0);
      const [link, path, ...rest] = ended.stdout.split("\n");
      expect(link).toMatch(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
      expect(path).toBe(join(folder, file.name));
      expect(rest, "stdout holds the link and the path only").toEqual([""]);
      expect(sha256Hex(await readFile(path ?? ""))).toBe(sha256Hex(file.bytes));
      expect(await readdir(folder), "no partial or other file").toEqual([file.name]);
      return /^Sender's key fingerprint: ([A-Za-z0-9_-]{22})$/m.exec(ended.stderr)?.[1] ?? "";
    }

    test("fidant request saves a file submitted on the request link's page", async ({
      demo,
      leaks,
      canary,
      observed,
      recordingProxy,
    }) => {
      const file = makeFile(leaks, canary, 300_001);
      const from = makeName(leaks, canary, "Anna");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name, from]);
      const sender = await openSubmit(demo, await cli.link, "sender");
      await sender.getByLabel("Choose a file").setInputFiles({
        name: file.name,
        mimeType: file.mime,
        buffer: file.bytes,
      });
      await sender.getByLabel("Your name").fill(from);
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      const shown = await submittedFingerprint(sender);
      await expect(delivered(sender, "Request")).toBeVisible();

      const ended = await cli.exited;
      expect(await expectSaved(ended, folder, file), "the fingerprints match").toBe(shown);
      expect(ended.stderr).toContain(`File: ${file.name}`);
      expect(ended.stderr).toContain(`From ${from} (not verified)`);

      await expect
        .poll(async () => closed(await observed("cli").records(), proxy.origin))
        .toBe(true);
      const records = await observed("cli").records();
      expectRecorded(records, proxy.origin);
      expect(closeCodes(records, proxy.origin)).toEqual([1000]);
      const joins = (framesOf(records, proxy.origin, "frame-sent") as Message[]).filter(
        (message) => message.t === "join",
      );
      expect(joins.length, "the CLI's joins").toBeGreaterThan(0);
      expect(
        joins.filter((message) => message.wait !== true),
        "every join waits for a sender",
      ).toEqual([]);
    });

    test("fidant request saves a file from fidant submit", async ({
      leaks,
      canary,
      recordingProxy,
    }) => {
      const file = makeFile(leaks, canary, 300_001);
      const from = makeName(leaks, canary, "Build");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name, from]);
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const job = await submit(proxyB, await cli.link, file, from);
      const shown = await job.fingerprint;

      const sent = await job.cli.exited;
      expect(sent.code, sent.stderr).toBe(0);
      expect(await expectSaved(await cli.exited, folder, file), "the fingerprints match").toBe(
        shown,
      );
    });
  });
});

test("the send page submits to the Request a file page", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSender(demo, file, from);
  await sender.getByLabel("Submit to a request link").fill(link);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const row = recipientRow(sender, "Request 1");
  const line = row.getByText("Key fingerprint:");
  await expect(line).toHaveText(/Key fingerprint: [A-Za-z0-9_-]{22}/);
  const shown = /Key fingerprint: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1];
  // A submitted request's link is the requester's own: nothing to copy, share or post.
  await expect(sender.getByLabel("Link for Request 1", { exact: true })).toHaveCount(0);
  await expect(row.getByRole("button", { name: /Copy|Share|Post/ })).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
  await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
  await fingerprint(page).fill(wrong(shown ?? ""));
  await expect(result(page, NO_MATCH)).toBeVisible();
  await fingerprint(page).fill(shown ?? "");
  await expect(result(page, MATCH)).toBeVisible();
  const bytes = await download(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, "Request 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request another file" })).toBeVisible();

  // The page's one join waited and was never refused.
  const joins = (await pageFrames(observed, "frame-sent")).filter((m) => m.t === "join");
  expect(joins, "the page's joins").toHaveLength(1);
  expect(
    (await pageFrames(observed, "frame-received")).filter((message) => message.t === "refused"),
    "a waiting join is never refused",
  ).toEqual([]);
});

test("two quick submissions to one request keep the one key the page sends", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSender(demo, file, from);
  await sender.getByLabel("Submit to a request link").fill(link);
  // Both submits run before the first key pair is made.
  await sender.getByLabel("Submit to a request link").evaluate((input) => {
    const form = (input as HTMLInputElement).form;
    form?.requestSubmit();
    form?.requestSubmit();
  });
  await expect(sender.getByText("That request is already on the list.")).toBeVisible();
  const line = recipientRow(sender, "Request 1").getByText("Key fingerprint:");
  const shown = /Key fingerprint: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1];
  await expect(sender.getByText("Key fingerprint:")).toHaveCount(1);
  await fingerprint(page).fill(shown ?? "");
  await expect(result(page, MATCH)).toBeVisible();
});

/** Opens a request link on its own page, /s/<link ID>, as `name`. */
async function openSubmit(demo: { open(name: string): Promise<Page> }, link: string, name: string) {
  const page = await demo.open(name);
  const { pathname, hash } = new URL(link);
  await page.goto(pathname + hash);
  return page;
}

/** The submission's key fingerprint, as its card shows it. */
async function submittedFingerprint(sender: Page): Promise<string> {
  const line = recipientRow(sender, "Request").getByText("Key fingerprint:");
  await expect(line).toHaveText(/Key fingerprint: [A-Za-z0-9_-]{22}/);
  return /Key fingerprint: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1] ?? "";
}

test("a request link's own page submits a file to the Request a file page", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSubmit(demo, link, "sender");
  await expect(sender).toHaveTitle("Submit a file – Fidant");
  await expect(sender.getByRole("heading", { level: 1, name: "Submit a file" })).toBeVisible();
  await expect(sender.getByRole("link", { name: "fidant submit" })).toHaveAttribute(
    "href",
    "/how/cli",
  );
  // No recipients, link kinds, pasted links or relay box: the page submits to its own link.
  await expect(sender.getByLabel("Who is it for?")).toHaveCount(0);
  await expect(sender.getByLabel("Submit to a request link")).toHaveCount(0);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  await sender.getByLabel("Choose a file").setInputFiles({
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await expect(sender.getByText("Shown to the person who asked.")).toBeVisible();
  await sender.getByLabel("Your name").fill(from);
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  await expect(sender.getByText("Step 2 of 2", { exact: true })).toBeVisible();
  const shown = await submittedFingerprint(sender);
  const row = recipientRow(sender, "Request");
  await expect(row.getByRole("button", { name: /Copy|Share|Post/ })).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
  await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
  await fingerprint(page).fill(shown);
  await expect(result(page, MATCH)).toBeVisible();
  const bytes = await download(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, "Request")).toBeVisible();
  // A request link is used once: no new send to start from here.
  await expect(sender.getByRole("button", { name: "Send a new file or secret" })).toHaveCount(0);

  // The address bar holds the request link, which holds no secret, and the CDN saw its link ID.
  const traces = await openTraces(sender);
  await expect(traces).toContainText("The request link, with the requester's public key");
});

test("a request link's own page offers one key again after Remove", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSubmit(demo, link, "sender");
  await sender.getByLabel("Choose a file").setInputFiles({
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  const first = await submittedFingerprint(sender);
  // The requester pins the key once it has seen it.
  await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
  await recipientRow(sender, "Request")
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  // The requester pins the first key, so only the same one is accepted again.
  expect(await submittedFingerprint(sender)).toBe(first);
  await fingerprint(page).fill(first);
  await expect(result(page, MATCH)).toBeVisible();
  const bytes = await download(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
});

test("a pasted request link with another public key gets its own key pair", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);
  const { origin, pathname } = new URL(link);
  // The real link ID with another valid public key: its secret derives from that key, so the real
  // link must not reuse the key pair made for it. This checks the card's fingerprint, not a
  // transfer.
  const other = await createRequest(origin);
  // ponytail: with the requester's page joined to the first link, the re-paste added no card about
  // 1 run in 10 (FID-752), so no page joins here. Join one again once FID-752 is fixed.
  await page.close();

  const sender = await openSender(demo, file, from);
  const field = sender.getByLabel("Submit to a request link");
  await field.fill(`${origin}${pathname}#${other.publicKey}`);
  await field.press("Enter");
  const first = await submittedFingerprint(sender);
  await recipientRow(sender, "Request 1")
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(sender.getByText("Key fingerprint:")).toHaveCount(0);
  await field.fill(link);
  await field.press("Enter");
  // Wait for the new card before comparing, so a reused key can't pass while the card is missing.
  expect(await submittedFingerprint(sender)).not.toBe(first);
  await expect(sender.getByText("Key fingerprint:")).toHaveCount(1);
});

test("a request link's own page submits a secret", async ({ demo, leaks, canary }) => {
  const text = `${base32Token(canary.fork("text"), 40)} åäö`;
  leaks.watchContent("text", text);
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSubmit(demo, link, "sender");
  const secretMode = sender
    .getByRole("navigation", { name: "What to send" })
    .getByRole("button", { name: "Secret" });
  await secretMode.click();
  await expect(sender.getByRole("heading", { level: 1, name: "Submit a secret" })).toBeVisible();
  await expect(sender.getByText(/^Someone asked you for this with a request link\./)).toBeVisible();
  await expect(secretMode).toBeFocused();
  await expect(secretMode).toHaveAttribute("aria-pressed", "true");
  // The toggle doesn't navigate: the request link stays in the address.
  expect(new URL(sender.url()).hash).toBe(new URL(link).hash);
  await choose(sender, "Language", "Svenska");
  await expect(
    sender.getByRole("heading", { level: 1, name: "Skicka in en hemlighet" }),
  ).toBeVisible();
  await choose(sender, "Språk", "English");
  await sender.getByLabel("Your secret").fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const shown = await submittedFingerprint(sender);

  await expect(page.getByRole("heading", { name: "You've been sent a secret" })).toBeVisible();
  await fingerprint(page).fill(shown);
  await expect(result(page, MATCH)).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(delivered(sender, "Request")).toBeVisible();
});

harness("a broken request link says so and opens no socket", async ({ actor, observed }) => {
  const { page } = await actor("sender");
  await page.goto("/s/not-a-link#nope");
  await expect(page.getByRole("heading", { level: 1, name: "This link is broken" })).toBeVisible();
  await expect(page).toHaveTitle("Submit a file – Fidant");
  // Long enough for the page to have opened a socket if it were going to.
  await page.waitForLoadState("networkidle");
  const sockets = (await observed("sender").records()).filter(
    (record) => record.type === "websocket-open",
  );
  expect(sockets, "sockets the broken page opened").toEqual([]);
});

harness("the old request path /a/ is gone", async ({ request }) => {
  expect((await request.get("/a/AAAAAAAAAAAAAAAAAAAAAA")).status()).toBe(404);
  expect((await request.get("/a")).status()).toBe(404);
});

harness("a request link's page fits a 320 px phone in English and Swedish", async ({ actor }) => {
  const { page } = await actor("sender");
  await page.setViewportSize({ width: 320, height: 700 });
  // A well-formed link: the page shows its form.
  const key = Buffer.from([4, ...new Array<number>(64).fill(1)]).toString("base64url");
  await page.goto(`/s/AAAAAAAAAAAAAAAAAAAAAA#${key}`);
  for (const [heading, language] of [
    [/^Submit a (file|secret)$/, "Svenska"],
    [/^Skicka in en (fil|hemlighet)$/, ""],
  ] as const) {
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    for (const mode of [0, 1]) {
      await page
        .getByRole("navigation", { name: /What to send|Vad du vill skicka/ })
        .getByRole("button")
        .nth(mode)
        .click();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${heading} ${mode}`,
      ).toBeLessThanOrEqual(320);
    }
    if (language) {
      await choose(page, "Language", language);
    }
  }
});
