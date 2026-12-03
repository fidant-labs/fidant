import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { closeCodes, closed, expectRecorded, framesOf, startMenu } from "../src/command.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
import { menuScreenCaptures } from "../src/leaks/captures.ts";
import { coturnLog, serverStdoutLog } from "../src/paths.ts";
import {
  allocations,
  relayCandidatesOnly,
  relayUp,
  reportedPaths,
  sizeOf,
  stalling,
} from "../src/relay.ts";
import type { Terminal } from "../src/terminal.ts";
import { download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file>` command's menu, run in a pseudo-terminal (src/terminal.ts), with the relay
// refused: a link whose direct route stalls asks the sender to allow our relay, the menu rings
// once and says so, and `r` allows it for that link, so the recipient's page joins again and gets
// the file (decisions 0036 and 0041). As in cli-relay.spec.ts, the command's test hooks and the
// page's `relayCandidatesOnly` make the direct route stall on this loopback stack, and what the
// attempt after the grant connects over isn't pinned (FID-591).
//
// The command's `--origin` is a recording proxy in front of the stack (decision 0049), so its
// signaling is recorded and checked as in cli-relay.spec.ts. Its terminal output is scanned in
// memory with `menuScreenCaptures`: on the menu's screen the link it showed and the file's name
// are the sender's own and masked, and the summary it leaves in the scrollback is scanned as is.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

test.beforeAll(({ playwright }) => relayUp(playwright));

/** The types the command may send, for the shape check of the recording proxy. */
const sends = ["host", "relay", "refuse", "path"] as const;

const down = "\x1b[B";
const enter = "\r";

test("the fidant menu allows the relay for a link that asks", async ({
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
    "on loopback, a Firefox or WebKit page pairs directly with the command after the grant (see cli-relay.spec.ts)",
  );
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let menu: Terminal | undefined;
  let shown: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("command", { sends });
    menu = startMenu(proxy.origin, proxy.cert, path, { to: ["bob"], env: stalling });

    // Setup, drawn after raw mode, so keys typed now arrive as keys. The relay row is first, then
    // From, bob, Add recipient and Start sending.
    await menu.waitFor(/\( \) Ask when a link can't connect directly/);
    await menu.press(`${down.repeat(4)}${enter}`);
    await menu.waitFor(/Our relay: asked per link/);
    // The header is drawn before the sender starts and adds bob, and a key typed before that has no
    // link to act on. This notice is drawn only after both.
    await menu.waitFor(/Select a recipient and press c to copy/);

    // The cursor is on bob: s shows the link, drawn whole on one line.
    await menu.press("s");
    const [, printed = ""] = await menu.waitFor(/(https:\/\/\S+\/r\/\S+#\S+)\s/);
    shown = printed;
    const link = new URL(printed);
    const secret = link.hash.slice(1);
    leaks.watchKey("link secret from the command", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const recipient = await demo.open("recipient");
    await recipient.context().addInitScript(relayCandidatesOnly);
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);

    // The direct route stalls, and the link asks instead of getting the relay.
    await menu.waitFor(/no direct route · r allows our relay/);
    await menu.waitFor(
      /bob's link couldn't connect directly\. Select it and press r to allow our relay\./,
    );
    await expect
      .poll(async () => reportedPaths(stdoutStart))
      .toEqual(['{"event":"path","path":"failed"}']);
    const asked = framesOf(await observed("command").records(), proxy.origin, "frame-sent");
    expect(
      asked.filter((message) => message.t === "host" && (message.turnLinks ?? []).length > 0),
      "no link has the relay before r",
    ).toEqual([]);
    expect(
      asked.filter((message) => message.t === "refuse"),
      "nothing refused before r",
    ).toEqual([]);

    await menu.press("r");
    await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible({
      timeout: 15_000,
    });
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await menu.waitFor(/delivered ✓/);

    // Every recipient has the file, so q quits at once.
    await menu.press("q");
    const ended = await menu.exited;
    expect(ended.code, ended.transcript).toBe(0);
    // What the menu leaves in the scrollback, after it leaves the alternate screen.
    const scrollback = stripVTControlCharacters(
      ended.transcript.slice(ended.transcript.lastIndexOf("\x1b[?1049l")),
    );
    expect(scrollback).toMatch(/^bob: delivered ✓/m);
    expect(scrollback, "the summary holds no link").not.toContain(secret);
    expect(ended.transcript.split("\x07").length - 1, "the menu rang once").toBe(1);

    // The first attempt stalled and the attempt after r connected, with a relay address on coturn
    // (see cli-relay.spec.ts for why its path isn't pinned to `relay`).
    await expect.poll(async () => (await reportedPaths(stdoutStart)).length).toBe(2);
    expect((await reportedPaths(stdoutStart))[1]).toMatch(
      /^\{"event":"path","path":"(relay|stun)"\}$/,
    );
    expect((await allocations(coturnStart)).length).toBeGreaterThan(0);

    // r granted the link the relay with a `host` that lists it in `turnLinks`, then refused the
    // stalled attempt with `turn`, so the page joined again.
    await expect
      .poll(async () => closed(await observed("command").records(), proxy.origin))
      .toBe(true);
    const records = await observed("command").records();
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
    const sent = framesOf(records, proxy.origin, "frame-sent");
    const grant = sent.findIndex(
      (message) => message.t === "host" && message.turnLinks?.includes(id ?? ""),
    );
    expect(grant, "a host message grants the link the relay").toBeGreaterThan(-1);
    expect(
      sent.filter((message) => message.t === "refuse").map((message) => message.reason),
      "one refusal, for the grant",
    ).toEqual(["turn"]);
    expect(
      sent.findIndex((message) => message.t === "refuse"),
      "the refusal follows the grant",
    ).toBeGreaterThan(grant);
  } finally {
    if (menu) {
      // Ends the menu if a step failed; after q it resolves with how the menu ended.
      const ended = await menu.kill();
      // In memory only, never written to observations/.
      leaks.capture(
        menuScreenCaptures("menu", ended.transcript, {
          links: shown ? [shown] : [],
          names: [file.name],
        }),
      );
    }
    await rm(dir, { recursive: true, force: true });
  }
});
