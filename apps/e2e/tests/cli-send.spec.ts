import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Cli,
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  hasCliAfter,
  needsCliAfter,
  startCli,
} from "../src/cli.ts";
import { canaryFile, expect, fakeSavePicker, makeName, type Observed } from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { leakFailed } from "../src/leaks/report.ts";
import { serverStderrLog, serverStdoutLog } from "../src/paths.ts";
import {
  download,
  MiB,
  SECRET_OFFER,
  sha256Hex,
  showButton,
  takeButton,
  test,
} from "../src/transfer.ts";

// The CLI (`fidant <file>`, apps/cli) is a sender itself: with -y --print-links it prints one
// link on stdout, or one `name<TAB>link` line per --to name (decisions 0061 and 0070), and sends
// the file over WebRTC to the receive page that opens it (decision 0041). The CLI is a Node
// process, not a browser, so its `--origin` is a recording proxy in front of the stack
// (0001's "Signaling frames" point, decision 0049): its floor check and every signaling frame
// both ways are recorded as the actor "cli", scanned by the leak check and checked against
// the protocol. Its stdout and stderr are scanned too, in memory, with each link allowed once on
// stdout. The recipient opens the same link at the stack itself, in a recorded browser. With
// `--secret`, the CLI sends a secret text it reads from a pipe instead of a file.
//
// In "a file", the proxy cuts the CLI's socket once the recipient is offered the file, while
// the server still holds the old one open (decision 0033): the CLI connects again, takes its
// attempt back with its resume token, and the transfer goes on over the same connection.

type Message = Record<string, unknown> & { t: string };

/** Parsed signaling messages that `actor`'s browser sent or received before `until`, in order. */
async function browserFrames(
  observed: (name: string) => Observed,
  actor: string,
  direction: "frame-sent" | "frame-received",
  until = Infinity,
): Promise<Message[]> {
  return (await observed(actor).records()).flatMap((record) =>
    record.type === direction && !record.base64 && Date.parse(record.time) < until
      ? [JSON.parse(record.payload) as Message]
      : [],
  );
}

// A file of a few bytes, one of several chunks, and one larger than the recipient's credit window
// (128 chunks of 48 KiB, 6 MiB), which the CLI can send only after a CREDIT past the first.
const cases = [
  { what: "a tiny file", size: 28 },
  { what: "a file", size: 300_001, cut: true },
  { what: "a file larger than one credit window", size: 7 * MiB },
];

for (const { what, size, cut = false } of cases) {
  test(`the CLI sends ${what} to the receive page`, async ({
    demo,
    leaks,
    canary,
    baseURL,
    observed,
    recordingProxy,
  }) => {
    // The CLI names the file by its name on disk and guesses its type from the extension.
    const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
    const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
    let cli: Cli | undefined;
    let printed: string | undefined;
    try {
      const path = join(dir, file.name);
      await writeFile(path, file.bytes);
      const proxy = await recordingProxy("cli", {
        sends: ["host", "relay", "refuse", "path", "resume"],
      });
      cli = startCli(proxy.origin, proxy.cert, path);
      /** What the CLI sent or received, parsed with every field. */
      const frames = async (type: "frame-sent" | "frame-received") =>
        framesOf(await observed("cli").records(), proxy.origin, type) as Message[];
      const tokens = async () =>
        (await frames("frame-received")).filter(
          (message) => message.t === "resume" && typeof message.token === "string",
        );
      printed = await cli.link;
      const link = new URL(printed);
      expect(link.origin, "the link names the origin the CLI was given").toBe(proxy.origin);
      const secret = link.hash.slice(1);
      expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
      leaks.watchKey("link secret from the CLI", secret);
      const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
      expect(id, "the link's ID").toBeTruthy();

      // The recipient opens the link at the stack itself, not through the CLI's proxy.
      const recipient = await demo.open("recipient");
      const recipientFrames = (direction: "frame-sent" | "frame-received", until?: number) =>
        browserFrames(observed, "recipient", direction, until);
      await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
      await expect(takeButton(recipient)).toBeVisible();
      if (cut) {
        // The channel opened and the CLI reported its path, so the server gave it a token.
        await expect.poll(async () => (await tokens()).length).toBe(1);
        await proxy.cut();
        const cutAt = Date.now();
        // The new socket's `resume` is answered with a new token.
        await expect.poll(async () => (await tokens()).length).toBe(2);
        // The server ended the old socket when the new one took over, not at its heartbeat.
        await expect.poll(proxy.serverClosedAt, { timeout: 5_000 }).toBeDefined();
        expect((proxy.serverClosedAt() ?? 0) - cutAt, "old socket ended within").toBeLessThan(
          5_000,
        );
      }
      // The CLI can't end before the recipient presses Receive.
      const downloadAt = Date.now();
      const bytes = await download(recipient, file);
      expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain(
        hasCliAfter("0.28.0") ? "Delivered straight to their device: " : "Delivered: ",
      );
      // The link goes to stdout once, and nowhere else the CLI writes.
      expect(ended.stdout.trim()).toBe(printed);
      expect(ended.stderr, leakFailed("a link's secret on stderr")).not.toContain(secret);

      // The proxy sees the socket close a moment after the CLI has exited.
      await expect
        .poll(async () => closed(await observed("cli").records(), proxy.origin))
        .toBe(true);
      // One close frame, 1000: the CLI exited only after it went out, so the server holds
      // nothing. A cut socket dropped with none, so the one frame is the last socket's.
      expect(closeCodes(await observed("cli").records(), proxy.origin)).toEqual([1000]);
      const records = await observed("cli").records();
      expectRecorded(records, proxy.origin);
      const sent = framesOf(records, proxy.origin, "frame-sent");
      const received = framesOf(records, proxy.origin, "frame-received");
      expect(
        sent.some((message) => message.t === "host" && message.links?.includes(id ?? "")),
        "a host message names the link",
      ).toBe(true);
      const sentTypes = new Set(sent.map((message) => message.t));
      const receivedTypes = new Set(received.map((message) => message.t));
      for (const type of ["path", "relay"]) {
        expect(sentTypes, `the CLI sent ${type}`).toContain(type);
      }
      for (const type of ["hello", "joined", "relay"]) {
        expect(receivedTypes, `the CLI received ${type}`).toContain(type);
      }
      if (cut) {
        // One `resume`, sent on the new socket, and its answer is the second token. Frames the
        // server sent on the old socket after the cut are recorded though the CLI never got
        // them, so only the order says which socket a token came on: one before the `resume`,
        // one after.
        const resumes = sent.filter((message) => message.t === "resume") as Message[];
        expect(resumes, "the CLI's resume frames").toHaveLength(1);
        // Both ways, in the order the proxy recorded them.
        const order = records.flatMap((record) =>
          (record.type === "frame-sent" || record.type === "frame-received") && !record.base64
            ? [{ type: record.type, message: JSON.parse(record.payload) as Message }]
            : [],
        );
        const isToken = ({ type, message }: (typeof order)[number]) =>
          type === "frame-received" && message.t === "resume" && typeof message.token === "string";
        const resumedAt = order.findIndex(
          ({ type, message }) => type === "frame-sent" && message.t === "resume",
        );
        const tokenAt = order.flatMap((frame, index) => (isToken(frame) ? [index] : []));
        expect(tokenAt.length, "the CLI's tokens").toBe(2);
        expect(tokenAt[0], "the first token came before the resume").toBeLessThan(resumedAt);
        expect(tokenAt[1], "the second token answered the resume").toBeGreaterThan(resumedAt);
        const all = received as Message[];
        // One attempt: the recipient's joins and every resume name the same one.
        const recipientSent = await recipientFrames("frame-sent");
        const attempts = new Set(
          [
            ...recipientSent.filter((message) => message.t === "join"),
            ...resumes,
            ...all.filter((message) => message.t === "resume" || message.t === "joined"),
          ].map((message) => message.attempt),
        );
        expect([...attempts], "attempt IDs").toHaveLength(1);
        // The recipient never saw the sender go while the CLI was sending. Once the file is
        // delivered the CLI closes its socket, and the server may tell the recipient so.
        expect(
          (await recipientFrames("frame-received", downloadAt)).filter(
            (message) => message.t === "host-gone",
          ),
          "host-gone",
        ).toHaveLength(0);
        // Each token is a key that only the `resume` frames about its link may carry, and the
        // server never logs it.
        const logs = (
          await Promise.all([serverStdoutLog, serverStderrLog].map((log) => readFile(log, "utf8")))
        ).join("\n");
        for (const [index, { token }] of (await tokens()).entries()) {
          expect(token).toMatch(/^[\w-]{22}$/);
          leaks.watchKey(`resume token ${index}`, String(token), "K", {
            link: id ?? "",
            frames: ["received resume", "sent resume"],
          });
          expect(
            logs.includes(String(token)),
            leakFailed(`resume token ${index} in the server log`),
          ).toBe(false);
        }
        // The CLI's own secret goes only in its `host` messages, the same in each (0215).
        if (hasCliAfter("0.28.0")) {
          const hosts = (sent as Message[]).filter((message) => message.t === "host");
          const owners = new Set(hosts.map((message) => message.owner));
          expect(owners.size, "the CLI's secrets").toBe(1);
          const owner = String([...owners][0]);
          expect(owner).toMatch(/^[\w-]{22}$/);
          leaks.watchKey("the CLI's owner", owner, "K", { frames: ["sent host"] });
          expect(logs.includes(owner), leakFailed("the CLI's owner in the server log")).toBe(false);
        }
        // The recipient's page holds its own token for the same attempt, under the same rule.
        const pageTokens = (await recipientFrames("frame-received")).filter(
          (message) => message.t === "resume" && typeof message.token === "string",
        );
        expect(pageTokens.length, "the recipient's tokens").toBeGreaterThan(0);
        for (const [index, { token }] of pageTokens.entries()) {
          leaks.watchKey(`recipient resume token ${index}`, String(token), "K", {
            link: id ?? "",
            frames: ["received resume", "sent resume"],
          });
        }
      }
    } finally {
      if (cli) {
        cli.child.kill();
        const ended = await cli.exited;
        // In memory only, never written to observations/; the link may appear once, on stdout.
        leaks.capture(cliOutputCaptures("cli", ended, printed));
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
}

// --wait counts the minutes the link may sit idle, and the window starts again when the recipient
// is offered the file. A recipient who sees Receive and never presses it is dropped when it runs
// out: the CLI ends with an error and the page says the sender is gone, not that the file was
// damaged.
test("the CLI drops an offer nobody takes within --wait", async ({
  demo,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    // 0.05 minutes: 3 s.
    cli = startCli(proxy.origin, proxy.cert, path, { args: ["--wait", "0.05"] });
    printed = await cli.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the CLI", secret);

    const recipient = await demo.open("recipient");
    await recipient.clock.install();
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(takeButton(recipient)).toBeVisible();

    const ended = await cli.exited;
    // 124: --wait ran out (docs/decisions/0057-command-exit-codes.md).
    expect(ended.code, ended.stderr).toBe(124);
    expect(ended.stderr).toContain("Nobody took the file in time.");
    expect(ended.stderr, leakFailed("a link's secret on stderr")).not.toContain(secret);
    await expect(
      recipient.getByRole("heading", { name: "Connecting to the sender…" }),
    ).toBeVisible();
    await recipient.clock.fastForward(15_000);
    await expect(
      recipient.getByRole("heading", { name: "The sender is no longer connected" }),
    ).toBeVisible();
    await expect(takeButton(recipient)).toHaveCount(0);
    await expect(recipient.getByText("Something went wrong with the transfer")).toHaveCount(0);
    await expect(recipient.getByText("What was sent didn't arrive intact")).toHaveCount(0);

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    // One close frame, 1000: the CLI exited only after it went out, so the server holds nothing.
    expect(closeCodes(await observed("cli").records(), proxy.origin)).toEqual([1000]);
    const records = await observed("cli").records();
    expectRecorded(records, proxy.origin);
    // The offer went out over the relayed signaling before --wait ran out.
    expect(new Set(framesOf(records, proxy.origin, "frame-sent").map((m) => m.t))).toContain(
      "relay",
    );
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      leaks.capture(cliOutputCaptures("cli", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// With several --to names (decision 0070) the CLI makes one link per name and prints them as
// `name<TAB>link` lines in --to order. Each recipient ends on its own: a declined link leaves the
// next `host` while the other recipient goes on, and the run ends once both have ended, with the
// declined code (20) since one was declined and the other delivered. The names stay in the
// CLI (decision 0070): they are watched, so the leak check fails if one reaches a request, a
// signaling frame or a server log line, and are allowed only in the CLI's stdout and stderr.
test("the CLI sends to two named recipients and combines how they end", async ({
  demo,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 28 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Build box")];
  const [annaName, boxName] = names as [string, string];
  let cli: Cli | undefined;
  let printed: string[] = [];
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    cli = startCli(proxy.origin, proxy.cert, path, { to: names });
    const links = await cli.links;
    expect([...links.keys()], "one line per name, in --to order").toEqual(names);
    printed = names.map((name) => links.get(name) ?? "");
    const [anna, box] = printed.map((printedLink) => {
      const link = new URL(printedLink);
      expect(link.origin, "the link names the origin the CLI was given").toBe(proxy.origin);
      const secret = link.hash.slice(1);
      expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
      leaks.watchKey("link secret from the CLI", secret);
      const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1] ?? "";
      expect(id, "the link's ID").toBeTruthy();
      return { link, secret, id };
    }) as [Linked, Linked];
    expect(box.id, "each name has its own link").not.toBe(anna.id);
    expect(box.secret, "each link has its own secret").not.toBe(anna.secret);

    // Build box opens its link and declines; its link leaves the next host, Anna's stays.
    const declining = await demo.open("build-box");
    await declining.goto(new URL(box.link.pathname + box.link.hash, baseURL).href);
    await declining.getByRole("button", { name: "Decline" }).click();
    await expect
      .poll(async () =>
        framesOf(await observed("cli").records(), proxy.origin, "frame-sent").some(
          (message) =>
            message.t === "host" &&
            message.links?.includes(anna.id) &&
            !message.links.includes(box.id),
        ),
      )
      .toBe(true);

    // Anna then downloads the file, which ends the run.
    const recipient = await demo.open("anna");
    await recipient.goto(new URL(anna.link.pathname + anna.link.hash, baseURL).href);
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

    const ended = await cli.exited;
    // 20: one declined, the other delivered (docs/decisions/0070-several-recipients-without-the-menu.md).
    expect(ended.code, ended.stderr).toBe(20);
    // Each link goes to stdout once, on its name's line, and nowhere else the CLI writes.
    expect(ended.stdout).toBe(`${annaName}\t${printed[0]}\n${boxName}\t${printed[1]}\n`);
    expect(ended.stderr).toContain(`${annaName}: delivered`);
    expect(ended.stderr).toContain(`${boxName}: declined the file.`);
    for (const { secret } of [anna, box]) {
      expect(ended.stderr, leakFailed("a link's secret on stderr")).not.toContain(secret);
    }

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    const records = await observed("cli").records();
    // One close frame, 1000, after the last recipient ended, though a link was removed before it.
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
    expect(
      framesOf(records, proxy.origin, "frame-sent").some(
        (message) =>
          message.t === "host" &&
          message.links?.includes(anna.id) &&
          message.links.includes(box.id),
      ),
      "a host message names both links",
    ).toBe(true);
    // The leak check covers this too; asserted here so a failure names the frame's direction.
    for (const direction of ["frame-sent", "frame-received"] as const) {
      const frames = JSON.stringify(framesOf(records, proxy.origin, direction));
      for (const name of names) {
        expect(frames, leakFailed(`a --to name in a ${direction} frame`)).not.toContain(name);
      }
    }
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      // In memory only, never written to observations/; each link may appear once, on stdout, and
      // the names anywhere in stdout and stderr.
      leaks.capture(cliOutputCaptures("cli", ended, printed, names));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

/** A link the CLI printed, with its secret and ID. */
interface Linked {
  link: URL;
  secret: string;
  id: string;
}

test("the CLI sends a secret text from stdin to the receive page", async ({
  actor,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  // Multi-line and not ASCII, as in the send page's secret box, and long enough that any 16 bytes of it count.
  const random = canary.fork("text");
  const text = `${base32Token(random, 40)}\n${base32Token(random, 40)} åäö €`;
  leaks.watchContent("text", text);
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    // The CLI drops the one line break that ends the piped text.
    cli = startCli(proxy.origin, proxy.cert, "--secret", { stdin: `${text}\n` });
    printed = await cli.link;
    const link = new URL(printed);
    expect(link.origin, "the link names the origin the CLI was given").toBe(proxy.origin);
    const secret = link.hash.slice(1);
    expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
    leaks.watchKey("link secret from the CLI", secret);

    // The recipient opens the link at the stack itself, not through the CLI's proxy.
    const { context, page } = await actor("recipient");
    await context.addInitScript(fakeSavePicker);
    await page.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(page.getByRole("heading", { name: SECRET_OFFER })).toBeVisible();
    if (hasCliAfter("0.9.0")) {
      // A bundle's offer doesn't say it holds a secret before Receive (0111).
      await expect(page.getByRole("heading", { name: "You've been sent something" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Show", exact: true })).toHaveCount(0);
    }
    await page.evaluate(() => Object.assign(globalThis, { saved: [] }));
    await showButton(page).click();
    const shown = page.getByRole("region", { name: "The secret", exact: true });
    await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
    await expect(page.getByRole("button", { name: "Copy secret" })).toBeVisible();
    // A secret never opens the save dialog.
    expect(await page.evaluate(() => (globalThis as { saved?: string[] }).saved)).toEqual([]);

    const ended = await cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // The link goes to stdout once, and nothing else does; the text goes nowhere on screen.
    expect(ended.stdout.trim()).toBe(printed);
    expect(ended.stderr, leakFailed("a link's secret on stderr")).not.toContain(secret);
    expect(ended.stdout, leakFailed("the text on stdout")).not.toContain(text);
    expect(ended.stderr, leakFailed("the text on stderr")).not.toContain(text);

    // The proxy sees the socket close a moment after the CLI has exited.
    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    // One close frame, 1000: the CLI exited only after it went out, so the server holds nothing.
    expect(closeCodes(await observed("cli").records(), proxy.origin)).toEqual([1000]);
    expectRecorded(await observed("cli").records(), proxy.origin);
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      // In memory only, never written to observations/; the link may appear once, on stdout.
      leaks.capture(cliOutputCaptures("cli", ended, printed));
    }
  }
});

test("the CLI sends two files and a secret on one link", async ({
  demo,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  // 0.11.0 sends several items on one link (0111).
  needsCliAfter("0.10.0");
  // Over a chunk, so the first file spans CHUNKs, and a small one.
  const files = [
    leaks.watch(canaryFile(canary.fork("first file"), { size: 48 * 1024 + 1 })),
    leaks.watch(canaryFile(canary.fork("second file"), { size: 321 })),
  ];
  const random = canary.fork("text");
  const text = `${base32Token(random, 40)}\n${base32Token(random, 40)} åäö €`;
  leaks.watchContent("text", text);
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const [first, second] = files.map((file) => join(dir, file.name));
    for (const file of files) {
      await writeFile(join(dir, file.name), file.bytes);
    }
    const proxy = await recordingProxy("cli", { sends: ["host", "relay", "refuse", "path"] });
    cli = startCli(proxy.origin, proxy.cert, second ?? "", {
      args: [first ?? "", "--secret"],
      stdin: `${text}\n`,
    });
    printed = await cli.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
    leaks.watchKey("link secret from the CLI", secret);

    // Without a folder picker, every item goes to memory: each file with its own Download.
    const recipient = await demo.open("recipient");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await takeButton(recipient).click();
    await expect(recipient.getByText("We checked it: this is exactly what was sent.")).toBeVisible({
      timeout: 60_000,
    });
    const downloads = recipient.getByRole("link", { name: "Download", exact: true });
    await expect(downloads).toHaveCount(2);
    const got: Record<string, string> = {};
    for (const i of [0, 1]) {
      const saving = recipient.waitForEvent("download");
      await downloads.nth(i).click();
      const saved = await saving;
      got[saved.suggestedFilename().normalize()] = sha256Hex(await readFile(await saved.path()));
    }
    expect(got).toEqual(
      Object.fromEntries(files.map((file) => [file.name, sha256Hex(file.bytes)])),
    );
    const shown = recipient.getByRole("region", { name: "The secret", exact: true });
    await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
    await expect(recipient.getByRole("button", { name: "Copy" })).toBeVisible();

    const ended = await cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // The link goes to stdout once, and nothing else does; the text goes nowhere on screen, and
    // with a secret in the transfer the CLI shows no progress.
    expect(ended.stdout.trim()).toBe(printed);
    expect(ended.stderr, leakFailed("a link's secret on stderr")).not.toContain(secret);
    expect(ended.stdout, leakFailed("the text on stdout")).not.toContain(text);
    expect(ended.stderr, leakFailed("the text on stderr")).not.toContain(text);
    expect(ended.stderr).not.toMatch(/\d+%/);
    expectRecorded(await observed("cli").records(), proxy.origin);
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      // In memory only, never written to observations/; the link may appear once, on stdout.
      leaks.capture(cliOutputCaptures("cli", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});
