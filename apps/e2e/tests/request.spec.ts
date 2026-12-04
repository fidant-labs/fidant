import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  type Command,
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  needsCommandAfter,
  startCommand,
} from "../src/command.ts";
import { delivered, expect, makeName, type Observed, recipientRow } from "../src/fixtures.ts";
import { commandOutputCaptures } from "../src/leaks/captures.ts";
import { download, makeFile, openSender, sha256Hex, test } from "../src/transfer.ts";

// The Ask for a file page at /a (decisions 0063, 0074 and 0084) and the senders that answer it:
// the real `fidant --answer` command (FID-645) and the send page's "Answer a request link" field.
// The command is a Node process, so as in cli-send.spec.ts its `--origin` is a recording proxy in
// front of the stack (decision 0049): its floor check and every signaling frame both ways are
// recorded, leak-checked and shape-checked, and its stdout and stderr are scanned in memory once
// it has exited. The page shows its request link at the stack's origin, so the spec hands the
// command the same path and key at the proxy's origin. The command prints its key fingerprint on
// stderr, which the spec reads and types into the page's fingerprint field.
//
// No test here holds the job's private key or reads the request's derived secret or ECDH shared
// bits, so neither is watched as class K: the command and the send page keep them in memory and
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
  await page.goto("/a");
  const shown = page.getByRole("status", { name: "Your request link" });
  await expect(shown).toHaveText(/^https:\/\/.+\/a\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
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

/** Resolves with the fingerprint the command prints on stderr, or rejects if it exits first. */
function fingerprintOf(command: Command): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const read = (data: Buffer) => {
      text += data.toString();
      const found = /^Key fingerprint: ([A-Za-z0-9_-]{22})$/m.exec(text)?.[1];
      if (found) {
        command.child.stderr?.off("data", read);
        resolve(found);
      }
    };
    command.child.stderr?.on("data", read);
    void command.exited.then((ended) =>
      reject(new Error(`the command exited with ${ended.code}: ${ended.stderr}`)),
    );
  });
}

test.describe("answering a request with the fidant command", () => {
  // --answer is new after 0.2.0, the newest release without it (decision 0076).
  needsCommandAfter("0.2.0");

  /** The commands a test started and the names it passed, for the scan once each has exited. */
  const started: { command: Command; names: string[] }[] = [];
  let dir = "";
  test.beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  });
  test.afterEach(async ({ leaks }) => {
    for (const { command, names } of started.splice(0)) {
      command.child.kill();
      // In memory only, never written to observations/. The command prints no link; the typed
      // name is the sender's own, allowed in its stdout and stderr (decision 0079).
      leaks.capture(commandOutputCaptures("command", await command.exited, undefined, names));
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** Starts `fidant --answer <link at origin> --from <from> <file>` through the proxy at `origin`. */
  async function answer(
    proxy: { origin: string; cert: string },
    link: string,
    file: { name: string; bytes: Uint8Array },
    from: string,
  ): Promise<{ command: Command; fingerprint: Promise<string> }> {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const { pathname, hash } = new URL(link);
    const command = startCommand(proxy.origin, proxy.cert, path, {
      yes: false,
      args: ["--answer", new URL(pathname + hash, proxy.origin).href, "--from", from],
    });
    started.push({ command, names: [from] });
    return { command, fingerprint: fingerprintOf(command) };
  }

  test("fidant --answer sends a file to the Ask for a file page", async ({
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

    const proxy = await recordingProxy("command", { sends: ["host", "relay", "refuse", "path"] });
    const job = await answer(proxy, link, file, from);
    const shown = await job.fingerprint;

    // The offer names the command's typed name, marked as not verified.
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await expect(page.getByText(file.name)).toBeVisible();
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    await expect(page.getByText("not verified", { exact: true })).toBeVisible();

    // A wrong fingerprint holds the file back; the one the command printed lets it through.
    await fingerprint(page).fill(wrong(shown));
    await expect(result(page, NO_MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeDisabled();
    await fingerprint(page).fill(shown);
    await expect(result(page, MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();

    const bytes = await download(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    const ended = await job.command.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    expect(ended.stdout, "nothing on stdout").toBe("");

    // The request is used: the page closed its socket, and offers a new request instead.
    await expect(page.getByRole("button", { name: "Ask for another file" })).toBeVisible();
    await expect.poll(() => socketsClosed(observed)).toBe(true);

    await expect
      .poll(async () => closed(await observed("command").records(), proxy.origin))
      .toBe(true);
    const records = await observed("command").records();
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
    const received = framesOf(records, proxy.origin, "frame-received") as Message[];
    expect(
      received.filter((message) => message.t === "joined"),
      "pairings",
    ).toHaveLength(1);
    // The wire rule: the command's first relay is its raw public key, and no later one is.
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

  test("the page pairs only with the command it first connected to, until told to wait for a new one", async ({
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

    // Command A is offered; its fingerprint matching shows the page pinned its key.
    const proxyA = await recordingProxy("command", { sends: ["host", "relay", "refuse", "path"] });
    const a = await answer(proxyA, link, file, from);
    const fingerprintA = await a.fingerprint;
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await fingerprint(page).fill(fingerprintA);
    await expect(result(page, MATCH)).toBeVisible();
    // A stops before the file goes: the page waits for its sender again.
    a.command.child.kill("SIGTERM");
    expect((await a.command.exited).code, "SIGTERM's exit code").toBe(143);
    await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();

    // Command B, with another key, is refused: the page leaves the pairing without answering.
    const proxyB = await recordingProxy("command-b", {
      sends: ["host", "relay", "refuse", "path"],
    });
    const b = await answer(proxyB, link, file, from);
    const fingerprintB = await b.fingerprint;
    expect(fingerprintB).not.toBe(fingerprintA);
    await expect(
      page.getByRole("heading", { name: "Another sender answered this request" }),
    ).toBeVisible();
    const receivedByB = async () =>
      framesOf(await observed("command-b").records(), proxyB.origin, "frame-received") as Message[];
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
    const ended = await b.command.exited;
    expect(ended.code, ended.stderr).toBe(0);

    // B sent its key first on each of its two attempts, and only then.
    const records = await observed("command-b").records();
    expectRecorded(records, proxyB.origin);
    const sentByB = framesOf(records, proxyB.origin, "frame-sent") as Message[];
    const keys = sentByB.filter((m) => m.t === "relay" && RAW_KEY.test(String(m.data)));
    const attempts = new Set(
      (await receivedByB()).filter((m) => m.t === "joined").map((m) => m.attempt),
    );
    expect(attempts.size, "B's attempts").toBe(2);
    expect(keys, "B's key relays").toHaveLength(2);
  });
});

test("the send page answers the Ask for a file page", async ({ demo, leaks, canary, observed }) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSender(demo, file, from);
  await sender.getByLabel("Answer a request link").fill(link);
  await sender.getByRole("button", { name: "Answer request" }).click();
  const row = recipientRow(sender, "Request 1");
  const line = row.getByText("Key fingerprint:");
  await expect(line).toHaveText(/Key fingerprint: [A-Za-z0-9_-]{22}/);
  const shown = /Key fingerprint: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1];
  // An answered request's link is the requester's own: nothing to copy, share or post.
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
  await expect(page.getByRole("button", { name: "Ask for another file" })).toBeVisible();

  // The page's one join waited and was never refused.
  const joins = (await pageFrames(observed, "frame-sent")).filter((m) => m.t === "join");
  expect(joins, "the page's joins").toHaveLength(1);
  expect(
    (await pageFrames(observed, "frame-received")).filter((message) => message.t === "refused"),
    "a waiting join is never refused",
  ).toEqual([]);
});

test("two quick answers to one request keep the one key the page sends", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const page = await demo.open("recipient");
  const link = await ask(page);

  const sender = await openSender(demo, file, from);
  await sender.getByLabel("Answer a request link").fill(link);
  // Both submits run before the first key pair is made.
  await sender.getByLabel("Answer a request link").evaluate((input) => {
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
