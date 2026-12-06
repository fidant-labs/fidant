import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Command,
  expectRecorded,
  framesOf,
  hasCommandAfter,
  startCommand,
} from "../src/command.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
import { commandOutputCaptures } from "../src/leaks/captures.ts";
import { coturnLog, serverStdoutLog } from "../src/paths.ts";
import { allocations, peerList, relayOnly, relayUp, since, sizeOf } from "../src/relay.ts";
import { download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file> --relay` command as a sender to a recipient that can use only the relay
// (decisions 0036, 0041 and 0097). The command's test-only hooks (apps/cli/src/test-hooks.ts)
// shorten its stall delay and setup timeout. The page may use only relay candidates, so its first
// attempt, which starts STUN only, has none and stalls; the command grants the link its relay, and
// the page joins again with the relay from the start (decision 0097), so the file goes through its
// own relay address. That the command's own side runs over its relay can't be pinned on this
// loopback stack, where every direct route works; `pnpm e2e:networks` pins it ("the fidant
// command" in tests/networks.spec.ts, FID-591).
//
// As in cli-send.spec.ts, the command's `--origin` is a recording proxy in front of the stack
// (decision 0049): its floor check and every signaling frame both ways are recorded as the actor
// "command", scanned by the leak check and checked against the protocol, here with the `host` that
// carries `turnLinks` and the `refuse` the direct path never sends. Its stdout and stderr are
// scanned in memory. What stays unrecorded is its peer connection's UDP to coturn, as for a
// browser's peer connection, which no capture point of decision 0001 records either: only coturn's
// log, which the leak check scans, shows what the relay saw.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

test.beforeAll(({ playwright }) => relayUp(playwright));

/** The types the command may send, for the shape check of the recording proxy. */
const sends = ["host", "relay", "refuse", "path"] as const;

/** The server's log lines since `start` bytes that report a connection's path. */
const paths = async (start: number) =>
  (await since(serverStdoutLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.startsWith('{"event":"path"'));

// How the first attempt ends depends on the engine (FID-609). With no candidate at all, Chromium's
// and WebKit's ICE agents stay `new` and wait, so the command's stall always grants the relay.
// Firefox's agent fails at once instead, and now and then before the command's stall, so the
// command never grants the relay and the page stops. That is an artifact of `relayOnly` leaving
// the page no TURN URL before the grant (a real relay-only recipient still has host candidates,
// whose checks take time), so in Firefox the delivery is checked only when the grant came.
test("a recipient that can use only the relay gets the file from the fidant command", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  observed,
  recordingProxy,
}) => {
  /** Whether the page's ICE agent waits with no candidate, so the command's stall comes first. */
  const pageWaits = browserName !== "firefox";
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: Command | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("command", { sends });
    command = startCommand(proxy.origin, proxy.cert, path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    printed = await command.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the command", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    const stopped = recipient.getByRole("heading", {
      name: "Couldn't connect to the sender's computer",
    });
    const offered = recipient.getByRole("button", { name: "Download" });
    await expect(offered.or(stopped)).toBeVisible({ timeout: 15_000 });
    const records = async () => {
      const recorded = await observed("command").records();
      expectRecorded(recorded, proxy.origin);
      return recorded;
    };
    if (!pageWaits && (await stopped.isVisible())) {
      // Firefox gave up before the command's stall (see above): only what holds in every engine.
      const recorded = await records();
      expect(
        framesOf(recorded, proxy.origin, "frame-received").some(
          (message) => message.t === "joined" && message.link === id,
        ),
        "the command got the page's join",
      ).toBe(true);
      return;
    }

    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    const ended = await command.exited;
    // Compared as booleans, so a failure message never prints the key, and first, so the checks
    // below that print stderr only run once stderr is known to hold no key.
    expect(ended.stderr.includes(secret), "the secret on stderr").toBe(false);
    expect(ended.stdout.trim() === printed, "stdout is the printed link alone").toBe(true);
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");

    // The page's granted attempt ran over its own relay address, which coturn allocated. The
    // command reported the stalled attempts as failed, then the one that connected as `relay`,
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
        hasCommandAfter("0.3.0")
          ? /^\{"event":"path","path":"relay"\}$/
          : /^\{"event":"path","path":"(relay|stun)"\}$/,
      );
    const reported = await paths(stdoutStart);
    expect(
      reported.slice(0, -1).every((line) => line === '{"event":"path","path":"failed"}'),
      reported.join("\n"),
    ).toBe(true);

    // The proxy recorded the grant, and the command refused nothing but for it.
    const sent = framesOf(await records(), proxy.origin, "frame-sent");
    expect(
      sent.some((message) => message.t === "host" && message.turnLinks?.includes(id ?? "")),
      "a host message grants the link the relay",
    ).toBe(true);
    expect(
      sent.filter((message) => message.t === "refuse").map((message) => message.reason),
      "the command refused only for the grant",
    ).toEqual(["turn"]);
  } finally {
    if (command) {
      command.child.kill();
      const ended = await command.exited;
      // In memory only, never written to observations/; the link may appear once, on stdout.
      leaks.capture(commandOutputCaptures("command", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// FID-719: the page keeps the grant in the tab's session storage, so after a reload its first
// attempt still starts with the relay. Without it the page would start STUN only, gather nothing,
// and wait for a restart-offer the command can't send. Firefox can stop before the grant (above).
test("a relay-only recipient that reloads after the grant still gets the file", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  recordingProxy,
}) => {
  test.skip(browserName === "firefox", "Firefox can stop before the command's stall (FID-609)");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: Command | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("command", { sends });
    command = startCommand(proxy.origin, proxy.cert, path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    printed = await command.link;
    const link = new URL(printed);
    leaks.watchKey("link secret from the command", link.hash.slice(1));

    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible({
      timeout: 15_000,
    });
    await recipient.reload();

    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    // The reloaded page had TURN and ran over its own relay; the command can't send a restart-offer,
    // so the TURN URLs came from the start of the attempt.
    expect((await peerList(recipient, "iceUrls"))?.some((url) => url.startsWith("turn:"))).toBe(
      true,
    );
    expect(await peerList(recipient, "relayPaths")).toEqual([
      browserName === "webkit" ? "relay/" : "relay/udp",
    ]);
    const ended = await command.exited;
    expect(ended.code, "the command's exit code").toBe(0);
  } finally {
    if (command) {
      command.child.kill();
      const ended = await command.exited;
      leaks.capture(commandOutputCaptures("command", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});
