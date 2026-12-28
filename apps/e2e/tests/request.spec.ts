import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { MAX_GROUP_FILES_BYTES, maxGroupBundleBytes } from "@fidant/transfer/bundle";
import { FRAME_VERSION } from "@fidant/transfer/frames";
import { GROUP_OFFER_MS, GROUP_STALL_MS } from "@fidant/transfer/receive-file";
import { createRequest } from "@fidant/transfer/request";
import type { Locator, Page } from "@playwright/test";
// ponytail: a relative import, as in networks.spec.ts, for one limit.
import { LIMITS } from "../../server/src/signaling.ts";
import {
  type Cli,
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  hasCliAfter,
  needsCliAfter,
  startCli,
  startMenu,
} from "../src/cli.ts";
import {
  allowClipboard,
  askingNotification,
  breakableSender,
  type CuttableSignal,
  canaryFile,
  choose,
  chooseFile,
  clearFinished,
  continueToLinks,
  cuttableSignal,
  delivered,
  expect,
  expectStepAtTop,
  fakeSavePicker,
  focusSettled,
  goBackTo,
  test as harness,
  type Leaks,
  leave,
  loseReceipt,
  makeName,
  type Observed,
  openTraces,
  pill,
  recordTotals,
  serverSwitch,
  submission,
  submitted,
  tabKey,
  tabTo,
} from "../src/fixtures.ts";
import { base32Token, type CanaryFile, type SeededRandom } from "../src/leaks/canary.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { leakFailed } from "../src/leaks/report.ts";
import { maskError, shellQuote, type Terminal } from "../src/terminal.ts";
import {
  addRecipient,
  bundleHash,
  CUT_OFF,
  checkDialog,
  closing,
  MISMATCHED,
  MISMATCHED_BEFORE,
  makeFile,
  NUMBER,
  openSender,
  receive,
  sha256Hex,
  test,
} from "../src/transfer.ts";

// The Request a file page at /request (decisions 0063, 0074, 0084, 0107 and 0109) and the senders that submit to it:
// the real CLI, `fidant submit` (FID-645), and the request link's own page, /s/<link ID>, which is
// the submit page (decision 0137). The send page has no field for a request link (decision 0113).
// The CLI is a Node process, so as in cli-send.spec.ts its `--origin` is a recording proxy in
// front of the stack (decision 0049): its floor check and every signaling frame both ways are
// recorded, leak-checked and shape-checked, and its stdout and stderr are scanned in memory once
// it has exited. The page shows its request link at the stack's origin, so the spec hands the
// CLI the same path and key at the proxy's origin. The CLI prints its key fingerprint on
// stderr, which the spec reads and types into the page's fingerprint field.
//
// No test here holds the job's private key. Only the group request's test reads the request's
// derived secrets and ECDH shared bits, on the requester's page, and watches them as class K
// (decision 0108); elsewhere the CLI and the send page keep them in memory and say nothing of
// them. That is 0071's "Key capture" gap, which FID-645 accepts (decision 0063).
// The file, the text, a choice's picks and the sender's typed name are watched as canaries, and so
// is each field's label and each choice's options, the requester's own text (class M, decisions 0107
// and 0115), which travels only inside the encrypted FORM frame. So is the requester's name, which
// goes with them (decision 0145). The public keys and the fingerprint are not secret (0071).

type Message = Record<string, unknown> & { t: string };

/** One page's signaling messages one way, parsed: the requester's, or `actor`'s. */
async function pageFrames(
  observed: (name: string) => Observed,
  direction: "frame-sent" | "frame-received",
  actor = "recipient",
): Promise<Message[]> {
  return (await observed(actor).records()).flatMap((record) =>
    record.type === direction && !record.base64 && record.url.endsWith("/signal")
      ? [JSON.parse(record.payload) as Message]
      : [],
  );
}

/** How many signaling sockets the page opened, and how many of them are still open. */
async function sockets(
  observed: (name: string) => Observed,
  actor = "recipient",
): Promise<{ opened: number; open: number }> {
  const records = await observed(actor).records();
  const count = (type: string) =>
    records.filter((record) => record.type === type && record.url.endsWith("/signal")).length;
  const opened = count("websocket-open");
  return { opened, open: opened - count("websocket-close") };
}

/** Whether every signaling socket the page opened has closed. */
async function socketsClosed(observed: (name: string) => Observed): Promise<boolean> {
  const { opened, open } = await sockets(observed);
  return opened > 0 && open === 0;
}

/** A watched label for a request's field, unique to this run. */
function makeLabel(leaks: Leaks, canary: SeededRandom, words: string): string {
  const label = `${words} ${base32Token(canary.fork(`label ${words}`), 8)}`;
  leaks.watchText(`label ${words}`, label);
  return label;
}

/**
 * Opens /request, adds one field of `kind` labelled `label`, creates the link and returns it,
 * once the page waits for a sender (decision 0107).
 */
async function ask(
  page: Page,
  kind: "file" | "text",
  label: string,
  link: LinkKind = "person",
): Promise<string> {
  await page.goto("/request");
  await addField(page, kind, label);
  return createLink(page, link);
}

/** Adds a field of `kind` as the `index`th field and labels it. */
async function addField(
  page: Page,
  kind: "file" | "text" | "choice",
  label: string,
  index = 0,
): Promise<void> {
  await page.getByRole("button", { name: `Add a ${kind} field` }).click();
  await page.getByLabel("Label", { exact: true }).nth(index).fill(label);
}

/**
 * Adds a choice field as the `index`th field, labelled `label`, with `options` in order, which the
 * sender may pick several of if `several` (decision 0115). A new choice starts with two options.
 */
async function addChoice(
  page: Page,
  label: string,
  options: string[],
  { index = 0, several = false } = {},
): Promise<void> {
  await addField(page, "choice", label, index);
  const choice = page.getByRole("group", { name: "Choice", exact: true }).last();
  for (const [j, option] of options.entries()) {
    if (j >= 2) {
      await choice.getByRole("button", { name: "Add option" }).click();
    }
    await choice.getByRole("textbox", { name: `Option ${j + 1}` }).fill(option);
  }
  if (several) {
    await choice.getByLabel("Let them pick several").check();
  }
}

/**
 * Two choices and what a test picks from each: one of two, and several of three. The labels and
 * options are watched as text, and the picks, which are some of those options, as content too.
 */
function makeChoices(leaks: Leaks, canary: SeededRandom) {
  const choice = (label: string, options: string[], picked: number[]) => {
    const made = options.map((words) => makeLabel(leaks, canary, words));
    const pick = picked.map((i) => made[i]).join("\n");
    leaks.watchContent(`picks ${label}`, pick);
    return { label: makeLabel(leaks, canary, label), options: made, pick };
  };
  return {
    lunch: choice("Lunch order", ["Soup", "Salad"], [1]),
    days: choice("Days free", ["Monday", "Tuesday", "Friday"], [0, 2]),
  };
}

/** A request link's kind: one person's with the link alone, one person's with a safety number too (decision 0120), or a group's. */
type LinkKind = "person" | "number" | "group";

/** Clicks step 1's Continue on /request, adds one link of `link`'s kind, clicks step 2's Continue, and returns the link once the page waits for a sender. */
async function createLink(page: Page, link: LinkKind = "person"): Promise<string> {
  const group = link === "group";
  await page.getByRole("button", { name: "Continue" }).click();
  // A one-person link starts on Link; a group link has no verification to pick.
  await expect(page.getByRole("radio", { name: "Link", exact: true })).toBeChecked();
  if (group) {
    await page.getByRole("radio", { name: "A group" }).check();
    await expect(page.getByRole("group", { name: "Verification" })).toHaveCount(0);
  } else if (link === "number") {
    await page.getByRole("radio", { name: "Safety number" }).check();
  }
  await page.getByRole("button", { name: "Add link" }).click();
  // Step 1's Continue stays on the page, off once the link is made; step 2's is the second.
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const shown = page.getByRole("status", {
    name: `Request link for ${group ? "Group" : "Person"} 1`,
  });
  await expect(shown).toHaveText(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
  await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();
  return (await shown.textContent()) ?? "";
}

/** Creates a group's link that closes at one submission. */
async function createFullAtOne(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "A group" }).check();
  await page.getByRole("spinbutton", { name: "Stop after submissions" }).fill("1");
  await page.getByRole("button", { name: "Add link" }).click();
  const shown = page.getByRole("status", { name: "Request link for Group 1" });
  await expect(shown).toHaveText(/#[A-Za-z0-9_-]{87}$/);
  return (await shown.textContent()) ?? "";
}

/** The fingerprint field and its result line. */
const fingerprint = (page: Page | Locator) => page.getByLabel("Key fingerprint (optional)");
const result = (page: Page | Locator, text: string | RegExp) =>
  page.getByText(text, { exact: false });
const NO_SENDER = "No sender yet.";
/** In the past once the sender's connection has ended. */
const MATCH = /It match(es:|ed)/;
const MATCHED = "It matched the sender this page was connected to before.";
const NO_MATCH = "It doesn't match the sender";

/** A fingerprint of the right length that isn't `actual`. */
const wrong = (actual: string) => `${actual.slice(0, -1)}${actual.endsWith("A") ? "B" : "A"}`;

/** The safety number in the requester's dialog for `name`, once it shows (decision 0120). */
async function requesterNumber(page: Page, name: string): Promise<string> {
  const number = checkDialog(page, name).getByText(NUMBER);
  await expect(number).toBeVisible({ timeout: 30_000 });
  return (await number.textContent()) ?? "";
}

/** The key fingerprint the submit page shows before Submit. */
async function unsentFingerprint(sender: Page): Promise<string> {
  const line = sender
    .getByRole("region", { name: "Submit to a request" })
    .getByText("Your key fingerprint:");
  await expect(line).toHaveText(/: [A-Za-z0-9_-]{22}/);
  return /: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1] ?? "";
}

/** A card's safety-number line, by its card key, counted from 0 in the order the links were added. */
const numberLine = (page: Page, key: number) => page.locator(`[data-status="request-${key}"]`);
const NUMBER_MATCHED = "You said the safety number matches.";
const NUMBER_DIFFERS = "What they send stays held.";
const NUMBER_DIFFERS_MATCH =
  "The key fingerprint matches, but you said that the safety number differs, so this stays held. Press Compare number to check again";
const NUMBER_DIFFERS_ARRIVING = "This had already started to arrive.";
const NUMBER_DIFFERS_ARRIVED = "This stays held, and it can't be released any more.";
const SAVED_FROM_IT = "If you saved a file from it, don't open it yet.";
/** What a declined card says (decision 0247). */
const DECLINED_BODY =
  "This link isn't waiting for anyone now. Press Wait for a new sender to let someone answer. Anyone who has the link can, the person you declined too. If the same person comes back, remove this link and send a new one only to the right person.";
const NUMBER_UNANSWERED =
  "Compare the safety number with the sender before you take what they send.";

/** A raw public key, as the job sends it unsealed in its first relay of each attempt. */
const RAW_KEY = /^[A-Za-z0-9_-]{87}$/;

/**
 * Waits for a one-person answer the page took without a click (decision 0121), then presses its
 * Download and returns the saved bytes: until then nothing reached the disk.
 */
async function downloadItem(page: Page, file: { name: string }): Promise<Buffer> {
  await expect(page.getByText("We checked it: this is exactly what was sent")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download", exact: true }).click();
  const saved = await downloading;
  expect(saved.suggestedFilename().normalize()).toBe(file.name);
  return readFile(await saved.path());
}

/** Resolves with the fingerprint the CLI prints on stderr, or rejects if it exits first. */
const fingerprintOf = (cli: Cli) => printed(cli, /^Key fingerprint: ([A-Za-z0-9_-]{22})$/m);

/** Resolves with the first group of `line` once the CLI prints it from now on, on stderr or `stream`, or rejects if it exits first. */
function printed(cli: Cli, line: RegExp, stream: "stderr" | "stdout" = "stderr"): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const read = (data: Buffer) => {
      text += data.toString();
      const found = line.exec(text)?.[1];
      if (found) {
        cli.child[stream]?.off("data", read);
        resolve(found);
      }
    };
    cli.child[stream]?.on("data", read);
    void cli.exited.then((ended) =>
      reject(new Error(`the CLI exited with ${ended.code}: ${ended.stderr}`)),
    );
  });
}

test.describe("submitting to a request with the CLI", () => {
  // fidant submit answers, and fidant request takes, every request with a bundle after 0.11.0, the
  // newest release that answers a one-field form plain (decision 0114).
  needsCliAfter("0.11.0");

  /**
   * How to end each CLI a test started and read its output, and the names it passed, for the scan.
   * `secret` is one that the CLI shows on the requester's terminal (decision 0143).
   */
  const started: {
    end: () => Promise<{ stdout: string; stderr: string }>;
    names: string[];
    secret?: string;
  }[] = [];
  const track = (cli: Cli, names: string[]) =>
    started.push({
      end: () => {
        cli.child.kill();
        return cli.exited;
      },
      names,
    });
  let dir = "";
  test.beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  });
  test.afterEach(async ({ leaks }) => {
    for (const { end, names, secret } of started.splice(0)) {
      // In memory only, never written to observations/. The CLI prints no link; the typed
      // name is the sender's own, allowed in its stdout and stderr (decision 0079). The label
      // is not: piped stderr never shows it (decision 0107). A shown secret is masked as a link
      // is: its first exact copy on stdout only, so a second one, or one on stderr, is a leak.
      leaks.capture(cliOutputCaptures("cli", await end(), secret, names));
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** The request link as the CLI gets it, at the proxy's origin. */
  const requestAt = (proxy: { origin: string }, link: string) => {
    const { pathname, hash } = new URL(link);
    return new URL(pathname + hash, proxy.origin).href;
  };

  /** Writes `files` into the test's folder and returns their paths, in order. */
  const written = (files: { name: string; bytes: Uint8Array }[]): Promise<string[]> =>
    Promise.all(
      files.map(async (file) => {
        const path = join(dir, file.name);
        await writeFile(path, file.bytes);
        return path;
      }),
    );

  /**
   * Ends the `terminals` that started, by name, and scans what each showed, with `shown` masked:
   * the transcript is the CLI's stderr, which shows the requester's own texts on a terminal only.
   * `out` is the file that took their stdout. In memory only.
   */
  const captureTerminals = async (
    leaks: Leaks,
    terminals: Record<string, Terminal | undefined>,
    out: string,
    shown: string[],
  ) => {
    for (const [point, terminal] of Object.entries(terminals)) {
      if (terminal) {
        const ended = await terminal.kill();
        const stdout = await readFile(out, "utf8").catch(() => "");
        const stderr = stripVTControlCharacters(ended.transcript);
        leaks.capture([
          ...cliOutputCaptures(point, { stdout, stderr: ended.stderr }),
          ...cliOutputCaptures(`${point} terminal`, { stdout: "", stderr }, undefined, shown),
        ]);
      }
    }
  };

  /** Starts `fidant submit <link at origin> --from <from> <file>` through the proxy at `origin`. */
  async function submit(
    proxy: { origin: string; cert: string },
    link: string,
    file: { name: string; bytes: Uint8Array },
    from: string,
  ): Promise<{ cli: Cli; fingerprint: Promise<string> }> {
    const [path = ""] = await written([file]);
    const cli = startCli(proxy.origin, proxy.cert, path, {
      yes: false,
      args: ["submit", requestAt(proxy, link), "--from", from],
    });
    track(cli, [from]);
    const fingerprint = fingerprintOf(cli);
    // A run that ends early may never print it.
    fingerprint.catch(() => {});
    return { cli, fingerprint };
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
    const label = makeLabel(leaks, canary, "Build artifact");
    const page = await demo.open("recipient");
    await page.goto("/request");
    await page.getByLabel("Your name").fill(makeName(leaks, canary, "Requester"));
    await addField(page, "file", label);
    const link = await createLink(page);
    // Before any sender, a typed fingerprint has nothing to compare with.
    await fingerprint(page).fill("A".repeat(22));
    await expect(result(page, NO_SENDER)).toBeVisible();

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = await submit(proxy, link, file, from);
    const shown = await job.fingerprint;

    // The offer is headed with the request's label and names the CLI's typed name, marked as not
    // verified. The file's name comes with the bundle's manifest, once the page takes it (decision 0114).
    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    // A one-field form's label shows once, as the heading, and the offer shows the total size.
    await expect(page.getByText(label)).toHaveCount(1);
    await expect(page.getByText(/^\d+(\.\d+)? ?[kKM]i?B$/)).toBeVisible();
    await expect(page.getByText("not verified", { exact: true })).toBeVisible();

    // A wrong fingerprint holds the file back: Receive is off and nothing is taken. The one the
    // CLI printed lets it through with no click (decision 0121).
    await fingerprint(page).fill(wrong(shown));
    await expect(result(page, NO_MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Decline", exact: true })).toBeEnabled();
    await expect(page.getByRole("link", { name: "Download" })).toHaveCount(0);
    await expect(page.getByText("We checked it")).toHaveCount(0);
    await fingerprint(page).fill(shown);
    await expect(result(page, MATCH)).toBeVisible();

    const bytes = await downloadItem(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // Piped stderr is most likely a CI log: it never names the field (decision 0107), nor who asks
    // (decision 0145).
    expect(ended.stderr, leakFailed("the form on stderr")).not.toContain("The request asks for");
    expect(ended.stderr, leakFailed("who asks on stderr")).not.toContain("Request from");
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

  test("fidant submit prints the safety number the requester's dialog shows", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // fidant submit prints the number after 0.14.0 (decision 0120).
    needsCliAfter("0.14.0");
    const file = makeFile(leaks, canary, 30_001);
    const from = makeName(leaks, canary, "Build");
    const label = makeLabel(leaks, canary, "Build artifact");
    const page = await demo.open("recipient");
    const link = await ask(page, "file", label, "number");

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = await submit(proxy, link, file, from);
    const number = await printed(job.cli, /^Safety number: (\d{3} \d{3})$/m);
    expect(await requesterNumber(page, "Person 1")).toBe(number);
    // Held until It matches, then taken without a click (decisions 0120 and 0121).
    await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeDisabled();
    await expect(page.getByText("We checked it")).toHaveCount(0);
    await page.getByRole("button", { name: "It matches for Person 1" }).click();
    const bytes = await downloadItem(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Key fingerprint:");
    expect(ended.stdout, "nothing on stdout").toBe("");
  });

  test("a CLI that stops before the file is taken pins nothing, so the next one is served", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 28);
    const from = makeName(leaks, canary, "Build");
    const label = makeLabel(leaks, canary, "Build log");
    const page = await demo.open("recipient");
    const link = await ask(page, "file", label);
    // A typed fingerprint that matches no sender holds every offer (decision 0121).
    await fingerprint(page).fill("A".repeat(22));

    // CLI A is offered, and held.
    const proxyA = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const a = await submit(proxyA, link, file, from);
    const fingerprintA = await a.fingerprint;
    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    await expect(result(page, NO_MATCH)).toBeVisible();
    // A stops before the page takes it: the page waits for its sender again, with no sender pinned.
    a.cli.child.kill("SIGTERM");
    expect((await a.cli.exited).code, "SIGTERM's exit code").toBe(143);
    await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();
    await expect(result(page, "It didn't match the sender this page was")).toBeVisible();
    await expect(result(page, NO_MATCH)).toHaveCount(0);

    // CLI B, with another key, is served (decisions 0107 and 0121: the pin comes with the take).
    const proxyB = await recordingProxy("cli-b", {
      sends: ["host", "relay", "refuse", "path"],
    });
    const b = await submit(proxyB, link, file, from);
    const fingerprintB = await b.fingerprint;
    expect(fingerprintB).not.toBe(fingerprintA);
    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    // The typed fingerprint, still in the field, is no match for B.
    await expect(result(page, NO_MATCH)).toBeVisible();
    await fingerprint(page).fill(fingerprintB);
    await expect(result(page, MATCH)).toBeVisible();
    const bytes = await downloadItem(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    const ended = await b.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    await expect(
      page.getByRole("heading", { name: "Another sender connected to this request" }),
    ).toHaveCount(0);

    // B sent its key first on its one attempt, and only then.
    const records = await observed("cli-b").records();
    expectRecorded(records, proxyB.origin);
    const sentByB = framesOf(records, proxyB.origin, "frame-sent") as Message[];
    const keys = sentByB.filter((m) => m.t === "relay" && RAW_KEY.test(String(m.data)));
    expect(keys, "B's key relays").toHaveLength(1);
  });

  test("fidant submit sends nothing to a request that asks for another kind", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 28);
    const from = makeName(leaks, canary, "Build");
    const label = makeLabel(leaks, canary, "Deploy token");
    const page = await demo.open("recipient");
    const link = await ask(page, "text", label);

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = await submit(proxy, link, file, from);
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(21);
    expect(ended.stderr).toContain("This request asks for a text");
    expect(ended.stderr).toContain("Nothing was sent.");
    expect(ended.stdout, "nothing on stdout").toBe("");
    // The page never got an offer.
    await expect(page.getByRole("heading", { name: label })).toHaveCount(0);
  });

  test("fidant submit fills a request's files in order and its text from a pipe", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // fidant submit fills several fields after 0.16.0 (decision 0129).
    needsCliAfter("0.16.0");
    const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 300_001 }));
    const plan = leaks.watch(canaryFile(canary.fork("plan"), { size: 28 }));
    const text = `${base32Token(canary.fork("text"), 40)} åäö`;
    leaks.watchContent("text", text);
    const from = makeName(leaks, canary, "Build");
    const codeLabel = makeLabel(leaks, canary, "Door code");
    const contractLabel = makeLabel(leaks, canary, "Signed contract");
    const planLabel = makeLabel(leaks, canary, "Floor plan");
    const page = await demo.open("recipient");
    // The text comes first: the answer follows the form's order, not the arguments'.
    await askFor(page, [
      ["text", codeLabel],
      ["file", contractLabel],
      ["file", planLabel],
    ]);
    const link = await createLink(page);

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const paths = await written([contract, plan]);
    const cli = startCli(proxy.origin, proxy.cert, paths[1] ?? "", {
      yes: false,
      args: ["submit", requestAt(proxy, link), "--secret", "--from", from, paths[0] ?? ""],
      stdin: text,
    });
    track(cli, [from]);
    await expectItems(page, [
      [codeLabel, text],
      [contractLabel, contract],
      [planLabel, plan],
    ]);
    const ended = await cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    expect(ended.stderr, leakFailed("the form on stderr")).not.toContain("The request asks for");
    expect(ended.stdout, "nothing on stdout").toBe("");
  });

  test("fidant submit asks for each text at a hidden prompt under its label", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    // fidant submit asks for the texts of a form after 0.16.0 (decision 0129).
    needsCliAfter("0.16.0");
    const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 300_001 }));
    const plan = leaks.watch(canaryFile(canary.fork("plan"), { size: 28 }));
    const code = `${base32Token(canary.fork("code"), 40)} åäö`;
    const key = base32Token(canary.fork("key"), 40);
    leaks.watchContent("door code", code);
    leaks.watchContent("API key", key);
    const from = makeName(leaks, canary, "Anna");
    const codeLabel = makeLabel(leaks, canary, "Door code");
    const contractLabel = makeLabel(leaks, canary, "Signed contract");
    const keyLabel = makeLabel(leaks, canary, "API key");
    const planLabel = makeLabel(leaks, canary, "Floor plan");
    const requester = makeName(leaks, canary, "Requester");
    const shown = [requester, codeLabel, contractLabel, keyLabel, planLabel];
    const page = await demo.open("recipient");
    await askFor(page, [
      ["text", codeLabel],
      ["file", contractLabel],
      ["text", keyLabel],
      ["file", planLabel],
    ]);
    await page.getByLabel("Your name").fill(requester);
    const link = await createLink(page);
    // After the cut the CLI may reconnect before the end, and then sends `resume` (decision 0033).
    const proxy = await recordingProxy("cli", {
      sends: ["host", "relay", "refuse", "path", "resume"],
    });
    const paths = await written([contract, plan]);
    const out = join(dir, "out");
    /** Runs the CLI on a terminal: `wrap` as startMenu takes it. */
    const start = (wrap?: string) =>
      startMenu(proxy.origin, proxy.cert, paths[1] ?? "", {
        args: ["submit", requestAt(proxy, link), "--secret", "--from", from, paths[0] ?? ""],
        ...(wrap && { wrap }),
      });
    let blind: Terminal | undefined;
    let typed: Terminal | undefined;
    try {
      // With stderr in a file the person would type blind: exit 2, before any request.
      blind = start();
      const refused = await blind.exited;
      expect(refused.code, refused.stderr).toBe(2);
      expect(refused.stderr).toContain("leave stderr on the terminal, or pipe the secret in");
      expect(await observed("cli").records(), "nothing was requested").toEqual([]);

      const terminal = start(`exec "$@" >${shellQuote(out)}`);
      typed = terminal;
      const prompt = (label: string) =>
        `${label} (not shown; Enter ends it, paste keeps line breaks): `;
      const said = () => terminal.output();
      // The prompt comes with raw mode on, so what is typed now arrives as keys.
      await expect.poll(said, { timeout: 30_000 }).toContain(prompt(codeLabel));
      // Who asks, which fidant submit prints after 0.25.0 (decision 0145), and then every field, in
      // the form's order, were named first.
      expect(
        [...terminal.screen().matchAll(/^(Request from .*?|The request asks for: .*?)\r*$/gm)].map(
          ([, line]) => line,
        ),
      ).toEqual([
        ...(hasCliAfter("0.25.0") ? [`Request from ${requester} (not verified)`] : []),
        `The request asks for: ${codeLabel} (text)`,
        `The request asks for: ${contractLabel} (file)`,
        `The request asks for: ${keyLabel} (text)`,
        `The request asks for: ${planLabel} (file)`,
      ]);
      expect(said(), "one prompt at a time").not.toContain(prompt(keyLabel));
      await terminal.press(`${code}\r`);
      await expect.poll(said).toContain(prompt(keyLabel));
      // A status line goes above the open prompt, from the left edge, and the prompt comes back.
      // The cut takes the CLI's socket only, so the requester's connection stays.
      await proxy.cut();
      await expect
        .poll(said)
        .toContain(`\r\x1b[KLost the server. Reconnecting…\r\n${prompt(keyLabel)}`);
      await terminal.press(`${key}\r`);

      await expectItems(page, [
        [codeLabel, code],
        [contractLabel, contract],
        [keyLabel, key],
        [planLabel, plan],
      ]);
      const ended = await terminal.exited;
      expect(ended.code).toBe(0);
      expect(ended.transcript).toContain("Delivered");
      // The terminal adds the return to a bare line feed in raw mode too.
      expect(ended.transcript, "every line starts at the left edge").not.toMatch(/[^\r]\n/);
      for (const text of [code, key]) {
        expect(ended.transcript.includes(text), leakFailed("a typed text was echoed")).toBe(false);
      }
      expect(await readFile(out, "utf8"), "nothing on stdout").toBe("");
    } catch (error) {
      maskError(error, "", [from, contract.name, plan.name, ...shown]);
      throw error;
    } finally {
      await captureTerminals(leaks, { blind, typed }, out, shown);
    }
  });

  test("fidant submit answers a request's choices from --pick, and sends nothing when one doesn't fit", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // fidant submit answers a choice field after 0.20.0 (decision 0130).
    needsCliAfter("0.20.0");
    const file = makeFile(leaks, canary, 300_001);
    const text = `${base32Token(canary.fork("text"), 40)} åäö`;
    leaks.watchContent("text", text);
    const { lunch, days } = makeChoices(leaks, canary);
    const fileLabel = makeLabel(leaks, canary, "Signed contract");
    const codeLabel = makeLabel(leaks, canary, "Door code");
    const page = await demo.open("recipient");
    await page.goto("/request");
    await addField(page, "file", fileLabel);
    await addChoice(page, lunch.label, lunch.options, { index: 1 });
    await addField(page, "text", codeLabel, 2);
    await addChoice(page, days.label, days.options, { index: 3, several: true });
    const link = await createLink(page);

    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const [path = ""] = await written([file]);
    /**
     * Runs the CLI with the file, the piped text and `picks`. Its stderr is no terminal, so the
     * scan after the test finds any label, option or pick there.
     */
    const run = async (picks: string[]) => {
      const cli = startCli(proxy.origin, proxy.cert, path, {
        yes: false,
        args: [
          "submit",
          requestAt(proxy, link),
          "--secret",
          ...picks.flatMap((pick) => ["--pick", pick]),
        ],
        stdin: text,
      });
      track(cli, []);
      return cli.exited;
    };
    const [first = "", , last = ""] = days.options;
    const refused = await run([lunch.pick, `${first}\n${notOffered(leaks, last)}`]);
    expect(refused.code, refused.stderr).toBe(21);
    expect(refused.stderr).toContain("The second --pick isn't the exact text of an option there.");
    expect(refused.stderr).toContain("Nothing was sent.");
    expect(refused.stdout, "nothing on stdout").toBe("");
    // The page took no offer: one would have pinned that run's key, and the next run has another.
    await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();

    // Picked out of order: they go in the form's.
    const ended = await run([lunch.pick, `${last}\n${first}`]);
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    expect(ended.stdout, "nothing on stdout").toBe("");
    await expectItems(page, [
      [fileLabel, file],
      [lunch.label, lunch.pick],
      [codeLabel, text],
      [days.label, days.pick],
    ]);
  });

  test("fidant submit asks for each choice on a terminal, by the numbers of its options", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    // fidant submit asks for a choice field's picks after 0.20.0 (decision 0130).
    needsCliAfter("0.20.0");
    const { lunch, days } = makeChoices(leaks, canary);
    const shown = [lunch.label, ...lunch.options, days.label, ...days.options];
    const page = await demo.open("recipient");
    await page.goto("/request");
    await addChoice(page, lunch.label, lunch.options);
    await addChoice(page, days.label, days.options, { index: 1, several: true });
    const link = await createLink(page);
    // After the cut the CLI may reconnect before the end, and then sends `resume` (decision 0033).
    const proxy = await recordingProxy("cli", {
      sends: ["host", "relay", "refuse", "path", "resume"],
    });
    const out = join(dir, "out");
    /** Runs the CLI with only the link and `flags`, its stdout in a file and the rest on a terminal. */
    const start = (...flags: string[]) =>
      startMenu(proxy.origin, proxy.cert, requestAt(proxy, link), {
        args: ["submit", ...flags],
        wrap: `exec "$@" >${shellQuote(out)}`,
      });
    let unasked: Terminal | undefined;
    let asked: Terminal | undefined;
    try {
      // -y says that nobody answers, so there is nothing to send: exit 2, before any request.
      unasked = start("-y");
      expect((await unasked.exited).code).toBe(2);
      expect(unasked.screen()).toContain("name the file to send");
      expect(await observed("cli").records(), "nothing was requested").toEqual([]);

      const terminal = start();
      asked = terminal;
      /** The screen, whose line ends the terminal gives another return. */
      const screen = () => terminal.screen().replace(/\r+\n/g, "\n");
      /** The question as the screen shows it, its options numbered under its label. */
      const question = ({ label, options }: { label: string; options: string[] }, prompt: string) =>
        [label, ...options.map((option, i) => `  ${i + 1}. ${option}`), prompt].join("\n");
      // The prompt comes with raw mode on, so what is typed now arrives as keys.
      const one = "Number (1-2): ";
      await expect.poll(screen, { timeout: 30_000 }).toContain(question(lunch, one));
      expect(screen(), "one question at a time").not.toContain("Numbers (");
      await terminal.press("3\r");
      await expect
        .poll(screen)
        .toContain(`${one}3\nThat isn't on the list. Type a number from 1 to 2.\n${one}`);
      await terminal.press("2\r");
      const several = "Numbers (1-3), like 1 3: ";
      await expect.poll(screen).toContain(question(days, several));
      await terminal.press("3 ");
      await expect.poll(screen).toContain(`${several}3 `);
      // A status line goes above the open question, which comes back with what is typed so far.
      // The cut takes the CLI's socket only, so the requester's connection stays.
      await proxy.cut();
      await expect
        .poll(terminal.output)
        .toContain(`\r\x1b[KLost the server. Reconnecting…\r\n${several}3 `);
      await terminal.press("1\r");

      await expectItems(page, [
        [lunch.label, lunch.pick],
        [days.label, days.pick],
      ]);
      const ended = await terminal.exited;
      expect(ended.code).toBe(0);
      expect(ended.transcript).toContain("Delivered");
      // The terminal adds the return to a bare line feed in raw mode too.
      expect(ended.transcript, "every line starts at the left edge").not.toMatch(/[^\r]\n/);
      expect(await readFile(out, "utf8"), "nothing on stdout").toBe("");
    } catch (error) {
      maskError(error, "", shown);
      throw error;
    } finally {
      // The terminal shows the options by design, and a pick only as one of them (decision 0130).
      await captureTerminals(leaks, { unasked, asked }, out, shown);
    }
  });

  test("a submit page and fidant submit each leave a file on one group link, saved on a click", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // fidant submit sends to a group form with a file field after 0.13.0 (decision 0116).
    needsCliAfter("0.13.0");
    const label = makeLabel(leaks, canary, "Signed form");
    const files = [
      leaks.watch(canaryFile(canary.fork("file A"), { size: 2_500 })),
      leaks.watch(canaryFile(canary.fork("file B"), { size: 31_000 })),
    ];
    const sizes = ["2.5 KB", "31 KB"];
    const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Build")];
    const page = await demo.open("recipient");
    // The requester's 5 s retries before it pairs run on its faked clock.
    await page.clock.install();
    await page.goto("/request");
    await addField(page, "file", label);
    const link = await createLink(page, "group");
    const submissions = page
      .getByRole("list", { name: "Submissions" })
      .getByRole("listitem")
      .filter({ hasText: "not verified" });

    // The submit page refuses a file over the group's cap (0116 point 5): a sparse file, so
    // nothing reads or sends its 32 MiB.
    const sender = await openSubmit(demo, link, "sender", (p) => p.clock.install());
    const send = sender.getByRole("button", { name: "Submit", exact: true });
    const big = join(dir, "big.bin");
    await writeFile(big, "");
    await truncate(big, MAX_GROUP_FILES_BYTES + 1);
    await sender.getByLabel(label).setInputFiles(big);
    const tooBig = sender.getByText("A group request takes up to 32 MiB of files.", {
      exact: false,
    });
    await expect(tooBig).toBeVisible();
    await expect(send).toBeDisabled();
    await chooseFor(sender, label, files[0] as CanaryFile);
    await expect(tooBig).toHaveCount(0);
    await sender.getByLabel("Your name").fill(names[0] ?? "");
    await send.click();
    await waitOut([page, sender], submissions.first());
    await expect(submitted(sender)).toBeVisible();

    // fidant submit sends the second, again with no click on the requester's page.
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = await submit(proxy, link, files[1] as CanaryFile, names[1] ?? "");
    await waitOut([page], submissions.nth(1));
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    await expect(submissions).toHaveCount(2);
    await expect(page.getByText("Fidant doesn't scan them for viruses.")).toBeVisible();

    // Stopped, the card holds the only copy of the files, so the page asks until each is saved (0216).
    await page.getByRole("button", { name: "Stop collecting" }).click();
    await page.getByRole("button", { name: "Stop collecting" }).click();
    await expect(page.getByRole("status", { name: "Request link for Group 1" })).toHaveCount(0);

    // Remove asks first, until every file is downloaded.
    const question = page.getByText("What you requested is lost unless saved.");
    await page.getByRole("button", { name: "Remove Group 1" }).click();
    await expect(question).toBeVisible();
    // Each card lists the file by name and size; Download saves the bytes that were sent.
    for (const [i, file] of files.entries()) {
      const listed = submissions.nth(i);
      await expect(listed).toContainText(`From ${names[i]} · not verified`);
      await expect(listed.getByRole("term")).toHaveText(label);
      await expect(listed.getByRole("definition")).toContainText(file.name);
      await expect(listed.getByRole("definition")).toContainText(sizes[i] ?? "");
      const downloading = page.waitForEvent("download");
      await listed.getByRole("link", { name: "Download" }).click();
      const saved = await downloading;
      expect(saved.suggestedFilename().normalize()).toBe(file.name);
      expect(sha256Hex(await readFile(await saved.path()))).toBe(sha256Hex(file.bytes));
      await expect.poll(() => closing(page), `asks after ${i + 1} of 2 downloads`).toBe(i === 0);
    }
    await expect(question).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove Group 1" })).toBeVisible();
  });

  test("fidant submit to a group link that has closed says so and exits 20", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // The closed marker came after 0.28.0 (decision 0227).
    needsCliAfter("0.28.0");
    const page = await demo.open("recipient");
    await page.goto("/request");
    await addField(page, "file", makeLabel(leaks, canary, "Signed form"));
    const link = await createLink(page, "group");
    await page.getByRole("button", { name: "Stop collecting" }).click();
    await page.getByRole("button", { name: "Stop collecting" }).click();
    await expect(
      page.getByText("this page also tells late senders", { exact: false }),
    ).toBeVisible();

    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 2_500 }));
    const proxy = await recordingProxy("cli", { sends: ["host", "relay"] });
    const job = await submit(proxy, link, file, makeName(leaks, canary, "Build"));
    const ended = await job.cli.exited;
    expect(ended.code, ended.stderr).toBe(20);
    expect(ended.stderr).toContain("This request link has closed");
  });

  test("fidant submit whose receipt was lost hears from the closed link that its file, text and pick are there", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    // The closed marker names the answer after 0.28.0 (decision 0236).
    needsCliAfter("0.28.0");
    const page = await demo.open("recipient");
    await page.addInitScript(loseReceipt);
    await page.goto("/request");
    const { lunch } = makeChoices(leaks, canary);
    await addField(page, "file", makeLabel(leaks, canary, "Signed form"));
    await addField(page, "text", makeLabel(leaks, canary, "Allergies"), 1);
    await addChoice(page, lunch.label, lunch.options, { index: 2 });
    const link = await createFullAtOne(page);
    const text = base32Token(canary.fork("text"), 40);
    leaks.watchContent("text", text);
    const from = makeName(leaks, canary, "Build");
    const [path = ""] = await written([
      leaks.watch(canaryFile(canary.fork("file"), { size: 2_500 })),
    ]);
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    const job = startCli(proxy.origin, proxy.cert, path, {
      yes: false,
      args: [
        ...["submit", requestAt(proxy, link), "--from", from],
        ...["--secret", "--pick", lunch.pick],
      ],
      stdin: text,
    });
    track(job, [from]);
    await expect(page.getByText("This request has 1 submission")).toBeVisible();
    const ended = await job.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered: the recipient's checksum matches.");
    expect(await page.evaluate(() => (globalThis as { receiptLost?: boolean }).receiptLost)).toBe(
      true,
    );
    await expect(page.getByText("1 of up to 1 submission")).toBeVisible();
  });

  test.describe("requesting with the CLI", () => {
    /**
     * Starts `fidant request <flags> --origin <proxy> <folder>` into a new folder, which the CLI
     * names by its real path. Its output holds each file's name and each sender's `from`, as the
     * page shows them (0106 point 9), and each label given with `--file` (0134 point 9), so a test
     * passes them as `names`, which are masked in the scan of this output only.
     */
    async function request(
      proxy: { origin: string; cert: string },
      names: string[],
      ...flags: string[]
    ): Promise<{ cli: Cli; folder: string }> {
      const folder = await realpath(await mkdtemp(join(dir, "in-")));
      const cli = startCli(proxy.origin, proxy.cert, folder, {
        yes: false,
        args: ["request", ...flags],
      });
      track(cli, names);
      return { cli, folder };
    }

    /**
     * Starts `fidant request <flags>` as `request` does, but in a terminal, which its questions
     * need, with only stdout in a file. Resolves once it waits for a sender.
     */
    async function requestInTerminal(
      proxy: { origin: string; cert: string },
      names: string[],
      ...flags: string[]
    ): Promise<{ terminal: Terminal; folder: string; stdout: () => Promise<string> }> {
      const folder = await realpath(await mkdtemp(join(dir, "in-")));
      const out = `${folder}.out`;
      const stdout = () => readFile(out, "utf8");
      const terminal = startMenu(proxy.origin, proxy.cert, folder, {
        args: ["request", ...flags],
        wrap: `exec "$@" >${shellQuote(out)}`,
      });
      started.push({
        end: async () => {
          const { transcript } = await terminal.kill();
          return {
            stdout: await stdout().catch(() => ""),
            stderr: stripVTControlCharacters(transcript),
          };
        },
        names,
      });
      await terminal.waitFor(/Waiting for a sender…/);
      return { terminal, folder, stdout };
    }

    /** The question about the file (decision 0132). */
    const SAVE = /Press y to save the file, n to decline it\./;

    /** Opens the request `link` on its own page, and submits `file` there as `from`. */
    async function submitOnPage(
      demo: Parameters<typeof openSubmit>[0],
      link: string,
      file: CanaryFile,
      from: string,
    ): Promise<Page> {
      const sender = await openSubmit(demo, link, "sender");
      await chooseFor(sender, "Choose a file", file);
      await sender.getByLabel("Your name").fill(from);
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      return sender;
    }

    type Saved = Pick<CanaryFile, "name" | "bytes">;

    /**
     * Checks a run that saved `file` in `folder`, or with `--file` each `[label, file]` in the
     * form's order (decision 0134), and returns the fingerprint it printed.
     */
    async function expectSaved(
      ended: { code: number | null; stdout: string; stderr: string },
      folder: string,
      file: Saved | [label: string, file: Saved][],
    ): Promise<string> {
      expect(ended.code, ended.stderr).toBe(0);
      const [link, ...saved] = ended.stdout.split("\n");
      expect(link).toMatch(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
      const files = Array.isArray(file) ? file.map(([, one]) => one) : [file];
      const lines = Array.isArray(file)
        ? file.map(([label, one]) => `${label}\t${join(folder, one.name)}`)
        : [join(folder, file.name)];
      expect(saved, "stdout holds the link and a line per file only").toEqual([...lines, ""]);
      for (const { name, bytes } of files) {
        expect(sha256Hex(await readFile(join(folder, name)))).toBe(sha256Hex(bytes));
      }
      expect((await readdir(folder)).sort(), "no partial or other file").toEqual(
        files.map(({ name }) => name).sort(),
      );
      return /^Sender's key fingerprint: ([A-Za-z0-9_-]{22})$/m.exec(ended.stderr)?.[1] ?? "";
    }

    test("fidant request and fidant submit go on when nothing reads their stderr", async ({
      leaks,
      canary,
      recordingProxy,
    }) => {
      needsCliAfter("0.28.0");
      const file = makeFile(leaks, canary, 3_000_001);
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name]);
      const link = await cli.link;
      cli.child.stderr?.destroy();
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const [path = ""] = await written([file]);
      const job = startCli(proxyB.origin, proxyB.cert, path, {
        yes: false,
        args: ["submit", requestAt(proxyB, link)],
      });
      track(job, []);
      job.child.stderr?.destroy();
      expect((await job.exited).code, "fidant submit's exit code").toBe(0);
      await expectSaved(await cli.exited, folder, file);
    });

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
      const sender = await submitOnPage(demo, await cli.link, file, from);
      const shown = await submittedFingerprint(sender);
      await expect(submitted(sender)).toBeVisible();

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

    test("fidant request --max-size declines a larger file and saves nothing", async ({
      leaks,
      canary,
      recordingProxy,
    }) => {
      // --max-size came after 0.24.0 (decision 0136).
      needsCliAfter("0.24.0");
      // Over the limit by more than a bundle's header, so the offer alone shows it. Its hex, 57e41,
      // has a letter: the leak check looks for hex too, and 350,000 is 55730, which a port can be.
      const file = makeFile(leaks, canary, 360_001);
      const from = makeName(leaks, canary, "Build");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [], "--max-size", "300kB");
      const link = await cli.link;
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const job = await submit(proxyB, link, file, from);

      const sent = await job.cli.exited;
      expect(sent.code, sent.stderr).toBe(20);
      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(21);
      expect(ended.stderr).toContain(
        "The sender offered more than --max-size, so the CLI declined it.",
      );
      expect(ended.stdout, "stdout holds the link only").toBe(`${link}\n`);
      expect(await readdir(folder)).toEqual([]);
    });

    test.describe("with --file", () => {
      // fidant request takes --file after 0.22.0 (decision 0134).
      needsCliAfter("0.22.0");

      /**
       * Starts `fidant request --file <label> --file <label>`, the first label with spaces around
       * it, and returns the labels as the form has them, each with the file that answers it.
       */
      async function requestTwo(
        proxy: { origin: string; cert: string },
        leaks: Leaks,
        canary: SeededRandom,
        from: string,
      ) {
        const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 300_001 }));
        const plan = leaks.watch(canaryFile(canary.fork("plan"), { size: 28 }));
        const contractLabel = makeLabel(leaks, canary, "Signed contract");
        const planLabel = makeLabel(leaks, canary, "Floor plan");
        const { cli, folder } = await request(
          proxy,
          [contract.name, plan.name, from, contractLabel, planLabel],
          "--file",
          `  ${contractLabel} `,
          "--file",
          planLabel,
        );
        const answer: [[label: string, file: CanaryFile], [label: string, file: CanaryFile]] = [
          [contractLabel, contract],
          [planLabel, plan],
        ];
        return { cli, folder, answer };
      }

      test("fidant request --file shows its labels on the link's page and saves a file for each", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { cli, folder, answer } = await requestTwo(proxy, leaks, canary, from);
        const labels = answer.map(([label]) => label);
        const sender = await openSubmit(demo, await cli.link, "sender");
        await expect(sender.getByLabel(labels[1] ?? "")).toBeVisible();
        expect(inOrder(await sender.locator("label").allTextContents(), labels)).toEqual(labels);
        for (const [label, file] of answer) {
          await chooseFor(sender, label, file);
        }
        await sender.getByLabel("Your name").fill(from);
        await sender.getByRole("button", { name: "Submit", exact: true }).click();
        const shown = await submittedFingerprint(sender);
        await expect(submitted(sender)).toBeVisible();

        const ended = await cli.exited;
        expect(await expectSaved(ended, folder, answer), "the fingerprints match").toBe(shown);
        for (const [label, file] of answer) {
          expect(ended.stderr).toContain(`${label}: ${file.name} (`);
        }
      });

      test("fidant submit answers fidant request --file with a file for each label", async ({
        leaks,
        canary,
        recordingProxy,
      }) => {
        const from = makeName(leaks, canary, "Build");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { cli, folder, answer } = await requestTwo(proxy, leaks, canary, from);
        const proxyB = await recordingProxy("cli-b", {
          sends: ["host", "relay", "refuse", "path"],
        });
        const [first = "", second = ""] = await written(answer.map(([, file]) => file));
        const job = startCli(proxyB.origin, proxyB.cert, second, {
          yes: false,
          args: ["submit", requestAt(proxyB, await cli.link), "--from", from, first],
        });
        // Not the labels: fidant submit prints none off a terminal (0107 point 13).
        track(job, [from]);
        const sent = await job.exited;
        expect(sent.code, sent.stderr).toBe(0);
        await expectSaved(await cli.exited, folder, answer);
      });

      for (const lost of [false, true]) {
        test(`fidant request --file takes files swapped between fields halfway from the start${lost ? ", also from a sender back on a new socket" : ""}`, async ({
          demo,
          leaks,
          canary,
          observed,
          recordingProxy,
        }) => {
          const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
          const { cli, folder, answer } = await requestTwo(proxy, leaks, canary, "");
          let signal: CuttableSignal | undefined;
          const sender = await submitSwapped(demo, await cli.link, answer, async (p) => {
            if (lost) {
              signal = await cuttableSignal(p);
            }
          });
          await expect
            .poll(async () => {
              const parts = await Promise.all(
                (await readdir(folder)).map((name) => stat(join(folder, name))),
              );
              return Math.max(0, ...parts.map(({ size }) => size));
            })
            .toBeGreaterThan(100_000);
          await signal?.cut();
          await removeStalled(sender);
          await submitAnswer(sender, answer);
          // The CLI joins again 5 s after `host-gone`, and a page whose socket was cut first connects again.
          await expect(submitted(sender)).toBeVisible({ timeout: 20_000 });
          await expectSaved(await cli.exited, folder, answer);
          if (signal) {
            expect(
              signal.serverClosedAt(),
              "the new socket took over from the old one",
            ).toBeDefined();
            const hosts = (await pageFrames(observed, "frame-sent", "sender")).filter(
              ({ t }) => t === "host",
            );
            expect(new Set(hosts.map(({ owner }) => owner)).size, "the sender's secrets").toBe(1);
          }
        });
      }
    });

    test("fidant request continues a file whose connection drops halfway, sending only the rest", async ({
      demo,
      leaks,
      canary,
      observed,
      recordingProxy,
    }) => {
      // Continuing after a drop came after 0.21.0 (decision 0133).
      needsCliAfter("0.21.0");
      const CHUNK = 2;
      const CHUNK_BYTES = 48 * 1024;
      // With the header of the bundle it goes in (0111) and its padding, 7 CHUNKs.
      const file = makeFile(leaks, canary, 300_001);
      const from = makeName(leaks, canary, "Anna");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name, from]);
      const sender = await openSubmit(demo, await cli.link, "sender", (p) =>
        p.addInitScript(breakableSender),
      );
      await sender.evaluate(() => Object.assign(globalThis, { stallAt: 4 }));
      await chooseFor(sender, "Choose a file", file);
      await sender.getByLabel("Your name").fill(from);
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      // The fourth CHUNK is in the unfinished file, so the CLI has all that was sent.
      await expect
        .poll(async () => {
          const [part] = await readdir(folder);
          return part ? (await stat(join(folder, part))).size : 0;
        })
        .toBeGreaterThan(3 * CHUNK_BYTES);

      // One call, so the next connection finds the sender no longer stalled.
      await sender.evaluate(() => {
        const g = globalThis as { cut?: () => void; stalled?: boolean };
        g.cut?.();
        g.stalled = false;
      });
      const ended = await cli.exited;
      const shown = await submittedFingerprint(sender);
      await expect(submitted(sender)).toBeVisible();
      expect(await expectSaved(ended, folder, file), "the fingerprints match").toBe(shown);
      // Sending the whole file again would make it 11.
      expect(
        await sender.evaluate(
          (kind) => (globalThis as { sent?: Record<number, number> }).sent?.[kind],
          CHUNK,
        ),
        "CHUNKs sent over both connections",
      ).toBe(7);

      const times = (line: string) => ended.stderr.split("\n").filter((l) => l === line).length;
      for (const line of [
        "The connection to the sender dropped. Trying to continue the file for 2 minutes…",
        "Connected to the sender again. The file continues.",
        `Sender's key fingerprint: ${shown}`,
        `File: ${file.name}`,
      ]) {
        expect(times(line), `"${line}" is said once`).toBe(1);
      }
      const percents = [...ended.stderr.matchAll(/^Received .* \((\d+)%\)$/gm)].map(([, n]) =>
        Number(n),
      );
      expect(percents.at(-1)).toBe(100);
      expect(percents, "progress never goes back").toEqual(percents.toSorted((a, b) => a - b));

      await expect
        .poll(async () => closed(await observed("cli").records(), proxy.origin))
        .toBe(true);
      const records = await observed("cli").records();
      expectRecorded(records, proxy.origin);
      const joins = (framesOf(records, proxy.origin, "frame-sent") as Message[]).filter(
        (message) => message.t === "join",
      );
      expect(
        joins.filter((message) => message.wait !== true),
        "every join waits for a sender",
      ).toEqual([]);
      // A `busy` from the page sends the new attempt's `join` again, so only attempts are counted.
      const attempts = new Set(joins.map((message) => message.attempt));
      expect(attempts.size, "one new attempt").toBe(2);
      expect(closeCodes(records, proxy.origin)).toEqual([1000, 1000]);
    });

    test("two senders submit to one fidant request --group link at once, and both files are saved", async ({
      demo,
      leaks,
      canary,
      observed,
      recordingProxy,
    }) => {
      // --group came after 0.17.0 (decision 0128).
      needsCliAfter("0.17.0");
      const fileA = leaks.watch(canaryFile(canary.fork("file A"), { size: 300_001 }));
      const fileB = leaks.watch(canaryFile(canary.fork("file B"), { size: 31_000 }));
      const fromA = makeName(leaks, canary, "Anna");
      const fromB = makeName(leaks, canary, "Build");
      // --from came after 0.25.0 (decision 0145). The name isn't in the list below, so the scan
      // finds it if either CLI prints it.
      const requester = hasCliAfter("0.25.0") ? makeName(leaks, canary, "Requester") : "";
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(
        proxy,
        [fileA.name, fromA, fileB.name, fromB],
        "--group",
        ...(requester ? ["--from", requester] : []),
      );
      const joins = async () =>
        (framesOf(await observed("cli").records(), proxy.origin, "frame-sent") as Message[]).filter(
          (message) => message.t === "join",
        );
      const parks = async () => (await joins()).length;
      const nextPath = () => printed(cli, /^(\/.+)\n/m, "stdout");

      // The submit page pairs once to read the form, and the CLI parks again for the next sender.
      const a = await openSubmit(demo, await cli.link, "sender", (p) =>
        p.addInitScript(breakableSender),
      );
      await chooseFor(a, "Choose a file", fileA);
      if (requester) {
        await expect(
          a.getByText(`Request from ${requester} · not verified`, { exact: true }),
        ).toBeVisible();
      }
      await a.getByLabel("Your name").fill(fromA);
      await expect.poll(parks).toBe(2);

      // A's channel holds what it sends, so A stays paired while B submits. B starts once the CLI
      // parked again for A's second pairing, so it pairs at once.
      await a.evaluate(() => {
        (globalThis as { held?: boolean }).held = true;
      });
      await a.getByRole("button", { name: "Submit", exact: true }).click();
      await expect.poll(parks).toBe(3);

      const savedB = nextPath();
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const job = await submit(proxyB, await cli.link, fileB, fromB);
      const shownB = await job.fingerprint;
      expect(await savedB).toBe(join(folder, fileB.name));
      const sent = await job.cli.exited;
      expect(sent.code, sent.stderr).toBe(0);

      const savedA = nextPath();
      await a.evaluate(() => (globalThis as { release?: () => void }).release?.());
      expect(await savedA).toBe(join(folder, fileA.name));
      const shownA = await submittedFingerprint(a);
      await expect(submitted(a)).toBeVisible();

      // The link is still open, until a signal ends the run. What it saved stays.
      cli.child.kill("SIGTERM");
      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(143);
      expect(ended.stdout.split("\n"), "stdout holds the link and one path per file").toEqual([
        await cli.link,
        join(folder, fileB.name),
        join(folder, fileA.name),
        "",
      ]);
      expect((await readdir(folder)).sort(), "no partial or other file").toEqual(
        [fileA.name, fileB.name].sort(),
      );
      for (const file of [fileA, fileB]) {
        expect(sha256Hex(await readFile(join(folder, file.name)))).toBe(sha256Hex(file.bytes));
      }
      // Each submission is told apart by its number, its sender's key and its sender's name.
      for (const [i, [shown, from]] of [
        [shownB, fromB],
        [shownA, fromA],
      ].entries()) {
        expect(ended.stderr).toContain(`Submission ${i + 1}: Sender's key fingerprint: ${shown}`);
        expect(ended.stderr).toContain(`Submission ${i + 1}: From ${from} (not verified)`);
      }

      await expect
        .poll(async () => closed(await observed("cli").records(), proxy.origin))
        .toBe(true);
      const records = await observed("cli").records();
      expectRecorded(records, proxy.origin);
      // A's two pairings, B's one and the parked join, each on a socket of its own.
      const sentJoins = await joins();
      expect(sentJoins).toHaveLength(4);
      for (const message of sentJoins) {
        expect(message).toMatchObject({ wait: true, group: true });
      }
      expect(closeCodes(records, proxy.origin)).toEqual([1000, 1000, 1000, 1000]);
    });

    test("fidant request --group refuses a file over --max-size once, serves the next sender and ends at --stop-after", async ({
      demo,
      leaks,
      canary,
      observed,
      recordingProxy,
    }) => {
      // --group takes --max-size and --stop-after after 0.28.0 (decision 0222).
      needsCliAfter("0.28.0");
      // One byte over the limit, so only the manifest shows it, after the accept.
      const large = leaks.watch(canaryFile(canary.fork("large"), { size: 300_001 }));
      const small = leaks.watch(canaryFile(canary.fork("small"), { size: 31_000 }));
      const fromLarge = makeName(leaks, canary, "Anna");
      const fromSmall = makeName(leaks, canary, "Build");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(
        proxy,
        [small.name, fromSmall],
        ...["--group", "--max-size", "300kB", "--stop-after", "1"],
      );
      const link = await cli.link;
      const sender = await submitOnPage(demo, link, large, fromLarge);
      await expect(
        sender.getByText(/it took too long, or the files are larger than they take/),
      ).toBeVisible();

      // The first sender's page stays open, and would take the link again had it not let go.
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const job = await submit(proxyB, link, small, fromSmall);
      const sent = await job.cli.exited;
      expect(sent.code, sent.stderr).toBe(0);
      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr.match(/offered more than --max-size/g), "refused once").toHaveLength(1);
      expect(ended.stderr).toContain(
        "The link is full: it takes at most 1 file, and 512 MiB in all.",
      );
      expect(ended.stdout).toBe(`${link}\n${join(folder, small.name)}\n`);
      expect(await readdir(folder)).toEqual([small.name]);
      // The page reads the form, sends the large file and lets go; the CLI's sender comes last.
      const joins = (
        framesOf(await observed("cli").records(), proxy.origin, "frame-sent") as Message[]
      ).filter((message) => message.t === "join");
      expect(joins, "no pairing more").toHaveLength(3);
    });

    test("fidant request --group asks for a text, a file and choices, and a page and fidant submit answer them", async ({
      demo,
      leaks,
      canary,
      recordingProxy,
    }) => {
      // fidant request takes --text, --choice and --multi-choice after 0.28.0 (decision 0232).
      needsCliAfter("0.28.0");
      const files = ["one", "two"].map((name) =>
        leaks.watch(canaryFile(canary.fork(name), { size: 31_000 })),
      );
      const text = `${base32Token(canary.fork("text"), 40)} åäö`;
      leaks.watchContent("text", text);
      const { lunch, days } = makeChoices(leaks, canary);
      const fileLabel = makeLabel(leaks, canary, "Signed contract");
      const codeLabel = makeLabel(leaks, canary, "Door code");
      const from = makeName(leaks, canary, "Anna");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      // Not the options: the CLI prints none, and saves each pick in a file.
      const { cli, folder } = await request(
        proxy,
        [...files.map(({ name }) => name), from, fileLabel, codeLabel, lunch.label, days.label],
        ...["--group", "--stop-after", "2", "--text", codeLabel],
        ...["--choice", [lunch.label, ...lunch.options].join("\n"), "--file", fileLabel],
        ...["--multi-choice", [days.label, ...days.options].join("\n")],
      );
      const link = await cli.link;
      const [onPage, inCli] = files as [CanaryFile, CanaryFile];
      const sender = await openSubmit(demo, link, "sender");
      const labels = [codeLabel, lunch.label, fileLabel, days.label];
      await sender.getByLabel(codeLabel).fill(text);
      await sender.getByRole("radio", { name: lunch.pick }).check();
      await chooseFor(sender, fileLabel, onPage);
      for (const pick of days.pick.split("\n")) {
        await sender.getByRole("checkbox", { name: pick }).check();
      }
      await sender.getByLabel("Your name").fill(from);
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(submitted(sender)).toBeVisible();

      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const [path = ""] = await written([inCli]);
      const job = startCli(proxyB.origin, proxyB.cert, path, {
        yes: false,
        args: [
          ...["submit", requestAt(proxyB, link), "--secret"],
          ...["--pick", lunch.pick, "--pick", days.pick],
        ],
        stdin: text,
      });
      track(job, []);
      const sent = await job.exited;
      expect(sent.code, sent.stderr).toBe(0);

      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      const saved = files.map(({ name }, i) => {
        const suffix = i === 0 ? "" : ` (${i})`;
        return [
          `${codeLabel}${suffix}.txt`,
          `${lunch.label}${suffix}.txt`,
          name,
          `${days.label}${suffix}.txt`,
        ];
      });
      const lines = saved.flatMap((names) =>
        names.map((name, i) => `${labels[i]}\t${join(folder, name)}\n`),
      );
      expect(ended.stdout).toBe(`${link}\n${lines.join("")}`);
      expect(ended.stderr).toContain("Saved 2 submissions.");
      for (const [i, names] of saved.entries()) {
        const held = await Promise.all(names.map((name) => readFile(join(folder, name))));
        const wanted = [text, lunch.pick, files[i]?.bytes ?? "", days.pick];
        expect(held.map(sha256Hex)).toEqual(wanted.map((bytes) => sha256Hex(Buffer.from(bytes))));
      }
      expect((await readdir(folder)).sort()).toEqual(saved.flat().sort());
    });

    test("fidant request --template makes the same request as the page does from that link", async ({
      demo,
      leaks,
      canary,
      recordingProxy,
    }) => {
      // fidant request takes --template after 0.28.0 (decision 0233).
      needsCliAfter("0.28.0");
      const label = makeLabel(leaks, canary, "Allergies");
      const choiceLabel = makeLabel(leaks, canary, "Size");
      const options = ["Small", "Large"].map((words) => makeLabel(leaks, canary, words));
      const text = `${base32Token(canary.fork("text"), 40)} åäö`;
      leaks.watchContent("text", text);
      leaks.watchContent("pick", options[1] ?? "");
      // Hand-written, with a space too many, which both sides trim.
      const template = `/request#t={"v":1,"group":true,"max":1,"fields":[{"kind":"text","label":" ${label} "},{"kind":"choice","label":"${choiceLabel}","options":["${options.join('","')}"]}]}`;
      const page = await demo.open("recipient");
      await page.goto(template);
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(
        proxy,
        [label, choiceLabel],
        ...["--group", "--template", proxy.origin + template],
      );
      const forms: string[] = [];
      const fill = async (link: string, name: string) => {
        const sender = await openSubmit(demo, link, name, (p) => p.addInitScript(keepForms));
        await sender.getByLabel(label).fill(text);
        forms.push(
          await sender.evaluate(() => (globalThis as { forms?: string[] }).forms?.[0] ?? ""),
        );
        return sender;
      };
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("radio", { name: "A group" })).toBeChecked();
      await expect(page.getByLabel("Stop after")).toHaveValue("1");
      await page.getByRole("button", { name: "Add link" }).click();
      await page.getByRole("button", { name: "Continue" }).nth(1).click();
      const asked = page.getByRole("status", { name: "Request link for Group 1" });
      await expect(asked).toHaveText(/#/);
      await fill((await asked.textContent()) ?? "", "sender");
      const sender = await fill(await cli.link, "sender-b");
      const [byPage = "", byCli] = forms;
      expect(byPage, leakFailed("the page's form")).toContain('"group":true');
      expect(byCli === byPage, "the two FORM frames hold the same").toBe(true);

      // The template's number closes the CLI's link after one submission.
      await sender.getByRole("radio", { name: options[1] ?? "" }).check();
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("The link is full: it takes at most 1 submission.");
      expect((await readdir(folder)).sort()).toEqual([`${label}.txt`, `${choiceLabel}.txt`].sort());
    });

    test("fidant request --group saves a file sent again after a lost receipt once", async ({
      demo,
      leaks,
      canary,
      recordingProxy,
    }) => {
      // An answer is told apart from its repeat after 0.28.0 (decision 0235).
      needsCliAfter("0.28.0");
      const file = leaks.watch(canaryFile(canary.fork("file"), { size: 31_000 }));
      const from = makeName(leaks, canary, "Anna");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name, from], "--group");

      const sender = await openSubmit(demo, await cli.link, "sender", async (p) => {
        await p.addInitScript(loseReceipt);
        await p.clock.install();
      });
      await chooseFor(sender, "Choose a file", file);
      await sender.getByLabel("Your name").fill(from);
      const again = printed(cli, /^(Submission 2: .*came again.*)$/m);
      await sender.getByRole("button", { name: "Submit", exact: true }).click();
      await waitOut([sender], submitted(sender));
      await again;

      cli.child.kill("SIGTERM");
      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(143);
      expect(ended.stdout.split("\n"), "stdout holds the link and the file once").toEqual([
        await cli.link,
        join(folder, file.name),
        "",
      ]);
      expect(await readdir(folder), "no second or partial file").toEqual([file.name]);
      expect(ended.stderr).toContain("Saved 1 file.");
    });

    test("a sender that never sends its key keeps nobody else out of a fidant request --group link", async ({
      demo,
      leaks,
      canary,
      recordingProxy,
    }) => {
      // --group came after 0.17.0 (decision 0128).
      needsCliAfter("0.17.0");
      // The CLI's own connect timeout (30 s) and its 5 s before it waits again run in real time.
      test.setTimeout(90_000);
      const file = leaks.watch(canaryFile(canary.fork("file"), { size: 31_000 }));
      const from = makeName(leaks, canary, "Build");
      const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
      const { cli, folder } = await request(proxy, [file.name, from], "--group");
      const saved = printed(cli, /^(\/.+)\n/m, "stdout");
      const link = await cli.link;

      const mute = await demo.open("mute");
      await mute.goto("/");
      await pairSilently(mute, new URL(link).pathname.split("/").at(-1) ?? "");
      const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
      const job = await submit(proxyB, link, file, from);
      expect(await saved).toBe(join(folder, file.name));
      const sent = await job.cli.exited;
      expect(sent.code, sent.stderr).toBe(0);
      expect(sent.stderr).not.toContain("holds this request for another connection");
      cli.child.kill("SIGTERM");
      expect((await cli.exited).code).toBe(143);
    });

    test.describe("in a terminal", () => {
      // fidant request asks before it saves, and takes -y, after 0.19.0 (decision 0132).
      needsCliAfter("0.19.0");

      test("fidant request saves the file only after y", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const file = makeFile(leaks, canary, 300_001);
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { terminal, folder, stdout } = await requestInTerminal(proxy, [file.name, from]);
        const link = await stdout();
        const sender = await submitOnPage(demo, link.trimEnd(), file, from);

        await terminal.waitFor(SAVE);
        const asked = terminal.screen();
        expect(asked).toContain(`Sender's key fingerprint: ${await submittedFingerprint(sender)}`);
        expect(asked).toMatch(/^Offered: at most 30\d kB from /m);
        expect(asked).toContain(` from ${from} (not verified)`);
        expect(asked.includes(file.name), "the name comes only after the accept").toBe(false);
        expect(await readdir(folder), "nothing is saved").toEqual([]);
        expect(await stdout(), "stdout holds the link only").toBe(link);

        await terminal.press("y");
        await expect(submitted(sender)).toBeVisible();
        const { code, transcript } = await terminal.exited;
        const stderr = stripVTControlCharacters(transcript);
        await expectSaved({ code, stdout: await stdout(), stderr }, folder, file);
        expect(stderr.match(/key fingerprint: /g), "the fingerprint is shown once").toHaveLength(1);
      });

      test("fidant request declines the file after n", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const file = makeFile(leaks, canary, 30_001);
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        // The file's name is never shown, so the scan doesn't mask it.
        const { terminal, folder, stdout } = await requestInTerminal(proxy, [from]);
        const link = await stdout();
        const sender = await submitOnPage(demo, link.trimEnd(), file, from);
        await terminal.waitFor(SAVE);
        await terminal.press("n");

        const { code } = await terminal.exited;
        expect(code, terminal.screen()).toBe(20);
        expect(terminal.screen()).toContain(
          "You declined the file, so nothing was saved. Run fidant request again for a new link.",
        );
        await expect(
          submission(sender).getByText("The person who asked declined it.", { exact: false }),
        ).toBeVisible();
        expect(await readdir(folder), "nothing is saved").toEqual([]);
        expect(await stdout(), "stdout holds the link only").toBe(link);
      });

      for (const flag of ["-y", "--group"]) {
        test(`fidant request ${flag} asks nothing`, async ({ leaks, canary, recordingProxy }) => {
          const file = makeFile(leaks, canary, 30_001);
          const from = makeName(leaks, canary, "Build");
          const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
          const { terminal, folder, stdout } = await requestInTerminal(
            proxy,
            [file.name, from],
            flag,
          );
          const proxyB = await recordingProxy("cli-b", {
            sends: ["host", "relay", "refuse", "path"],
          });
          const job = await submit(proxyB, (await stdout()).trimEnd(), file, from);
          const sent = await job.cli.exited;
          expect(sent.code, sent.stderr).toBe(0);
          if (flag === "--group") {
            // The link stays open until Ctrl-C.
            await terminal.waitFor(/Saved \//);
            await terminal.press("\x03");
          }
          const { code } = await terminal.exited;
          expect(code, terminal.screen()).toBe(flag === "--group" ? 130 : 0);
          expect(terminal.screen()).not.toMatch(/Offered:|Press y/);
          expect(await readdir(folder)).toEqual([file.name]);
          expect(sha256Hex(await readFile(join(folder, file.name)))).toBe(sha256Hex(file.bytes));
        });
      }
    });

    test.describe("with --secret", () => {
      // fidant request takes --secret after 0.23.0 (decision 0143).
      needsCliAfter("0.23.0");

      /** A watched secret of two lines that aren't all ASCII. */
      const makeSecret = (leaks: Leaks, canary: SeededRandom) => {
        const secret = `${base32Token(canary.fork("secret"), 40)} åäö\n\tandra raden: ✓`;
        leaks.watchContent("secret", secret);
        return secret;
      };
      /** A size as the CLI writes it for a file, or its progress: both tell a secret's length. */
      const SIZE = /\d k?B\b|\d%/;

      test("fidant request --secret saves a secret submitted on the request link's page", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const secret = makeSecret(leaks, canary);
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { cli, folder } = await request(proxy, [from], "--secret");
        const sender = await openSubmit(demo, await cli.link, "sender");
        await sender.getByLabel("Secret", { exact: true }).fill(secret);
        await sender.getByLabel("Your name").fill(from);
        await sender.getByRole("button", { name: "Submit", exact: true }).click();
        await expect(submitted(sender)).toBeVisible();

        const ended = await cli.exited;
        await expectSaved(ended, folder, { name: "secret.txt", bytes: Buffer.from(secret) });
        expect((await stat(join(folder, "secret.txt"))).mode & 0o777).toBe(0o600);
        // The leak scan finds the secret itself in either stream: nothing exempts it here.
        expect(ended.stderr).toContain(`From ${from} (not verified)`);
        expect(ended.stdout + ended.stderr, leakFailed("the secret's size")).not.toMatch(SIZE);
      });

      test("fidant request --secret shows the secret in a terminal, and saves nothing", async ({
        leaks,
        canary,
        recordingProxy,
      }) => {
        const secret = makeSecret(leaks, canary);
        const from = makeName(leaks, canary, "Build");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const folder = await mkdtemp(join(dir, "in-"));
        // No folder is named, so a save would go to the working folder. stderr stays in a file.
        const terminal = startMenu(proxy.origin, proxy.cert, "--secret", {
          args: ["request", "-y"],
          wrap: `cd ${shellQuote(folder)} && exec "$@" 2>"$0"`,
        });
        /** What the CLI wrote to the terminal, with the returns the terminal adds taken out. */
        const shown = () => terminal.screen().replaceAll("\r\n", "\n");
        started.push({
          end: async () => {
            const { stderr } = await terminal.kill();
            return { stdout: shown(), stderr };
          },
          names: [from],
          secret,
        });
        const [link] = await terminal.waitFor(/^https:\S+#\S+(?=\r?\n)/m);
        const proxyB = await recordingProxy("cli-b", {
          sends: ["host", "relay", "refuse", "path"],
        });
        const job = startCli(proxyB.origin, proxyB.cert, "--secret", {
          yes: false,
          args: ["submit", requestAt(proxyB, link), "--from", from],
          stdin: secret,
        });
        track(job, [from]);
        const sent = await job.exited;
        expect(sent.code, sent.stderr).toBe(0);

        const { code, stderr } = await terminal.exited;
        expect(code, stderr).toBe(0);
        expect(shown(), "the terminal holds the link and the secret only").toBe(
          `${link}\n${secret}\n`,
        );
        expect(stderr).toContain("Checksum matched.");
        expect(stderr, leakFailed("the secret's size")).not.toMatch(SIZE);
        expect(await readdir(folder), "no file is made").toEqual([]);
      });
    });

    test.describe("with --check", () => {
      // fidant request takes --check after 0.18.0 (decision 0126).
      needsCliAfter("0.18.0");

      const QUESTION = /Press y if the sender sees the same number, n if it differs\./;

      test("fidant request --check holds the file until y, and a y typed too early answers nothing", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const file = makeFile(leaks, canary, 300_001);
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { terminal, folder, stdout } = await requestInTerminal(
          proxy,
          [file.name, from],
          "--check",
        );
        const link = await stdout();
        // Not in raw mode yet, so the terminal echoes the key once it holds it for the CLI.
        const mark = terminal.output().length;
        await terminal.press("y");
        await expect.poll(() => terminal.output().slice(mark)).toContain("y");

        const sender = await submitOnPage(demo, link.trimEnd(), file, from);
        const number = submission(sender).getByText(NUMBER);
        await expect(number).toBeVisible();
        const [, ours] = await terminal.waitFor(/Safety number: (\d{3} \d{3})\s/);
        expect(ours, "the terminal's number is the submit page's").toBe(await number.textContent());

        // An answer would have come before the question, so the early y was dropped.
        await terminal.waitFor(QUESTION);
        expect(terminal.screen(), "nothing is accepted").not.toContain("Sender's key fingerprint");
        expect(await readdir(folder), "nothing is saved").toEqual([]);
        expect(await stdout(), "stdout holds the link only").toBe(link);
        expect(link).toMatch(/^\S+\n$/);

        await terminal.press("y");
        if (hasCliAfter("0.19.0")) {
          // The file has a question of its own after the number's (decision 0132).
          await terminal.waitFor(SAVE);
          expect(await readdir(folder), "nothing is saved yet").toEqual([]);
          await terminal.press("y");
        }
        await expect(submitted(sender)).toBeVisible();
        const { code, transcript } = await terminal.exited;
        const ended = {
          code,
          stdout: await stdout(),
          stderr: stripVTControlCharacters(transcript),
        };
        await expectSaved(ended, folder, file);
      });

      test("fidant request --check saves nothing after n", async ({
        demo,
        leaks,
        canary,
        recordingProxy,
      }) => {
        const file = makeFile(leaks, canary, 30_001);
        const from = makeName(leaks, canary, "Anna");
        const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
        const { terminal, folder, stdout } = await requestInTerminal(
          proxy,
          [file.name, from],
          "--check",
        );
        const link = await stdout();
        await submitOnPage(demo, link.trimEnd(), file, from);
        await terminal.waitFor(QUESTION);
        await terminal.press("n");

        const { code } = await terminal.exited;
        expect(code, terminal.screen()).toBe(1);
        expect(terminal.screen()).toContain(
          "The safety numbers differ, so nothing was saved. Run fidant request again for a new link.",
        );
        expect(await readdir(folder), "nothing is saved").toEqual([]);
        expect(await stdout(), "stdout holds the link only").toBe(link);
        expect(link).toMatch(/^\S+\n$/);
      });
    });
  });
});

test("the send page has no field for request links", async ({ demo, leaks, canary }) => {
  // openSender continues to step 2, where the field was.
  const sender = await openSender(demo, makeFile(leaks, canary, 1_001));
  // A request link is answered on its own page or with `fidant submit` (decision 0113).
  await expect(sender.getByRole("textbox", { name: "Who is it for?" })).toBeVisible();
  await expect(sender.getByLabel(/request link/i)).toHaveCount(0);
});

/** Opens a request link on its own page, /s/<link ID>, as `name`, after `setup` if given. */
async function openSubmit(
  demo: { open(name: string): Promise<Page> },
  link: string,
  name: string,
  setup?: (page: Page) => Promise<unknown>,
) {
  const page = await demo.open(name);
  await setup?.(page);
  const { pathname, hash } = new URL(link);
  await page.goto(pathname + hash);
  return page;
}

/** The submission's key fingerprint, as its card shows it. */
async function submittedFingerprint(sender: Page): Promise<string> {
  const line = submission(sender).getByText("Your key fingerprint:");
  await expect(line).toHaveText(/Your key fingerprint: [A-Za-z0-9_-]{22}/);
  return (
    /Your key fingerprint: ([A-Za-z0-9_-]{22})/.exec((await line.textContent()) ?? "")?.[1] ?? ""
  );
}

/** Chooses `file` in the submit page's file field, which the request's label names. */
async function chooseFor(sender: Page, label: string, file: CanaryFile): Promise<void> {
  await sender.getByLabel(label).setInputFiles({
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
}

/**
 * Runs in the page through addInitScript, so it may use nothing from this module: shows the page
 * a different form, by swapping `from` for `to`, of the same length, in each decrypted FORM, so the
 * page answers what the requester didn't ask, as a hostile or broken sender could.
 */
function swapInForm([was, now]: string[]) {
  const decrypt = SubtleCrypto.prototype.decrypt;
  const from = new TextEncoder().encode(was);
  const to = new TextEncoder().encode(now);
  SubtleCrypto.prototype.decrypt = async function (
    this: SubtleCrypto,
    ...args: Parameters<SubtleCrypto["decrypt"]>
  ) {
    const plain = new Uint8Array(await Reflect.apply(decrypt, this, args));
    for (let i = 0; i + from.length <= plain.length; i++) {
      if (from.every((byte, j) => plain[i + j] === byte)) {
        plain.set(to, i);
        break;
      }
    }
    return plain.buffer;
  } as SubtleCrypto["decrypt"];
}

/** Runs in the page as `swapInForm` does: keeps each decrypted FORM's text in `forms`. */
function keepForms() {
  const decrypt = SubtleCrypto.prototype.decrypt;
  const forms: string[] = [];
  Object.assign(globalThis, { forms });
  SubtleCrypto.prototype.decrypt = async function (
    this: SubtleCrypto,
    ...args: Parameters<SubtleCrypto["decrypt"]>
  ) {
    const plain = await Reflect.apply(decrypt, this, args);
    const text = new TextDecoder().decode(plain);
    if (text.includes('"fields":[')) {
      forms.push(text);
    }
    return plain;
  } as SubtleCrypto["decrypt"];
}

/**
 * Like `swapInForm`, but only once the page sets `armed`, so the first form comes through as it was
 * and a later one, on a new pairing, differs.
 */
function swapInFormWhenArmed([was, now]: string[]) {
  const decrypt = SubtleCrypto.prototype.decrypt;
  const from = new TextEncoder().encode(was);
  const to = new TextEncoder().encode(now);
  SubtleCrypto.prototype.decrypt = async function (
    this: SubtleCrypto,
    ...args: Parameters<SubtleCrypto["decrypt"]>
  ) {
    const plain = new Uint8Array(await Reflect.apply(decrypt, this, args));
    if (!(globalThis as { armed?: boolean }).armed) {
      return plain.buffer;
    }
    for (let i = 0; i + from.length <= plain.length; i++) {
      if (from.every((byte, j) => plain[i + j] === byte)) {
        plain.set(to, i);
        break;
      }
    }
    return plain.buffer;
  } as SubtleCrypto["decrypt"];
}

/** Shows the page a request's text field as a file field, so it answers a text request with a file. */
const fileForText = ['"fields":[["text",', '"fields":[["file",'];

test("a request link's own page's one-file answer is taken into memory, saved only on Download", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const from = makeName(leaks, canary, "Anna");
  const label = makeLabel(leaks, canary, "Annual report");
  const page = await demo.open("recipient");
  // Registered after the fixture's script, which deletes the browser's own picker, to see that it never runs.
  await page.context().addInitScript(fakeSavePicker);
  const link = await ask(page, "file", label);
  await page.evaluate(() => Object.assign(globalThis, { saved: [] }));
  let downloads = 0;
  page.on("download", () => downloads++);

  const sender = await openSubmit(demo, link, "sender");
  await expect(sender).toHaveTitle("Submit a file – Fidant");
  // The page hosts on open: the requester's form names the field (decision 0107).
  await expect(
    sender.getByRole("heading", { level: 1, name: "Submit to a request" }),
  ).toBeVisible();
  await expect(sender.getByText(label, { exact: true })).toBeVisible();
  // The requester gave no name, so the page names no one (decision 0145).
  await expect(sender.getByText("Request from")).toHaveCount(0);
  await expect(sender.getByRole("link", { name: "fidant submit" })).toHaveAttribute(
    "href",
    "/how/cli",
  );
  // No recipients, link kinds, pasted links, relay box or Add secret: the form says what to send.
  await expect(sender.getByLabel("Who is it for?")).toHaveCount(0);
  await expect(sender.getByLabel("Submit to a request link")).toHaveCount(0);
  await expect(sender.getByRole("button", { name: "Add secret" })).toHaveCount(0);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  // The submission's own step comes with Submit (decision 0137).
  await expect(submission(sender)).toHaveCount(0);
  await chooseFor(sender, label, file);
  await expect(sender.getByText("Shown to the person who asked.")).toBeVisible();
  await sender.getByLabel("Your name").fill(from);
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  await expect(sender.getByText("Step 2 of 2", { exact: true })).toBeVisible();
  const shown = await submittedFingerprint(sender);
  const row = submission(sender);
  await expect(row.getByRole("button", { name: /Copy|Share|Post/ })).toHaveCount(0);

  // The page takes it with no click, under its label, into memory (decision 0121): the save
  // picker never runs and nothing is downloaded until Download.
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
  await expect(page.getByText("We checked it: this is exactly what was sent")).toBeVisible({
    timeout: 60_000,
  });
  await expect(submitted(sender)).toBeVisible();
  await fingerprint(page).fill(shown);
  await expect(result(page, MATCHED)).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive", exact: true })).toHaveCount(0);
  expect(downloads, "downloads before Download").toBe(0);
  expect(await page.evaluate(() => (globalThis as { saved?: string[] }).saved)).toEqual([]);

  // Until its file is downloaded, the page asks before the tab closes.
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => dialogs).toEqual(["beforeunload"]);
  expect(page.isClosed()).toBe(false);
  expect(await closing(page), "asks until downloaded").toBe(true);
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  expect(downloads).toBe(1);
  // Preact runs effects, which drop the question, after the next frame: let that frame pass.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  // Not a real close: in WebKit, Playwright's does nothing on a page that has no question to ask.
  expect(await closing(page), "no question once downloaded").toBe(false);
  // A request link is used once: no new send to start from here.
  await expect(sender.getByRole("button", { name: "Send a new file or secret" })).toHaveCount(0);

  // The address bar holds the request link, which holds no secret, and the CDN saw its link ID.
  const traces = await openTraces(sender);
  await expect(traces).toContainText("The request link, with the requester's public key");

  // Left for another page, both sides say the finished transfer is still there, and clear it. The
  // requester's page may hold the only copy of what came, so it asks first.
  await clearFinished(sender);
  await expect(sender.getByText(file.name)).toHaveCount(0);
  await leave(page);
  await expect(pill(page)).toContainText("What you requested is still in this tab.");
  await pill(page).getByRole("button", { name: "Clear it" }).focus();
  // The second is a held key's repeat, which must not answer the question.
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(pill(page)).toContainText("What you requested is lost unless saved.");
  await expect(page.getByText(file.name).first()).toBeAttached();
  // Another page asks again: one press there must not clear.
  await page.locator("header nav").getByRole("link", { name: "Send", exact: true }).click();
  await expect(page.locator("main:visible h1")).toBeFocused();
  await pill(page).getByRole("button", { name: "Clear it" }).press("Enter");
  await expect(page.getByText(file.name).first()).toBeAttached();
  await pill(page).getByRole("button", { name: "Clear anyway" }).press("Enter");
  await expect(pill(page)).toHaveCount(0);
  await expect(page.getByText(file.name)).toHaveCount(0);
  await page.goBack();
  await expect(page.locator("main:visible h1")).toBeFocused();
  await expect(page.getByText(file.name)).toHaveCount(0);
});

test("Clear it takes one transfer at a time and leaves the tab's others working", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Access code");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const file = makeFile(leaks, canary, 1000);
  const goTo = (page: Page, name: string) =>
    page.locator("header nav").getByRole("link", { name, exact: true }).click();
  /** Sends the file from the Send page of `page`'s tab. */
  const sendFrom = async (page: Page, name: string) => {
    await goTo(page, "Send");
    await chooseFile(page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
    await continueToLinks(page);
    const link = await addRecipient(leaks, page, name);
    await receive(demo, `recipient-${name.toLowerCase()}`, link, file, "1.0 KB");
    await expect(delivered(page, name)).toBeAttached();
  };

  const page = await demo.open("requester");
  const link = await ask(page, "text", label);
  await sendFrom(page, "Anna");
  // Another page has a way back to each, and only the finished one can be cleared.
  await leave(page);
  const sent = pill(page).getByRole("group", { name: "What you sent is still in this tab." });
  const asked = pill(page).getByRole("group", { name: "Your request is still open in this tab." });
  await expect(pill(page).getByRole("group")).toHaveCount(2);
  await expect(sent.getByRole("button", { name: "Clear it" })).toBeVisible();
  await expect(asked.getByRole("button")).toHaveCount(0);
  await sent.getByRole("link", { name: "Go back to it" }).click();
  await expect(delivered(page, "Anna")).toBeVisible();
  await leave(page);
  // The request still waits for its sender while the finished send is cleared.
  await asked.getByRole("link", { name: "Go back to it" }).click();
  await expect(page).toHaveURL(/\/request$/);
  await expect(page.locator("main:visible h2:focus")).toHaveCount(1);
  await pill(page).getByRole("button", { name: "Clear it" }).press("Enter");
  await expect(pill(page)).toHaveCount(0);
  const sender = await openSubmit(demo, link, "sender");
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(submitted(sender)).toBeVisible();
  await expect(page.getByText(text)).toBeVisible();

  // Two finished ones in a tab: each clears alone, and each clear is announced anew.
  await sendFrom(sender, "Bo");
  await leave(sender);
  await goBackTo(sender, link);
  await leave(sender);
  const cleared = sender.getByRole("status").getByText("Transfer cleared.", { exact: true });
  await pill(sender)
    .getByRole("group", { name: "What you sent is still in this tab." })
    .getByRole("button", { name: "Clear it" })
    .press("Enter");
  await expect(pill(sender)).toHaveText(/^What you submitted is still in this tab\./);
  const first = await cleared.elementHandle();
  await pill(sender).getByRole("button", { name: "Clear it" }).press("Enter");
  await expect(pill(sender)).toHaveCount(0);
  await expect(cleared).toHaveCount(1);
  expect(await first?.evaluate((el) => el.isConnected), "a new announcement").toBe(false);
});

/** Windows on each side of the limits where the bottom bar and the pill stick (`--bars-fit` in styles.css): width, height, text size, and whether they do. */
const WINDOWS = [
  [320, 256, "100%", false],
  [320, 640, "200%", false],
  [360, 800, "150%", false],
  [287, 640, "100%", false],
  [288, 640, "100%", true],
  [512, 384, "100%", false],
  [512, 385, "100%", true],
  [288, 385, "100%", true],
  [640, 319, "100%", false],
  [639, 320, "100%", false],
  [640, 320, "100%", true],
  [768, 1024, "200%", true],
] as const;

/** Sets the page's text size and gives what `page` hides from each control as focus goes through them all and back, and where its bottom bar is. */
const look = (page: Page, size: string) => {
  // WebKit counts a rem on <html> itself as 16 px at every text size, so the room there doesn't grow with it.
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  return page.evaluate(
    async ([fontSize, webkit]) => {
      document.documentElement.style.fontSize = fontSize;
      // The menu's links grow or shrink over the page until their transition ends.
      for (const change of document.getAnimations()) {
        if (change instanceof CSSTransition) {
          change.finish();
        }
      }
      const box = (selector: string) =>
        [...document.querySelectorAll(selector)]
          .find((el) => el.checkVisibility())
          ?.getBoundingClientRect() ?? new DOMRect();
      const covers = "header, [data-page-bar], [data-pill]";
      const stops =
        webkit && fontSize !== "100%"
          ? []
          : [
              ...document.querySelectorAll<HTMLElement>(
                "main :is(a, button, input, textarea), :is(footer, [data-page-bar], [data-pill]) :is(a, button)",
              ),
            ];
      scrollTo(0, 0);
      const hidden: string[] = [];
      for (const stop of [...stops, ...stops.toReversed()]) {
        stop.focus();
        if (document.activeElement !== stop) {
          continue;
        }
        const shows = () => {
          const { x, y, width, height } = stop.getBoundingClientRect();
          return [0.05, 0.5, 0.95].map((part) => {
            const top = document.elementFromPoint(x + width / 2, y + height * part);
            return top !== null && top.closest(covers) === stop.closest(covers);
          });
        };
        if (webkit && shows().includes(false)) {
          // It scrolls to what gets focus up to two frames later.
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        }
        // Firefox leaves a control taller than the room where focus finds any part of it on screen.
        if (!shows().includes(true)) {
          hidden.push(stop.outerHTML.slice(0, 200));
        }
      }
      (document.activeElement as HTMLElement).blur();
      scrollTo(0, document.documentElement.scrollHeight);
      const overFooter = box("footer").bottom - box("[data-page-bar]").top;
      scrollTo(0, 400);
      const end = Math.min(innerHeight, box("[data-page-bar]").top);
      return {
        hidden,
        overFooter,
        sticks: end < innerHeight,
        free: (end - box("header").bottom) / innerHeight,
        sideways: document.documentElement.scrollWidth - innerWidth,
        status: box("[data-bar-text]").height > 0,
      };
    },
    [size, webkit] as const,
  );
};

test("two finished transfers each ask before Clear it and hide no control in a small window", async ({
  demo,
  leaks,
  canary,
  browserName,
}) => {
  test.slow(browserName === "webkit", "look waits two frames per control there");
  const label = makeLabel(leaks, canary, "Access code");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const file = makeFile(leaks, canary, 1000);
  const goTo = (name: string) =>
    page.locator("header nav").getByRole("link", { name, exact: true }).click();

  // One tab that received a file and got an answer to its own request.
  const link = await addRecipient(leaks, await openSender(demo, file), "Anna");
  const { page } = await receive(demo, "recipient", link, file, "1.0 KB");
  await goTo("Request");
  await addField(page, "text", label);
  const sender = await openSubmit(demo, await createLink(page), "answerer");
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(submitted(sender)).toBeVisible();

  const rows = pill(page).getByRole("group");
  const last = rows.last().getByRole("link", { name: "Go back to it" });
  // The send page has the bottom bar too, which leaves the least room.
  await goTo("Send");
  await expect(rows).toHaveCount(2);
  for (const count of [2, 3]) {
    if (count === 3) {
      // A copy of a row stands in for a third transfer.
      await rows.last().evaluate((row) => row.after(row.cloneNode(true)));
    }
    for (const [width, height, size, sticks] of WINDOWS) {
      await page.setViewportSize({ width, height });
      const at = `${count} rows at ${width}x${height}, ${size}`;
      const found = await look(page, size);
      expect.soft(found.hidden, `hidden, ${at}`).toEqual([]);
      expect.soft(found.sticks, `the bar sticks, ${at}`).toBe(sticks);
      const shows = expect.soft(pill(page), `the pill sticks, ${at}`);
      await (sticks ? shows : shows.not).toBeInViewport();
    }
  }
  await rows.last().evaluate((row) => row.remove());
  await look(page, "100%");
  await page.locator("main:visible h1").focus();
  await tabTo(page, last);

  const received = rows.first();
  const requested = rows.last();
  await received.getByRole("button", { name: "Clear it" }).press("Enter");
  await expect(received).toContainText("What you received is lost unless saved.");
  await expect(requested).toContainText("What you requested is still in this tab.");
  await requested.getByRole("button", { name: "Clear it" }).press("Enter");
  await expect(received).toContainText("What you received is still in this tab.");
  await expect(requested).toContainText("What you requested is lost unless saved.");
  await requested.getByRole("button", { name: "Clear anyway" }).press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("What you received is still in this tab.");
});

test("the bars leave the send, request and submit pages room at 400 % zoom, with 200 % text and on a phone on its side", async ({
  demo,
  leaks,
  canary,
  browserName,
}) => {
  test.slow(browserName === "webkit", "look waits two frames per control there");
  const label = makeLabel(leaks, canary, "Access code");
  const requester = await demo.open("recipient");
  const link = await ask(requester, "text", label);
  const submitter = await openSubmit(demo, link, "submitter");
  await expect(submitter.getByLabel(label)).toBeVisible();
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const [sender, swedish] = [await demo.open("sender"), await demo.open("swedish")];
  for (const [page, path, next] of [
    [sender, "/send#secret", "Continue"],
    [swedish, "/sv/skicka#secret", "Fortsätt"],
  ] as const) {
    await page.setViewportSize({ width: 320, height: 256 });
    await page.goto(path);
    await page.locator("textarea").fill(text);
    await page.getByRole("button", { name: next }).click();
    const name = page.locator("#recipient-name");
    await expect(name).toBeFocused();
    await expect(name, "the field Continue focuses").toBeInViewport({ ratio: 0.95 });
    await name.fill("Anna");
    await name.press("Enter");
    await expect(page.locator("[data-page-bar]")).toContainText(/0\s(of|av)\s1/);
  }

  for (const [name, page] of Object.entries({ sender, swedish, requester, submitter })) {
    for (const lang of name === "requester" || name === "submitter" ? ["en", "sv"] : [""]) {
      if (lang === "sv") {
        await choose(page, "Language", "Svenska");
      }
      for (const [width, height, size, sticks] of WINDOWS) {
        await page.setViewportSize({ width, height });
        const found = await look(page, size);
        const at = `${name} ${lang} at ${width}x${height}, ${size}`;
        expect.soft(found.hidden, `hidden, ${at}`).toEqual([]);
        expect.soft(found.sticks, `the bar sticks, ${at}`).toBe(sticks);
        expect.soft(found.overFooter, `over the footer, ${at}`).toBeLessThanOrEqual(0);
        expect.soft(found.free, `free height, ${at}`).toBeGreaterThan(0.5);
        expect.soft(found.sideways, `scrolls sideways, ${at}`).toBeLessThanOrEqual(0);
        // Only a sender's page has something on its way here.
        const waits = name === "sender" || name === "swedish";
        expect.soft(found.status, `the bar's text above the cards, ${at}`).toBe(waits && !sticks);
      }
    }
  }

  // Where the bar sticks, focus on its button leaves the page where it was.
  await sender.setViewportSize({ width: 360, height: 800 });
  await look(sender, "100%");
  const moved = await sender.evaluate(async () => {
    scrollTo(0, 200);
    document.querySelector<HTMLElement>("[data-page-bar] [aria-haspopup]")?.focus();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return scrollY - 200;
  });
  await expect(sender.getByRole("button", { name: /^Traces/ })).toBeFocused();
  expect(moved, "scrolled by focus on the bar").toBe(0);

  // With large text on a phone the menu scrolls to the link with focus and to the page's own, and the row about what is still on its way fits.
  for (const [page, how] of [
    [sender, "How it works"],
    [swedish, "Så fungerar det"],
  ] as const) {
    await page.setViewportSize({ width: 360, height: 800 });
    await look(page, "200%");
    const menu = page.locator("header nav").getByRole("link");
    await menu.nth(1).focus();
    await page.keyboard.press(tabKey(page));
    await expect(menu.nth(2)).toBeFocused();
    await expect(menu.nth(2), "the link with focus").toBeInViewport({ ratio: 0.9 });
    await menu.first().focus();
    await page.locator("footer").getByRole("link", { name: how, exact: true }).click();
    await expect(menu.nth(2)).toHaveAttribute("aria-current", "page");
    await expect(menu.nth(2), "the page's own link").toBeInViewport({ ratio: 0.9 });
    for (const [width, height, size] of [
      [320, 640, "200%"],
      [288, 385, "100%"],
      [576, 769, "200%"],
    ] as const) {
      await page.setViewportSize({ width, height });
      // Firefox finds nothing at a row that has just faded in, so this waits until a click would land.
      await pill(page).getByRole("link").click({ trial: true });
      const at = `${how} at ${width}x${height}, ${size}`;
      expect.soft((await look(page, size)).hidden, `hidden, ${at}`).toEqual([]);
      const cut = await pill(page).evaluate((el) => el.scrollWidth - el.clientWidth);
      expect.soft(cut, `cut off the row, ${at}`).toBeLessThanOrEqual(0);
    }
  }
});

test("one bar sums up two request links, names the one that needs the requester and goes to it", async ({
  demo,
  leaks,
  canary,
  browserName,
}) => {
  test.slow(browserName === "webkit", "look waits two frames per control there");
  const label = makeLabel(leaks, canary, "Signed form");
  const [first, second] = ["first", "second"].map((name) =>
    makeFile(leaks, canary.fork(name), 1000),
  ) as [CanaryFile, CanaryFile];
  const long = "The accounting office in Stockholm, third floor";
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "file", label);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Add link" }).click();
  await page.getByRole("radio", { name: "Safety number" }).check();
  const name = page.getByRole("textbox", { name: /^Name/ });
  await name.fill(long);
  await name.press("Enter");
  const submit = async (link: string, who: string, file: CanaryFile) => {
    const shown = page.getByRole("status", { name: `Request link for ${link}` });
    await expect(shown).toHaveText(/#/);
    const sender = await openSubmit(demo, (await shown.textContent()) ?? "", who);
    await chooseFor(sender, label, file);
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
  };
  const bar = page.locator("[data-page-bar]");
  const card = (name: string) => page.getByRole("listitem", { name, exact: true });

  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText("0 of 2 links done");
  await expect(name, "adding a link leaves focus").toBeFocused();
  const traces = await openTraces(page);
  await expect(traces.getByRole("heading", { level: 3 })).toHaveText(["Person 1", long]);
  await traces.getByRole("button", { name: "Close" }).click();

  await submit(long, "sender", second);
  await requesterNumber(page, long);
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(bar).toContainText("Compare the safety number");
  for (const [width, height, size, sticks] of WINDOWS) {
    await page.setViewportSize({ width, height });
    const found = await look(page, size);
    const at = `at ${width}x${height}, ${size}`;
    expect.soft(found.hidden, `hidden, ${at}`).toEqual([]);
    expect.soft(found.sticks, `the bar sticks, ${at}`).toBe(sticks);
    expect.soft(found.free, `free height, ${at}`).toBeGreaterThan(0.5);
    expect.soft(found.sideways, `scrolls sideways, ${at}`).toBeLessThanOrEqual(0);
    expect.soft(found.status, `the bar's text above the cards, ${at}`).toBe(!sticks);
  }
  const show = bar.getByRole("button", { name: `Show ${long}` });
  for (const width of [320, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await look(page, "100%");
    const named = await bar.getByText(long, { exact: true }).boundingBox();
    const button = await show.boundingBox();
    expect
      .soft((named?.x ?? 0) + (named?.width ?? 0), `the name ends before Show at ${width}`)
      .toBeLessThanOrEqual(button?.x ?? 0);
  }
  await show.click();
  await expect(card(long).getByText("Compare the safety number with the sender")).toBeFocused();
  const compare = page.getByRole("button", { name: `Compare number for ${long}` });
  await expect(compare).toBeInViewport();
  // A held reply: Show goes to what holds it.
  await compare.click();
  await page.getByRole("button", { name: `It differs for ${long}` }).click();
  await expect(bar).toContainText("The reply is held");
  await show.click();
  await expect.soft(card(long).getByText(NUMBER_DIFFERS)).toBeFocused();
  await fingerprint(card(long)).fill("!");
  await show.click();
  await expect.soft(result(card(long), NO_MATCH)).toBeFocused();
  await fingerprint(card(long)).fill("");
  await compare.click();
  await page.getByRole("button", { name: `It matches for ${long}` }).click();

  await expect(bar).toContainText("Save file");
  await expect(bar).toContainText("0 of 2 links done");
  await card(long).getByRole("link", { name: "Download" }).click();
  await expect(bar).toContainText("1 of 2 links done");
  await expect(bar.getByRole("button", { name: /^Show/ })).toHaveCount(0);
  await submit("Person 1", "sender-b", first);
  await bar.getByRole("button", { name: "Show Person 1" }).click();
  await expect(card("Person 1").getByRole("heading", { name: label })).toBeFocused();
  await expect(bar).not.toContainText("All links done");
  await card("Person 1").getByRole("link", { name: "Download" }).click();
  await expect(bar).toContainText("All links done");
});

test("Remove and Request another file ask first while a file isn't downloaded", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Signed form");
  const file = makeFile(leaks, canary, 1000);
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label);
  const sender = await openSubmit(demo, link, "sender");
  await chooseFor(sender, label, file);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const download = page.getByRole("link", { name: "Download", exact: true });
  await expect(download).toBeVisible({ timeout: 60_000 });
  await expect(submitted(sender)).toBeVisible();

  const question = page.getByText("What you requested is lost unless saved.");
  const anyway = page.getByRole("button", { name: "Clear anyway" });
  // A wrong fingerprint can be corrected, so the file it holds isn't lost yet.
  await fingerprint(page).fill("!");
  await expect(download).toHaveCount(0);
  // The logo's arc: neither the green dot nor the check while a reply is held (decision 0245).
  const icon = page.locator('link[rel="icon"][type="image/svg+xml"]');
  await expect(icon).toHaveAttribute("href", /M11\.25/);
  await page.getByRole("button", { name: "Remove Person 1" }).click();
  await expect(anyway).toBeVisible();
  await fingerprint(page).fill("");
  await expect(download).toBeVisible();
  await expect(anyway).toHaveCount(0);
  for (const name of ["Remove Person 1", "Request another file"]) {
    const button = page.getByRole("button", { name });
    // A press elsewhere takes the question back, and so does Tab.
    for (const leave of [
      () => page.getByRole("heading", { level: 1 }).click(),
      () => page.keyboard.press("Tab"),
    ]) {
      await button.click();
      await expect(question).toHaveCount(1);
      await expect(button).toHaveCount(0);
      await leave();
      await expect(question).toHaveCount(0);
      await expect(button).toBeVisible();
    }
    await button.focus();
    // The second is a held key's repeat, which must not answer the question.
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(question).toHaveCount(1);
    await expect(anyway).toHaveCount(1);
    await expect(download).toBeVisible();
  }

  await downloadItem(page, file);
  await expect(question).toHaveCount(0);
  await expect(anyway).toHaveCount(0);
  await page.getByRole("button", { name: "Request another file" }).click();
  await expect(page.getByRole("button", { name: "Add a file field" })).toBeEnabled();
  await expect(page.getByText(file.name)).toHaveCount(0);
});

test("Show takes the focus of what it hides, and the last link takes Notify me's answer with it", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Signed form");
  const page = await demo.open("recipient");
  await page.addInitScript(askingNotification);
  await ask(page, "file", label);
  await page.getByRole("button", { name: "Add link" }).click();
  const bar = page.locator("[data-page-bar]");
  const answer = bar.getByText("Notifications on");
  const submit = async (link: string, who: string) => {
    const shown = page.getByRole("status", { name: `Request link for ${link}` });
    await expect(shown).toHaveText(/#/);
    const sender = await openSubmit(demo, (await shown.textContent()) ?? "", who);
    await chooseFor(sender, label, makeFile(leaks, canary.fork(link), 1000));
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
  };

  await bar.getByRole("button", { name: "Notify me" }).focus();
  await submit("Person 1", "sender");
  await expect(bar.getByRole("button", { name: "Show Person 1" })).toBeFocused();
  await page.getByRole("link", { name: "Download" }).click();
  await expect(bar).toContainText("1 of 2 links done");
  await bar.getByRole("button", { name: "Notify me" }).press("Enter");
  await expect(answer).toBeFocused();
  await submit("Person 2", "sender-b");
  await expect(bar.getByRole("button", { name: "Show Person 2" })).toBeFocused();

  await page.getByRole("button", { name: "Remove Person 1" }).click();
  // Its file was never downloaded, so Remove asks first.
  await page.getByRole("button", { name: "Remove Person 2" }).click();
  await expect(page.getByText("What you requested is lost unless saved.")).toBeVisible();
  await page.getByRole("button", { name: "Clear anyway" }).click();
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(bar).toContainText("Waiting for the sender");
  await expect(answer).toHaveCount(0);
});

test("a one-person answer over the cap waits for Receive or Decline", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Disk image");
  const page = await demo.open("recipient");
  await page.context().addInitScript(fakeSavePicker);
  const link = await ask(page, "file", label);
  await page.evaluate(() => Object.assign(globalThis, { saved: [] }));

  // A sparse file one byte over what the page takes unasked (decision 0121 point 1). The sender
  // sends nothing but its size until the page answers.
  const dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  try {
    const big = join(dir, "big.bin");
    await writeFile(big, "");
    await truncate(big, maxGroupBundleBytes([{ kind: "file", label }]) + 1);
    const sender = await openSubmit(demo, link, "sender");
    await sender.getByLabel(label).setInputFiles(big);
    await sender.getByRole("button", { name: "Submit", exact: true }).click();

    await expect(page.getByRole("heading", { name: label })).toBeVisible();
    await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeEnabled();
    await expect(
      page.getByRole("status").getByText("A reply from Sender is waiting.", { exact: true }),
    ).toHaveCount(1);
    const decline = page.getByRole("button", { name: "Decline", exact: true });
    await expect(decline).toBeEnabled();
    expect(await page.evaluate(() => (globalThis as { saved?: string[] }).saved)).toEqual([]);

    await decline.click();
    await expect(page.getByRole("heading", { name: /^You declined/ })).toBeVisible();
    await expect(sender.getByText(/declined it/)).toBeVisible();
    expect(await page.evaluate(() => (globalThis as { saved?: string[] }).saved)).toEqual([]);

    // The link waits for no one until the requester says so (decision 0247).
    const wait = page.getByRole("button", { name: "Wait for a new sender" });
    await wait.click();
    await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeEnabled();
    await decline.click();
    await expect(wait).toBeVisible();
    await sender.close();
    await wait.click();
    await expect(
      page.getByRole("status").getByText("Waiting for the sender", { exact: true }),
    ).toHaveCount(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a request link's own page shows a one-text form under its label", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = `${base32Token(canary.fork("text"), 40)} åäö`;
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "API key");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label);

  const sender = await openSubmit(demo, link, "sender");
  await expect(
    sender.getByRole("heading", { level: 1, name: "Submit to a request" }),
  ).toBeVisible();
  await expect(sender.getByText(/^Someone asked you for this with a request link\./)).toBeVisible();
  // The form's arrival moves the footer, which would move the menu under the click.
  await expect(sender.getByLabel(label)).toBeVisible();
  await choose(sender, "Language", "Svenska");
  await expect(
    sender.getByRole("heading", { level: 1, name: "Skicka in till en förfrågan" }),
  ).toBeVisible();
  await choose(sender, "Språk", "English");
  // The language switch doesn't navigate away: the request link stays in the address.
  expect(new URL(sender.url()).hash).toBe(new URL(link).hash);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  await sender.getByLabel(label).fill(text);
  await submit.click();
  const shown = await submittedFingerprint(sender);

  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  await fingerprint(page).fill(shown);
  await expect(result(page, MATCH)).toBeVisible();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(sender)).toBeVisible();
});

test("a Safety-number link holds the file until the numbers match, then takes it unasked", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");

  const sender = await openSubmit(demo, link, "sender");
  await chooseFor(sender, label, file);
  // Before Submit the requester is asked already, and the fingerprint may be pasted first (0121).
  const before = sender.getByRole("region", { name: "Submit to a request" });
  const numberBefore = before.getByText(NUMBER);
  await expect(numberBefore).toBeVisible();
  const first = (await numberBefore.textContent()) ?? "";
  const fingerprintLine = before.getByText("Your key fingerprint:");
  await expect(fingerprintLine).toHaveText(/Your key fingerprint: [A-Za-z0-9_-]{22}/);
  const firstFingerprint = /: ([A-Za-z0-9_-]{22})/.exec(
    (await fingerprintLine.textContent()) ?? "",
  )?.[1];
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const shown = await submittedFingerprint(sender);
  expect(shown, "the fingerprint on the card is the one shown before Submit").toBe(
    firstFingerprint,
  );
  const row = submission(sender);
  await expect(row.getByText("Safety number:")).toBeVisible();
  await expect(row.getByText("They should see the same number on their screen.")).toBeVisible();
  const theirs = (await row.getByText(NUMBER).textContent()) ?? "";
  expect(theirs, "the number on the card is the one shown before Submit").toBe(first);

  // The requester's dialog shows the same number, and the file stays held while it asks.
  const dialog = checkDialog(page, "Person 1");
  expect(await requesterNumber(page, "Person 1")).toBe(theirs);
  const receive = page.getByRole("button", { name: "Receive", exact: true });
  await expect(receive).toBeDisabled();
  const taken = page.getByText("We checked it: this is exactly what was sent");
  await expect(taken).toHaveCount(0);

  // It differs: held, the card says so and offers the number again.
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await expect(dialog).toBeHidden();
  await expect(numberLine(page, 0)).toContainText(NUMBER_DIFFERS);
  await expect(numberLine(page, 0)).toBeFocused();
  await expect(numberLine(page, 0)).toHaveAccessibleDescription(MISMATCHED);
  const warning = page.getByText(MISMATCHED, { exact: true });
  await expect(warning).toBeVisible();
  await expect(receive).toBeDisabled();
  const compare = page.getByRole("button", { name: "Compare number for Person 1" });

  // Not now, and Escape, put it off: still held, and Compare number asks again.
  await compare.click();
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toBeHidden();
  await expect(numberLine(page, 0)).toHaveText(NUMBER_UNANSWERED);
  await expect(warning).toBeVisible();
  await expect(receive).toBeDisabled();
  await compare.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(receive).toBeDisabled();
  await compare.click();

  // Nothing was taken while the number was unanswered, even under the cap (decision 0121).
  await expect(taken).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);

  // It matches takes the file without a click; a wrong pasted fingerprint holds its Download.
  expect(await requesterNumber(page, "Person 1")).toBe(theirs);
  await expect(submitted(sender)).toHaveCount(0);
  const more = row.getByRole("link", { name: "More about how it works" });
  await more.focus();
  await dialog.getByRole("button", { name: "It matches for Person 1" }).click();
  await expect(dialog).toBeHidden();
  await expect(numberLine(page, 0)).toHaveText(NUMBER_MATCHED);
  await expect(warning).toHaveCount(0);
  await expect(numberLine(page, 0)).toBeFocused();
  await expect(compare).toHaveCount(0);
  await expect(taken).toBeVisible({ timeout: 60_000 });
  await expect(receive).toHaveCount(0);
  const save = page.getByRole("link", { name: "Download", exact: true });
  const unsaved = page.getByRole("status").filter({ hasText: "One file isn't saved yet." });
  await expect(save).toBeVisible();
  await expect(unsaved).toBeVisible();
  await fingerprint(page).fill(wrong(shown));
  await expect(save).toHaveCount(0);
  await expect(unsaved).toHaveCount(0);
  await fingerprint(page).fill("");
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(row.getByText("Delivered straight to their device", { exact: true })).toBeVisible();
  await expect(row.getByText("It didn't go through our relay.")).toBeVisible();
  await expect(more).toBeFocused();
  await expect(page.getByText("It came straight from the sender's device")).toBeVisible();
  await expect(page.getByText("It didn't go through our relay.")).toBeVisible();
});

test("a number that differs holds the file though the pasted fingerprint matches, until one matches", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");
  const sender = await openSubmit(demo, link, "sender");
  const dialog = checkDialog(page, "Person 1");
  await requesterNumber(page, "Person 1");
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await expect(numberLine(page, 0)).toContainText(NUMBER_DIFFERS);
  await fingerprint(page).fill(await unsentFingerprint(sender));
  await expect(result(page, MATCH)).toBeVisible();
  await expect(numberLine(page, 0)).toHaveText(`${NUMBER_DIFFERS_MATCH}.`);

  await chooseFor(sender, label, file);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const receive = page.getByRole("button", { name: "Receive", exact: true });
  await expect(receive).toBeDisabled();
  await expect(page.getByRole("button", { name: "Decline" })).toBeEnabled();
  await expect(numberLine(page, 0)).toHaveText(`${NUMBER_DIFFERS_MATCH}, or Decline.`);

  // Asking again isn't an answer: held while the dialog is open, and after Not now.
  await page.getByRole("button", { name: "Compare number for Person 1" }).click();
  await expect(dialog).toBeVisible();
  await expect(receive).toBeDisabled();
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(numberLine(page, 0)).toHaveText(NUMBER_UNANSWERED);
  await expect(receive).toBeDisabled();

  await page.getByRole("button", { name: "Compare number for Person 1" }).click();
  await dialog.getByRole("button", { name: "It matches for Person 1" }).click();
  await downloadItem(page, file);
});

test("a number that differs while the file arrives holds it once it is in", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");
  const sender = await openSubmit(demo, link, "sender", (p) => p.addInitScript(breakableSender));
  const dialog = checkDialog(page, "Person 1");
  await requesterNumber(page, "Person 1");
  await dialog.getByRole("button", { name: "Not now" }).click();
  await fingerprint(page).fill(await unsentFingerprint(sender));
  await expect(result(page, MATCH)).toBeVisible();

  // The match takes the file without the number, and the sender keeps the rest of it back.
  await sender.evaluate(() => Object.assign(globalThis, { holdAt: 2 }));
  await chooseFor(sender, label, file);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Download progress" })).toBeVisible();
  await page.getByRole("button", { name: "Compare number for Person 1" }).click();
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await expect(numberLine(page, 0)).toContainText(NUMBER_DIFFERS_ARRIVING);

  await sender.evaluate(() => (globalThis as { release?: () => void }).release?.());
  await expect(numberLine(page, 0)).toContainText(NUMBER_DIFFERS_ARRIVED);
  await expect(numberLine(page, 0)).not.toContainText(SAVED_FROM_IT);
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);
  await expect(page.getByText("We checked it: this is exactly what was sent")).toHaveCount(0);
  // Nothing of it can be saved any more, so Remove acts at the first press.
  await page.getByRole("button", { name: "Remove Person 1" }).click();
  await expect(numberLine(page, 0)).toHaveCount(0);
});

test("a number that differs after Receive holds the save dialog until one matches", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Disk image");
  const page = await demo.open("recipient");
  await page.context().addInitScript(fakeSavePicker);
  const link = await ask(page, "file", label, "number");
  await page.evaluate(() => Object.assign(globalThis, { saved: [] }));
  const saved = () => page.evaluate(() => (globalThis as { saved?: string[] }).saved);
  const dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  try {
    // One byte over what the page takes unasked, so Receive takes it and a save dialog opens.
    const big = join(dir, "big.bin");
    await writeFile(big, "");
    await truncate(big, maxGroupBundleBytes([{ kind: "file", label }]) + 1);
    const sender = await openSubmit(demo, link, "sender", (p) => p.addInitScript(breakableSender));
    const dialog = checkDialog(page, "Person 1");
    await requesterNumber(page, "Person 1");
    await dialog.getByRole("button", { name: "Not now" }).click();
    await fingerprint(page).fill(await unsentFingerprint(sender));
    await sender.getByLabel(label).setInputFiles(big);
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    const receive = page.getByRole("button", { name: "Receive", exact: true });
    await expect(receive).toBeEnabled();

    // The list of what was sent, which opens the dialog, comes after the answer.
    await sender.evaluate(() => Object.assign(globalThis, { held: true }));
    await receive.click();
    await page.getByRole("button", { name: "Compare number for Person 1" }).click();
    await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
    await sender.evaluate(() => (globalThis as { release?: () => void }).release?.());
    const save = page.getByRole("button", { name: /^Save/ });
    await expect(save).toBeDisabled();
    await expect(numberLine(page, 0)).toHaveText(`${NUMBER_DIFFERS_MATCH}.`);
    expect(await saved()).toEqual([]);

    await page.getByRole("button", { name: "Compare number for Person 1" }).click();
    await dialog.getByRole("button", { name: "It matches for Person 1" }).click();
    await save.click();
    await expect.poll(saved).toContain("pick");
    await expect(
      page.getByText("We checked it: this is exactly the file that was sent."),
    ).toBeVisible({ timeout: 60_000 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a received text is hidden again while a pasted fingerprint is wrong", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "API key");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label, "number");

  const sender = await openSubmit(demo, link, "sender");
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const shown = await submittedFingerprint(sender);
  await requesterNumber(page, "Person 1");
  await checkDialog(page, "Person 1")
    .getByRole("button", { name: "It matches for Person 1" })
    .click();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);

  await fingerprint(page).fill(wrong(shown));
  await expect(secret).toHaveCount(0);
  await expect(page.getByText(text)).toHaveCount(0);
  await fingerprint(page).fill("");
  await expect(secret).toBeVisible();
});

test("a sender whose number the requester answered stays pinned until it waits for a new one", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");

  const a = await openSubmit(demo, link, "sender");
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  await submittedFingerprint(a);
  const dialog = checkDialog(page, "Person 1");
  await requesterNumber(page, "Person 1");
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await expect(dialog).toBeHidden();
  await a.close();

  // B, with another key, is turned away without a new dialog.
  const b = await openSubmit(demo, link, "sender-b");
  await expect(
    page.getByRole("heading", { name: "Another sender connected to this request" }),
  ).toBeVisible();
  await expect(dialog).toBeHidden();

  // Waiting for a new sender frees the pin, and B asks anew. The warning stays all along.
  const warning = page.getByText(MISMATCHED, { exact: true });
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Wait for a new sender" }).click();
  await expect(warning).toBeVisible();
  await chooseFor(b, label, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  await requesterNumber(page, "Person 1");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading")).toHaveAccessibleDescription(MISMATCHED_BEFORE);
  await expect(warning).toBeVisible();
});

test("after a number that differs and Decline, one press lets the right sender in", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");
  const dialog = checkDialog(page, "Person 1");
  const warning = page.getByText(MISMATCHED, { exact: true });

  const a = await openSubmit(demo, link, "sender");
  await requesterNumber(page, "Person 1");
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await expect(numberLine(page, 0)).toHaveText(
    `${NUMBER_DIFFERS} Press Compare number to check again.`,
  );
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(numberLine(page, 0)).toHaveText(
    `${NUMBER_DIFFERS} Press Compare number to check again, or Decline.`,
  );
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByRole("heading", { name: "You declined" })).toBeVisible();
  await expect(page.getByText(DECLINED_BODY)).toBeVisible();
  await expect(numberLine(page, 0)).toBeEmpty();
  await expect(page.getByText(/tab open|close this tab/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show it again" })).toHaveCount(0);
  await expect(warning).toBeVisible();

  // The sender that was declined can come back too, and is asked about anew, never let through.
  const wait = page.getByRole("button", { name: "Wait for a new sender" });
  await wait.click();
  await requesterNumber(page, "Person 1");
  await expect(dialog.getByRole("heading")).toHaveAccessibleDescription(MISMATCHED_BEFORE);
  await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(wait).toBeVisible();
  await a.close();

  // The right sender waits until the requester lets a new one in, and is compared anew.
  const b = await openSubmit(demo, link, "sender-b");
  await expect(b.getByText("Waiting for the requester's page…")).toBeVisible();
  await wait.click();
  await requesterNumber(page, "Person 1");
  await expect(warning).toBeVisible();
  await chooseFor(b, label, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  await dialog.getByRole("button", { name: "It matches for Person 1" }).click();
  await expect(warning).toHaveCount(0);
  await downloadItem(page, file);
});

test("a declined sender who stays keeps the right one out, until a new link lets them in", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");
  // The other sentence is about a link without the safety number.
  await expect(page.getByText(/paste it here to check/)).not.toContainText("32 MiB");

  const a = await openSubmit(demo, link, "sender");
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  const b = await openSubmit(demo, link, "sender-b");
  await expect(b.getByText("Waiting for the requester's page…")).toBeVisible();
  const dialog = checkDialog(page, "Person 1");
  const wait = page.getByRole("button", { name: "Wait for a new sender" });
  for (const _press of [1, 2]) {
    await requesterNumber(page, "Person 1");
    await dialog.getByRole("button", { name: "It differs for Person 1" }).click();
    await page.getByRole("button", { name: "Decline" }).click();
    await expect(page.getByText(DECLINED_BODY)).toBeVisible();
    // The declined sender still holds the link, so the press brings the same one back.
    await wait.click();
  }
  await requesterNumber(page, "Person 1");
  await dialog.getByRole("button", { name: "Not now" }).click();

  await page.getByRole("button", { name: "Remove Person 1" }).click();
  await page.getByRole("button", { name: "Add link" }).click();
  const shown = page.getByRole("status", { name: "Request link for" });
  await expect(shown).toHaveText(/\/s\//);
  const fresh = (await shown.textContent()) ?? "";
  expect(fresh).not.toBe(link);
  const c = await openSubmit(demo, fresh, "sender-c");
  await requesterNumber(page, "Person 2");
  await checkDialog(page, "Person 2")
    .getByRole("button", { name: "It matches for Person 2" })
    .click();
  await chooseFor(c, label, file);
  await c.getByRole("button", { name: "Submit", exact: true }).click();
  await downloadItem(page, file);
});

test("a card whose sender left after a number that differs names no button that isn't there", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Bank statement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label, "number");
  const a = await openSubmit(demo, link, "sender");
  await requesterNumber(page, "Person 1");
  await checkDialog(page, "Person 1")
    .getByRole("button", { name: "It differs for Person 1" })
    .click();
  await a.close();
  await expect(numberLine(page, 0)).toContainText("If someone else connects, you choose here");
  await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();

  await openSubmit(demo, link, "sender-b");
  await expect(
    page.getByRole("heading", { name: "Another sender connected to this request" }),
  ).toBeVisible();
  await expect(numberLine(page, 0)).toBeEmpty();
  await expect(
    page.getByText("To let someone else in, press Wait for a new sender."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Wait for a new sender" }).click();
  await requesterNumber(page, "Person 1");
});

test("Remove drops a waiting request link, and the other one still receives", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "API key");
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "text", label);
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add link" });
  await add.click();
  await add.click();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const shown = (name: string) => page.getByRole("status", { name: `Request link for ${name}` });
  await expect(shown("Person 1")).toHaveText(/\/s\//);
  await expect(shown("Person 2")).toHaveText(/\/s\//);
  const link = (await shown("Person 2").textContent()) ?? "";
  // As beside Send during a send, the header's Request shows a live dot while a link waits.
  const liveDot = page
    .locator("header nav")
    .getByRole("link", { name: "Request", exact: true })
    .locator(".animate-ping");
  await expect(liveDot).toHaveCount(1);

  // As on the send page: no confirm, and focus moves to the neighbour's Remove.
  await page.getByRole("button", { name: "Remove Person 1" }).click();
  await expect(shown("Person 1")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Person 2" })).toBeFocused();

  const sender = await openSubmit(demo, link, "sender");
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(sender)).toBeVisible();
  await expect(liveDot).toHaveCount(0);

  // A done card has Remove too; with no card left, focus goes back to step 2's name.
  await page.getByRole("button", { name: "Remove Person 2" }).click();
  await expect(page.getByRole("heading", { name: "Your request links" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: /^Name/ })).toBeFocused();
});

test("the request page says when it can't reach the server, before the link is copied and while it waits", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "API key");
  const page = await demo.open("recipient");
  const setDown = await serverSwitch(page, true);
  const alert = page.getByRole("alert");
  const expectLost = async () => {
    await expect(alert).toHaveAttribute("data-banner", "lost-server");
    await expect(alert).toHaveText(
      "Lost the connection to the server. Trying to reconnect… Anything already on its way can finish. Nobody new can connect until it's back, so keep this page open.",
    );
  };
  const expectBack = async () => {
    // A retry waits up to 30 s (retryDelay).
    await page.clock.fastForward(30_000);
    await expect(alert).toHaveCount(0);
  };
  await page.clock.install();
  // Narrow, so the bar is tall enough to cover a step's heading.
  await page.setViewportSize({ width: 360, height: 800 });
  const step3 = page.getByRole("heading", { name: "Your request links" });

  await ask(page, "text", label, "group");
  await expectStepAtTop(step3);
  await setDown(true);
  // The page waits LOST_AFTER_MS (10 s) before it says so.
  await page.clock.fastForward(10_000);
  await expectLost();
  const top = (await step3.boundingBox())?.y ?? 0;
  const bar = await alert.boundingBox();
  expect(top, "the bar came over step 3").toBeGreaterThanOrEqual(
    (bar?.y ?? 0) + (bar?.height ?? 0),
  );
  await expect(page.getByRole("button", { name: "Copy link for Group 1" })).toBeEnabled();
  await setDown(false);
  await expectBack();

  await setDown(true);
  // Then only the one-person link can bring the bar.
  await page.getByRole("button", { name: "Remove Group 1" }).click();
  await page.getByRole("radio", { name: "One person" }).check();
  await page.getByRole("button", { name: "Add link" }).click();
  const shown = page.getByRole("status", { name: "Request link for Person 1" });
  await expect(shown).toHaveText(/\/s\//);
  const link = (await shown.textContent()) ?? "";
  // Shown once the page began its attempt, which starts the 10 s.
  await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();
  await page.clock.fastForward(10_000);
  await expectLost();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  await expectStepAtTop(step3);
  // The bar sticks where it fits and covers nothing that has focus; at 400 % zoom it scrolls away.
  for (const [width, height, sticks] of [
    [360, 800, true],
    [320, 256, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    const covered = await page.evaluate(async () => {
      const bar = document.querySelector('[data-banner="lost-server"]');
      const stops = document.querySelectorAll<HTMLElement>(
        "main :is(a, button, input):not(:disabled)",
      );
      const under: string[] = [];
      for (const stop of [...stops].reverse()) {
        stop.focus();
        const hidden = () => {
          const box = stop.getBoundingClientRect();
          const over = bar?.getBoundingClientRect();
          const away = box.bottom <= 0 || box.top >= innerHeight;
          return !over || away || (box.top >= over.top - 1 && box.bottom <= over.bottom + 1);
        };
        // WebKit scrolls to what gets focus a moment later.
        for (let wait = 0; wait < 10 && document.activeElement === stop && hidden(); wait++) {
          await new Promise(requestAnimationFrame);
        }
        if (document.activeElement === stop && hidden()) {
          under.push(stop.outerHTML.slice(0, 200));
        }
      }
      return under;
    });
    expect(covered, `under the bar at ${width}x${height}`).toEqual([]);
    await page.getByRole("button", { name: "Copy link for Person 1" }).focus();
    await (sticks ? expect(alert).toBeInViewport() : expect(alert).not.toBeInViewport());
    // There the bottom bar says it in place of its second line.
    const bar = page.locator("[data-page-bar]");
    await expect(bar.getByText("Couldn't reach the server")).toBeVisible({ visible: !sticks });
    await expect(bar.getByText("Keep the tab open")).toBeVisible({ visible: sticks });
  }
  await setDown(false);
  await expectBack();

  // The link made while the server was gone works.
  const sender = await openSubmit(demo, link, "sender");
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(sender)).toBeVisible();
});

test("Add link is off while the server's most links wait, and on again after Remove", async ({
  demo,
  leaks,
  canary,
}) => {
  const max = LIMITS.parkedPerAddress;
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "text", makeLabel(leaks, canary, "API key"));
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add link" });
  for (let n = 1; n <= max; n++) {
    await add.click();
    await expect(page.getByRole("status", { name: `Request link for Person ${n}` })).toBeVisible();
  }
  await expect(add).toBeDisabled();
  await expect(add).toHaveAccessibleDescription(
    new RegExp(`^You can have up to ${max} links waiting at a time\\.`),
  );
  // The name turned off under focus, so focus moved on to step 2's Continue.
  await expect(page.getByRole("button", { name: "Continue" }).nth(1)).toBeFocused();
  await expect(page.getByRole("textbox", { name: /^Name/ })).toBeDisabled();
  await expect(page.getByRole("radio", { name: "A group" })).toBeDisabled();

  await page.getByRole("button", { name: "Remove Person 1" }).click();
  await expect(add).toBeEnabled();
  await expect(page.getByRole("textbox", { name: /^Name/ })).toBeEnabled();
});

test("two links of each kind on one form wait and receive apart", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const label = makeLabel(leaks, canary, "API key");
  const texts = ["A", "B", "C", "D"].map((who) => {
    const text = base32Token(canary.fork(`text ${who}`), 40);
    leaks.watchContent(`text ${who}`, text);
    return text;
  });
  const page = await demo.open("recipient");
  // A group card's 5 s retries before a page pairs run on faked clocks.
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add link" });
  await add.click();
  await add.click();
  await page.getByRole("radio", { name: "A group" }).check();
  await add.click();
  await add.click();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const names = ["Person 1", "Person 2", "Group 1", "Group 2"];
  const card = (name: string) => page.getByRole("listitem", { name, exact: true });
  const links: string[] = [];
  for (const name of names) {
    const shown = page.getByRole("status", { name: `Request link for ${name}` });
    await expect(shown).toHaveText(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
    links.push((await shown.textContent()) ?? "");
  }
  // Each link is its own request: its own link ID and key, and its own waiting join.
  expect(new Set(links).size).toBe(4);
  const ids = links.map((link) => new URL(link).pathname.split("/").at(-1));
  expect(new Set(links.map((link) => new URL(link).hash)).size).toBe(4);
  await expect
    .poll(async () =>
      [
        ...new Set(
          (await pageFrames(observed, "frame-sent")).flatMap((m) =>
            m.t === "join" && m.wait ? [String(m.link)] : [],
          ),
        ),
      ].sort(),
    )
    .toEqual([...ids].sort());

  // A submits to Person 1 only: Person 2's card has no sender to compare with.
  const one = card("Person 1");
  const two = card("Person 2");
  const a = await openSubmit(demo, links[0] ?? "", "sender", (p) => p.clock.install());
  await a.getByLabel(label).fill(texts[0] ?? "");
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  const printA = await submittedFingerprint(a);
  await expect(one.getByRole("heading", { name: label })).toBeVisible();
  await fingerprint(one).fill(printA);
  await expect(result(one, MATCH)).toBeVisible();
  await fingerprint(two).fill(printA);
  await expect(result(two, NO_SENDER)).toBeVisible();

  // B submits to Person 2, whose card compares with B's key, not A's.
  const b = await openSubmit(demo, links[1] ?? "", "sender-b", (p) => p.clock.install());
  await b.getByLabel(label).fill(texts[1] ?? "");
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  const printB = await submittedFingerprint(b);
  await expect(two.getByRole("heading", { name: label })).toBeVisible();
  await expect(result(two, NO_MATCH)).toBeVisible();
  await fingerprint(two).fill(printB);
  await expect(result(two, MATCH)).toBeVisible();
  for (const [i, { own, sender }] of [
    { own: one, sender: a },
    { own: two, sender: b },
  ].entries()) {
    const secret = own.getByRole("region", { name: "The secret", exact: true });
    await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(texts[i]);
    await expect(submitted(sender)).toBeVisible();
  }

  // C and D submit to one group link each: each card lists only its own.
  for (const [i, name] of ["Group 1", "Group 2"].entries()) {
    const own = card(name);
    const sender = await openSubmit(demo, links[i + 2] ?? "", `sender-${"cd"[i]}`, (p) =>
      p.clock.install(),
    );
    await expect(sender.getByLabel(label)).toBeVisible();
    await sender.getByLabel(label).fill(texts[i + 2] ?? "");
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    const listed = own.getByRole("list", { name: "Submissions" }).getByRole("listitem");
    await waitOut([page, sender], listed.first());
    await expect(listed).toHaveCount(1);
    await expect(listed.getByRole("definition")).toHaveText(texts[i + 2] ?? "");
    await expect(own.getByText("1 of up to 100 submissions")).toBeVisible();
    await expect(submitted(sender)).toBeVisible();
  }

  // Once both groups stop collecting, every link is done and the page offers a new request.
  const again = page.getByRole("button", { name: "Request another file" });
  for (const name of ["Group 1", "Group 2"]) {
    await expect(again).toHaveCount(0);
    const own = card(name);
    await own.getByRole("button", { name: "Stop collecting" }).click();
    await own
      .getByRole("group", { name: /^Stop collecting\?/ })
      .getByRole("button", { name: "Stop collecting" })
      .click();
  }
  await expect(again).toBeVisible();
  // A new request starts from an empty form that can be changed again.
  await again.click();
  await expect(page.getByLabel("Label", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a file field" })).toBeEnabled();
});

test("two Safety-number links ask one at a time, and a Link link asks nothing", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "API key");
  const texts = ["A", "B", "C"].map((who) => {
    const text = base32Token(canary.fork(`text ${who}`), 40);
    leaks.watchContent(`text ${who}`, text);
    return text;
  });
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "text", label);
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add link" });
  const numbered = page.getByRole("radio", { name: "Safety number" });
  await numbered.check();
  await add.click();
  // The toggle keeps its value between adds, and each card keeps its own kind.
  await expect(numbered).toBeChecked();
  // A name in use adds nothing, and typing clears the error.
  const name = page.getByRole("textbox", { name: /^Name/ });
  const taken = page.getByText("That name is already on the list.");
  await name.fill("Person 1");
  await add.click();
  await expect(taken).toBeVisible();
  await expect(name).toBeFocused();
  await name.fill("");
  await expect(taken).toHaveCount(0);
  await add.click();
  await page.getByRole("radio", { name: "Link", exact: true }).check();
  await add.click();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const names = ["Person 1", "Person 2", "Person 3"];
  const card = (name: string) => page.getByRole("listitem", { name, exact: true });
  const links: string[] = [];
  for (const name of names) {
    const shown = page.getByRole("status", { name: `Request link for ${name}` });
    await expect(shown).toHaveText(/\/s\//);
    links.push((await shown.textContent()) ?? "");
  }

  // A and B submit to the two Safety-number links; the dialog stays on A's until it is answered.
  const senders: Page[] = [];
  const numbers: string[] = [];
  for (const [i, who] of ["sender", "sender-b"].entries()) {
    const sender = await openSubmit(demo, links[i] ?? "", who);
    await sender.getByLabel(label).fill(texts[i] ?? "");
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    const number = submission(sender).getByText(NUMBER);
    await expect(number).toBeVisible();
    senders.push(sender);
    numbers.push((await number.textContent()) ?? "");
  }
  expect(await requesterNumber(page, "Person 1")).toBe(numbers[0]);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(checkDialog(page, "Person 2")).toHaveCount(0);
  await page.getByRole("button", { name: "It matches for Person 1" }).click();
  expect(await requesterNumber(page, "Person 2")).toBe(numbers[1]);
  await page.getByRole("button", { name: "It matches for Person 2" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const [i, sender] of senders.entries()) {
    const own = card(names[i] ?? "");
    const secret = own.getByRole("region", { name: "The secret", exact: true });
    await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(texts[i]);
    await expect(submitted(sender)).toBeVisible();
  }

  // C submits to the Link link: no number on either side, and nothing held.
  const c = await openSubmit(demo, links[2] ?? "", "sender-c");
  await c.getByLabel(label).fill(texts[2] ?? "");
  await c.getByRole("button", { name: "Submit", exact: true }).click();
  await submittedFingerprint(c);
  await expect(submission(c).getByText("Safety number:")).toHaveCount(0);
  const own = card("Person 3");
  await expect(own.getByRole("heading", { name: label })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(numberLine(page, 2)).toHaveCount(0);
  const secret = own.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(texts[2]);
});

test("a sender connecting to one request link leaves focus where the requester put it", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "API key");
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "text", label);
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add link" });
  await add.click();
  await add.click();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const shown = page.getByRole("status", { name: "Request link for Person 2" });
  await expect(shown).toHaveText(/\/s\//);
  const name = page.getByRole("textbox", { name: /^Name/ });
  await name.focus();
  // The card's status line is there, empty, before the reply: screen readers announce only a
  // change to a line they already know.
  const own = page.getByRole("listitem", { name: "Person 2", exact: true });
  const line = own.locator("p.sr-only[role=status]");
  await expect(line).toHaveText("");
  await line.evaluate((el) => {
    const said: (string | null)[] = [];
    Object.assign(globalThis, { said });
    new MutationObserver(() => said.push(el.textContent)).observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

  const sender = await openSubmit(demo, (await shown.textContent()) ?? "", "sender");
  await sender.getByLabel(label).fill("x");
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(own.getByRole("heading", { name: label })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (globalThis as { said?: string[] }).said))
    .toEqual(["Receiving the reply from Sender…", "The reply from Sender has arrived."]);
  await expect(name).toBeFocused();
});

test("a request link's own page keeps what was typed when the connection drops before Submit", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Recovery code");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label);

  const sender = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(breakableSender),
  );
  const field = sender.getByLabel(label);
  await field.fill(text);
  // The channel drops under the filled form. The requester's page waits again without a click, and
  // the same form comes back (decision 0131).
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect
    .poll(
      async () =>
        (await pageFrames(observed, "frame-received")).filter((m) => m.t === "joined").length,
    )
    .toBe(2);
  await expect(field).toHaveValue(text);
  await expect(field).toBeEnabled();
  await sender.getByRole("button", { name: "Submit", exact: true }).click();

  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(sender)).toBeVisible();
});

test("a submit page asks before a typed text is lost, until it is delivered", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 1_001 }));
  const codeLabel = makeLabel(leaks, canary, "Door code");
  const fileLabel = makeLabel(leaks, canary, "Floor plan");
  const dayLabel = makeLabel(leaks, canary, "Day free");
  const days = ["Monday", "Friday"].map((words) => makeLabel(leaks, canary, words));
  const page = await demo.open("recipient");
  await askFor(page, [
    ["text", codeLabel],
    ["file", fileLabel],
  ]);
  await addChoice(page, dayLabel, days, { index: 2 });
  const link = await createLink(page);

  const sender = await openSubmit(demo, link, "sender");
  const field = sender.getByLabel(codeLabel);
  await expect(field).toBeVisible();
  await chooseFor(sender, fileLabel, file);
  await sender.getByRole("radio", { name: days[1] ?? "" }).check();
  await sender.locator("#submit-from").fill(makeName(leaks, canary, "Erik"));
  expect(await closing(sender), "no text is typed").toBe(false);

  await field.fill(text);
  await choose(sender, "Language", "Svenska");
  const dialogs: string[] = [];
  sender.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await sender.evaluate(() => setTimeout(() => location.reload()));
  await expect.poll(() => dialogs).toEqual(["beforeunload"]);
  await choose(sender, "Språk", "English");
  await expect(field).toHaveValue(text);
  await field.fill("");
  await expect.poll(() => closing(sender), "the text is gone").toBe(false);

  await field.fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(submitted(sender)).toBeVisible();
  await expect.poll(() => closing(sender), "the text is delivered").toBe(false);
  expect(dialogs).toEqual(["beforeunload"]);
});

test("a request whose connection keeps dropping stops on both sides, until Try again and a reload", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Gate code");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label, "number");
  const sender = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(breakableSender),
  );
  await sender.getByLabel(label).fill(text);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeEnabled();
  // The dialog shows while the channel is open, with a new number on each connection.
  const dialog = checkDialog(page, "Person 1");
  const seen = new Set<string>();
  for (let drop = 0; drop < 5; drop++) {
    await expect
      .poll(
        async () => {
          const number = await requesterNumber(page, "Person 1");
          return seen.has(number) ? "" : number;
        },
        { timeout: 30_000 },
      )
      .not.toBe("");
    seen.add(await requesterNumber(page, "Person 1"));
    await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  }
  await expect(
    page.getByRole("heading", { name: "The connection to the sender was lost" }),
  ).toBeVisible();
  await expect(page.getByText(CUT_OFF, { exact: true })).toBeVisible();
  await expect(sender.getByText("ended 5 times")).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(sender.getByText("Your key fingerprint:")).toHaveCount(0);
  sender.on("dialog", (dialog) => void dialog.accept());
  await sender.reload();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toBeVisible();
});

test("a connection that drops once the offer arrived still asks the requester to try again", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Alarm code");
  const page = await demo.open("recipient");
  // The unanswered number holds the offer open (decision 0120).
  const link = await ask(page, "text", label, "number");

  const sender = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(breakableSender),
  );
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeAttached();
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect(
    page.getByRole("heading", { name: "The connection to the sender was lost" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a submit page whose form changed after Submit stops sending and asks before closing only while its text is there", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Vault code");
  const page = await demo.open("recipient");
  // The unanswered number holds the offer open, so the submission is not delivered (decision 0120).
  const link = await ask(page, "text", label, "number");

  const sender = await openSubmit(demo, link, "sender", async (p) => {
    await p.context().addInitScript(breakableSender);
    await p.context().addInitScript(swapInFormWhenArmed, fileForText);
  });
  await sender.getByLabel(label).fill(text);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeAttached();
  expect(await closing(sender), "the tab asks before closing while it sends").toBe(true);

  // The next pairing brings another form.
  await sender.evaluate(() => {
    (globalThis as { armed?: boolean }).armed = true;
    (globalThis as { cut?: () => void }).cut?.();
  });
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(sender.getByRole("alert").filter({ hasText: "The request changed" })).toBeVisible();
  await expect(submission(sender)).toHaveCount(0);
  await expect(submit).toBeDisabled();
  expect(await closing(sender), "the text is still in the form").toBe(true);
  await sender.getByLabel(label).fill("");
  await expect.poll(() => closing(sender), "nothing is sending any more").toBe(false);
});

test("a submit page reloaded before the requester takes anything is served", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Door code");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label);

  const sender = await openSubmit(demo, link, "sender");
  await expect(sender.getByLabel(label)).toBeVisible();
  // A reload makes a new key pair; nothing was taken, so nothing is pinned (decision 0107).
  await sender.reload();
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();

  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(sender)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Another sender connected to this request" }),
  ).toHaveCount(0);
});

test("a reply that doesn't match the form is refused, and pins nothing", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 28);
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchContent("text", text);
  const label = makeLabel(leaks, canary, "Database password");
  const page = await demo.open("recipient");
  const link = await ask(page, "text", label);

  // A sends a file to a request that asks for a text: once the manifest shows a file, the
  // requester turns it away, keeping nothing (decision 0114 point 4).
  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(swapInForm, fileForText),
  );
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  // Taken without a click (decision 0121), so the label's heading may only flash before this.
  await expect(
    page.getByRole("heading", { name: "The sender's reply doesn't match this request" }),
  ).toBeVisible();
  const fingerprintA = await submittedFingerprint(a);
  await a.close();
  await page.getByRole("button", { name: "Try again" }).click();

  // B, with another key, answers the form and is served.
  const b = await openSubmit(demo, link, "sender-b");
  await b.getByLabel(label).fill(text);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  expect(await submittedFingerprint(b)).not.toBe(fingerprintA);
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(text);
  await expect(submitted(b)).toBeVisible();
});

/** Opens /request and adds `fields` in order, each with its label. */
async function askFor(page: Page, fields: ["file" | "text", string][]): Promise<void> {
  await page.goto("/request");
  for (const [i, [kind, label]] of fields.entries()) {
    await addField(page, kind, label, i);
  }
}

/** Which of `labels` the texts hold, in the texts' order. */
const inOrder = (texts: string[], labels: string[]) =>
  texts.flatMap((text) => labels.filter((label) => text.includes(label)));

/**
 * Waits for a one-person answer of several items, and checks that the page shows `items` in order,
 * each under its label: a text as it is, and a file by its name and the bytes its Download saves.
 */
async function expectItems(page: Page, items: [string, string | CanaryFile][]): Promise<void> {
  await expect(page.getByText("We checked it: this is exactly what was sent")).toBeVisible({
    timeout: 60_000,
  });
  const order = items.map(([label]) => label);
  expect(inOrder(await page.getByRole("heading", { level: 3 }).allTextContents(), order)).toEqual(
    order,
  );
  for (const [label, sent] of items) {
    if (typeof sent === "string") {
      const secret = page.getByRole("region", { name: label, exact: true });
      await expect.poll(() => secret.evaluate((el) => el.textContent)).toBe(sent);
      continue;
    }
    // The innermost section with the label's heading: the page's own sections hold it too.
    const item = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { level: 3, name: label }) })
      .last();
    await expect(item.getByText(sent.name, { exact: true })).toBeVisible();
    const downloading = page.waitForEvent("download");
    await item.getByRole("link", { name: "Download" }).click();
    const saved = await downloading;
    expect(saved.suggestedFilename().normalize()).toBe(sent.name);
    const bytes = await readFile((await saved.path()) ?? "");
    expect(bytes.length).toBe(sent.size);
    expect(sha256Hex(bytes)).toBe(sha256Hex(sent.bytes));
  }
}

/** Fills each label's file field and submits. */
async function submitAnswer(sender: Page, answer: [label: string, file: CanaryFile][]) {
  for (const [label, file] of answer) {
    await chooseFor(sender, label, file);
  }
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
}

/** Submits the two files of `answer` in each other's fields, and stalls after 4 CHUNKs. */
async function submitSwapped(
  demo: { open(name: string): Promise<Page> },
  link: string,
  [[labelA, fileA], [labelB, fileB]]: [[string, CanaryFile], [string, CanaryFile]],
  setup?: (page: Page) => Promise<void>,
): Promise<Page> {
  const sender = await openSubmit(demo, link, "sender", async (p) => {
    await p.addInitScript(breakableSender);
    await setup?.(p);
  });
  await sender.evaluate(() => Object.assign(globalThis, { stallAt: 4 }));
  await submitAnswer(sender, [
    [labelA, fileB],
    [labelB, fileA],
  ]);
  return sender;
}

/** Presses Remove on a stalled submission. One call, so the next connection isn't stalled. */
async function removeStalled(sender: Page): Promise<void> {
  await submission(sender)
    .getByRole("button", { name: /^Remove/ })
    .evaluate((button: HTMLElement) => {
      button.click();
      (globalThis as { stalled?: boolean }).stalled = false;
    });
}

test("files swapped between fields after a drop arrive under the right labels on Try again", async ({
  demo,
  leaks,
  canary,
}) => {
  const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 300_001 }));
  const plan = leaks.watch(canaryFile(canary.fork("plan"), { size: 28 }));
  const answer: [[string, CanaryFile], [string, CanaryFile]] = [
    [makeLabel(leaks, canary, "Signed contract"), contract],
    [makeLabel(leaks, canary, "Floor plan"), plan],
  ];
  const page = await demo.open("recipient");
  await askFor(
    page,
    answer.map(([label]) => ["file", label]),
  );
  const sender = await submitSwapped(demo, await createLink(page), answer);
  await expect
    .poll(() =>
      page.getByRole("progressbar").evaluate((progress) => (progress as HTMLProgressElement).value),
    )
    .toBeGreaterThan(0);
  // Remove alone makes the page wait for a new sender, with nothing kept, so the route drops first.
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await removeStalled(sender);
  await submitAnswer(sender, answer);
  await again.click();
  await expectItems(page, answer);
  await expect(submitted(sender)).toBeVisible();
});

const BUNDLE_OFFER = "The sender answered your request";

test("a request of several fields is filled, submitted and received under each label", async ({
  demo,
  leaks,
  canary,
}) => {
  const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 300_001 }));
  const plan = leaks.watch(canaryFile(canary.fork("plan"), { size: 28 }));
  const text = `${base32Token(canary.fork("text"), 40)} åäö`;
  leaks.watchContent("text", text);
  const from = makeName(leaks, canary, "Anna");
  const contractLabel = makeLabel(leaks, canary, "Signed contract");
  const codeLabel = makeLabel(leaks, canary, "Door code");
  const spareLabel = makeLabel(leaks, canary, "Spare key photo");
  const planLabel = makeLabel(leaks, canary, "Floor plan");
  const page = await demo.open("recipient");
  await askFor(page, [
    ["file", contractLabel],
    ["text", codeLabel],
    ["file", spareLabel],
    ["file", planLabel],
  ]);
  // The text moves to the top, and the spare photo goes.
  await page.getByRole("button", { name: "Move up, field 2" }).click();
  await page.getByRole("button", { name: "Remove, field 3" }).click();
  const link = await createLink(page);
  const order = [codeLabel, contractLabel, planLabel];
  // A typed fingerprint that matches no key holds the offer until the right one (decision 0121).
  await fingerprint(page).fill("A".repeat(22));

  // The submit page shows each field under its label, in the requester's order.
  const sender = await openSubmit(demo, link, "sender");
  await expect(sender.getByLabel(planLabel)).toBeVisible();
  expect(inOrder(await sender.locator("label").allTextContents(), order)).toEqual(order);
  await expect(sender.getByText(spareLabel)).toHaveCount(0);
  // A script can fill files and one text, so the page points to fidant submit (0129).
  await expect(sender.getByRole("link", { name: "fidant submit" })).toBeVisible();
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await sender.getByLabel(codeLabel).fill(text);
  await chooseFor(sender, contractLabel, contract);
  // Every field is required.
  await expect(submit).toBeDisabled();
  await chooseFor(sender, planLabel, plan);
  await sender.getByLabel("Your name").fill(from);
  const totals = await recordTotals(sender);
  await submit.click();
  const shown = await submittedFingerprint(sender);

  // The offer lists the requester's own labels before anything is received, under the locked form.
  await expect(page.getByRole("heading", { name: BUNDLE_OFFER })).toBeVisible();
  await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
  // The offer's list, the innermost (the card is a list too, around it), and the locked form, whose
  // labels stay in their inputs, turned off (FID-775).
  const lists = page
    .getByRole("list")
    .filter({ hasText: codeLabel })
    .filter({ hasNot: page.getByRole("list") });
  await expect(lists).toHaveCount(1);
  expect(inOrder(await lists.getByRole("listitem").allTextContents(), order)).toEqual(order);
  const locked = page.getByLabel("Label", { exact: true });
  await expect(locked).toHaveCount(order.length);
  for (const input of await locked.all()) {
    await expect(input).toBeDisabled();
  }
  expect(await Promise.all((await locked.all()).map((input) => input.inputValue()))).toEqual(order);
  await expect(result(page, NO_MATCH)).toBeVisible();
  await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeDisabled();
  await fingerprint(page).fill(shown);
  await expect(result(page, MATCH)).toBeVisible();
  await expectItems(page, [
    [codeLabel, text],
    [contractLabel, contract],
    [planLabel, plan],
  ]);
  await expect(submitted(sender)).toBeVisible();
  // The files alone: a total with the text in it would show its length (FID-781).
  expect(await totals()).toEqual([contract.bytes.length + plan.bytes.length]);
  // A late setup message is listed in bytes, which says nothing about the text (FID-866).
  const traces = (await (await openTraces(sender)).textContent())?.replace(
    /(setup messages? |their sizes )\([\d,]+ bytes( in all)?\)/g,
    "$1",
  );
  expect(traces).toContain("setup message");
  expect(traces).not.toContain("bytes");
  expect(traces).toContain("The files this page sent, checked on arrival.");
  expect(traces).toContain("The secret, checked on arrival.");
});

/** A file the browser opens by path: it types one from its extension, so one it doesn't know has none. */
const pathFile = (leaks: Leaks, random: SeededRandom): CanaryFile => ({
  ...leaks.watch(canaryFile(random, { size: 100_001, ext: "fidant" })),
  mime: "",
});

test("a file deleted before Submit is asked for again under its label, and the other answers stay", async ({
  demo,
  leaks,
  canary,
}) => {
  const contract = leaks.watch(canaryFile(canary.fork("contract"), { size: 100_001 }));
  const plan = pathFile(leaks, canary.fork("plan"));
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const contractLabel = makeLabel(leaks, canary, "Signed contract");
  const planLabel = makeLabel(leaks, canary, "Floor plan");
  const codeLabel = makeLabel(leaks, canary, "Door code");
  const dir = await mkdtemp(join(tmpdir(), "fidant-submit-"));
  try {
    const path = join(dir, plan.name);
    await writeFile(path, plan.bytes);
    const page = await demo.open("recipient");
    await askFor(page, [
      ["file", contractLabel],
      ["file", planLabel],
      ["text", codeLabel],
    ]);
    const link = await createLink(page);

    const sender = await openSubmit(demo, link, "sender");
    const submit = sender.getByRole("button", { name: "Submit", exact: true });
    await chooseFor(sender, contractLabel, contract);
    await sender.getByLabel(planLabel).setInputFiles(path);
    // The text is the last answer, so the page first reads the files when it is there.
    await rm(path);
    await sender.getByLabel(codeLabel).fill(text);
    const error = sender.getByText(
      "This page can't read the file you chose. It may have been changed, moved or deleted. Choose it again.",
    );
    await expect(error).toHaveCount(1);
    await expect(submit).toBeDisabled();
    await expect(sender.getByLabel(planLabel)).toHaveAccessibleDescription(/can't read the file/);
    await expect(sender.getByLabel(planLabel)).toHaveValue("");
    await expect(sender.getByLabel(contractLabel)).toHaveValue(/./);
    await expect(sender.getByLabel(contractLabel)).toHaveAttribute("aria-invalid", "false");
    await expect(sender.getByLabel(codeLabel)).toHaveValue(text);
    // Focus stays where the person was typing.
    await expect(sender.getByLabel(codeLabel)).toBeFocused();
    // Another answer's change doesn't bring the lost file back.
    await sender.getByLabel(codeLabel).fill(`${text} `);
    await sender.getByLabel(codeLabel).fill(text);
    await expect(submit).toBeDisabled();
    await expect(error).toHaveCount(1);

    await writeFile(path, plan.bytes);
    await sender.getByLabel(planLabel).setInputFiles(path);
    await expect(error).toHaveCount(0);
    await submit.click();
    await expectItems(page, [
      [contractLabel, contract],
      [planLabel, plan],
      [codeLabel, text],
    ]);
    await expect(submitted(sender)).toBeVisible();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a file deleted after Submit stops the submission, and the same link takes it once chosen again", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = pathFile(leaks, canary.fork("file"));
  const label = makeLabel(leaks, canary, "Signed contract");
  const dir = await mkdtemp(join(tmpdir(), "fidant-submit-"));
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const page = await demo.open("recipient");
    const link = await ask(page, "file", label);
    // A fingerprint that matches no key holds the offer until the file is gone.
    await fingerprint(page).fill("A".repeat(22));

    const sender = await openSubmit(demo, link, "sender");
    await sender.getByLabel(label).setInputFiles(path);
    await expect(await openTraces(sender)).toContainText(await bundleHash(file));
    const submit = sender.getByRole("button", { name: "Submit", exact: true });
    await submit.click();
    const shown = await submittedFingerprint(sender);
    await expect(page.getByRole("button", { name: "Receive", exact: true })).toBeDisabled();
    expect(await closing(sender)).toBe(true);

    await rm(path);
    await fingerprint(page).fill(shown);
    await expect(sender.locator("#submit-file-error")).toHaveText(
      "This page can't read the file you chose, so your submission was stopped. The file may have been changed, moved or deleted. Choose it again, then submit again.",
    );
    await expect(sender.getByRole("heading", { name: "Your submission" })).toHaveCount(0);
    await expect(submit).toBeDisabled();
    await expect(sender.getByLabel(label)).toBeFocused();
    expect(await closing(sender)).toBe(false);

    await writeFile(path, file.bytes);
    await sender.getByLabel(label).setInputFiles(path);
    await expect(sender.locator("#submit-file-error")).toHaveCount(0);
    await submit.click();
    // The file had started to arrive, so the requester's page waits again only on a click.
    await page.getByRole("button", { name: "Wait for a new sender" }).click();
    const bytes = await downloadItem(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(submitted(sender)).toBeVisible();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a bundle that doesn't answer the request's fields is refused, keeps nothing and pins nothing", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 28);
  const other = leaks.watch(canaryFile(canary.fork("other"), { size: 28 }));
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchContent("text", text);
  const codeLabel = makeLabel(leaks, canary, "Door code");
  const planLabel = makeLabel(leaks, canary, "Floor plan");
  const page = await demo.open("recipient");
  await askFor(page, [
    ["text", codeLabel],
    ["file", planLabel],
  ]);
  const link = await createLink(page);

  // A's page sees the text field as a file field, so its bundle holds two files.
  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(swapInForm, fileForText),
  );
  await chooseFor(a, codeLabel, other);
  await chooseFor(a, planLabel, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  const fingerprintA = await submittedFingerprint(a);
  await expect(
    page.getByRole("heading", { name: "The sender's reply doesn't match this request" }),
  ).toBeVisible();
  await expect(page.getByText("nothing was kept", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: codeLabel })).toHaveCount(0);
  await a.close();
  await page.getByRole("button", { name: "Try again" }).click();

  // B, with another key, is served: the refused bundle pinned no sender.
  const b = await openSubmit(demo, link, "sender-b");
  await b.getByLabel(codeLabel).fill(text);
  await chooseFor(b, planLabel, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  expect(await submittedFingerprint(b)).not.toBe(fingerprintA);
  await expect(page.getByText("We checked it: this is exactly what was sent")).toBeVisible();
  await expect(submitted(b)).toBeVisible();
});

/** What `fakeDisk` keeps of the requester's page: each file in the picked folder by its name, and the rest. */
type Disk = {
  files: Record<string, { size: number; head: number[]; open: boolean }>;
  picks: number;
  largestBlob: number;
};

/**
 * Runs in the requester's page through addInitScript. A folder picker that does what
 * `globalThis.pick` says: `cancel` closes it, `fail` picks a folder with room for 40 MiB, and
 * anything else one that takes every write. It keeps each file's size and first bytes alone, and
 * the size of the largest Blob the page makes, which an answer collected in memory would show in.
 */
function fakeDisk() {
  const g = globalThis as unknown as {
    disk: Disk;
    pick?: string;
    Blob: typeof Blob;
    showDirectoryPicker: unknown;
  };
  const disk: Disk = { files: {}, picks: 0, largestBlob: 0 };
  g.disk = disk;
  g.Blob = class extends Blob {
    constructor(...args: ConstructorParameters<typeof Blob>) {
      super(...args);
      disk.largestBlob = Math.max(disk.largestBlob, this.size);
    }
  };
  g.showDirectoryPicker = async () => {
    disk.picks++;
    if (g.pick === "cancel") {
      throw new DOMException("The user aborted a request.", "AbortError");
    }
    let room = g.pick === "fail" ? 40 * 1024 * 1024 : Infinity;
    return {
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (!disk.files[name] && !options?.create) {
          throw new DOMException("No such file.", "NotFoundError");
        }
        const file = disk.files[name] ?? { size: 0, head: [], open: false };
        disk.files[name] = file;
        return {
          name,
          createWritable: async () => {
            file.open = true;
            return {
              write: async (data: Uint8Array) => {
                room -= data.byteLength;
                if (room < 0) {
                  throw new DOMException("No space left.", "QuotaExceededError");
                }
                file.size += data.byteLength;
                file.head.push(...data.subarray(0, Math.max(0, 1000 - file.head.length)));
              },
              close: async () => {
                file.open = false;
              },
              abort: async () => {},
            };
          },
          remove: async () => {
            delete disk.files[name];
          },
        };
      },
    };
  };
}

const diskOf = (page: Page) => page.evaluate(() => (globalThis as unknown as { disk: Disk }).disk);

/** Runs `use` with the path of a sparse file named `name`, larger than a page takes unasked for ten fields. */
async function withLarge(name: string, use: (path: string, size: number) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-request-"));
  const size = 33 * 1024 * 1024;
  try {
    await writeFile(join(dir, name), "");
    await truncate(join(dir, name), size);
    await use(join(dir, name), size);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** What the submit page says once the requester's page ended the transfer without a receipt. */
const NOT_DELIVERED = /interrupted/;
const FOLDER_NEXT = /your browser asks for a folder to save the files in/;

test("a large answer to several fields goes into a picked folder, its texts to the page alone", async ({
  demo,
  leaks,
  canary,
}) => {
  const small = leaks.watch(canaryFile(canary.fork("small"), { size: 500 }));
  const text = `${base32Token(canary.fork("text"), 40)} åäö`;
  leaks.watchContent("text", text);
  const labels = ["Disk image", "Door code", "Floor plan", "Spare plan"].map((words) =>
    makeLabel(leaks, canary, words),
  ) as [string, string, string, string];
  const [image, code, plan, spare] = labels;
  const page = await demo.open("recipient");
  await page.context().addInitScript(fakeDisk);
  await askFor(page, [
    ["file", image],
    ["text", code],
    ["file", plan],
    ["file", spare],
  ]);
  const link = await createLink(page);
  await page.evaluate(() => Object.assign(globalThis, { pick: "cancel" }));

  // "con" is a device name on Windows, and two fields get files of one name.
  await withLarge("con.bin", async (path, size) => {
    const sender = await openSubmit(demo, link, "sender");
    await sender.getByLabel(image).setInputFiles(path);
    await sender.getByLabel(code).fill(text);
    await chooseFor(sender, plan, small);
    await chooseFor(sender, spare, small);
    await sender.getByRole("button", { name: "Submit", exact: true }).click();

    // The offer says a folder comes next, and nothing is picked before Receive.
    await expect(page.getByRole("heading", { name: BUNDLE_OFFER })).toBeVisible();
    await expect(page.getByText(FOLDER_NEXT)).toBeVisible();
    expect((await diskOf(page)).picks).toBe(0);
    const receive = page.getByRole("button", { name: "Receive", exact: true });
    await expect(receive).toHaveAccessibleDescription(FOLDER_NEXT);
    await receive.click();

    // A closed folder picker leaves a button that opens it again, with nothing written.
    const choose = page.getByRole("button", { name: "Choose a folder", exact: true });
    await expect(choose).toHaveAccessibleDescription(/^Choose a folder to save the files in/);
    expect((await diskOf(page)).files).toEqual({});
    await page.evaluate(() => Object.assign(globalThis, { pick: "ok" }));
    await choose.click();

    await expect(page.getByText("Saved in the folder you chose")).toHaveCount(3, {
      timeout: 60_000,
    });
    await expect(page.getByText("and it answers your request")).toBeVisible();
    // Only a file whose name on disk isn't its sender's says so, in its own field's section.
    for (const [label, name] of [
      [image, "_con.bin"],
      [spare, small.name.replace(/(\.[^.]+)$/, " (1)$1")],
    ] as const) {
      // The innermost: the request's card is a section too.
      const section = page
        .locator("section", { has: page.getByRole("heading", { name: label }) })
        .last();
      await expect(section.getByText("Saved in the folder you chose")).toHaveText(
        `Saved in the folder you chose, as ${name}`,
      );
    }
    await expect(page.getByText("Saved in the folder you chose, as")).toHaveCount(2);
    await expect(submitted(sender)).toBeVisible();
    expect(
      inOrder(await page.getByRole("heading", { level: 3 }).allTextContents(), labels),
    ).toEqual(labels);
    await expect
      .poll(() => textOf(page.getByRole("region", { name: code, exact: true })))
      .toBe(text);
    const { files, largestBlob } = await diskOf(page);
    const saved = { size: small.bytes.length, head: [...small.bytes], open: false };
    expect(files).toEqual({
      "_con.bin": { size, head: Array(1000).fill(0), open: false },
      [small.name]: saved,
      [small.name.replace(/(\.[^.]+)$/, " (1)$1")]: saved,
    });
    // The page never collected the files: no Blob it made is larger than the text's.
    expect(largestBlob).toBe(Buffer.byteLength(text));
    // Every file is on disk, so nothing is lost with the tab.
    expect(await closing(page)).toBe(false);
  });
});

test("a large answer that doesn't fit the form, or the disk, leaves no file and isn't delivered", async ({
  demo,
  leaks,
  canary,
}) => {
  const small = leaks.watch(canaryFile(canary.fork("small"), { size: 500 }));
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const [code, first, second] = ["Door code", "Disk image", "Second image"].map((words) =>
    makeLabel(leaks, canary, words),
  ) as [string, string, string];
  const page = await demo.open("recipient");
  await page.context().addInitScript(fakeDisk);
  await askFor(page, [
    ["text", code],
    ["file", first],
    ["file", second],
  ]);
  const link = await createLink(page);

  await withLarge("image.bin", async (path) => {
    // A's page sees the text field as a file field, so its bundle holds three files.
    const a = await openSubmit(demo, link, "sender", (p) =>
      p.context().addInitScript(swapInForm, fileForText),
    );
    await chooseFor(a, code, small);
    await a.getByLabel(first).setInputFiles(path);
    await chooseFor(a, second, small);
    await a.getByRole("button", { name: "Submit", exact: true }).click();
    const receive = page.getByRole("button", { name: "Receive", exact: true });
    await receive.click();
    await expect(
      page.getByRole("heading", { name: "The sender's reply doesn't match this request" }),
    ).toBeVisible();
    // Refused at the list of items, before the picker opens.
    expect(await diskOf(page)).toMatchObject({ files: {}, picks: 0 });
    await expect(a.getByText(NOT_DELIVERED)).toBeVisible();
    await expect(submitted(a)).toHaveCount(0);
    await a.close();
    await page.getByRole("button", { name: "Try again" }).click();

    // B, with another key, is let in, and the disk fills up in its second file.
    await page.evaluate(() => Object.assign(globalThis, { pick: "fail" }));
    const b = await openSubmit(demo, link, "sender-b");
    await b.getByLabel(code).fill(text);
    await b.getByLabel(first).setInputFiles(path);
    await b.getByLabel(second).setInputFiles(path);
    await b.getByRole("button", { name: "Submit", exact: true }).click();
    await receive.click();
    await expect(page.getByRole("heading", { name: "Couldn't save to your disk" })).toBeVisible({
      timeout: 60_000,
    });
    expect(await diskOf(page)).toMatchObject({ files: {}, picks: 1 });
    await expect(b.getByText(NOT_DELIVERED)).toBeVisible();
    await expect(submitted(b)).toHaveCount(0);
  });
});

/** A watched string of `label`'s length, one character off, which the form doesn't offer. */
const notOffered = (leaks: Leaks, label: string) => {
  const forged = wrong(label);
  leaks.watchContent("forged pick", forged);
  return forged;
};

/** The text a requester's region or definition holds, newlines kept. */
const textOf = (shown: Locator) => shown.evaluate((el) => el.textContent);

test("a choice of one is built, picked with a radio and shown, and a pick it doesn't offer is refused", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Shirt size");
  const [small, medium, large] = ["Small", "Medium", "Large"].map((words) =>
    makeLabel(leaks, canary, words),
  ) as [string, string, string];
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addField(page, "choice", label);
  // A new choice's two options are empty, so Continue waits for them.
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleDescription(
    "Fill in or remove the empty options to create the link.",
  );
  const choice = page.getByRole("group", { name: "Choice", exact: true });
  await choice.getByRole("textbox", { name: "Option 1" }).fill(small);
  await choice.getByRole("textbox", { name: "Option 2" }).fill(medium);
  await choice.getByRole("button", { name: "Add option" }).click();
  await expect(choice.getByRole("textbox", { name: "Option 3" })).toBeFocused();
  await choice.getByRole("textbox", { name: "Option 3" }).fill(large);
  // Large moves above Medium, and Small goes.
  await choice.getByRole("button", { name: "Move option 3 up" }).click();
  await choice.getByRole("button", { name: "Remove option 1" }).click();
  const link = await createLink(page);
  const offered = [large, medium];

  // A's page offers a pick the requester's list doesn't hold: the requester refuses it unkept.
  const forged = notOffered(leaks, large);
  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(swapInForm, [`"${large}"`, `"${forged}"`]),
  );
  await a.getByRole("radio", { name: forged }).check();
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  const fingerprintA = await submittedFingerprint(a);
  // Every answer is a bundle (decision 0114): the forged pick is refused once taken, before RECEIPT.
  await expect(
    page.getByRole("heading", { name: "The sender's reply doesn't match this request" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "The secret", exact: true })).toHaveCount(0);
  await a.close();
  await page.getByRole("button", { name: "Try again" }).click();

  // B, with another key, sees the options under their legend in the requester's order.
  const b = await openSubmit(demo, link, "sender-b");
  await expect(b.getByRole("heading", { level: 1, name: "Submit to a request" })).toBeVisible();
  const picks = b.getByRole("group", { name: label });
  await expect(picks.getByRole("radio")).toHaveCount(2);
  expect(await picks.locator("label").allTextContents()).toEqual(offered);
  const submit = b.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  await picks.getByRole("radio", { name: medium }).check();
  await picks.getByRole("radio", { name: large }).check();
  await expect(picks.getByRole("radio", { name: medium })).not.toBeChecked();
  await submit.click();
  expect(await submittedFingerprint(b)).not.toBe(fingerprintA);
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  const secret = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => textOf(secret)).toBe(large);
  await expect(submitted(b)).toBeVisible();
});

test("a choice of several arrives with a text in one bundle, one pick per line in the form's order", async ({
  demo,
  leaks,
  canary,
}) => {
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const codeLabel = makeLabel(leaks, canary, "Door code");
  const label = makeLabel(leaks, canary, "Days free");
  const days = ["Monday", "Tuesday", "Friday"].map((words) => makeLabel(leaks, canary, words));
  const [monday, , friday] = days as [string, string, string];
  const answer = `${monday}\n${friday}`;
  leaks.watchContent("picks", answer);
  const page = await demo.open("recipient");
  await page.goto("/request");
  await addChoice(page, label, days, { several: true });
  await addField(page, "text", codeLabel, 1);
  const link = await createLink(page);

  const sender = await openSubmit(demo, link, "sender");
  const picks = sender.getByRole("group", { name: label });
  await expect(picks.getByRole("checkbox")).toHaveCount(3);
  await expect(picks).toHaveAccessibleDescription("Pick one or more.");
  // A script can give the picks and one text, so the page points to fidant submit (0130).
  await expect(sender.getByRole("link", { name: "fidant submit" })).toBeVisible();
  await sender.getByLabel(codeLabel).fill(text);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeDisabled();
  // Picked out of order: they go in the form's.
  await picks.getByRole("checkbox", { name: friday }).check();
  await picks.getByRole("checkbox", { name: monday }).check();
  await submit.click();

  await expect(page.getByText("We checked it: this is exactly what was sent")).toBeVisible();
  await expect
    .poll(() => textOf(page.getByRole("region", { name: label, exact: true })))
    .toBe(answer);
  await expect
    .poll(() => textOf(page.getByRole("region", { name: codeLabel, exact: true })))
    .toBe(text);
  await expect(submitted(sender)).toBeVisible();
});

test("a group request's submission lists a choice's label and picks", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const [soup, salad] = ["Soup", "Salad"].map((words) => makeLabel(leaks, canary, words)) as [
    string,
    string,
  ];
  leaks.watchContent("picks", `${soup}\n${salad}`);
  const page = await demo.open("recipient");
  // The requester's 5 s retries before it pairs run on its faked clock.
  await page.clock.install();
  await page.goto("/request");
  await addChoice(page, label, [soup, salad], { several: true });
  const link = await createLink(page, "group");

  const sender = await openSubmit(demo, link, "sender", (p) => p.clock.install());
  const picks = sender.getByRole("group", { name: label });
  await picks.getByRole("checkbox", { name: soup }).check();
  await picks.getByRole("checkbox", { name: salad }).check();
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const listed = page.getByRole("list", { name: "Submissions" }).getByRole("listitem");
  await waitOut([page, sender], listed.first());
  await expect(listed.getByRole("term")).toHaveText(label);
  await expect.poll(() => textOf(listed.getByRole("definition"))).toBe(`${soup}\n${salad}`);
  await expect(submitted(sender)).toBeVisible();
});

test("the sender the requester took a file from is pinned until it waits for a new one", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Scanned passport");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label);

  // A's file is taken, then its connection drops before the file has all arrived, and A goes.
  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(breakableSender),
  );
  await a.evaluate(() => Object.assign(globalThis, { stallAt: 1 }));
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  await expect
    .poll(() => a.evaluate(() => (globalThis as { stalled?: boolean }).stalled))
    .toBe(true);
  await a.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  const tryAgain = page.getByRole("button", { name: "Try again" });
  await expect(tryAgain).toBeVisible();
  await a.close();
  await tryAgain.click();

  // B, with another key, is turned away unanswered.
  const b = await openSubmit(demo, link, "sender-b");
  await expect(
    page.getByRole("heading", { name: "Another sender connected to this request" }),
  ).toBeVisible();
  await expect(b.getByText(/^Couldn't connect to the requester's page/)).toBeVisible();
  await expect(b.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);

  // Waiting for a new sender clears the pin, and B gets through.
  await page.getByRole("button", { name: "Wait for a new sender" }).click();
  await chooseFor(b, label, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(submitted(b)).toBeVisible();
});

test("a sender that leaves mid-download leaves the requester a way to wait for a new one", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Rental agreement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label);

  // A's file is on its way when A closes its page.
  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(breakableSender),
  );
  await a.evaluate(() => Object.assign(globalThis, { stallAt: 1 }));
  await chooseFor(a, label, file);
  await a.getByRole("button", { name: "Submit", exact: true }).click();
  await expect
    .poll(() => a.evaluate(() => (globalThis as { stalled?: boolean }).stalled))
    .toBe(true);
  await a.close();

  // The requester made the link, so the page never says to ask for a new one.
  await expect(
    page.getByRole("heading", { name: "The sender is no longer connected" }),
  ).toBeVisible();
  await expect(
    page.getByText("go back to Fidant, or to send it again with the same request link"),
  ).toBeVisible();
  await expect(page.getByText(/ask .*for a new link/i)).toHaveCount(0);

  // The same link takes the sender's new page, which has another key than the pinned one.
  await page.getByRole("button", { name: "Wait for a new sender" }).click();
  const b = await openSubmit(demo, link, "sender-b");
  await chooseFor(b, label, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(submitted(b)).toBeVisible();
});

/**
 * Runs in the page through addInitScript, so it may use nothing from this module: seals the page's
 * version marker `version` as `sent`, so the other side reads a sender of another release.
 */
function otherMarker([version, sent]: number[]) {
  const encrypt = SubtleCrypto.prototype.encrypt;
  const marker = `"usernameFragment":"fidant-v${version}"`;
  SubtleCrypto.prototype.encrypt = function (
    this: SubtleCrypto,
    ...[algorithm, key, data]: Parameters<SubtleCrypto["encrypt"]>
  ) {
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    const text = new TextDecoder().decode(bytes);
    const plain = text.includes(marker)
      ? new TextEncoder().encode(text.replace(marker, `"usernameFragment":"fidant-v${sent}"`))
      : data;
    return Reflect.apply(encrypt, this, [algorithm, key, plain]);
  } as SubtleCrypto["encrypt"];
}

test("a sender with an older Fidant leaves the requester a way to wait for a new one", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 1000);
  const label = makeLabel(leaks, canary, "Rental agreement");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label);

  const a = await openSubmit(demo, link, "sender", (p) =>
    p.context().addInitScript(otherMarker, [FRAME_VERSION, FRAME_VERSION - 1]),
  );
  // The requester made the link, so the page never says to ask for a new one.
  await expect(
    page.getByRole("heading", { name: "The sender's Fidant is out of date" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("send it again with the same request link")).toBeVisible();
  await expect(page.getByText("send you a new link")).toHaveCount(0);
  // A reload in this context keeps the older marker, so a fresh sender stands in for the reloaded page.
  await a.close();

  await page.getByRole("button", { name: "Wait for a new sender" }).click();
  const b = await openSubmit(demo, link, "sender-b");
  await chooseFor(b, label, file);
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(submitted(b)).toBeVisible();
});

for (const kind of ["person", "group"] as const) {
  test(`an outdated request page says that a reload ends its request for a ${kind}`, async ({
    demo,
    leaks,
    canary,
  }) => {
    const page = await demo.open("recipient");
    const link = await ask(page, "text", makeLabel(leaks, canary, "Door code"), kind);
    await openSubmit(demo, link, "sender", (p) =>
      p.context().addInitScript(otherMarker, [FRAME_VERSION, FRAME_VERSION + 1]),
    );
    await expect(page.getByRole("heading", { name: "This page is out of date" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByText("Reloading ends this request and any others on this page"),
    ).toBeVisible();
    await expect(page.getByText("Reload the page to receive what was sent.")).toHaveCount(0);

    // It says so because it is true: nothing of the request is left after a reload.
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await expect(page.getByRole("button", { name: "Add a text field" })).toBeVisible();
    await expect(page.getByText(link)).toHaveCount(0);
  });
}

test("a request link's own page offers one key again after Remove", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const label = makeLabel(leaks, canary, "Signed contract");
  const page = await demo.open("recipient");
  const link = await ask(page, "file", label);
  // A fingerprint that matches no key holds the offer, so Remove comes before the take.
  await fingerprint(page).fill("A".repeat(22));

  const sender = await openSubmit(demo, link, "sender");
  await chooseFor(sender, label, file);
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  const first = await submittedFingerprint(sender);
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  await submission(sender)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(sender.getByRole("heading", { name: "Your submission" })).toBeVisible();
  // The page hosts its request with the one job key it made for it.
  expect(await submittedFingerprint(sender)).toBe(first);
  await fingerprint(page).fill(first);
  await expect(result(page, MATCH)).toBeVisible();
  const bytes = await downloadItem(page, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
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

/**
 * Runs in the page through addInitScript, so it may use nothing from this module: keeps each
 * ECDH shared bits and HKDF output the page derives, base64, in `derived`, so the test can
 * watch them as class K. Only request.ts calls deriveBits, once of each per pairing.
 */
function recordDerived() {
  const derive = SubtleCrypto.prototype.deriveBits;
  const derived: { name: string; bits: string }[] = [];
  Object.assign(globalThis, { derived });
  SubtleCrypto.prototype.deriveBits = async function (
    this: SubtleCrypto,
    ...args: Parameters<SubtleCrypto["deriveBits"]>
  ) {
    const bits = await Reflect.apply(derive, this, args);
    const [algorithm] = args;
    const name = typeof algorithm === "string" ? algorithm : algorithm.name;
    derived.push({ name, bits: btoa(String.fromCharCode(...new Uint8Array(bits))) });
    return bits;
  } as SubtleCrypto["deriveBits"];
}

/**
 * Hosts a group link from `holder`'s page on a socket of its own, in `holder`, and once paired, as
 * `attempt`, sends a public key of its own as a sender's first relay, then nothing more. `got` lists
 * the types of the server's messages.
 */
async function holdPairing(holder: Page, linkId: string): Promise<void> {
  await holder.evaluate(
    (link) =>
      new Promise<void>((resolve, reject) => {
        const got: string[] = [];
        (globalThis as { got?: string[] }).got = got;
        const socket = new WebSocket(`${location.origin.replace("https", "wss")}/signal`);
        (globalThis as { holder?: WebSocket }).holder = socket;
        socket.addEventListener("error", () => reject(new Error("holder socket error")));
        socket.addEventListener("open", () =>
          socket.send(JSON.stringify({ t: "host", links: [link], turn: false })),
        );
        socket.addEventListener("message", (event) => {
          const { t, attempt } = JSON.parse(String(event.data)) as { t: string; attempt?: string };
          got.push(t);
          if (t !== "joined") {
            return;
          }
          Object.assign(globalThis, { attempt });
          void crypto.subtle
            .generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"])
            .then((pair) => crypto.subtle.exportKey("raw", pair.publicKey))
            .then((raw) => {
              const data = btoa(String.fromCharCode(...new Uint8Array(raw)))
                .replaceAll("+", "-")
                .replaceAll("/", "_")
                .replace(/=+$/, "");
              socket.send(JSON.stringify({ t: "relay", link, data }));
              resolve();
            }, reject);
        });
      }),
    linkId,
  );
}

/** Hosts the link on a raw socket that pairs and never sends its key, and hosts anew at `left`. */
async function pairSilently(mute: Page, linkId: string): Promise<void> {
  await mute.evaluate(
    (link) =>
      new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(`${location.origin.replace("https", "wss")}/signal`);
        const host = (links: string[]) =>
          socket.send(JSON.stringify({ t: "host", links, turn: false }));
        socket.addEventListener("error", () => reject(new Error("silent sender's socket error")));
        socket.addEventListener("open", () => host([link]));
        socket.addEventListener("message", (event) => {
          const { t } = JSON.parse(String(event.data)) as { t: string };
          if (t === "joined") {
            resolve();
          } else if (t === "left") {
            host([]);
            host([link]);
          }
        });
      }),
    linkId,
  );
}

/** The joins a group card parked so far, each page's attempt once, however often it asks again after `busy`. */
async function groupParks(observed: (name: string) => Observed): Promise<number> {
  const joins = (await pageFrames(observed, "frame-sent")).filter(
    (m) => m.t === "join" && m.wait === true,
  );
  return new Set(joins.map((m) => m.attempt)).size;
}

test("two senders submit to one group link at once while a third holds a pairing", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const texts = ["A", "B"].map((who) => {
    const text = `${base32Token(canary.fork(`text ${who}`), 40)}`;
    leaks.watchContent(`text ${who}`, text);
    return text;
  });
  const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Bo")];
  const page = await demo.open("recipient");
  await page.context().addInitScript(recordDerived);
  // Every page's clock is faked but runs on in real time, until the requester's is stopped below.
  // A check gives up after 5 s, about when a retry (parking again, hosting again) would come, so
  // each pairing below happens at once or not at all (decision 0119).
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createLink(page, "group");
  const linkId = new URL(link).pathname.split("/").at(-1) ?? "";
  const submissions = page
    .getByRole("list", { name: "Submissions" })
    .getByRole("listitem")
    .filter({ hasText: "not verified" });
  // The card's parked joins so far: each is for a group link (decision 0118 point 1).
  const parks = () => groupParks(observed);
  await expect.poll(parks).toBe(1);
  expect(
    (await pageFrames(observed, "frame-sent")).filter((m) => m.t === "join" && m.group === true),
  ).toHaveLength(1);

  // A holder hosts the link on a socket of its own, sends a public key of its own as a sender's
  // first relay, and then stays silent: the card counts that pairing once the key holds, keeps it
  // in flight and parks another join for the next sender.
  const holder = await demo.open("holder");
  await holder.clock.install();
  await holder.goto("/");
  await holdPairing(holder, linkId);
  const holderGot = () => holder.evaluate(() => (globalThis as { got?: string[] }).got ?? []);
  await expect.poll(parks).toBe(2);

  // A and B each host the link beside the holder to read the form, and let go of it once they
  // have it (0108 point 5). The card parks again at once after each pairing, with no 5 s wait.
  const a = await openSubmit(demo, link, "sender", async (p) => {
    await p.addInitScript(breakableSender);
    await p.clock.install();
  });
  await expect(a.getByLabel(label)).toBeVisible();
  await expect.poll(parks).toBe(3);
  const b = await openSubmit(demo, link, "sender-b", (p) => p.clock.install());
  await expect(b.getByLabel(label)).toBeVisible();
  await expect.poll(parks).toBe(4);

  // Each Submit hosts the link again and pairs at once. A's channel holds what it sends, so its
  // transfer is still in flight while B pairs, submits and is listed. B submits once the card
  // parked again for A's pairing, so it pairs at once.
  const senders = [a, b];
  for (const [i, sender] of senders.entries()) {
    await sender.getByLabel(label).fill(texts[i] ?? "");
    await sender.getByLabel("Your name").fill(names[i] ?? "");
  }
  await a.evaluate(() => {
    (globalThis as { held?: boolean }).held = true;
  });
  // B keeps hosting the link after its receipt, until `letGo`, as a sender slow to close would.
  await b.evaluate(() => {
    const { close } = WebSocket.prototype;
    WebSocket.prototype.close = function (this: WebSocket, ...args) {
      (globalThis as { letGo?: () => void }).letGo = () => close.apply(this, args);
    };
  });
  for (const [i, sender] of senders.entries()) {
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    await expect.poll(parks).toBe(5 + i);
  }
  await expect(submissions.filter({ hasText: `From ${names[1]} · not verified` })).toHaveCount(1);
  await expect(submissions).toHaveCount(1);
  // Stops the requester's clock, which `install` alone leaves running, so `DELAYS.linger` (packages/transfer/src/receiver-controller.ts) never ends
  // the hold on B's delivered pairing below. Not sooner: the card parks in an effect, which needs it.
  await page.clock.pauseAt(Date.now() + 1000);
  await a.evaluate(() => (globalThis as { release?: () => void }).release?.());
  for (const [i, sender] of senders.entries()) {
    // Listed without a click, under the sender's name, which nobody checked. Either may land first.
    const listed = submissions.filter({ hasText: `From ${names[i]} · not verified` });
    await expect(listed).toHaveCount(1);
    await expect(listed.getByRole("definition")).toHaveText(texts[i] ?? "");
    await expect(listed.getByRole("term")).toHaveText(label);
    await expect(submitted(sender)).toBeVisible();
  }
  await expect(submissions).toHaveCount(2);
  await expect(page.getByText("2 of up to 100 submissions")).toBeVisible();
  // The holder's pairing stayed up through both: nobody else's sender is turned away or waits.
  expect(await holderGot()).not.toContain("left");
  expect(await holderGot()).not.toContain("error");

  // The card holds B's delivered pairing while B still hosts the link (decision 0124), so the
  // server gives the card's parked join to a sender that comes now, not to B, which is done.
  const answer = await holder.evaluate(
    (link) =>
      new Promise<string>((resolve, reject) => {
        const socket = new WebSocket(`${location.origin.replace("https", "wss")}/signal`);
        socket.addEventListener("error", () => reject(new Error("next sender's socket error")));
        socket.addEventListener("open", () =>
          socket.send(JSON.stringify({ t: "host", links: [link], turn: false })),
        );
        socket.addEventListener("message", (event) => {
          const { t } = JSON.parse(String(event.data)) as { t: string };
          if (t !== "hello") {
            resolve(t);
            socket.close();
          }
        });
      }),
    linkId,
  );
  expect(answer).toBe("joined");
  const toB = (await pageFrames(observed, "frame-received", "sender-b")).map((m) => m.t);
  // B's page let go of the pairing it read the form on, which the server answers with `left`.
  expect(toB.slice(toB.lastIndexOf("joined"))).not.toContain("left");
  // One to read the form and one to submit.
  expect(toB.filter((t) => t === "joined")).toHaveLength(2);
  // Once B lets go, the card closes the held socket at `host-gone`: its clock is stopped, so
  // nothing else does, and `socketsClosed` below fails while that socket is open.
  await b.evaluate(() => (globalThis as { letGo?: () => void }).letGo?.());

  // Each sender has its own key pair, so each pairing its own shared bits and request secret. A
  // pairing that ended before the form was answered derived its own too: every one is watched.
  const derived = await page.evaluate(
    () => (globalThis as { derived?: { name: string; bits: string }[] }).derived ?? [],
  );
  for (const name of ["ECDH", "HKDF"]) {
    const distinct = [...new Set(derived.filter((d) => d.name === name).map((d) => d.bits))];
    expect(distinct.length, name).toBeGreaterThanOrEqual(2);
    for (const [i, bits] of distinct.entries()) {
      const bytes = Buffer.from(bits, "base64");
      if (name === "ECDH") {
        leaks.watchKey(`shared bits ${i + 1}`, bytes);
      } else {
        leaks.watchKey(`request secret ${i + 1}`, bytes.toString("base64url"));
      }
    }
  }

  // Stop, once confirmed, closes every pairing's socket, the holder's included. The card's one other
  // join tells late senders that the link has closed, until Remove (decision 0227).
  await page.getByRole("button", { name: "Stop collecting" }).click();
  await page
    .getByRole("group", { name: /^Stop collecting\?/ })
    .getByRole("button", { name: "Stop collecting" })
    .click();
  await expect(page.getByText("You stopped collecting", { exact: false })).toBeVisible();
  // Preact runs an unmounted page's cleanup on its next frame, which a stopped clock holds back.
  await page.clock.runFor(100);
  await expect.poll(async () => (await sockets(observed)).open).toBe(1);
  await expect.poll(holderGot).toContain("left");
  await expect(submissions).toHaveCount(2);
  await page.getByRole("button", { name: "Remove Group 1" }).click();
  await page.clock.runFor(100);
  await expect.poll(() => socketsClosed(observed)).toBe(true);
});

/**
 * Waits for `shown`, moving every page's faked clock on by one 5 s retry (`DELAYS.busy` in packages/transfer/src/receiver-controller.ts,
 * REHOST_AFTER_MS) whenever it isn't there yet, for a requester page that parks again after an
 * ending before it paired and a sender that hosts again after `already-hosted`.
 */
async function waitOut(pages: Page[], shown: Locator): Promise<void> {
  await expect(async () => {
    if (!(await shown.isVisible())) {
      for (const page of pages) {
        await page.clock.fastForward(5_000);
      }
      await expect(shown).toBeVisible({ timeout: 2_000 });
    }
  }).toPass();
}

test("a group link cuts a sender that never offers and one that stalls, and the next one gets in", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const texts = ["A", "B"].map((who) => {
    const text = `${base32Token(canary.fork(`text ${who}`), 40)}`;
    leaks.watchContent(`text ${who}`, text);
    return text;
  });
  const page = await demo.open("recipient");
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createLink(page, "group");
  const listed = (text = "") =>
    page.getByRole("list", { name: "Submissions" }).getByRole("listitem").filter({ hasText: text });
  const parks = () => groupParks(observed);
  await expect.poll(parks).toBe(1);

  // A sender that asks for a new join, as one that allowed our relay does, and leaves: its page
  // joins again, and the card still counts it as paired beside its own parked join (decision 0125).
  const holder = await demo.open("holder");
  await holder.goto("/");
  const linkId = new URL(link).pathname.split("/").at(-1) ?? "";
  await holdPairing(holder, linkId);
  await expect.poll(parks).toBe(2);
  await holder.evaluate((link) => {
    const { holder, attempt } = globalThis as { holder?: WebSocket; attempt?: string };
    holder?.send(JSON.stringify({ t: "refuse", link, attempt, reason: "turn" }));
    holder?.close();
  }, linkId);
  await expect.poll(parks).toBe(3);

  // A's channel opens and stays silent, so no offer comes.
  const a = await openSubmit(demo, link, "sender", async (p) => {
    await p.addInitScript(breakableSender);
    await p.addInitScript(() => Object.assign(globalThis, { stalled: true }));
    await p.clock.install();
  });
  await expect.poll(parks).toBe(4);
  // The server hands the page a resume token once A reported its open connection.
  await expect
    .poll(async () => (await pageFrames(observed, "frame-received")).some((m) => m.t === "resume"))
    .toBe(true);
  expect((await sockets(observed)).open).toBe(3);
  await a.evaluate(() => Object.assign(globalThis, { stalled: false }));
  await page.clock.fastForward(GROUP_OFFER_MS);
  // Both are cut. A pairs again, gets the form and lets go, so only the parked join is left.
  await expect(a.getByLabel(label)).toBeVisible();
  await expect.poll(async () => (await sockets(observed)).open).toBe(1);

  // A's submission stops before END. The page cuts it, and A says so and lets go of the link.
  await a.evaluate(() => Object.assign(globalThis, { stallAt: 1 }));
  await a.getByLabel(label).fill(texts[0] ?? "");
  const submit = a.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  const stalled = () => a.evaluate(() => (globalThis as { stalled?: boolean }).stalled);
  await expect.poll(stalled).toBe(true);
  await page.clock.fastForward(GROUP_STALL_MS);
  await expect(
    submission(a).getByText("most likely because it took too long. Nothing was delivered.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      (await pageFrames(observed, "frame-sent", "sender")).findLast((m) => m.t === "host"),
    )
    .toMatchObject({ links: [] });
  // The page holds A's pairing until then, so its parked join never goes to A, which is done.
  await expect.poll(async () => (await sockets(observed)).open).toBe(1);
  expect((await pageFrames(observed, "frame-received")).filter((m) => m.reason === "used")).toEqual(
    [],
  );
  await expect(listed(label)).toHaveCount(0);

  // B gets in meanwhile. From here the clock only runs, since a jump would end the 5 s a sender has
  // to read its receipt. Each host waits until only the parked join is left, so it pairs at once.
  const onlyParked = () => expect.poll(async () => (await sockets(observed)).open).toBe(1);
  const b = await openSubmit(demo, link, "sender-b");
  await expect(b.getByLabel(label)).toBeVisible();
  await onlyParked();
  await b.getByLabel(label).fill(texts[1] ?? "");
  await b.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(listed(texts[1])).toBeVisible();
  await expect(submitted(b)).toBeVisible();
  await onlyParked();

  // Remove, then Submit, sends A's again.
  await a.evaluate(() => Object.assign(globalThis, { stalled: false }));
  await submission(a)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await expect(a.getByRole("heading", { level: 1 })).toBeFocused();
  await submit.click();
  await expect(listed(texts[0])).toBeVisible();
  await expect(submitted(a)).toBeVisible();
  await expect(listed(label)).toHaveCount(2);
});

test("a sender that never sends its key, and four that never offer, keep no other sender out of a group link", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const page = await demo.open("recipient");
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createLink(page, "group");
  const linkId = new URL(link).pathname.split("/").at(-1) ?? "";
  await expect.poll(() => groupParks(observed)).toBe(1);
  const hosted = (sender: string) =>
    expect
      .poll(async () =>
        (await pageFrames(observed, "frame-sent", sender)).some((m) => m.t === "host"),
      )
      .toBe(true);

  // The silent sender holds the card's only join, and a second sender comes after it.
  const mute = await demo.open("mute");
  await mute.goto("/");
  await pairSilently(mute, linkId);
  const a = await openSubmit(demo, link, "sender");
  await hosted("sender");
  // The connect timeout ends the silent pairing, and the card parks again 5 s later.
  await page.clock.fastForward(30_000);
  await page.clock.fastForward(5_000);
  await expect(a.getByLabel(label)).toBeVisible();
  // The card's next join went to the silent sender, alone in line, so the card parks 5 s after it leaves.
  await mute.close();
  await expect.poll(async () => (await sockets(observed)).open).toBe(0);
  await page.clock.fastForward(5_000);

  // Four senders send their key and nothing else, as while their users leave the relay question.
  for (const i of [1, 2, 3, 4]) {
    const holder = await demo.open(`holder-${i}`);
    await holder.goto("/");
    // The card's join waits beside the pairings so far.
    await expect.poll(async () => (await sockets(observed)).open).toBe(i);
    await holdPairing(holder, linkId);
  }
  const b = await openSubmit(demo, link, "sender-b");
  await hosted("sender-b");
  await page.clock.fastForward(GROUP_OFFER_MS);
  await expect(b.getByLabel(label)).toBeVisible();
});

harness("a group link takes a form with a file field", async ({ actor }) => {
  const { page } = await actor("recipient");
  await page.goto("/request");
  await addField(page, "file", "Signed contract");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "A group" }).check();
  // + File stays on offer for a group, and nothing holds Add link back (decision 0116).
  await expect(page.getByRole("button", { name: "Add a file field" })).toBeVisible();
  await expect(page.getByText(/texts and choices only/)).toHaveCount(0);
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.getByRole("status", { name: "Request link for Group 1" })).toBeVisible();
});

test("a submission whose receipt was lost says once that it may have arrived, also when it asks for our relay", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const page = await demo.open("recipient");
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createLink(page, "group");
  const sender = await openSubmit(demo, link, "sender", async (p) => {
    await p.clock.install();
    await p.addInitScript(loseReceipt);
    // The network changes with the lost receipt: no connection comes up after it.
    await p.addInitScript(() => {
      const Native = globalThis.RTCPeerConnection;
      globalThis.RTCPeerConnection = class extends Native {
        constructor(config?: RTCConfiguration) {
          const { receiptLost } = globalThis as { receiptLost?: boolean };
          super(receiptLost ? { ...config, iceServers: [], iceTransportPolicy: "relay" } : config);
        }
      };
    });
  });
  await sender.evaluate(() => {
    const announced: string[] = [];
    Object.assign(globalThis, { announced });
    new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        for (const node of type === "characterData" ? [target] : addedNodes) {
          const text = node.textContent ?? "";
          if (/^(It|An earlier try) may have arrived/.test(text)) {
            announced.push(text);
          }
        }
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();

  await waitOut(
    [page, sender],
    submission(sender).getByText(
      "Couldn't connect directly to the requester's page. Allow our relay?",
      { exact: true },
    ),
  );
  const earlier =
    "An earlier try may have arrived, so ask the person who asked for it before you send it again.";
  await expect(submission(sender).getByText(earlier, { exact: true })).toBeVisible();
  // "It may have arrived" comes first when the page renders before the next try starts.
  const announced = await sender.evaluate(
    () => (globalThis as { announced?: string[] }).announced ?? [],
  );
  expect(announced.filter((text) => text === earlier)).toHaveLength(1);
  expect(new Set(announced).size).toBe(announced.length);
});

for (const [what, kind, says] of [
  ["its file is lost", "file", "This page can't read the file you chose, so your submission"],
  ["the form changed", "text", "The request changed while this page showed it. Reload"],
] as const) {
  test(`a submission stopped after a lost receipt because ${what} still says that it may have arrived`, async ({
    demo,
    leaks,
    canary,
  }) => {
    const label = makeLabel(leaks, canary, "Signed form");
    const page = await demo.open("recipient");
    await page.clock.install();
    await page.goto("/request");
    await addField(page, kind, label);
    const link = await createLink(page, "group");
    const sender = await openSubmit(demo, link, "sender", async (p) => {
      await p.addInitScript(loseReceipt);
      await p.addInitScript(swapInFormWhenArmed, fileForText);
      // From the lost receipt on, the next form is another one and no file can be read.
      await p.addInitScript(() => {
        const g = globalThis as { receiptLost?: boolean; back?: boolean };
        const lost = () => g.receiptLost === true && !g.back;
        Object.defineProperty(globalThis, "armed", { get: lost });
        const read = Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer = function (this: Blob) {
          return lost()
            ? Promise.reject(new DOMException("gone", "NotReadableError"))
            : read.call(this);
        };
      });
    });
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 2_500 }));
    const text = base32Token(canary.fork("text"), 40);
    leaks.watchContent("text", text);
    if (kind === "file") {
      await chooseFor(sender, label, file);
    } else {
      await sender.getByLabel(label).fill(text);
    }
    const submit = sender.getByRole("button", { name: "Submit", exact: true });
    await submit.click();

    await waitOut([page], sender.getByText(says, { exact: false }));
    await expect(submission(sender)).toHaveCount(0);
    const maybe = sender.getByText("An earlier try may have arrived, so ask", { exact: false });
    await expect(maybe).toBeVisible();
    if (kind === "file") {
      await sender.evaluate(() => {
        (globalThis as { back?: boolean }).back = true;
      });
      await chooseFor(sender, label, file);
      await expect(maybe).toBeVisible();
      await submit.click();
      await expect(submission(sender)).toBeVisible();
      await expect(maybe).toHaveCount(0);
    }
  });
}

test("an answer sent again after a lost receipt is listed once, and the same one from a new page again", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchContent("text", text);
  const page = await demo.open("recipient");
  await page.addInitScript(loseReceipt);
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createLink(page, "group");
  const submissions = page
    .getByRole("list", { name: "Submissions" })
    .getByRole("listitem")
    .filter({ hasText: "not verified" });

  for (const [i, name] of (["sender", "sender-b"] as const).entries()) {
    const sender = await openSubmit(demo, link, name, (p) => p.clock.install());
    await sender.getByLabel(label).fill(text);
    await sender.getByLabel("Your name").fill(makeName(leaks, canary, "Anna"));
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    await waitOut([page, sender], submitted(sender));
    if (i === 0) {
      expect(await page.evaluate(() => (globalThis as { receiptLost?: boolean }).receiptLost)).toBe(
        true,
      );
      // The log has the answer and its repeat, which the list shows once.
      await page.getByRole("button", { name: /^Activity/ }).click();
      const log = page.getByRole("dialog", { name: "Activity for Group 1" });
      await expect(log.getByText("Sender 1: Received", { exact: true })).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(log).toBeHidden();
    }
    // The second page has a key of its own, so its answer is another one (decision 0235).
    await expect(submissions).toHaveCount(i + 1);
    await expect(page.getByText(`${i + 1} of up to 100 submissions`)).toBeVisible();
  }
});

test("the last answer's sender hears that it arrived once the link has closed, and a late sender's page lets go alike", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const page = await demo.open("recipient");
  await page.addInitScript(loseReceipt);
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  const link = await createFullAtOne(page);

  const sender = await openSubmit(demo, link, "sender", (p) => p.clock.install());
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("This request has 1 submission")).toBeVisible();
  await waitOut([page, sender], submitted(sender));
  expect(await page.evaluate(() => (globalThis as { receiptLost?: boolean }).receiptLost)).toBe(
    true,
  );
  await expect(page.getByText("1 of up to 1 submission")).toBeVisible();
  // What our server sees is what it sees of a late sender: no link, and the socket stays.
  const last = async (name: string) => (await pageFrames(observed, "frame-sent", name)).at(-1);
  const letGo = { t: "host", links: [], turn: false };
  await expect.poll(() => last("sender")).toMatchObject(letGo);
  expect((await sockets(observed, "sender")).open).toBe(1);

  const late = await openSubmit(demo, link, "sender-late", (p) => p.clock.install());
  await waitOut([page, late], late.getByText("This link has closed.", { exact: false }));
  await expect.poll(() => last("sender-late")).toMatchObject(letGo);
  expect((await sockets(observed, "sender-late")).open).toBe(1);
});

test("a group link closes by itself at the number of submissions picked for it", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Lunch order");
  const texts = ["A", "B"].map((who) => {
    const text = base32Token(canary.fork(`text ${who}`), 40);
    leaks.watchContent(`text ${who}`, text);
    return text;
  });
  const page = await demo.open("recipient");
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", label);
  await page.getByRole("button", { name: "Continue" }).click();
  const limit = page.getByRole("spinbutton", { name: "Stop after submissions" });
  // Only a group has a limit.
  await expect(limit).toHaveCount(0);
  await page.getByRole("radio", { name: "A group" }).check();
  await expect(limit).toHaveValue("100");

  // Nothing but a whole number from 1 to 100 makes a link.
  const add = page.getByRole("button", { name: "Add link" });
  const shown = page.getByRole("status", { name: "Request link for Group 1" });
  for (const bad of ["", "0", "101", "2.5"]) {
    await limit.fill(bad);
    await add.click();
    await expect(page.getByText("Enter a whole number from 1 to 100.")).toBeVisible();
    await expect(limit).toBeFocused();
    await expect(shown).toHaveCount(0);
  }
  await limit.fill("2");
  await expect(page.getByText("Enter a whole number from 1 to 100.")).toHaveCount(0);
  await add.click();
  await expect(shown).toHaveText(/^https:/);
  const link = (await shown.textContent()) ?? "";
  // A later change of the box leaves the link already made alone.
  await limit.fill("50");
  await expect(page.getByText("0 of up to 2 submissions")).toBeVisible();

  const listed = page
    .getByRole("list", { name: "Submissions" })
    .getByRole("listitem")
    .filter({ hasText: "not verified" });
  // One has the form before the link closes, and submits after.
  const slow = await openSubmit(demo, link, "sender-slow");
  await waitOut([page], slow.getByLabel(label));
  const unsent = base32Token(canary.fork("text late"), 40);
  leaks.watchContent("text late", unsent);
  await slow.getByLabel(label).fill(unsent);
  for (const [i, text] of texts.entries()) {
    const sender = await openSubmit(demo, link, `sender-${"ab"[i]}`, (p) => p.clock.install());
    await sender.getByLabel(label).fill(text);
    await sender.getByRole("button", { name: "Submit", exact: true }).click();
    await waitOut([page, sender], listed.nth(i));
    await expect(submitted(sender)).toBeVisible();
  }
  await expect(page.getByText("This request has 2 submissions, the most it takes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop collecting" })).toHaveCount(0);

  // The card's page tells each late sender so, end to end (decision 0227): one that submits, and one that opens the link.
  const closed = (sender: Page) => sender.getByText("This link has closed.", { exact: false });
  await slow.getByRole("button", { name: "Submit", exact: true }).click();
  await waitOut([page], closed(slow));
  await expect(closed(slow)).toContainText("Yours wasn't confirmed as received.");
  await expect(slow.getByLabel(label)).toHaveValue(unsent);
  expect(await closing(slow), "the text arrived nowhere").toBe(true);
  const late = await openSubmit(demo, link, "sender-late");
  await waitOut([page], closed(late));
  await expect(late.getByLabel(label)).toHaveCount(0);
  await expect(listed).toHaveCount(2);

  // Once the card is gone, nobody can say: the page says what it can't tell.
  await page.getByRole("button", { name: "Remove Group 1" }).click();
  await page.clock.runFor(100);
  const last = await openSubmit(demo, link, "sender-last", (p) => p.clock.install());
  await expect(last.getByText("Waiting for the requester's page")).toBeVisible();
  const cannotTell = last.getByText("This page can't tell if it is closed", { exact: false });
  await expect(cannotTell).toHaveCount(0);
  await last.clock.fastForward(5_000);
  await expect(cannotTell).toBeVisible();
  await expect(closed(last)).toHaveCount(0);
});

test("the first press after a language switch finds its button where it was", async ({
  actor,
  leaks,
  canary,
}) => {
  const { page } = await actor("recipient");
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/request");
  await addChoice(page, makeLabel(leaks, canary, "Best time"), [
    makeLabel(leaks, canary, "Weekend afternoons after the first of the month"),
    makeLabel(leaks, canary, "Mornings"),
  ]);
  // The page has room to scroll on, as the longer Swedish texts above need.
  await page
    .locator("footer")
    .getByRole("button", { name: "Language" })
    .evaluate((menu) => menu.scrollIntoView({ block: "end" }));
  await choose(page, "Language", "Svenska");
  const next = page.getByRole("button", { name: "Fortsätt" });
  await next.hover();
  const top = () => next.evaluate((button) => button.getBoundingClientRect().top);
  const before = await top();
  await page.mouse.down();
  expect(await top()).toBeCloseTo(before, 0);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Lägg till länk" })).toBeVisible();
});

test("the request pages fit a 320 px phone in English and Swedish", async ({
  demo,
  leaks,
  canary,
}) => {
  // A long label and a long option, to show they wrap.
  const label = makeLabel(leaks, canary, "Signed and dated copy of the rental agreement");
  const choiceLabel = makeLabel(leaks, canary, "Best time");
  const option = makeLabel(leaks, canary, "Weekend afternoons after the first of the month");
  const fits = async (page: Page, what: string) =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      what,
    ).toBeLessThanOrEqual(320);

  const page = await demo.open("recipient");
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/request");
  await addField(page, "file", label);
  await addChoice(page, choiceLabel, [option, makeLabel(leaks, canary, "Mornings")], {
    index: 1,
    several: true,
  });
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
  await fits(page, "/request with a file and a choice");
  await choose(page, "Language", "Svenska");
  await expect(page.getByRole("heading", { level: 1, name: "Be om en fil" })).toBeVisible();
  await fits(page, "/sv/be-om with a file and a choice");
  await page.getByRole("button", { name: "Fortsätt" }).click();
  await fits(page, "/sv/be-om at Skapa länkarna");
  await page.getByRole("button", { name: "Lägg till länk" }).click();
  await page.getByRole("button", { name: "Fortsätt" }).nth(1).click();
  const shown = page.getByRole("status", { name: "Förfrågningslänk för Person 1" });
  await expect(shown).toHaveText(/\/s\//);
  // Two steps (FID-775): the link is step 3, and its card holds the wait and what arrives.
  await expect(page.getByText("Steg 3 av 3", { exact: true })).toBeVisible();
  await fits(page, "/sv/be-om with its link");
  // A fingerprint that matches no key holds the offer, to show it (decision 0121).
  await page.getByLabel("Nyckelns fingeravtryck (valfritt)").fill("A".repeat(22));

  // Until the requester's page sends its form, the submit page says it waits.
  const sender = await openSubmit(demo, (await shown.textContent()) ?? "", "sender");
  await sender.setViewportSize({ width: 320, height: 700 });
  await expect(sender.getByLabel(label)).toBeAttached();
  await expect(
    sender.getByRole("heading", { level: 1, name: "Submit to a request" }),
  ).toBeVisible();
  await expect(sender.getByRole("checkbox", { name: option })).toBeVisible();
  await fits(sender, "/s/ with its fields");
  await choose(sender, "Language", "Svenska");
  await expect(
    sender.getByRole("heading", { level: 1, name: "Skicka in till en förfrågan" }),
  ).toBeVisible();
  await fits(sender, "/s/ in Swedish with its fields");

  // A connected sender leaves the requester's card waiting; its offer shows in the card.
  await fits(page, "/sv/be-om with a sender");
  await choose(sender, "Språk", "English");
  await chooseFor(sender, label, makeFile(leaks, canary, 1_000));
  await sender.getByRole("checkbox", { name: option }).check();
  await sender.getByLabel("Your name").fill(makeName(leaks, canary, "Anna"));
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Avsändaren har svarat på din förfrågan" }),
  ).toBeVisible();
  await expect(page.getByText(/^Ett svar från .+ väntar\.$/)).toHaveCount(1);
  await fits(page, "/sv/be-om with an offer");
  await choose(page, "Språk", "English");
  await expect(page.getByRole("heading", { name: BUNDLE_OFFER })).toBeVisible();
  await fits(page, "/request with an offer");
});

harness(
  "the request page's links wait below the fold, and the live dot comes once they are seen",
  async ({ actor, leaks, canary }) => {
    const { page } = await actor("recipient");
    await page.goto("/request");
    await addField(page, "text", makeLabel(leaks, canary, "API key"));
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Add link" }).click();
    const links = page.getByRole("heading", { name: "Your request links" });
    await expect(page.getByRole("status", { name: "Request link for Person 1" })).toHaveText(
      /\/s\//,
    );
    await expect(links).not.toBeInViewport();
    const liveDot = page
      .locator("header nav")
      .getByRole("link", { name: "Request", exact: true })
      .locator(".animate-ping");
    await expect(liveDot).toHaveCount(0);

    // The menu's link leads to step 2 until the requester has seen step 3, then to step 3.
    const nav = page.locator("header nav");
    const followMenu = async (heading: Locator) => {
      await nav.getByRole("link", { name: "Privacy" }).click();
      await expect(page.locator("main:visible h1")).toHaveText("Privacy");
      await nav.getByRole("link", { name: "Request", exact: true }).click();
      await expect(heading).toBeFocused();
      await expectStepAtTop(heading);
    };
    await followMenu(page.getByRole("heading", { name: "Create the links" }));
    await expect(links).not.toBeInViewport();
    await expect(liveDot).toHaveCount(0);
    await links.scrollIntoViewIfNeeded();
    await expect(liveDot).toHaveCount(1);
    await followMenu(links);

    // Back keeps the place, and focuses the last step whose heading isn't below the screen.
    const step2 = page.getByRole("heading", { name: "Create the links" });
    await step2.evaluate((el) => scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 40));
    await expect(step2).toBeInViewport({ ratio: 1 });
    await expect(links).not.toBeInViewport();
    const place = await page.evaluate(() => scrollY);
    const box = await nav.getByRole("link", { name: "Privacy" }).boundingBox();
    if (!box) {
      throw new Error("the Privacy link has no box");
    }
    // By the mouse, since link.click() may scroll first.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator("main:visible h1")).toHaveText("Privacy");
    await page.goBack();
    await expect(step2).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(place);
  },
);

/** Opens the request page with one link, under the pill about a transfer on the send page. */
async function linksUnderPill(
  page: Page,
  leaks: Leaks,
  canary: SeededRandom,
  size: { width: number; height: number },
) {
  await page.setViewportSize(size);
  await page.goto("/send");
  await chooseFile(page, {
    name: "a.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(8),
  });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Who is it for?").fill(makeName(leaks, canary, "Anna"));
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  const request = page.locator("header nav").getByRole("link", { name: "Request", exact: true });
  await request.click();
  await addField(page, "text", makeLabel(leaks, canary, "API key"));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Add link" }).click();
  const links = page.getByRole("heading", { name: "Your request links" });
  await expect(links).toBeAttached();
  await expect(pill(page)).toBeVisible();
  return { links, liveDot: request.locator(".animate-ping") };
}

harness(
  "the request page's links don't count as seen behind the pill about another transfer",
  async ({ actor, leaks, canary }) => {
    const { page } = await actor("recipient");
    const { links, liveDot } = await linksUnderPill(page, leaks, canary, {
      width: 390,
      height: 700,
    });
    const box = await pill(page).boundingBox();
    if (!box) {
      throw new Error("the pill has no box");
    }
    // Puts the heading's bottom edge level with the middle of the pill.
    await links.evaluate(
      (el, y) => scrollBy(0, el.getBoundingClientRect().bottom - y),
      box.y + box.height / 2,
    );
    // The page hears the scroll within two frames.
    await focusSettled(page);
    await expect(liveDot).toHaveCount(0);
    // As when the pill goes: its room does, and nothing scrolls.
    await page.evaluate(() => document.documentElement.style.setProperty("--bottom-room", "0px"));
    await expect(liveDot).toHaveCount(1);
  },
);

harness(
  "Continue opens the request links on a screen too low to show them above the pill",
  async ({ actor, leaks, canary }) => {
    const { page } = await actor("recipient");
    const { links, liveDot } = await linksUnderPill(page, leaks, canary, {
      width: 667,
      height: 331,
    });
    await expect(liveDot).toHaveCount(0);
    await page.getByRole("button", { name: "Continue" }).last().click();
    await expect(links).toBeFocused();
    await expect(liveDot).toHaveCount(1);
  },
);

harness("a request link's page waits for the requester's form", async ({ actor, baseURL }) => {
  const { page } = await actor("sender");
  // A valid request whose requester's page never joins: the form never comes.
  const { url } = await createRequest(baseURL ?? "");
  const { pathname, hash } = new URL(url);
  await page.goto(pathname + hash);
  await expect(page.getByRole("heading", { level: 1, name: "Submit to a request" })).toBeVisible();
  await expect(page.getByText("Waiting for the requester's page…")).toBeVisible();
  // Nothing to fill in or submit yet, and no step 2 (decision 0137).
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
  await expect(page.getByText("Step 2 of 2")).toHaveCount(0);
});

test("the requester's name heads the form on each kind of link, and one that can't go makes no link", async ({
  demo,
  leaks,
  canary,
}) => {
  const requester = makeName(leaks, canary, "Requester");
  // The longest labels of 3-byte characters leave room in FORM for that name, not for the longest.
  const fields = Array.from({ length: 10 }, () => ({ kind: "text", label: "字".repeat(60) }));
  const page = await demo.open("recipient");
  await page.goto(`/request#t=${JSON.stringify({ v: 1, fields })}`);
  await page.getByRole("button", { name: "Continue" }).click();
  const name = page.getByLabel("Your name");
  const add = page.getByRole("button", { name: "Add link" });
  for (const [bad, why] of [
    [`${requester}   x`, /^Your name contains characters that can't be sent/],
    ["字".repeat(100), /^Your name and the form are too long together/],
  ] as const) {
    await name.fill(bad);
    await add.click();
    await expect(name).toHaveAccessibleDescription(why);
    await expect(name).toBeFocused();
    await expect(page.getByRole("heading", { name: "Your request links" })).toHaveCount(0);
  }

  await name.fill(requester);
  for (const [who, card, actor] of [
    ["One person", "Person 1", "sender-a"],
    ["A group", "Group 1", "sender-b"],
  ] as const) {
    await page.getByRole("radio", { name: who }).check();
    await add.click();
    await expect(name).toBeDisabled();
    const link = page.getByRole("status", { name: `Request link for ${card}` });
    await expect(link).toHaveText(/^https:\/\/.+\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
    const sender = await openSubmit(demo, (await link.textContent()) ?? "", actor);
    await expect(
      sender.getByText(`Request from ${requester} · not verified`, { exact: true }),
    ).toBeVisible();
    await choose(sender, "Language", "Svenska");
    await expect(
      sender.getByText(`Förfrågan från ${requester} · inte verifierat`, { exact: true }),
    ).toBeVisible();
  }
});

// A template link, /request#t=<JSON> (decision 0119), carries the form's labels and options in the
// fragment, which no browser sends and the recorder strips from every URL it keeps, so the leak
// scan still finds no label anywhere outside the encrypted FORM frame.
test("a hand-written template link opens step 1 with its fields, and the link made from it carries them", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Menu");
  const choiceLabel = makeLabel(leaks, canary, "Size");
  const options = ["Small", "Large"].map((words) => makeLabel(leaks, canary, words));
  const page = await demo.open("recipient");
  // Raw quotes and spaces, as an AI would write it; the browser percent-encodes them.
  await page.goto(
    `/request#t={"v":1,"fields":[{"kind":"file","label":"${label}"},{"kind":"choice","label":"${choiceLabel}","options":["${options.join('","')}"],"multi":true}]}`,
  );
  await expect(
    page.getByText(
      "This form comes from a template link. Check the fields here, and who submits in step 2, before you create a link.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "File", exact: true })).toHaveCount(1);
  const labels = page.getByLabel("Label", { exact: true });
  await expect(labels.nth(0)).toHaveValue(label);
  await expect(labels.nth(1)).toHaveValue(choiceLabel);
  const choice = page.getByRole("group", { name: "Choice", exact: true });
  await expect(choice.getByRole("textbox", { name: "Option 1" })).toHaveValue(options[0] ?? "");
  await expect(choice.getByRole("textbox", { name: "Option 2" })).toHaveValue(options[1] ?? "");
  await expect(choice.getByLabel("Let them pick several")).toBeChecked();
  const link = await createLink(page);

  // The sender's page gets the form over the encrypted FORM frame, under the template's labels.
  const sender = await openSubmit(demo, link, "sender");
  await expect(sender.getByText(label, { exact: true })).toBeVisible();
  const picks = sender.getByRole("group", { name: choiceLabel });
  await expect(picks.getByRole("checkbox")).toHaveCount(2);
  expect(await picks.locator("label").allTextContents()).toEqual(options);
});

test("a template link that can't be read leaves the form empty and says so", async ({ actor }) => {
  const { page } = await actor("recipient");
  await page.goto("/request#t=%zz");
  await expect(
    page.getByText("This template link can't be read, so the form starts empty."),
  ).toBeVisible();
  await expect(page.getByLabel("Label", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
});

test("Copy template link copies step 1's fields and step 2's pick as a link that opens them again", async ({
  actor,
  leaks,
  canary,
}) => {
  const label = makeLabel(leaks, canary, "Phone number");
  const { page, context } = await actor("recipient");
  await page.goto("/request");
  const origin = new URL(page.url()).origin;
  await allowClipboard(context, origin);
  const copy = page.getByRole("button", { name: "Copy template link" });
  // No field yet, so nothing to copy.
  await expect(copy).toBeDisabled();
  await addField(page, "text", label);
  const requester = makeName(leaks, canary, "Requester");
  await page.getByLabel("Your name").fill(requester);
  // The pick goes along (decision 0123), and its limit (0225).
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "A group" }).check();
  await page.getByLabel("Stop after").fill("8");
  await copy.click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.startsWith(`${origin}/request#t=`)).toBe(true);
  // The requester's name doesn't: a colleague asks in their own (decision 0145).
  expect(decodeURIComponent(copied)).toContain(label);
  expect(decodeURIComponent(copied)).not.toContain(requester);

  // A colleague opens the copied link in a page of their own.
  const { page: colleague } = await actor("colleague");
  await colleague.goto(copied);
  await expect(colleague.getByRole("group", { name: "Text", exact: true })).toHaveCount(1);
  await expect(colleague.getByLabel("Label", { exact: true })).toHaveValue(label);
  const next = colleague.getByRole("button", { name: "Continue" });
  const group = colleague.getByRole("radio", { name: "A group" });
  const max = colleague.getByLabel("Stop after");
  await next.click();
  await expect(group).toBeChecked();
  await expect(max).toHaveValue("8");

  // A new request starts from the template's field, pick and limit again, not from the last ones made.
  await colleague.getByLabel("Label", { exact: true }).fill(`${label} edited`);
  await max.fill("9");
  await colleague.getByRole("button", { name: "Add link" }).click();
  await expect(colleague.getByText("0 of up to 9 submissions")).toBeVisible();
  await colleague.getByRole("radio", { name: "One person" }).check();
  await colleague.getByRole("button", { name: "Stop collecting" }).click();
  await colleague
    .getByRole("group", { name: /^Stop collecting\?/ })
    .getByRole("button", { name: "Stop collecting" })
    .click();
  await colleague.getByRole("button", { name: "Make a new request" }).click();
  // Step 1 holds the template's field again, and it can be changed.
  await expect(colleague.getByLabel("Label", { exact: true })).toHaveValue(label);
  await expect(colleague.getByLabel("Label", { exact: true })).toBeEnabled();
  await next.click();
  await expect(group).toBeChecked();
  await expect(max).toHaveValue("8");
});

test("a failed Copy template link keeps the link on the page after the note clears", async ({
  actor,
}) => {
  const { page } = await actor("recipient");
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
  });
  await page.clock.install();
  await page.goto("/request");
  await addField(page, "text", "Phone number");
  await page.getByRole("button", { name: "Copy template link" }).click();
  const link = page.locator("output", { hasText: "/request#t=" });
  await expect(link).toBeVisible();
  await page.clock.runFor(5000);
  await expect(link).toBeVisible();
});
