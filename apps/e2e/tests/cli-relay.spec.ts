import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Cli, expectRecorded, framesOf, startCli } from "../src/cli.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { coturnLog, serverStdoutLog } from "../src/paths.ts";
import { allocations, relayOnly, relayUp, since, sizeOf } from "../src/relay.ts";
import { test } from "../src/transfer.ts";

// The CLI (`fidant <file> --relay`) as a sender to a recipient that can use only the relay
// (decisions 0036 and 0041). The CLI's test-only hooks (apps/cli/src/test-hooks.ts) shorten its
// stall delay and setup timeout. That the CLI delivers a file over its relay once its direct
// route stalls isn't checked here: on this loopback stack every direct route works, so the route
// can't be pinned. `pnpm e2e:networks` pins it behind a symmetric NAT ("the CLI" in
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

// Today a recipient that can use only the relay can't reach the CLI: after the stall the
// CLI's own connection gets TURN, but the recipient's page joins again without it, so it has
// no candidate at all, and the CLI's relay is never asked to permit an address. FID-533 didn't
// change that: the CLI still can't restart ICE and recovers a drop with a new attempt
// (decision 0050), which joins as this one does. FID-564 (the recipient reserves its own relay
// address on a granted join) turns this into a delivery; this test then changes with it.
//
// How the attempts end depends on the engine (FID-609). With no candidate at all, Chromium's and
// WebKit's ICE agents stay `new` and wait, so the CLI's stall grants the relay, the page joins
// again and the CLI's setup timeout refuses that attempt with "drop". Firefox's agent fails at
// once instead, and the page gives up on each attempt before the CLI's waits run out: it leaves
// before the CLI's timeout, and now and then before its stall too, so the CLI may never
// grant the relay. That is an artifact of `relayOnly` leaving the page no TURN URL before the
// grant (a real relay-only recipient still has host candidates, whose checks take time), so in
// Firefox only what holds in every engine is checked. FID-564 gives the page a relay candidate of
// its own on the granted join, which ends this difference.
test("a recipient that can use only the relay can't reach the CLI yet", async ({
  actor,
  leaks,
  canary,
  baseURL,
  browserName,
  observed,
  recordingProxy,
}) => {
  /** Whether the page's ICE agent waits with no candidate, so the CLI's waits run out first. */
  const pageWaits = browserName !== "firefox";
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
    leaks.watchKey("link secret from the CLI", link.hash.slice(1));
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the CLI's proxy.
    const recipient = await relayOnly(actor, "recipient", "udp");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    // The granted attempt times out on the CLI's side, which refuses it, and the page stops;
    // in Firefox the page stops by itself (see above).
    await expect(
      recipient.getByRole("heading", { name: "Couldn't connect to the sender's computer" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      recipient.getByText("Your two computers couldn't reach each other."),
    ).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Download" })).toHaveCount(0);

    // Every attempt the CLI reported failed. Where the page waits, the first stalled and got
    // the grant, and the CLI's granted connection allocated a relay address.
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
    // The CLI keeps the link open for another try.
    expect(cli.child.exitCode).toBeNull();

    // In every engine the CLI got the page's join and answered it over signaling, and refused
    // nothing but for the grant or a timeout. Where the page waits, the proxy recorded the grant
    // and the CLI's refusal of the attempt that timed out.
    const records = await observed("cli").records();
    expectRecorded(records, proxy.origin);
    const sent = framesOf(records, proxy.origin, "frame-sent");
    expect(
      framesOf(records, proxy.origin, "frame-received").some(
        (message) => message.t === "joined" && message.link === id,
      ),
      "the CLI got the page's join",
    ).toBe(true);
    expect(
      sent.some((message) => message.t === "relay" && message.link === id),
      "the CLI signaled to the page",
    ).toBe(true);
    expect(
      sent.every(
        (message) => message.t !== "refuse" || ["turn", "drop"].includes(message.reason ?? ""),
      ),
      "the CLI refused only for the grant or a timeout",
    ).toBe(true);
    if (pageWaits) {
      expect(
        sent.some((message) => message.t === "host" && message.turnLinks?.includes(id ?? "")),
        "a host message grants the link the relay",
      ).toBe(true);
      expect(
        sent.filter((message) => message.t === "refuse").map((message) => message.reason),
        "the CLI refused the attempt that timed out",
      ).toContain("drop");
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
