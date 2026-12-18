import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  closeCodes,
  closed,
  expectRecorded,
  framesOf,
  hasCliAfter,
  needsCliAfter,
  startMenu,
} from "../src/cli.ts";
import { canaryFile, expect, makeName } from "../src/fixtures.ts";
import { cliOutputCaptures, menuScreenCaptures } from "../src/leaks/captures.ts";
import { serverStdoutLog } from "../src/paths.ts";
import { reportedPaths, sizeOf } from "../src/relay.ts";
import {
  maskError,
  shellQuote,
  type Terminal,
  type TerminalEnded,
  withoutKey,
} from "../src/terminal.ts";
import { download, recipientNumber, sha256Hex, takeButton, test } from "../src/transfer.ts";

// The CLI's menu (`fidant <file>`), run in a pseudo-terminal (src/terminal.ts), over the direct
// route on this loopback stack, with no test hooks (decision 0041). The spec starts sending from
// the setup screen, shows bob's link with `v`, and the recipient's page gets the file. The relay
// is left at "ask per link", but the direct route connects, so the menu never asks: no bell, no
// grant and no refusal.
//
// The CLI's `--origin` is a recording proxy in front of the stack (decision 0049), so its
// signaling is recorded and checked as in cli-send.spec.ts. Its terminal output is scanned in
// memory with `menuScreenCaptures`: on the menu's screen the link it showed and the file's name
// are the sender's own and masked, and the summary it leaves in the scrollback is scanned as is.
// Its stderr, kept out of the terminal (src/terminal.ts), is scanned with nothing masked. The
// screen holds the link with its key, so no check prints the screen or the transcript, and a
// failure's message is printed with the key masked.
//
// The last test runs `fidant <file> --to <name> --print-links` with no menu: stdin and stderr on
// the terminal and stdout in a file, so + adds a recipient on a Name: line (decision 0080). Its
// transcript is then the CLI's stderr, names and status lines but never a link, and is
// scanned with only the names masked. A last one checks that + is off with stderr in a file or
// the CLI in the background, and scans the stderr and transcript of each the same way.

/** The types the CLI may send, for the shape check of the recording proxy. */
const sends = ["host", "relay", "refuse", "path"] as const;

const down = "\x1b[B";
const enter = "\r";
/** What the CLI writes to erase the Name: line (apps/cli/src/name-line.ts). */
const eraseLine = "\r\x1b[K";

test("the fidant menu sends a file over the direct route", async ({
  demo,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  const stdoutStart = await sizeOf(serverStdoutLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let menu: Terminal | undefined;
  let shown: string | undefined;
  let secret = "";
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    menu = startMenu(proxy.origin, proxy.cert, path, { to: ["bob"] });

    // Setup, drawn after raw mode, so keys typed now arrive as keys. The relay row is first, then
    // From, bob, Add recipient and Start sending.
    await menu.waitFor(/\( \) Ask when a link can't connect directly/);
    await menu.press(`${down.repeat(4)}${enter}`);
    await menu.waitFor(/Our relay: asked per link/);
    // The header is drawn before the sender starts and adds bob, and a key typed before that has no
    // link to act on. This notice is drawn only after both.
    await menu.waitFor(/Select a recipient and press c to copy/);

    // The cursor is on bob: v shows the link, drawn whole on one line. The spec never presses s,
    // which opens the system's share menu on macOS.
    await menu.press("v");
    const [, printed = ""] = await menu.waitFor(/(https:\/\/\S+\/r\/\S+#\S+)\s/);
    shown = printed;
    const link = new URL(printed);
    secret = link.hash.slice(1);
    leaks.watchKey("link secret from the CLI", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the CLI's proxy.
    const recipient = await demo.open("recipient");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await menu.waitFor(/delivered ✓/);

    // Every recipient has the file, so q quits at once.
    await menu.press("q");
    const ended = await menu.exited;
    // What the menu leaves in the scrollback, after it leaves the alternate screen. Compared as
    // a boolean first, so a failure message never prints the key.
    const scrollback = stripVTControlCharacters(
      ended.transcript.slice(ended.transcript.lastIndexOf("\x1b[?1049l")),
    );
    expect(scrollback.includes(secret), "the summary holds the link's secret").toBe(false);
    expect(ended.code, `${scrollback}\n${withoutKey(ended.stderr, secret, [file.name])}`).toBe(0);
    expect(scrollback).toMatch(/^bob: delivered ✓/m);
    expect(ended.transcript.split("\x07").length - 1, "the menu never rang").toBe(0);

    // One attempt, which connected without the relay. On loopback the CLI often learns the
    // page's address from the page's checks (peer-reflexive) rather than from a candidate, and then
    // reports `stun`; which of the two it reports varies from run to run.
    await expect.poll(async () => (await reportedPaths(stdoutStart)).length).toBe(1);
    expect((await reportedPaths(stdoutStart))[0]).toMatch(
      /^\{"event":"path","path":"(direct|stun)"\}$/,
    );

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    const records = await observed("cli").records();
    // One close frame, 1000: the CLI exited only after it went out, so the server holds nothing.
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
    const sent = framesOf(records, proxy.origin, "frame-sent");
    expect(
      sent.some((message) => message.t === "host" && message.links?.includes(id ?? "")),
      "a host message names the link",
    ).toBe(true);
    // The direct route connected, so the menu asked for nothing: no grant and no refusal.
    expect(
      sent.filter((message) => message.t === "host" && (message.turnLinks ?? []).length > 0),
      "no link has the relay",
    ).toEqual([]);
    expect(
      sent.filter((message) => message.t === "refuse"),
      "nothing refused",
    ).toEqual([]);
  } catch (error) {
    // A failed waitFor, expect or goto may quote the screen or the link: its message is printed with the key, every fragment and the file's name masked.
    maskError(error, secret, [file.name]);
    throw error;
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
      // The CLI's stderr, never masked (decision 0049).
      leaks.capture(cliOutputCaptures("menu", { stdout: "", stderr: ended.stderr }));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// With --check the menu shows bob's safety number on his row, the same digits as his page, and the
// file goes only once both say it matches: bob on his page, the sender with y on his row, which
// the cursor is on as the only recipient. The digits stay on the menu's screen: the summary in
// the scrollback holds neither them nor the link's secret.
test("the fidant menu with --check shows the page's safety number and sends once both confirm", async ({
  demo,
  leaks,
  canary,
  baseURL,
  recordingProxy,
}) => {
  needsCliAfter("0.3.0");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 28 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let menu: Terminal | undefined;
  let shown: string | undefined;
  let secret = "";
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    menu = startMenu(proxy.origin, proxy.cert, path, { args: ["--check"], to: ["bob"] });

    await menu.waitFor(/\( \) Ask when a link can't connect directly/);
    await menu.press(`${down.repeat(4)}${enter}`);
    await menu.waitFor(/Safety number on every link/);
    await menu.waitFor(/Select a recipient and press c to copy/);

    await menu.press("v");
    const [, printed = ""] = await menu.waitFor(/(https:\/\/\S+\/r\/\S+#\S+)\s/);
    shown = printed;
    const link = new URL(printed);
    secret = link.hash.slice(1);
    leaks.watchKey("link secret from the CLI", secret);

    const recipient = await demo.open("recipient");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    const theirs = await recipientNumber(recipient);
    const [, ours = ""] = await menu.waitFor(/safety number (\d{3} \d{3}) · y matches · n differs/);
    expect(ours, "the menu's number is the page's").toBe(theirs);

    await recipient.getByRole("button", { name: "They said it matches" }).click();
    // real wait: the menu's half second before it takes y for a new number
    await recipient.waitForTimeout(600);
    await menu.press("y");
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await menu.waitFor(/delivered ✓/);

    await menu.press("q");
    const ended = await menu.exited;
    const scrollback = stripVTControlCharacters(
      ended.transcript.slice(ended.transcript.lastIndexOf("\x1b[?1049l")),
    );
    expect(scrollback.includes(secret), "the summary holds the link's secret").toBe(false);
    expect(ended.code, `${scrollback}\n${withoutKey(ended.stderr, secret, [file.name])}`).toBe(0);
    expect(scrollback).toMatch(/^bob: delivered ✓/m);
    expect(scrollback.includes(ours), "the summary holds the safety number").toBe(false);
    expect(ended.transcript.split("\x07").length - 1, "the menu rang once, for the number").toBe(1);
  } catch (error) {
    maskError(error, secret, [file.name]);
    throw error;
  } finally {
    if (menu) {
      const ended = await menu.kill();
      leaks.capture(
        menuScreenCaptures("menu", ended.transcript, {
          links: shown ? [shown] : [],
          names: [file.name],
        }),
      );
      leaks.capture(cliOutputCaptures("menu", { stdout: "", stderr: ended.stderr }));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// + reads keys only with --to names and stdin and stderr on a terminal in its foreground
// (apps/cli/src/main.ts), so the wrap line keeps stderr on the terminal. The same name is refused,
// Esc adds nothing, and a new name gets its own link, printed on stdout after the first. Bo
// downloads; Anna only opens her link, so the run goes on until Ctrl-C ends it as SIGINT does,
// with 130.
test("+ adds a recipient while --print-links runs in a terminal", async ({
  demo,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 28 }));
  const anna = makeName(leaks, canary, "Anna");
  const bo = makeName(leaks, canary, "Bo");
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const out = join(dir, "links.tsv");
  let keys: Terminal | undefined;
  /** The stdout file's `name<TAB>link` lines, split at the tab; none before it exists. */
  const lines = async () =>
    (await readFile(out, "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((row) => row.split("\t") as [string, string]);
  const names = async () => (await lines()).map(([name]) => name);
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    keys = startMenu(proxy.origin, proxy.cert, path, {
      args: ["--print-links"],
      to: [anna],
      wrap: `exec "$@" >${shellQuote(out)}`,
    });
    const terminal = keys;
    // What the CLI wrote to its terminal since `mark`, as sent.
    const since = (mark: number) => () => terminal.output().slice(mark);

    // Logged in the turn that switches the terminal to raw mode, after Anna's line is out, so
    // keys typed now arrive as keys.
    await keys.waitFor(/or press \+ to add another/);
    expect(await names(), "Anna's line").toEqual([anna]);

    // + opens the Name: line; Esc erases it and adds nothing.
    let mark = keys.output().length;
    await keys.press("+");
    await expect.poll(since(mark)).toContain("Name: ");
    mark = keys.output().length;
    await keys.press("\x1b");
    await expect.poll(since(mark)).toBe(eraseLine);

    // Anna's name is taken: refused, and the line stays open with it.
    mark = keys.output().length;
    await keys.press(`+${anna}${enter}`);
    await expect.poll(since(mark)).toMatch(/already has a link[\s\S]*Name: \S+$/);
    expect(await names(), "nothing added").toEqual([anna]);

    // Esc, then Bo: a link of its own, on its own line after Anna's.
    mark = keys.output().length;
    await keys.press("\x1b");
    await expect.poll(since(mark)).toBe(eraseLine);
    await keys.press(`+${bo}${enter}`);
    await keys.waitFor(new RegExp(`${bo}: link printed`));
    expect(await names(), "one line per name, Anna's first").toEqual([anna, bo]);
    const [annaLink, boLink] = (await lines()).map(([, printed]) => {
      const link = new URL(printed);
      expect(link.origin, "the link names the origin the CLI was given").toBe(proxy.origin);
      leaks.watchKey("link secret from the CLI", link.hash.slice(1));
      return link;
    }) as [URL, URL];
    expect(boLink.pathname, "each name has its own link").not.toBe(annaLink.pathname);

    // Bo downloads the file; Anna is offered it and leaves it, so the run goes on.
    const recipient = await demo.open("bo");
    await recipient.goto(new URL(boLink.pathname + boLink.hash, baseURL).href);
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await keys.waitFor(new RegExp(`${bo}: delivered`));
    const waiting = await demo.open("anna");
    await waiting.goto(new URL(annaLink.pathname + annaLink.hash, baseURL).href);
    await expect(takeButton(waiting)).toBeVisible();

    // Ctrl-C ends the run as SIGINT does: 128 + 2.
    await keys.press("\x03");
    expect((await keys.exited).code).toBe(130);
    if (hasCliAfter("0.4.0")) {
      // The terminal's title names the command, never the file, and is cleared and popped on
      // exit (FID-736).
      const titled = keys.output();
      expect(titled).toContain("\x1b[22;0t\x1b]0;fidant send\x07");
      expect(titled).toContain("\x1b]0;\x07\x1b[23;0t");
      expect(titled.split("\x1b]0;").length - 1, "no other title").toBe(2);
    }

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    const records = await observed("cli").records();
    // One close frame, 1000: the CLI closed its socket before it exited.
    expect(closeCodes(records, proxy.origin)).toEqual([1000]);
    expectRecorded(records, proxy.origin);
  } catch (error) {
    // The transcript holds no link, but a failed goto or expect may quote one, or a name.
    maskError(error, "", [anna, bo, file.name]);
    throw error;
  } finally {
    if (keys) {
      const ended = await keys.kill();
      const stdout = await readFile(out, "utf8").catch(() => "");
      const printed = (await lines()).map(([, link]) => link);
      // In memory only, never written to observations/. The transcript is the CLI's stderr:
      // the names are masked, a link never is. Each redraw of the Name: line echoes the name typed
      // so far, so a whole name appears only once it is typed whole, and is masked there too.
      leaks.capture(
        cliOutputCaptures(
          "keys",
          { stdout, stderr: stripVTControlCharacters(ended.transcript) },
          printed,
          [anna, bo],
        ),
      );
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// + is off unless stderr is on the terminal and the CLI is in its foreground. With stderr in a
// file, or started in the background, the CLI reads no key, and its hint doesn't offer +.
// --wait 0.02 ends each run after 1.2 s with 124. The two runs go at once, one per terminal.
test("+ is off with stderr in a file or in the background", async ({
  leaks,
  canary,
  recordingProxy,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 28 }));
  const anna = makeName(leaks, canary, "Anna");
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const runs = {
    "stderr in a file": (out: string) => `exec "$@" >${shellQuote(out)} 2>"$0"`,
    // set -m gives the job its own process group, which isn't the terminal's foreground one;
    // without it a non-interactive sh keeps `&` jobs in its own, foreground, group. Such a sh
    // also gives a `&` job /dev/null as stdin, so </dev/tty keeps stdin on the terminal and
    // leaves the foreground check alone to keep + off.
    background: (out: string) => `set -m; "$@" </dev/tty >${shellQuote(out)} & wait $!`,
  };
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("cli", { sends });
    await Promise.all(
      Object.entries(runs).map(async ([label, wrap], index) => {
        const out = join(dir, `links-${index}.tsv`);
        const terminal = startMenu(proxy.origin, proxy.cert, path, {
          args: ["--print-links", "--wait", "0.02"],
          to: [anna],
          wrap: wrap(out),
        });
        // The hint is on stderr: in the file in one run, in the transcript in the other.
        const said = (ended: TerminalEnded) =>
          ended.stderr + stripVTControlCharacters(ended.transcript);
        let link = "";
        try {
          const ended = await terminal.exited;
          const stdout = await readFile(out, "utf8");
          link = stdout.split("\t")[1]?.trimEnd() ?? "";
          leaks.watchKey("link secret from the CLI", new URL(link).hash.slice(1));
          expect(ended.code, `${label}: --wait ran out`).toBe(124);
          expect(said(ended), label).toContain("Send this link to the recipient. Waiting");
          expect(said(ended), label).not.toContain("press +");
          expect(stdout, `${label}: Anna's line alone`).toBe(`${anna}\t${link}\n`);
        } finally {
          // In memory only. Both runs' stderr is scanned with only Anna's name masked.
          const ended = await terminal.kill();
          const stdout = await readFile(out, "utf8").catch(() => "");
          leaks.capture(
            cliOutputCaptures(label, { stdout, stderr: said(ended) }, link ? [link] : [], [anna]),
          );
        }
      }),
    );
  } catch (error) {
    // A failed expect may quote a link or a name.
    maskError(error, "", [anna, file.name]);
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// A signal that nothing in the CLI handles, as Ctrl-C while fidant browser waits, still gives the
// terminal its title back, and still ends the CLI by that signal (FID-736). stdout, with the
// handed file's address, goes to /dev/null; stderr stays on the terminal, with the title.
test("a signal nothing handles still gives the terminal its title back", async ({
  canary,
  leaks,
  recordingProxy,
}) => {
  needsCliAfter("0.4.0");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 28 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const pidFile = join(dir, "pid");
    const proxy = await recordingProxy("cli", { sends });
    const terminal = startMenu(proxy.origin, proxy.cert, path, {
      args: ["browser", "--no-open"],
      wrap: `echo $$ >${shellQuote(pidFile)}; exec "$@" >/dev/null`,
    });
    try {
      await expect.poll(() => terminal.output()).toContain("\x1b]0;fidant browser\x07");
      process.kill(Number(await readFile(pidFile, "utf8")), "SIGINT");
      const ended = await terminal.exited;
      expect(ended.transcript).toContain("\x1b]0;\x07\x1b[23;0t");
      expect(ended.transcript, "the title names no file").not.toContain(file.name);
    } finally {
      await terminal.kill();
    }
  } catch (error) {
    maskError(error, "", [file.name]);
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
