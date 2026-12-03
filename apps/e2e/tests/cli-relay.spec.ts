import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Command,
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  startCommand,
} from "../src/command.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
import { commandOutputCaptures } from "../src/leaks/captures.ts";
import { coturnLog, serverStdoutLog } from "../src/paths.ts";
import { allocations, relayOnly, relayUp, since, sizeOf } from "../src/relay.ts";
import { download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file> --relay` command as a sender whose direct route stalls, so it grants its link
// the local coturn and the recipient's page joins again (decisions 0036 and 0041). On this
// loopback stack every direct route works, so the command's test-only hooks
// (apps/cli/src/test-hooks.ts) bind its ICE agent to 127.0.0.1, make it ignore the recipient's
// direct candidates and shorten its waits, and the recipient's page ignores the command's direct
// candidates (`relayCandidatesOnly`).
//
// What the attempt after the grant connects over isn't pinned. The command's ICE agent learns the
// page's address from the page's checks through coturn and, on one machine, can then reach it
// directly too. That pair outranks the relay one and wins now and then (1 run in 10 when this was
// written), and the command then reports `stun`. Pinning the relay route takes separate networks,
// as `pnpm e2e:networks` has (FID-591).
//
// As in cli-send.spec.ts, the command's `--origin` is a recording proxy in front of the stack
// (decision 0049): its floor check and every signaling frame both ways are recorded as the actor
// "command", scanned by the leak check and checked against the protocol, here with the `host` that
// carries `turnLinks` and the `refuse` the direct path never sends. Its stdout and stderr are
// scanned in memory. What stays unrecorded is its peer connection's UDP to the recipient and to
// coturn, as for a browser's peer connection, which no capture point of decision 0001 records
// either: only coturn's log, which the leak check scans, shows what the relay saw.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

test.beforeAll(({ playwright }) => relayUp(playwright));

/** The types the command may send, for the shape check of the recording proxy. */
const sends = ["host", "relay", "refuse", "path"] as const;

/** The hooks that make the command's direct route stall on loopback, then let the relay through. */
const stalling = {
  FIDANT_TEST_BIND_ADDRESS: "127.0.0.1",
  FIDANT_TEST_DROP_REMOTE: "direct",
  FIDANT_TEST_STALL_MS: "200",
};

/**
 * Init script: the page's peer connections ignore every candidate of the command but its relay
 * one, in the offer's SDP and trickled. The command ignores the page's candidates on an attempt
 * without the relay, but its ICE agent still answers the page's checks to its own 127.0.0.1
 * candidates (as peer-reflexive), so without this the first attempt connects before it stalls.
 */
function relayCandidatesOnly() {
  const relayed = (candidate: string | undefined) =>
    !candidate || / typ relay( |$)/.test(candidate);
  const Native = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Native {
    override setRemoteDescription(description: RTCSessionDescriptionInit) {
      const sdp = description.sdp
        ?.split("\r\n")
        .filter((line) => !line.startsWith("a=candidate:") || relayed(line))
        .join("\r\n");
      return super.setRemoteDescription(sdp === undefined ? description : { ...description, sdp });
    }
    override addIceCandidate(candidate?: RTCIceCandidateInit | null) {
      return relayed(candidate?.candidate)
        ? super.addIceCandidate(candidate ?? undefined)
        : Promise.resolve();
    }
  };
}

/** The server's log lines since `start` bytes that report a connection's path. */
const paths = async (start: number) =>
  (await since(serverStdoutLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.startsWith('{"event":"path"'));

test("the fidant command gets the relay for a link whose direct route stalls", async ({
  demo,
  leaks,
  canary,
  baseURL,
  browserName,
  observed,
  recordingProxy,
}) => {
  test.skip(
    browserName !== "chromium",
    "on loopback, a Firefox or WebKit page pairs directly with the command after the grant, so the command never uses the relay",
  );
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: Command | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("command", { sends });
    command = startCommand(proxy.origin, proxy.cert, path, { args: ["--relay"], env: stalling });
    printed = await command.link;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the command", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const recipient = await demo.open("recipient");
    await recipient.context().addInitScript(relayCandidatesOnly);
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible({
      timeout: 15_000,
    });
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

    const ended = await command.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Connected");
    expect(ended.stderr).toContain("Delivered");
    expect(ended.stderr).not.toContain(secret);

    // The first attempt stalled, which the command reports as `failed`, and the attempt after the
    // grant connected (see the top of this file for why its path isn't pinned to `relay`).
    await expect.poll(async () => (await paths(stdoutStart)).length).toBe(2);
    const [stalled, granted] = await paths(stdoutStart);
    expect(stalled).toBe('{"event":"path","path":"failed"}');
    expect(granted).toMatch(/^\{"event":"path","path":"(relay|stun)"\}$/);
    // The granted attempt allocated a relay address on coturn, apart from the server's relay checks.
    expect((await allocations(coturnStart)).length).toBeGreaterThan(0);

    // The proxy recorded the grant: a `host` that lists the link in `turnLinks`.
    await expect
      .poll(async () => closed(await observed("command").records(), proxy.origin))
      .toBe(true);
    // One close frame, 1000: the command exited only after it went out, so the server holds nothing.
    expect(closeCodes(await observed("command").records(), proxy.origin)).toEqual([1000]);
    const records = await observed("command").records();
    expectRecorded(records, proxy.origin);
    const sent = framesOf(records, proxy.origin, "frame-sent");
    expect(
      sent.some((message) => message.t === "host" && message.turnLinks?.includes(id ?? "")),
      "a host message grants the link the relay",
    ).toBe(true);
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

// Today a recipient that can use only the relay can't reach the command: after the stall the
// command's own connection gets TURN, but the recipient's page joins again without it, so it has
// no candidate at all, and the command's relay is never asked to permit an address. FID-533 didn't
// change that: the command still can't restart ICE and recovers a drop with a new attempt
// (decision 0050), which joins as this one does. FID-564 (the recipient reserves its own relay
// address on a granted join) turns this into a delivery; this test then changes with it.
//
// How the attempts end depends on the engine (FID-609). With no candidate at all, Chromium's and
// WebKit's ICE agents stay `new` and wait, so the command's stall grants the relay, the page joins
// again and the command's setup timeout refuses that attempt with "drop". Firefox's agent fails at
// once instead, and the page gives up on each attempt before the command's waits run out: it leaves
// before the command's timeout, and now and then before its stall too, so the command may never
// grant the relay. That is an artifact of `relayOnly` leaving the page no TURN URL before the
// grant (a real relay-only recipient still has host candidates, whose checks take time), so in
// Firefox only what holds in every engine is checked. FID-564 gives the page a relay candidate of
// its own on the granted join, which ends this difference.
test("a recipient that can use only the relay can't reach the fidant command yet", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  observed,
  recordingProxy,
}) => {
  /** Whether the page's ICE agent waits with no candidate, so the command's waits run out first. */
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
    leaks.watchKey("link secret from the command", link.hash.slice(1));
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    // The granted attempt times out on the command's side, which refuses it, and the page stops;
    // in Firefox the page stops by itself (see above).
    await expect(
      recipient.getByRole("heading", { name: "Couldn't connect to the sender's computer" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      recipient.getByText("Your two computers couldn't reach each other."),
    ).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Download" })).toHaveCount(0);

    // Every attempt the command reported failed. Where the page waits, the first stalled and got
    // the grant, and the command's granted connection allocated a relay address.
    const reported = await paths(stdoutStart);
    expect(
      reported.every((line) => line === '{"event":"path","path":"failed"}'),
      reported.join("\n"),
    ).toBe(true);
    if (pageWaits) {
      expect(reported.length).toBeGreaterThan(0);
      expect((await allocations(coturnStart)).length).toBeGreaterThan(0);
    }
    // Nothing asked coturn to let a peer through.
    const coturn = (await since(coturnLog, coturnStart)).toString();
    expect(coturn).not.toContain("CREATE_PERMISSION");
    // The command keeps the link open for another try.
    expect(command.child.exitCode).toBeNull();

    // In every engine the command got the page's join and answered it over signaling, and refused
    // nothing but for the grant or a timeout. Where the page waits, the proxy recorded the grant
    // and the command's refusal of the attempt that timed out.
    const records = await observed("command").records();
    expectRecorded(records, proxy.origin);
    const sent = framesOf(records, proxy.origin, "frame-sent");
    expect(
      framesOf(records, proxy.origin, "frame-received").some(
        (message) => message.t === "joined" && message.link === id,
      ),
      "the command got the page's join",
    ).toBe(true);
    expect(
      sent.some((message) => message.t === "relay" && message.link === id),
      "the command signaled to the page",
    ).toBe(true);
    expect(
      sent.every(
        (message) => message.t !== "refuse" || ["turn", "drop"].includes(message.reason ?? ""),
      ),
      "the command refused only for the grant or a timeout",
    ).toBe(true);
    if (pageWaits) {
      expect(
        sent.some((message) => message.t === "host" && message.turnLinks?.includes(id ?? "")),
        "a host message grants the link the relay",
      ).toBe(true);
      expect(
        sent.filter((message) => message.t === "refuse").map((message) => message.reason),
        "the command refused the attempt that timed out",
      ).toContain("drop");
    }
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
