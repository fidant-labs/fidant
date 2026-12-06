#!/usr/bin/env node
// fidant <file>: sends the file itself over WebRTC, from a menu in an interactive
//   terminal (menu.ts, FID-522) or, with --print-links, with one link printed on stdout, or one
//   name<TAB>link line per --to (send.ts, 0070), and with --to on a terminal + adds one while it
//   runs (add-keys.ts, 0080). Without the menu and without --print-links it prints nothing and
//   stops (0061).
// fidant --secret: sends a secret text the same two ways (FID-536). The secret comes from a
//   pipe, read to its end, or from a hidden prompt on the terminal (secret-input.ts), never
//   from an argument, which would land in the shell's history and the process list. A piped
//   secret holds stdin, so it never gets the menu, and needs --print-links.
// fidant --browser <file>: opens Fidant's send page with the file chosen (browser-command.ts).
// fidant --answer <request link> <file> (or --secret): sends to the page that made the request
//   link (0063), with no menu and nothing on stdout. The job's key fingerprint goes to stderr.

import { fstatSync, type Stats, statSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isSignalingUrl } from "@fidant/transfer/signaling-list";
import { MAX_TEXT_LENGTH, TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import cli from "../package.json" with { type: "json" };
import { EXIT } from "./exit-codes.ts";
import { fileRefusal } from "./file-problem.ts";
import { fileType } from "./file-type.ts";
import { linkOutput, namesProblem, STEP_FILES } from "./link-output.ts";
import { GAPS, OTHER_GAPS } from "./parity.ts";
import { errorReason, printable } from "./printable.ts";
import { promptSecret, readSecretStream, secretFromBytes, TOO_LONG } from "./secret-input.ts";
import { fromProblem } from "./sender-name.ts";
import { waitMilliseconds } from "./wait.ts";

/** --wait's default in minutes; answering a request waits less, since its page is already open. */
const WAIT_MINUTES = "10";
const ANSWER_WAIT_MINUTES = "2";

const usage = `Usage: fidant [options] <file>
       fidant [options] --secret
       fidant [options] --answer <request link> <file>
       fidant [options] --answer <request link> --secret

Sends the file, or a secret text, straight from this machine to each
recipient's browser.
In a terminal it opens a menu: choose the relay, add recipients, copy or
view each recipient's link, or on macOS share it through the system's share
menu, follow the transfers, and allow our relay for a link that can't
connect directly. With --print-links it opens no menu: it prints
one link on stdout, or one name<TAB>link line per --to, and sends each link
to whoever opens it first.

Options:
  --to <name>          Add a recipient (repeat for more); without the menu,
                       needs --print-links. With --print-links and a
                       terminal, + adds one while it runs
  --from <name>        Your name, shown to each recipient (not verified)
  --relay              Allow our relay whenever a direct connection fails
                       (without it, the menu asks per link)
  --check              Give every link a safety number to compare with each
                       recipient before anything is sent; confirm it in the
                       menu (y/n). Not with --print-links, -y, --answer or
                       --browser
  --secret             Send a secret text instead of a file. It is read from
                       stdin when piped (pass show db | fidant --secret
                       --print-links), or else typed at a hidden prompt;
                       never from an argument. Pipe in a secret of several
                       lines: at the prompt, Enter sends it, unless the
                       terminal marks the lines as pasted
  --print-links        Print each link on stdout, for a script to pass on.
                       Each link holds its key: whatever reads stdout can
                       open it. Only into a pipe or a file, never onto a
                       terminal; in CI (CI set), only into a file, and
                       not into GitHub's GITHUB_STEP_SUMMARY, GITHUB_OUTPUT,
                       GITHUB_ENV, GITHUB_STATE or GITHUB_PATH.
                       It can't see what the job does with that file next.
  -y, --no-interactive Don't open the menu (needs --print-links)
  --answer <link>      Send to the page that made this request link
                       (https://fidant.se/a/...), with no menu and no link
                       printed. Prints the key fingerprint on stderr, for
                       the requester to paste into their request page. Not
                       with --to, --check, --print-links or --browser
  --browser            Open Fidant's send page with the file chosen instead
                       (not in Safari, which can't take it). The page reads
                       the file from the CLI: keep the CLI running
                       until the send page is done with the file
  --origin <url>       Fidant to use (default https://fidant.se)
  --signaling <url>    Signaling server to use, like wss://fidant.se/signal
                       (default: the one the origin's pages name). Links
                       connect only if the recipients' pages use it too
  --wait <min>         Minutes to wait for each recipient to start the download
                       without the menu: paused while they connect, started
                       over once the file is offered to them, and never cutting
                       off a download under way; or for the page to take the
                       file with --browser, after which the CLI keeps
                       running until the send page is done with the file
                       (default ${WAIT_MINUTES}, with --answer ${ANSWER_WAIT_MINUTES}; at least 1 second, at
                       most 35791 minutes)
  --no-open            With --browser: print the address instead of opening it
  -V, --version        Show the version
  -h, --help           Show this help

Exit status:
  ${String(EXIT.delivered).padEnd(6)}Done: each recipient's checksum matched. With --browser, the
        page took the file and then let go of it; in the menu, quit with
        every recipient's checksum matched
  ${String(EXIT.error).padEnd(6)}Any other error, as with --answer when --wait ran out while
        the server held the request for another connection
  ${String(EXIT.usage).padEnd(6)}A bad or conflicting option or argument
  ${String(EXIT.declined).padEnd(6)}A recipient declined (without the menu)
  ${String(EXIT.failed).padEnd(6)}A transfer failed, as on a checksum mismatch (without the menu)
  ${String(EXIT.timeout).padEnd(6)}--wait ran out with nobody taking it (without the menu,
        or with --browser)
  128+N Ended by signal N, as 130 after Ctrl-C

  Several recipients without the menu: it waits for every one, then exits
  with ${EXIT.failed} if any transfer failed, else ${EXIT.declined} if any declined, else ${EXIT.timeout}, and
  with ${EXIT.delivered} only when every recipient's checksum matched.

Not in the CLI yet, but on the send page:
${[...new Set([...Object.values(GAPS), ...OTHER_GAPS].filter((gap) => gap.issue).map((gap) => `  - ${gap.why}`))].join("\n")}`;

/** Stops on a problem that is not the way the CLI was called: a file, a secret, the network. */
function fail(message: string): never {
  console.error(`fidant: ${message}`);
  process.exit(EXIT.error);
}

/**
 * Stops on a bad or conflicting flag, argument or flag value, found before anything is sent
 * (docs/decisions/0057-command-exit-codes.md).
 */
function usageError(message: string): never {
  console.error(`fidant: ${message}`);
  process.exit(EXIT.usage);
}

// The refusal names no part of the secret: a secret given as an argument is already in the
// shell's history, and needn't be on the screen or in a log too.
const SECRET_ARGUMENT = "--secret takes no argument: pipe the secret in, or type it at the prompt.";

// parseArgs's errors quote the option they stumble on ("Unknown option '--hunter2pw'"), and
// beside --secret that option can be a mistyped secret (FID-598), so none of its words is shown.
const SECRET_PARSE_ERROR =
  "an option or its value wasn't understood, and with --secret it isn't shown in case it is the secret: pipe the secret in, or type it at the prompt. fidant --help lists the options.";

function parse() {
  const args = process.argv.slice(2);
  const end = args.indexOf("--");
  const flags = end === -1 ? args : args.slice(0, end);
  if (flags.some((arg) => arg.startsWith("--secret="))) {
    usageError(SECRET_ARGUMENT);
  }
  try {
    return parseArgs({
      options: {
        origin: { type: "string" },
        signaling: { type: "string" },
        wait: { type: "string" },
        to: { type: "string", multiple: true },
        from: { type: "string" },
        relay: { type: "boolean" },
        check: { type: "boolean" },
        secret: { type: "boolean" },
        "no-interactive": { type: "boolean", short: "y" },
        "print-links": { type: "boolean" },
        answer: { type: "string" },
        browser: { type: "boolean" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "V" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    // Any --secret before `--` counts, even as another option's value: showing less is safe.
    if (flags.includes("--secret")) {
      return usageError(SECRET_PARSE_ERROR);
    }
    return usageError(`${(error as Error).message}\n\n${usage}`);
  }
}
const { values, positionals } = parse();

if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (values.version) {
  console.log(cli.version);
  process.exit(0);
}
const sending = !values.browser;
const secret = values.secret ?? false;
if (secret && positionals.length > 0) {
  usageError(SECRET_ARGUMENT);
}
if (secret && values.browser) {
  usageError("--secret can't be used with --browser: type the secret on the send page.");
}
if (!secret && positionals.length !== 1) {
  usageError(`name one file.\n\n${usage}`);
}
if (!values.browser && values["no-open"]) {
  usageError("--no-open only applies with --browser.");
}
if (values.answer !== undefined) {
  // The request page made the link and opens no other: these would have nothing to act on.
  // linkOutput refuses --print-links.
  const conflicts = [
    values.to && "--to",
    values.check && "--check",
    values.browser && "--browser",
  ].filter(Boolean);
  if (conflicts.length > 0) {
    usageError(
      `${conflicts.join(", ")} can't be used with --answer: it sends only to the page that made the request.`,
    );
  }
}

if (values.browser) {
  // The send page chooses these itself; taking them here would silently drop them.
  const ignored = [
    values.to && "--to",
    values.relay && "--relay",
    values.check && "--check",
    values["no-interactive"] && "--no-interactive",
  ].filter(Boolean);
  if (ignored.length > 0) {
    usageError(`${ignored.join(", ")} can't be used with --browser: choose that on the send page.`);
  }
  if (values.signaling !== undefined) {
    usageError(
      "--signaling can't be used with --browser: the send page uses its own signaling server.",
    );
  }
  if (values.from !== undefined) {
    usageError("--from can't be used with --browser: type your name on the send page.");
  }
}

// The sender confirms each safety number in the menu, so without it nobody could.
if (values.check && (values["print-links"] || values["no-interactive"])) {
  usageError("--check needs the menu: you confirm each safety number there.");
}

let origin: string;
try {
  const url = new URL(values.origin ?? "https://fidant.se");
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
    throw new Error();
  }
  origin = url.origin;
} catch {
  usageError("--origin must be an https:// origin, like https://fidant.se");
}

if (values.signaling !== undefined && !isSignalingUrl(values.signaling)) {
  usageError("--signaling must be a wss:// address ending in /signal, like wss://fidant.se/signal");
}

// The request link, checked before anything is read or sent. It holds only the page's public
// key, no secret, but is still never printed.
let request: import("@fidant/transfer/request").RequestLink | undefined;
// The job's key pair for this request, made once, here, because a key that is no point on the
// curve passes parseRequestLink and only fails when the pair is made.
let answer: import("@fidant/transfer/request").RequestAnswer | undefined;
if (values.answer !== undefined) {
  const { parseRequestLink, answerRequest } = await import("@fidant/transfer/request");
  request = parseRequestLink(values.answer);
  if (request) {
    try {
      answer = await answerRequest(request);
    } catch {
      request = undefined;
    }
  }
  if (!request) {
    usageError(
      "--answer takes a request link as the request page shows it, like https://fidant.se/a/<id>#<key>.",
    );
  }
  if (request.origin !== origin) {
    usageError(
      `The request link is for ${request.origin}, not ${origin}: pass --origin ${request.origin} to answer it.`,
    );
  }
}

const waitMs = waitMilliseconds(values.wait ?? (request ? ANSWER_WAIT_MINUTES : WAIT_MINUTES));
if (waitMs === undefined) {
  usageError("--wait must be at least 1 second and at most 35791 minutes");
}

/** Whether stdout is a regular file, as in `> links.tsv`; false when fd 1 can't be read. */
function stdoutIsFile(): boolean {
  try {
    return fstatSync(1).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether stdout is the same file, by device and inode, as a path that one of GitHub's
 * STEP_FILES names (0063). A path that can't be read can't be stdout; fd 1 that can't be
 * read is no file, which stdoutIsFile already refuses in CI.
 */
function stdoutIsStepFile(): boolean {
  let out: Stats;
  try {
    out = fstatSync(1);
  } catch {
    return false;
  }
  return STEP_FILES.some((name) => {
    const path = process.env[name];
    if (!path) {
      return false;
    }
    try {
      const file = statSync(path);
      return file.dev === out.dev && file.ino === out.ino;
    } catch {
      return false;
    }
  });
}

const relay = values.relay ?? false;
const given = values.to ?? [];
const names = given.map((name) => name.trim()).filter(Boolean);
// Where the link goes (0061), decided before the file or a piped secret is read and before any
// request, so a refused run reads and sends nothing.
const output = linkOutput({
  printLinks: values["print-links"] ?? false,
  noInteractive: values["no-interactive"] ?? false,
  browser: values.browser ?? false,
  answer: request !== undefined,
  wait: values.wait !== undefined,
  stdinTTY: process.stdin.isTTY === true,
  stdoutTTY: process.stdout.isTTY === true,
  stdoutIsFile: stdoutIsFile(),
  stdoutIsStepFile: stdoutIsStepFile(),
  env: process.env,
});
if ("problem" in output) {
  usageError(output.problem);
}
// Printed names become name<TAB>link lines (0070), so they are checked as given, before the file
// or a piped secret is read and before any request. The menu keeps its own rules.
if (output.output === "print") {
  const problem = namesProblem(given);
  if (problem) {
    usageError(problem);
  }
}
const menuOpen = output.output === "menu";

/** The file to send, checked now; undefined with --secret. */
async function chosenFile(): Promise<{ path: string; size: number } | undefined> {
  if (secret) {
    return undefined;
  }
  const path = resolve(positionals[0] as string);
  const cannotRead = (error: unknown) =>
    fail(`cannot read ${printable(path)}: ${errorReason(error)}`);
  const info = await stat(path).catch(cannotRead);
  if (!info.isFile()) {
    fail(`${printable(path)} is not a file`);
  }
  // stat needs no read permission: open it once, so an unreadable file is refused now, in every
  // mode, and not after the address or link is out. Only after the file check, since a FIFO
  // would block.
  await open(path)
    .then((handle) => handle.close())
    .catch(cannotRead);
  return { path, size: info.size };
}
const file = await chosenFile();

// As the send page trims it; one name for the whole run.
const from = values.from?.trim() ?? "";

/**
 * The secret, read and checked as the send page checks a typed one. A pipe is read to its
 * end; a terminal gets the hidden prompt, which asks again after a refusal.
 */
async function readSecret(): Promise<string> {
  if (!process.stdin.isTTY) {
    const bytes = await readSecretStream(process.stdin);
    if (bytes === undefined) {
      return fail(TOO_LONG);
    }
    const read = secretFromBytes(bytes);
    if ("problem" in read) {
      return fail(read.problem);
    }
    return read.text;
  }
  const result = await promptSecret();
  if ("cancelled" in result) {
    // Ctrl-C exits 130, as SIGINT does; Ctrl-D on an empty prompt sends nothing either.
    process.exit(result.cancelled === "ctrl-c" ? 130 : 1);
  }
  return result.text;
}

// Test-only hooks (test-hooks.ts): read when sending, with the menu or without it, for apps/e2e
// alone, and left out of --help. Unset, nothing changes; none of them can make a key or file
// content leave the machine.
let testHooks: import("./test-hooks.ts").TestHooks | undefined;
if (sending && Object.keys(process.env).some((name) => name.startsWith("FIDANT_TEST_"))) {
  const { parseTestHooks } = await import("./test-hooks.ts");
  const parsed = parseTestHooks(process.env);
  if ("problem" in parsed) {
    usageError(parsed.problem);
  }
  if (Object.keys(parsed).length > 0) {
    testHooks = parsed;
  }
}

/**
 * Reads the origin's floor for this CLI (floor.ts). Below it, the CLI stops here, before
 * any socket, listen, prompt or handoff. Gives reachProblem's text when the origin gave no answer,
 * and the line to print when a newer CLI is available.
 */
async function readFloor(): Promise<{ unreachable?: string; notice?: string }> {
  const { behindText, belowText, checkFloor } = await import("./floor.ts");
  const floor = await checkFloor(origin, cli.version);
  switch (floor.kind) {
    case "below":
      return fail(belowText(cli.version, origin, floor.minimum));
    case "unreachable":
      return { unreachable: floor.problem };
    case "behind":
      return { notice: `fidant: ${behindText(cli.version, floor.current)}` };
    case "ok":
      return {};
  }
}

if (sending) {
  // As the send page checks a chosen file or a typed secret, before signaling, in the page's words
  // (file-problem.ts); the secret's order around the floor request is below. With --browser,
  // browser-command.ts makes the same check with no type, as the page does for a handed file.
  let meta: { name: string; type: string; size: number };
  if (file) {
    const name = basename(file.path);
    meta = { name, type: fileType(name), size: file.size };
    const refusal = fileRefusal(meta);
    if (refusal) {
      fail(refusal);
    }
  } else {
    // The secret's META as sender.ts sends it, with the largest size any secret can have
    // (three UTF-8 bytes per UTF-16 unit), so the sender's name is checked before the prompt
    // asks for the secret, and a name that fits this fits every secret.
    meta = { name: TEXT_NAME, type: TEXT_TYPE, size: 3 * MAX_TEXT_LENGTH };
  }
  const problem = fromProblem(meta, from);
  if (problem) {
    usageError(problem);
  }
  // A piped secret is read and checked before the floor, a typed one after it, so nobody types
  // a secret only to be told to upgrade.
  const piped = secret && !process.stdin.isTTY ? await readSecret() : undefined;
  const floor = await readFloor();
  if (floor.unreachable) {
    fail(floor.unreachable);
  }
  // Without the menu the notice comes first; with it, once the menu has closed.
  if (floor.notice && !menuOpen) {
    console.error(floor.notice);
  }
  const input: { path: string; size: number } | { text: string } = file ?? {
    text: piped ?? (await readSecret()),
  };
  // Links stay on the origin; only the socket goes where its pages connect.
  const { findSignaling } = await import("./signaling.ts");
  const found = values.signaling ? { url: values.signaling } : await findSignaling(origin);
  if ("problem" in found) {
    fail(found.problem);
  }
  const signalingUrl = found.url;
  let sender: import("./sender.ts").SenderSeams | undefined;
  if (testHooks) {
    const { testSeams } = await import("./test-hooks.ts");
    sender = testSeams(testHooks);
  }
  if (menuOpen) {
    const { runMenu } = await import("./menu.ts");
    const code = await runMenu({
      ...input,
      origin,
      signalingUrl,
      relay,
      names,
      from,
      check: values.check ?? false,
      ...(sender && { sender }),
    });
    // After the menu has given the terminal back; a menu ended by a signal or a crash exits
    // without it.
    if (floor.notice) {
      console.error(floor.notice);
    }
    process.exit(code);
  }
  const { runSend } = await import("./send-command.ts");
  const what = "text" in input ? { text: input.text } : { path: input.path };
  // + adds a recipient while the run goes on (0080), read only from a terminal on stdin with
  // the Name: line on a terminal on stderr, with --to names, and only in the terminal's
  // foreground, where raw mode can't stop the job. Otherwise stdin is never touched. A typed
  // secret's prompt has given the terminal back by now.
  const { isForeground } = await import("./foreground.ts");
  const keys =
    names.length > 0 &&
    process.stdin.isTTY === true &&
    process.stderr.isTTY === true &&
    isForeground(process.pid)
      ? process.stdin
      : undefined;
  process.exit(
    await runSend({
      ...what,
      origin,
      signalingUrl,
      waitMs,
      relay,
      from,
      names,
      ...(answer && { answer }),
      ...(keys && { keys }),
      ...(sender && { sender }),
    }),
  );
}

if (!file) {
  // --secret with --browser was refused above.
  usageError("--secret can't be used with --browser: type the secret on the send page.");
}
// The send page needs the origin, not the CLI, so an origin that can't be reached here
// is left for the browser to report.
const { notice } = await readFloor();
if (notice) {
  console.error(notice);
}
const { runBrowser } = await import("./browser-command.ts");
process.exit(await runBrowser({ path: file.path, origin, waitMs, open: !values["no-open"] }));
