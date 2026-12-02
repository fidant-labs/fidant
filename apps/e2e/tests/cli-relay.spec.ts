import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Command, startCommand } from "../src/command.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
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
// The harness records the recipient's page, the server's stdout and stderr and coturn's log, not
// the command's own sockets: its signaling WebSocket and its peer connection's UDP to the
// recipient and to coturn. So the leak checks here don't cover those. FID-566 records the
// signaling half.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

test.beforeAll(({ playwright }) => relayUp(playwright));

/** The stack's own certificate, which the command trusts here instead of a recording proxy's. */
const stackCert = () => process.env.FIDANT_E2E_SERVER_CERT ?? "";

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
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    command = startCommand(new URL(baseURL ?? "").origin, stackCert(), path, {
      args: ["--relay"],
      env: stalling,
    });
    const printed = await command.link;
    const secret = new URL(printed).hash.slice(1);
    leaks.watchKey("link secret from the command", secret);

    const recipient = await demo.open("recipient");
    await recipient.context().addInitScript(relayCandidatesOnly);
    await recipient.goto(printed);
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
  } finally {
    if (command) {
      command.child.kill();
      await command.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// Today a recipient that can use only the relay can't reach the command: after the stall the
// command's own connection gets TURN, but the recipient's page joins again without it, so it has
// no candidate at all, and the command's relay is never asked to permit an address. FID-564 (the
// recipient reserves its own relay address on a granted join) and FID-533 (an ICE restart in the
// command) turn this into a delivery; this test then changes with them.
test("a recipient that can use only the relay can't reach the fidant command yet", async ({
  actor,
  leaks,
  canary,
  baseURL,
}) => {
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: Command | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    command = startCommand(new URL(baseURL ?? "").origin, stackCert(), path, {
      args: ["--relay"],
      env: { FIDANT_TEST_STALL_MS: "200", FIDANT_TEST_SETUP_TIMEOUT_MS: "1500" },
    });
    const printed = await command.link;
    leaks.watchKey("link secret from the command", new URL(printed).hash.slice(1));

    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(printed);
    // The granted attempt times out on the command's side, which refuses it, and the page stops.
    await expect(
      recipient.getByRole("heading", { name: "Couldn't connect to the sender's computer" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      recipient.getByText("Your two computers couldn't reach each other."),
    ).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Download" })).toHaveCount(0);

    // Every attempt the command reported failed; the first stalled and got the grant.
    const reported = await paths(stdoutStart);
    expect(reported.length).toBeGreaterThan(0);
    expect(new Set(reported)).toEqual(new Set(['{"event":"path","path":"failed"}']));
    // The command's granted connection allocated a relay address, and nothing asked coturn to
    // let a peer through it.
    expect((await allocations(coturnStart)).length).toBeGreaterThan(0);
    const coturn = (await since(coturnLog, coturnStart)).toString();
    expect(coturn).not.toContain("CREATE_PERMISSION");
    // The command keeps the link open for another try.
    expect(command.child.exitCode).toBeNull();
  } finally {
    if (command) {
      command.child.kill();
      await command.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
