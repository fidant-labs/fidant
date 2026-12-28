import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Cli,
  expectRecorded,
  framesOf,
  hasCliAfter,
  needsCliAfter,
  startCli,
} from "../src/cli.ts";
import { canaryFile, cuttableSignal, expect } from "../src/fixtures.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { leakFailed } from "../src/leaks/report.ts";
import { coturnLog, serverStdoutLog } from "../src/paths.ts";
import { allocations, peerList, relayOnly, relayUp, since, sizeOf } from "../src/relay.ts";
import { download, sha256Hex, takeButton, test } from "../src/transfer.ts";

// The CLI (`fidant <file> --relay`) as a sender to a recipient that can use only the relay
// (decisions 0036, 0041 and 0097). The CLI's test-only hooks (apps/cli/src/test-hooks.ts)
// shorten its stall delay and setup timeout. The page may use only relay candidates, so its first
// attempt, which starts STUN only, has none and stalls; the CLI grants the link its relay, and
// the page joins again with the relay from the start (decision 0097), so the file goes through its
// own relay address. That the CLI's own side runs over its relay can't be pinned on this
// loopback stack, where every direct route works; `pnpm e2e:networks` pins it ("the CLI" in
// tests/networks.spec.ts, FID-591).
//
// As in cli-send.spec.ts, the CLI's `--origin` is a recording proxy in front of the stack
// (decision 0049): its floor check and every signaling frame both ways are recorded as the actor
// "cli", scanned by the leak check and checked against the protocol, here with the `host` that
// carries `turnLinks` and the `refuse` the direct path never sends. Its stdout and stderr are
// scanned in memory. What stays unrecorded is its peer connection's UDP to coturn, as for a
// browser's peer connection, which no capture point of decision 0001 records either: only coturn's
// log, which the leak check scans, shows what the relay saw.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

test.beforeAll(({ playwright }) => relayUp(playwright));

/** The types the CLI may send, for the shape check of the recording proxy. */
const sends = ["host", "relay", "refuse", "path"] as const;

/** The server's log lines since `start` bytes that report a connection's path. */
const paths = async (start: number) =>
  (await since(serverStdoutLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.startsWith('{"event":"path"'));

// With no candidate at all before the grant, Chromium's and WebKit's ICE agents stay `new` and
// Firefox's fails at once. The page holds that until its own 3 s stall (0166), so the CLI's grant
// comes first in every engine.
test("a recipient that can use only the relay gets the file from the CLI", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  observed,
  recordingProxy,
}) => {
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    cli = startCli(proxy.origin, proxy.cert, path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    printed = await cli.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the CLI", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the CLI's proxy.
    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(takeButton(recipient)).toBeVisible({ timeout: 15_000 });
    const records = async () => {
      const recorded = await observed("cli").records();
      expectRecorded(recorded, proxy.origin);
      return recorded;
    };

    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    const ended = await cli.exited;
    // Compared as booleans, so a failure message never prints the key, and first, so the checks
    // below that print stderr only run once stderr is known to hold no key.
    expect(ended.stderr.includes(secret), leakFailed("the secret on stderr")).toBe(false);
    expect(ended.stdout.trim() === printed, "stdout is the printed link alone").toBe(true);
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered: ");

    // The page's granted attempt ran over its own relay address, which coturn allocated. The
    // CLI reported the stalled attempts as failed, then the one that connected as `relay`,
    // also when the page's relay address reached it as a peer-reflexive candidate before the page
    // signaled it (seen in Firefox, FID-720). A release up to 0.3.0 reads only candidate types,
    // so it may report `stun` then.
    // WebKit's stats name no protocol; relayOnly offers only the UDP TURN URLs.
    expect(await peerList(recipient, "relayPaths")).toEqual([
      browserName === "webkit" ? "relay/" : "relay/udp",
    ]);
    expect((await allocations(coturnStart)).length, "coturn allocations").toBeGreaterThan(0);
    await expect
      .poll(async () => (await paths(stdoutStart)).at(-1))
      .toMatch(
        hasCliAfter("0.3.0")
          ? /^\{"event":"path","path":"relay"\}$/
          : /^\{"event":"path","path":"(relay|stun)"\}$/,
      );
    const reported = await paths(stdoutStart);
    expect(
      reported.slice(0, -1).every((line) => line === '{"event":"path","path":"failed"}'),
      reported.join("\n"),
    ).toBe(true);

    // The proxy recorded the grant, and the CLI refused nothing but for it.
    const sent = framesOf(await records(), proxy.origin, "frame-sent");
    expect(
      sent.some((message) => message.t === "host" && message.turnLinks?.includes(id ?? "")),
      "a host message grants the link the relay",
    ).toBe(true);
    expect(
      sent.filter((message) => message.t === "refuse").map((message) => message.reason),
      "the CLI refused only for the grant",
    ).toEqual(["turn"]);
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

test("without --relay the CLI names it when a recipient can use only the relay", async ({
  actor,
  leaks,
  canary,
  baseURL,
  recordingProxy,
}) => {
  needsCliAfter("0.29.0");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 101 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    cli = startCli(proxy.origin, proxy.cert, path, {
      args: ["--wait", "0.05"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    printed = await cli.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the CLI", secret);
    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    const ended = await cli.exited;
    expect(ended.stderr.includes(secret), leakFailed("the secret on stderr")).toBe(false);
    expect(ended.code, ended.stderr).toBe(124);
    expect(ended.stderr).toContain(
      "To allow our relay, run this again with --relay and send them the new link.",
    );
  } finally {
    if (cli) {
      cli.child.kill();
      leaks.capture(cliOutputCaptures("cli", await cli.exited, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// FID-719: the page keeps the grant in the tab's session storage, so after a reload its first
// attempt still starts with the relay. Without it the page would start STUN only, gather nothing,
// and wait for a restart-offer the CLI can't send.
test("a relay-only recipient that reloads after the grant still gets the file", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  recordingProxy,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let cli: Cli | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    cli = startCli(proxy.origin, proxy.cert, path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    printed = await cli.link;
    const link = new URL(printed);
    leaks.watchKey("link secret from the CLI", link.hash.slice(1));

    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(takeButton(recipient)).toBeVisible({
      timeout: 15_000,
    });
    await recipient.reload();

    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    // The reloaded page had TURN and ran over its own relay; the CLI can't send a restart-offer,
    // so the TURN URLs came from the start of the attempt.
    expect((await peerList(recipient, "iceUrls"))?.some((url) => url.startsWith("turn:"))).toBe(
      true,
    );
    expect(await peerList(recipient, "relayPaths")).toEqual([
      browserName === "webkit" ? "relay/" : "relay/udp",
    ]);
    const ended = await cli.exited;
    expect(ended.code, "the CLI's exit code").toBe(0);
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      leaks.capture(cliOutputCaptures("cli", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// FID-996: the CLI's `refused` with `turn` goes to a socket that died, so the page learns of the
// grant from the `joined` of its next attempt. Started STUN only, that attempt would gather nothing.
test("a relay-only recipient whose socket died before the grant gets the file without a click", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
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
    const proxy = await recordingProxy("cli", { sends });
    cli = startCli(proxy.origin, proxy.cert, path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "1500" },
    });
    printed = await cli.link;
    const link = new URL(printed);
    leaks.watchKey("link secret from the CLI", link.hash.slice(1));
    const cliFrames = async (direction: "frame-sent" | "frame-received", t: string) =>
      framesOf(await observed("cli").records(), proxy.origin, direction).filter(
        (message) => message.t === t,
      );

    const recipient = await relayOnly(actor, "recipient", "udp");
    const socket = await cuttableSignal(recipient);
    await recipient.clock.install();
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    // Its version marker, its commit and its answer, which starts the CLI's stall.
    await expect
      .poll(async () => (await cliFrames("frame-received", "relay")).length)
      .toBeGreaterThanOrEqual(3);
    await socket.cut();
    expect(await cliFrames("frame-sent", "refuse"), "the socket died before the grant").toEqual([]);
    await expect
      .poll(async () => (await cliFrames("frame-sent", "refuse")).map((message) => message.reason))
      .toEqual(["turn"]);
    // The page joins again after its retry delay and, while the server still held the old socket,
    // 5 s after `busy`, on its faked clock.
    await expect(async () => {
      await recipient.clock.fastForward(1000);
      await expect(takeButton(recipient)).toBeVisible({ timeout: 1000 });
    }).toPass();

    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    expect(await peerList(recipient, "relayPaths")).toEqual([
      browserName === "webkit" ? "relay/" : "relay/udp",
    ]);
    const ended = await cli.exited;
    expect(ended.code, "the CLI's exit code").toBe(0);
  } finally {
    if (cli) {
      cli.child.kill();
      const ended = await cli.exited;
      leaks.capture(cliOutputCaptures("cli", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});
