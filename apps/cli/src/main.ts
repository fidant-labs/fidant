#!/usr/bin/env node
// fidant send <file>..., or fidant <file>... for short: sends the files themselves, as one
//   transfer of up to MAX_ITEMS items (FID-774), over WebRTC, from a menu
//   in an interactive terminal (menu.ts, FID-522) or, with --print-links, with one link printed
//   on stdout, or one name<TAB>link line per --to (send.ts, 0070), and with --to on a terminal
//   + adds one while it runs (add-keys.ts, 0080). Without the menu and without --print-links it
//   prints nothing and stops (0061).
// fidant send --secret: sends a secret text the same two ways (FID-536). The secret comes from
//   a pipe, read to its end, or from a hidden prompt on the terminal (secret-input.ts), never
//   from an argument, which would land in the shell's history and the process list. A piped
//   secret holds stdin, so it never gets the menu, and needs --print-links. Given with files, it
//   goes after them in the same transfer, and no error names a file, in case one is the secret.
//   Each further --secret adds one, typed at a prompt of its own: a pipe holds one (0189).
// fidant receive [<folder>]: takes a send link from a hidden prompt, or from stdin when that is no
//   terminal (send-link.ts), never from an argument: it holds the key. It saves the link's files in
//   the folder and shows or saves its secret (receive-command.ts, 0146), and asks as fidant request
//   does. No usage error repeats what was given, in case it is the link, and every command refuses
//   a send link given as an argument (below).
// fidant browser <file>: opens Fidant's send page with the file chosen (browser-command.ts).
// fidant submit <request link> <file>... (or --secret, or both): sends to the page that made the
//   request link (0063), with no menu and nothing on stdout. The job's key fingerprint goes to
//   stderr. The files fill the request's file fields in order, and --secret its text fields: a
//   pipe fills one, and on a terminal each is typed at a hidden prompt under its label once the
//   request's form has come (send-command.ts, 0129). Each --pick answers one of its choice fields,
//   in order. With none, the CLI asks for the picks in the terminal's foreground, unless -y is
//   given (0130). A pick is content, so beside --pick no error names a file or shows an option
//   that wasn't understood, in case it is part of one.
// fidant request [<folder>]: makes a request link, prints it on stdout, receives one file on it
//   and saves it in the folder (request-command.ts, 0106). On a terminal it asks first, unless -y
//   is given (0132). With --group it collects files from many senders on the one link (0128), and
//   each --file adds a labelled file to what the link asks for (0134). With --secret it asks for a
//   secret text, and shows it when stdout is a terminal and no folder is named (0143). --text,
//   --choice and --multi-choice add labelled texts and picks, shown or saved the same way (0232).
//   --from gives the requester's name, which the sender sees (0145).

import { fstatSync, type Stats, statSync } from "node:fs";
import { access, constants, open, realpath, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { isatty } from "node:tty";
import { parseArgs } from "node:util";
import { MAX_GROUP_FILES_BYTES, MAX_ITEMS } from "@fidant/transfer/bundle";
import { formFits, MAX_FIELDS } from "@fidant/transfer/form";
import { MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { isSignalingUrl } from "@fidant/transfer/signaling-list";
import { MAX_TEXT_LENGTH, TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import cli from "../package.json" with { type: "json" };
import { EXIT, SIGNAL_EXIT } from "./exit-codes.ts";
import { fileRefusal } from "./file-problem.ts";
import { fileType } from "./file-type.ts";
import { isForeground } from "./foreground.ts";
import {
  FIELD_FLAGS,
  fieldsFrom,
  isFieldFlag,
  looksLikeTemplate,
  readTemplateLink,
  templateLines,
} from "./form-flags.ts";
import { linkOutput, namesProblem, STEP_FILES } from "./link-output.ts";
import { otherSite } from "./other-site.ts";
import { errorReason, printable } from "./printable.ts";
import { promptSecrets, readSecretStream, secretFromBytes, TOO_LONG } from "./secret-input.ts";
import { parseSize } from "./send-words.ts";
import { fromProblem, nameProblem } from "./sender-name.ts";
import { waitMilliseconds } from "./wait.ts";

// Whoever reads the output can go away: without this, the next write ends the CLI in the middle of a transfer.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", () => {});
}

/** --wait's default in minutes; submitting to a request waits less, since its page is already open. */
const WAIT_MINUTES = "10";
const SUBMIT_WAIT_MINUTES = "2";

// No exit codes here, as with git, curl and gh: the documentation lists every one (0057, 0104).
const documentation = `Documentation:
  https://fidant.se/how`;

const commands = ["send", "receive", "request", "submit", "browser"] as const;
type Command = (typeof commands)[number];

const OPTIONS = {
  origin: { type: "string" },
  signaling: { type: "string" },
  wait: { type: "string" },
  to: { type: "string", multiple: true },
  from: { type: "string" },
  relay: { type: "boolean" },
  check: { type: "boolean" },
  secret: { type: "boolean", multiple: true },
  pick: { type: "string", multiple: true },
  "no-interactive": { type: "boolean", short: "y" },
  "print-links": { type: "boolean" },
  "no-open": { type: "boolean" },
  group: { type: "boolean" },
  "max-size": { type: "string" },
  "stop-after": { type: "string" },
  file: { type: "string", multiple: true },
  text: { type: "string", multiple: true },
  choice: { type: "string", multiple: true },
  "multi-choice": { type: "string", multiple: true },
  template: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "V" },
} as const;

/** All that fidant receive takes (0146 point 4, 0219); parseArgs refuses the rest. */
const RECEIVE_OPTIONS = {
  origin: OPTIONS.origin,
  signaling: OPTIONS.signaling,
  wait: OPTIONS.wait,
  "max-size": OPTIONS["max-size"],
  "no-interactive": OPTIONS["no-interactive"],
  help: OPTIONS.help,
  version: OPTIONS.version,
};

const { tokens } = parseArgs({
  args: process.argv.slice(2),
  options: OPTIONS,
  allowPositionals: true,
  strict: false,
  tokens: true,
});

/**
 * Where the command is among the arguments: the first that is no option or option value,
 * before any `--`, so options may come before it, as with git. -1 for bare fidant, which is
 * short for send (FID-736).
 */
const commandAt = (() => {
  const first = tokens.find((token) => token.kind !== "option");
  return first?.kind === "positional" && (commands as readonly string[]).includes(first.value)
    ? first.index
    : -1;
})();
const command = commandAt === -1 ? undefined : (process.argv[2 + commandAt] as Command);

// A send link holds its key, so one given as an argument to any command is refused here, before
// any argument is used, and never shown: a message that quoted it would put the key in a CI job's
// log (FID-884). Every argument counts as one string, so an option's value, anything after `--` and
// fidant <file> are covered. The test keys on the link ID, not on `#`: after NFKC, decoding
// percent-escapes, turning `\` into `/` and dropping white space and `./` segments, any `/r/`
// followed by exactly 22 link-ID characters and no `.` counts, in any case and on any host, and so
// do 65 in a row, a link that lost only its `#`. So `/r/<id>/#`, `?query#`, `%23`, `＃`, `/R/` and a
// link cut before its key are caught. A request link (`/s/`), a sha256 file name, `notes/r/draft#2.txt`
// and `photos/r/<22 characters>.jpg` pass: no link a browser opens has a `.` right after its ID.
const looksLikeSendLink = (arg: string) =>
  /\/r\/(?:[\w-]{22}(?![\w.-])|[\w-]{65}(?![\w-]))/i.test(
    arg
      .normalize("NFKC")
      .replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .normalize("NFKC")
      .replaceAll("\\", "/")
      .replace(/\s/g, "")
      .replace(/\/(?:\.\/)+/g, "/"),
  );
if (process.argv.slice(2).some(looksLikeSendLink)) {
  usageError(
    "that looks like a send link, which holds its key, so it isn't shown. Run fidant receive and paste the link at its prompt, or pipe it in.",
  );
}

/** The usage lines of each command, and of fidant alone; a usage error prints these (FID-736). */
const synopses: Record<Command | "fidant", string> = {
  fidant: `Usage: fidant <command> [options]
       fidant [options] <file>...       (short for fidant send)`,
  send: `Usage: fidant send [options] <file>...
       fidant send [options] [<file>...] --secret...`,
  receive: "Usage: fidant receive [options] [<folder>]",
  request: "Usage: fidant request [options] [<folder>]",
  submit: `Usage: fidant submit [options] <request link> <file>...
       fidant submit [options] <request link> [<file>...] --secret
       fidant submit [options] <request link> [<file>...] --pick <answer>...`,
  browser: "Usage: fidant browser [options] <file>",
};

function shortUsage(command: Command | undefined): string {
  const name = command ? `fidant ${command}` : "fidant";
  return `${synopses[command ?? "fidant"]}\n\n${name} --help lists the ${command ? "options" : "commands"}.`;
}

const ORIGIN_HELP = "  --origin <url>       Fidant to use (default https://fidant.se)";
const SIGNALING_HELP = `  --signaling <url>    Signaling server to use, like wss://fidant.se/signal.
                       Links connect only if the recipients' pages use it too`;
const HELP_HELP = "  -h, --help           Show this help";

const helps: Record<Command | "fidant", string> = {
  fidant: `Sends a file, or a secret text, straight from this machine to each
recipient, or receives one from a send link or on a request link it makes.

Usage: fidant <command> [options]

Commands:
  send <file>...          Send files, with --secret a secret text, or both
  receive [<folder>]      Receive from a send link, pasted at a prompt or
                          piped in
  request [<folder>]      Make a request link for files, texts or picks from a
                          list
  submit <link> <file>... Send to the page that made this request link
  browser <file>          Open Fidant's send page with the file chosen

Examples:
  fidant report.pdf                  Same as fidant send report.pdf
  fidant send --to Anna report.pdf   Make a link for Anna

fidant <command> --help lists the command's options.

Options:
  -V, --version        Show the version
${HELP_HELP}

${documentation}`,
  send: `${synopses.send}

Sends the files, secret texts, or both, as one transfer of up to
${MAX_ITEMS} items, to each recipient. In a terminal it opens a menu; with
--print-links it prints the links instead.

Options:
  --to <name>          Add a recipient (repeat for more). Without the menu,
                       needs --print-links; on a terminal, + adds one
  --from <name>        Your name, shown to each recipient (not verified)
  --relay              Allow our relay whenever a direct connection fails
  --check              Give each link a safety number to confirm in the menu
                       (needs the menu)
  --secret             Send a secret text, piped in or typed at a hidden
                       prompt, never from an argument; with files, it goes
                       after them. Pipe in several lines:
                       pass show db | fidant send --secret --print-links
                       Repeat --secret for more, each typed at its own prompt
  --print-links        Print each link on stdout instead of opening the menu,
                       or one name<TAB>link line per --to. Each link holds its
                       key. Only into a pipe or a file; in CI, only into a
                       file, and not into GitHub's GITHUB_* files
  -y, --no-interactive Don't open the menu (needs --print-links)
${ORIGIN_HELP}
${SIGNALING_HELP}
  --wait <min>         Minutes to wait for each recipient to start, without
                       the menu (default ${WAIT_MINUTES}; at most 35791)
${HELP_HELP}

${documentation}`,
  receive: `${synopses.receive}

Receives what a send link (https://fidant.se/r/...) offers: files, secret
texts, or both. Paste the link at the hidden prompt, or pipe it in, never as
an argument, since it holds the key:
  pbpaste | fidant receive

Saves the files in the folder (default .) under their names, never replacing
a file, and prints each saved file's path once the checksum matched. In a
terminal, with no folder named, it shows a secret text instead of saving it
as secret.txt, or several as secret-1.txt, secret-2.txt and so on.

In a terminal it asks before it saves, and it asks about the safety number
if the sender turned that on. A pipe can't answer questions: to be asked
before it saves, or to confirm a safety number, run fidant receive and paste
the link at the prompt.

Options:
  --max-size <size>    Refuse more than this, all files together: a number
                       and B, kB, MB, GB or TB, like 500MB (1 kB is
                       1000 B). Secret texts, at most 32 KiB each, don't
                       count
  -y, --no-interactive Receive without asking first. A safety number is
                       still asked about
${ORIGIN_HELP}
  --signaling <url>    Signaling server to use, like wss://fidant.se/signal.
                       The sender must use the same server
  --wait <min>         Minutes to wait for the transfer to start (default
                       ${WAIT_MINUTES}; at most 35791). Each question it asks starts the
                       wait again
${HELP_HELP}

${documentation}`,
  request: `${synopses.request}

Prints a request link, waits for one sender to submit a file to it, and
saves the file in the folder (default .) under the sender's name, never
replacing a file. In a terminal it shows the sender's key fingerprint and
asks before it saves. Prints the saved file's path once its checksum
matched. With --secret it asks for a secret text instead.

To ask for up to ${MAX_FIELDS} things in one form, give a label for each with the
first four options, in the order the sender should see them. All of them
are kept or none. Each prints as label<TAB>path. In a terminal, with no
folder named, texts and picks are shown instead of saved. For example:
  fidant request --file "Menu receipt" --text "Allergies" --choice "Size
  Small
  Large" inbox

Options:
  --file <label>       Ask for a file under this label, which the sender sees:
                       a label, not a path, like --file "Signed contract"
  --text <label>       Ask for a text, saved as <label>.txt
  --choice <field>     Ask for one pick from a list: the label on the first
                       line and an option on each line after it, all in one
                       pair of quotes. The pick is saved as <label>.txt
  --multi-choice <field>
                       The same, but the sender may pick several
  --template <link>    Ask for what a template link holds instead, in quotes.
                       A terminal shows its fields before the request link.
                       For a group's template, add --group too
  --from <name>        Your name, shown to the sender (not verified)
  --check              Show a safety number that the sender sees too, and
                       go on only once you confirm they match. Needs a
                       terminal. Not with --group
  --group              Collect from many senders on the one link, up to 32 MiB
                       of files each time, until --wait runs out, the link is
                       full or you stop it. Never asks before it saves.
                       When texts and picks matter, name a folder: one that
                       is only shown can be pushed out of the terminal
  --stop-after <n>     With --group, close the link after this many
                       submissions, from 1 to ${MAX_SUBMISSIONS} (default ${MAX_SUBMISSIONS}, or the
                       template's number)
  --secret             Ask for a secret text. In a terminal, with no folder
                       named, it shows the secret and saves nothing.
                       Otherwise it saves the secret as secret.txt.
                       Not with the first five options
  --max-size <size>    Refuse more than this, all files together: a number
                       and B, kB, MB, GB or TB, like 500MB (1 kB is
                       1000 B). With --group, for each submission, at most
                       33.5MB. Texts and picks don't count, and a request
                       without a file doesn't take it
  -y, --no-interactive Save or show without asking
${ORIGIN_HELP}
  --signaling <url>    Signaling server to use, like wss://fidant.se/signal.
                       The sender's page must use the same server
  --wait <min>         Minutes to wait for a sender's offer, or with --group
                       to collect files (default ${WAIT_MINUTES}; at most 35791).
                       Each question it asks starts the wait again
${HELP_HELP}

${documentation}`,
  submit: `${synopses.submit}

Sends files, secret texts, picks from a list, or several of these, to the
page that made the request link (https://fidant.se/s/...), with no menu
and no link printed. Prints the key fingerprint on stderr, for the
requester to paste into their page, and on a terminal the name the
requester gave (not verified) and what the request asks for. The files
fill the request's file fields in order, --secret its text fields, and
--pick its lists to pick from. On a terminal, leave --pick out to be shown
each list and type the number of your pick.

Options:
  --from <name>        Your name, shown to the requester (not verified)
  --relay              Allow our relay whenever a direct connection fails
  --secret             Fill the request's text fields: each typed at a
                       hidden prompt on a terminal, or one text piped in,
                       never from an argument
  --pick <answer>      Answer a list to pick from, with the exact text of
                       an option; one --pick per list, in the order the
                       request asks for them. For several options of one
                       list, put them in one --pick, one per line. The pick
                       stays in the shell's history, and other users can
                       see it in the process list while the CLI runs. On a
                       terminal, leave --pick out to keep it out of both
  -y, --no-interactive Don't ask for a pick: without --pick, a request with
                       a list to pick from is refused
${ORIGIN_HELP}
  --signaling <url>    Signaling server to use, like wss://fidant.se/signal.
                       The requester's page must use the same server
  --wait <min>         Minutes to wait for the requester's page (default
                       ${SUBMIT_WAIT_MINUTES}; at most 35791)
${HELP_HELP}

${documentation}`,
  browser: `${synopses.browser}

Opens Fidant's send page with the file chosen, where you pick the
recipients (not in Safari, which can't take it). The page reads the file
from the CLI: keep it running until the send page is done with the file.

Options:
  --no-open            Print the address instead of opening it
${ORIGIN_HELP}
  --wait <min>         Minutes to wait for the page to take the file
                       (default ${WAIT_MINUTES}; at most 35791)
${HELP_HELP}

${documentation}`,
};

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

/** --origin as an origin, or the usage error. */
function checkedOrigin(): string {
  try {
    const url = new URL(values.origin ?? "https://fidant.se");
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
      throw new Error();
    }
    return url.origin;
  } catch {
    return usageError("--origin must be an https:// origin, like https://fidant.se");
  }
}

function checkSignaling(): void {
  if (values.signaling !== undefined && !isSignalingUrl(values.signaling)) {
    usageError(
      "--signaling must be a wss:// address ending in /signal, like wss://fidant.se/signal",
    );
  }
}

/** --wait, or the command's `fallback`, in milliseconds, or the usage error. */
function checkedWait(fallback: string): number {
  return (
    waitMilliseconds(values.wait ?? fallback) ??
    usageError("--wait must be at least 1 second and at most 35791 minutes")
  );
}

/** --max-size in bytes, undefined without it, or the usage error, which never shows what was given. */
function checkedMaxSize(): number | undefined {
  const given = values["max-size"];
  return given === undefined
    ? undefined
    : (parseSize(given) ??
        usageError("--max-size must be a number and a unit (B, kB, MB, GB or TB), like 500MB"));
}

/**
 * The folder to save in. It must already be a directory the CLI can make files in; it is never
 * created. `refuse` gets why it can't be used, which calls it `shown`.
 */
async function writableFolder(
  given: string,
  refuse: (why: string) => never,
  shown = printable(given),
): Promise<string> {
  try {
    const folder = await realpath(given);
    if (!(await stat(folder)).isDirectory()) {
      refuse(`${shown} is not a folder.`);
    }
    await access(folder, constants.W_OK | constants.X_OK);
    return folder;
  } catch (error) {
    return refuse(`can't save in ${shown}: ${errorReason(error)}`);
  }
}

/**
 * Whether someone can answer on the terminal. isatty, because reading process.stdin opens it, and a
 * run that doesn't ask never touches it. As for + below: raw mode would stop a background job.
 */
const canAsk = () => isatty(0) && isatty(2) && isForeground(process.pid);

/** The floor check (readFloor) and then the signaling server's address, or the end of the run. */
async function reachServer(origin: string): Promise<import("./signaling.ts").SignalingServer> {
  const floor = await readFloor(origin);
  if (floor.unreachable) {
    fail(floor.unreachable);
  }
  if (floor.notice) {
    console.error(floor.notice);
  }
  const { findSignaling, relaysOf } = await import("./signaling.ts");
  const found = values.signaling ? { url: values.signaling } : await findSignaling(origin);
  return "problem" in found
    ? fail(found.problem)
    : { signalingUrl: found.url, relayUrls: relaysOf(floor, values.signaling) };
}

/** Said with each usage error of fidant receive about an argument or an option (0146 point 2). */
const LINK_GOES =
  "What you gave isn't shown in case it is the link: paste that at the prompt or pipe it in, never as an argument.";

/**
 * fidant receive (0146): every check that needs no network, the link, then the run. Nothing is sent
 * before the link is read and valid, and then only to `origin`, which the link has to match. Never
 * returns.
 */
async function receiveCommand(): Promise<never> {
  if (positionals.length > 1) {
    usageError(`name one folder and nothing else. ${LINK_GOES}`);
  }
  const origin = checkedOrigin();
  checkSignaling();
  const waitMs = checkedWait(WAIT_MINUTES);
  const maxSize = checkedMaxSize();
  if (isatty(0) && !isatty(2)) {
    usageError(
      "fidant receive asks for the link on stderr: leave stderr on the terminal, or pipe the link in.",
    );
  }
  const named = positionals.length > 0;
  const folder = await writableFolder(
    positionals[0] ?? ".",
    (why) => usageError(named ? `${why.replace(/\.?$/, ".")} ${LINK_GOES}` : why),
    named ? "the place you named" : ".",
  );
  showTitle();
  const { promptSendLink, readSendLink } = await import("./send-link.ts");
  const link = process.stdin.isTTY
    ? await promptSendLink(origin)
    : await readSendLink(process.stdin, origin).catch((error: unknown) => ({
        problem: `can't read the link: ${errorReason(error)}`,
      }));
  if ("cancelled" in link) {
    // As readSecrets below.
    process.exit(link.cancelled === "ctrl-c" ? SIGNAL_EXIT.SIGINT : EXIT.error);
  }
  if ("problem" in link) {
    usageError(link.problem);
  }
  const server = await reachServer(origin);
  const { runReceive } = await import("./receive-command.ts");
  process.exit(
    await runReceive({
      link,
      ...server,
      folder,
      // 0143 point 2.
      showSecret: !named && isatty(1),
      waitMs,
      ...(maxSize !== undefined && { maxSize }),
      // Asked here, since the job may have been moved while the prompt was open.
      ...(canAsk() && { prompt: { keys: process.stdin, offer: !values["no-interactive"] } }),
    }),
  );
}

/**
 * fidant request (0106): every check before the request is made, then the run. Never returns.
 * The sender decides the relay, and a request names no recipient, so those options stop it.
 * --check asks about the sender's safety number (0126), so it needs a person at the terminal. The
 * question about the file (0132) needs one too, but without it the file is saved unasked. With
 * --secret no usage error repeats what was given (0143 point 10).
 */
async function requestCommand(): Promise<never> {
  const refused = [
    values.to && "--to",
    values.pick && "--pick",
    values.relay && "--relay",
    values["print-links"] && "--print-links",
    values["no-open"] && "--no-open",
  ].filter(Boolean);
  if (refused.length > 0) {
    usageError(
      `${refused.join(", ")} can't be used with fidant request.\n\n${shortUsage("request")}`,
    );
  }
  if (values.check && values.group) {
    // 0120 point 2.
    usageError("--check can't be used with --group: a group link has no safety number.");
  }
  if (values["stop-after"] !== undefined && !values.group) {
    usageError("--stop-after needs --group: without it, the link takes one submission.");
  }
  if (values["max-size"] !== undefined && values.secret) {
    // 0136 point 6.
    usageError("--max-size can't be used with --secret: a secret is at most 32 KiB.");
  }
  // In the order of the command line, across the kinds (0232 point 2).
  const flags = tokens.flatMap((token) =>
    token.kind === "option" && isFieldFlag(token.name)
      ? [{ name: token.name, value: token.value ?? "" }]
      : [],
  );
  if (values.secret && flags.length > 0) {
    usageError(
      `--secret can't be used with --${flags[0]?.name}: to ask for a secret beside other things, or under a label of its own, use --text.`,
    );
  }
  if (values.template !== undefined && (values.secret || flags.length > 0)) {
    usageError(
      `--template can't be used with --${values.secret ? "secret" : flags[0]?.name}: the template says what to ask for.`,
    );
  }
  // No message shows a label or an option (0134 point 2, 0232 point 9).
  const read = values.template === undefined ? undefined : readTemplateLink(values.template);
  if (read && "problem" in read) {
    usageError(read.problem);
  }
  const template = read?.template;
  if (template?.group && !values.group) {
    // 0233 point 4: --group saves without asking, so the template doesn't turn it on.
    usageError(
      "this template is for a group: anyone with the link can submit, and the CLI saves what they send without asking. Add --group to go on.",
    );
  }
  const form = template ?? fieldsFrom(flags);
  if ("problem" in form) {
    usageError(form.problem);
  }
  // The rest of a label without quotes stands where the folder goes.
  const quote = flags.length > 0 ? ' Put each label in straight quotes (").' : "";
  if (positionals.length > 1) {
    usageError(`name one folder.${quote}\n\n${shortUsage("request")}`);
  }
  const fields = template || flags.length > 0 ? form.fields : undefined;
  const asksFile = !values.secret && (fields?.some((field) => field.kind === "file") ?? true);
  const asksText = values.secret || (fields?.some((field) => field.kind !== "file") ?? false);
  if (values["max-size"] !== undefined && !asksFile) {
    usageError(
      `--max-size is for files, and this request asks for none${template ? "" : ": add --file"}.`,
    );
  }
  // Trimmed as the request page trims it, and blank is no name (0145 point 2).
  const from = values.from?.trim() ?? "";
  const problem = nameProblem(from);
  if (problem) {
    usageError(problem);
  }
  // Without a field flag the form has one field, which fits beside any name.
  if (fields && !formFits(fields, from)) {
    usageError(
      fields.some((field) => field.kind === "choice")
        ? "The labels, the options and your name are too long together. Shorten or remove some."
        : "Your name and the labels are too long together. Shorten your name or a label.",
    );
  }
  const origin = checkedOrigin();
  if (read && read.origin !== origin) {
    usageError(otherSite("template", read.origin, origin, "request"));
  }
  checkSignaling();
  const waitMs = checkedWait(WAIT_MINUTES);
  const maxSize = checkedMaxSize();
  if (values.group && maxSize !== undefined && maxSize > MAX_GROUP_FILES_BYTES) {
    usageError(
      "--max-size can be at most 33.5MB with --group, which takes at most 32 MiB for each submission.",
    );
  }
  const stopAfter = values["stop-after"] ?? template?.max?.toString();
  if (stopAfter !== undefined && !(/^[1-9]\d*$/.test(stopAfter) && +stopAfter <= MAX_SUBMISSIONS)) {
    usageError(`--stop-after must be a whole number from 1 to ${MAX_SUBMISSIONS}.`);
  }
  // A run that shows its texts uses a folder only for files (0143 point 2, 0232 point 3). What stands
  // beside --secret can be a secret typed where the folder goes, and beside --text or --choice a part
  // of a label without quotes.
  const secret = values.secret !== undefined;
  const shows = asksText && positionals.length === 0 && isatty(1);
  const named = positionals.length > 0;
  const folder =
    asksFile || !shows
      ? await writableFolder(
          positionals[0] ?? ".",
          (why) =>
            usageError(
              !named
                ? why
                : secret
                  ? `a folder given with --secret can't be used; ${UNNAMED}.`
                  : quote
                    ? `${why.replace(/\.?$/, ".")}${asksText ? " It isn't named in case it is part of a label." : ""}${quote}`
                    : why,
            ),
          named && asksText ? "the place you named" : undefined,
        )
      : undefined;
  const check = values.check ?? false;
  const file = !values["no-interactive"] && !values.group;
  const terminal = (check || file) && canAsk();
  if (check && !terminal) {
    usageError(
      "--check needs a terminal on stdin and stderr, and fidant request in its foreground: you confirm the safety number there.",
    );
  }
  showTitle();
  if (template && isatty(2)) {
    // Its words may be a stranger's, so the person sees them before there is a link to pass on.
    for (const line of templateLines(
      values["stop-after"] === undefined ? template : { fields: template.fields },
    )) {
      console.error(printable(line));
    }
  }
  const server = await reachServer(origin);
  const { runRequest } = await import("./request-command.ts");
  process.exit(
    await runRequest({
      origin,
      ...server,
      folder,
      secret,
      ...(fields && { fields }),
      ...(shows && { showTexts: true }),
      from,
      waitMs,
      ...(terminal && { prompt: { keys: process.stdin, check, file } }),
      group: values.group ?? false,
      ...(maxSize !== undefined && { maxSize }),
      ...(stopAfter !== undefined && { stopAfter: Number(stopAfter) }),
    }),
  );
}

// The refusal names no part of the secret: a secret given as an argument is already in the
// shell's history, and needn't be on the screen or in a log too.
const SECRET_ARGUMENT =
  command === "request"
    ? "--secret takes no value: it asks the sender for the secret."
    : "--secret takes no argument: pipe the secret in, or type it at the prompt.";

// parseArgs's errors quote the option they stumble on ("Unknown option '--hunter2pw'"), and
// beside --secret that option can be a mistyped secret (FID-598), so none of its words is shown.
const SECRET_PARSE_ERROR = `an option or its value wasn't understood, and with --secret it isn't shown in case it is the secret${command === "request" ? "" : ": pipe the secret in, or type it at the prompt"}. ${command ? `fidant ${command}` : "fidant"} --help lists the options.`;

// With --secret, no error names a file or folder given beside it: a mistyped command can put the
// secret where one goes, and it needn't be on the screen or in a log too (FID-774).
const UNNAMED = "it isn't named in case it is the secret";

// The same beside --pick: one without quotes, or with a dash first, reads as options (0130 point 9).
const PICK_PARSE_ERROR = `an option or its value wasn't understood, and with --pick it isn't shown in case it is part of a pick: put each pick in quotes, and write one that starts with a dash as --pick="-1 day". ${command ? `fidant ${command}` : "fidant"} --help lists the options.`;

// The same for fidant receive, whose link can stand anywhere, also as an option's value (0146 point 2).
const RECEIVE_PARSE_ERROR = `fidant receive doesn't take an option you gave, or its value. ${LINK_GOES} fidant receive --help lists the options.`;

// A chat can turn -- into one long dash, which parseArgs takes for the start of a name.
if (
  command === "request" &&
  tokens.some((t) => t.kind === "positional" && /^[\u2010-\u2015\u2212]/.test(t.value))
) {
  usageError(
    "options start with two hyphens (--), and an argument you gave starts with another kind of dash. It isn't shown in case it is part of a label.",
  );
}
// As for a send link above: whatever stands beside `#t=` can be a label, so none of it is shown, in
// any argument but --template's own (0233 point 7).
if (command !== "request" && tokens.some((t) => t.kind === "option" && t.name === "template")) {
  usageError("--template is an option of fidant request.");
}
if (
  tokens.some(
    (t) =>
      t.kind !== "option-terminator" &&
      !(t.kind === "option" && t.name === "template") &&
      looksLikeTemplate(t.kind === "option" ? `${t.name}=${t.value ?? ""}` : t.value),
  )
) {
  usageError(
    "that is a template link, or a part of one, so it isn't shown. It says what a request asks for: give it to fidant request, after --template, in one pair of straight quotes (\"). If it is a file, rename it first.",
  );
}

/**
 * What parseArgs refused. Its words are kept only for an option the CLI has, when they name that
 * option and never its value. Anything else is told by its place, since an option the CLI doesn't
 * have can be a secret typed by mistake (0230 point 4). Beside a field of a request's form it is
 * more likely part of a label without quotes (0232 point 8).
 */
function optionProblem(error: unknown): string {
  const { code, message } = error as NodeJS.ErrnoException;
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
    return message;
  }
  const unknown = tokens.find((t) => t.kind === "option" && !Object.hasOwn(OPTIONS, t.name));
  const which = unknown ? `argument ${unknown.index + 1} after "fidant"` : "an argument";
  const why =
    command === "request" &&
    tokens.some((t) => t.kind === "option" && (isFieldFlag(t.name) || t.name === "template"))
      ? 'part of a label: put a template link, each label, and each choice with its options, in straight quotes ("), and write one that starts with a dash as --text="-1 day".'
      : "a secret. A file whose name starts with - goes after --.";
  return `${which} isn't an option of the CLI. It isn't shown in case it is ${why}`;
}

function parse() {
  const args = process.argv.slice(2).filter((_, at) => at !== commandAt);
  const end = args.indexOf("--");
  const flags = end === -1 ? args : args.slice(0, end);
  const receive = command === "receive";
  if (!receive && flags.some((arg) => arg.startsWith("--secret="))) {
    usageError(SECRET_ARGUMENT);
  }
  try {
    return parseArgs({
      args,
      options: (receive ? RECEIVE_OPTIONS : OPTIONS) as typeof OPTIONS,
      allowPositionals: true,
    });
  } catch (error) {
    if (receive) {
      return usageError(RECEIVE_PARSE_ERROR);
    }
    // Any --secret before `--` counts, even as another option's value: showing less is safe.
    if (flags.includes("--secret")) {
      return usageError(SECRET_PARSE_ERROR);
    }
    if (flags.some((arg) => arg === "--pick" || arg.startsWith("--pick="))) {
      return usageError(PICK_PARSE_ERROR);
    }
    return usageError(`${optionProblem(error)}\n\n${shortUsage(command)}`);
  }
}
const { values, positionals } = parse();
const browser = command === "browser";
// The request link fidant submit sends to.
const requestLink =
  command === "submit" && !values.help && !values.version
    ? (positionals.shift() ?? usageError(`name the request link.\n\n${shortUsage(command)}`))
    : undefined;

if (values.help) {
  console.log(helps[command ?? "fidant"]);
  process.exit(0);
}
if (values.version) {
  console.log(cli.version);
  process.exit(0);
}
if (command === "receive") {
  await receiveCommand();
}
if (command === "request") {
  await requestCommand();
}
// Before anything else is checked, so that it is the answer whatever else is missing.
if (values.group) {
  usageError("--group is an option of fidant request.");
}
if (values["max-size"] !== undefined) {
  usageError("--max-size is an option of fidant request and fidant receive.");
}
if (values["stop-after"] !== undefined) {
  usageError("--stop-after is an option of fidant request.");
}
for (const flag of FIELD_FLAGS) {
  if (values[flag]) {
    usageError(`--${flag} is an option of fidant request.`);
  }
}
const sending = !browser;
const secret = values.secret !== undefined;
// With fidant submit, --secret once stands for every text the request asks for (0129).
const secretCount = requestLink === undefined ? (values.secret?.length ?? 0) : secret ? 1 : 0;
const picks = values.pick ?? [];
if (picks.length > 0 && requestLink === undefined) {
  usageError("--pick is an option of fidant submit.");
}
/**
 * Whether the CLI may ask a person for the picks of the request's form (0130 point 4). It runs
 * ps(1) last, so only when all else allows it, and is asked again right before the run starts, after
 * the network has been waited for. A job moved to the background after that is stopped by the
 * terminal when the question opens (0130, Consequences).
 */
const mayAsk = () =>
  requestLink !== undefined &&
  picks.length === 0 &&
  !values["no-interactive"] &&
  process.stdin.isTTY === true &&
  process.stderr.isTTY === true &&
  isForeground(process.pid);
if (secret && browser) {
  usageError("--secret can't be used with fidant browser: type the secret on the send page.");
}
// fidant with nothing to send, as when someone runs it to see what it does: the overview, on
// stderr with the usage code, as for any call that sends nothing (0057, FID-736).
if (command === undefined && !secret && positionals.length === 0) {
  console.error(helps.fidant);
  process.exit(EXIT.usage);
}
if (!secret && picks.length === 0 && positionals.length === 0 && !mayAsk()) {
  usageError(`name the file to send.\n\n${shortUsage(command)}`);
}
if (browser && positionals.length > 1) {
  usageError(`name one file.\n\n${shortUsage(command)}`);
}
// Counts only, so it names no file, in case one is the secret or part of a pick.
if (positionals.length + secretCount + picks.length > MAX_ITEMS) {
  usageError(
    `send at most ${MAX_ITEMS} items at once, ${secretCount > 1 ? "each --secret" : "the secret"} ${picks.length > 0 ? "and each --pick " : ""}included.\n\n${shortUsage(command)}`,
  );
}
if (secretCount > 1 && !process.stdin.isTTY) {
  usageError("a pipe holds one secret: give --secret once, or type each secret at its prompt.");
}
if (!browser && values["no-open"]) {
  usageError("--no-open is an option of fidant browser.");
}
if (requestLink !== undefined) {
  // The request page made the link and opens no other: these would have nothing to act on.
  // linkOutput refuses --print-links.
  const conflicts = [values.to && "--to", values.check && "--check"].filter(Boolean);
  if (conflicts.length > 0) {
    usageError(
      `${conflicts.join(", ")} can't be used with fidant submit: it sends only to the page that made the request.`,
    );
  }
  // The prompts and their labels go to stderr: elsewhere the person would type blind, and a log
  // would keep the labels (0129 point 5).
  if (secret && process.stdin.isTTY && !process.stderr.isTTY) {
    usageError(
      "fidant submit --secret shows what the request asks for on stderr before you type: leave stderr on the terminal, or pipe the secret in.",
    );
  }
}

if (browser) {
  // The send page chooses these itself; taking them here would silently drop them.
  const ignored = [
    values.to && "--to",
    values.relay && "--relay",
    values.check && "--check",
    values["no-interactive"] && "--no-interactive",
  ].filter(Boolean);
  if (ignored.length > 0) {
    usageError(
      `${ignored.join(", ")} can't be used with fidant browser: choose that on the send page.`,
    );
  }
  if (values.signaling !== undefined) {
    usageError(
      "--signaling can't be used with fidant browser: the send page uses its own signaling server.",
    );
  }
  if (values.from !== undefined) {
    usageError("--from can't be used with fidant browser: type your name on the send page.");
  }
}

// The sender confirms each safety number in the menu, so without it nobody could.
if (values.check && (values["print-links"] || values["no-interactive"])) {
  usageError("--check needs the menu: you confirm each safety number there.");
}

const origin = checkedOrigin();
checkSignaling();

// The request link, checked before anything is read or sent. It holds only the page's public
// key, no secret, but is still never printed.
let request: import("@fidant/transfer/request").RequestLink | undefined;
// The job's key pair for this request, made once, here, because a key that is no point on the
// curve passes parseRequestLink and only fails when the pair is made.
let target: import("@fidant/transfer/request").RequestTarget | undefined;
if (requestLink !== undefined) {
  const { parseRequestLink, joinRequest } = await import("@fidant/transfer/request");
  request = parseRequestLink(requestLink);
  if (request) {
    try {
      target = await joinRequest(request);
    } catch {
      request = undefined;
    }
  }
  if (!request) {
    usageError(
      "fidant submit takes a request link as the request page shows it, like https://fidant.se/s/<id>#<key>.",
    );
  }
  if (request.origin !== origin) {
    usageError(otherSite("request", request.origin, origin, "request"));
  }
}

const waitMs = checkedWait(request ? SUBMIT_WAIT_MINUTES : WAIT_MINUTES);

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
  browser,
  submit: request !== undefined,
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

// With --secret, no error names a file given beside it (UNNAMED, above). The same with --pick, whose
// value without quotes goes on as files (0130 point 9).
const unnamed = secret
  ? { flag: "--secret", why: UNNAMED }
  : picks.length > 0
    ? { flag: "--pick", why: "it isn't named in case it is part of a pick that needs quotes" }
    : undefined;

/** One file to send, checked now. */
async function chosenFile(given: string): Promise<{ path: string; size: number }> {
  const path = resolve(given);
  const cannotRead = (error: unknown) =>
    fail(
      unnamed
        ? `a file given with ${unnamed.flag} can't be read; ${unnamed.why}.`
        : `cannot read ${printable(path)}: ${errorReason(error)}`,
    );
  const info = await stat(path).catch(cannotRead);
  if (!info.isFile()) {
    fail(
      unnamed
        ? `something given with ${unnamed.flag} is not a file; ${unnamed.why}.`
        : `${printable(path)} is not a file`,
    );
  }
  // stat needs no read permission: open it once, so an unreadable file is refused now, in every
  // mode, and not after the address or link is out. Only after the file check, since a FIFO
  // would block.
  await open(path)
    .then((handle) => handle.close())
    .catch(cannotRead);
  return { path, size: info.size };
}
// The files to send, in the order given; none for a lone --secret, or when picks are all that is
// given or asked for.
const files: { path: string; size: number }[] = [];
for (const given of positionals) {
  files.push(await chosenFile(given));
}

// As the send page trims it; one name for the whole run.
const from = values.from?.trim() ?? "";

/**
 * The secrets, read and checked as the send page checks a typed one. A pipe is read to its end and
 * holds one; a terminal gets a hidden prompt for each, which asks again after a refusal.
 */
async function readSecrets(): Promise<string[]> {
  if (!process.stdin.isTTY) {
    const bytes = await readSecretStream(process.stdin);
    if (bytes === undefined) {
      return fail(TOO_LONG);
    }
    const read = secretFromBytes(bytes);
    if ("problem" in read) {
      return fail(read.problem);
    }
    return [read.text];
  }
  const result = await promptSecrets(secretCount);
  if ("cancelled" in result) {
    // Ctrl-C exits 130, as SIGINT does; Ctrl-D on an empty prompt sends nothing either.
    process.exit(result.cancelled === "ctrl-c" ? 130 : 1);
  }
  return result.texts;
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
async function readFloor(
  origin: string,
): Promise<{ unreachable?: string; notice?: string; relays: string[] | undefined }> {
  const { behindText, belowText, checkFloor } = await import("./floor.ts");
  const floor = await checkFloor(origin, cli.version);
  switch (floor.kind) {
    case "below":
      return fail(belowText(cli.version, origin, floor.minimum));
    case "unreachable":
      return { unreachable: floor.problem, relays: undefined };
    case "behind":
      return {
        notice: `fidant: ${behindText(cli.version, floor.current)}`,
        relays: floor.relays,
      };
    case "ok":
      return { relays: floor.relays };
  }
}

// The terminal's title names the command while it runs, instead of "node", once the usage
// checks before the start have passed; a later refusal only shows it until the exit. It names
// no file: a title shows in the Dock, the window switcher and screen shares. The old title goes
// on the terminal's title stack; on exit the title is cleared, so a terminal without a stack
// falls back to its own, and then popped (FID-736).
function showTitle(): void {
  if (!process.stderr.isTTY) {
    return;
  }
  process.stderr.write(`\x1b[22;0t\x1b]0;fidant ${command ?? "send"}\x07`);
  const restoreTitle = () => {
    try {
      process.stderr.write("\x1b]0;\x07\x1b[23;0t");
    } catch {
      // A terminal that went away, as on SIGHUP, has no title left to restore.
    }
  };
  process.on("exit", restoreTitle);
  // A signal that nothing else handles would end Node without the exit event, leaving the
  // title. Here it puts the title back and then ends the CLI by that same signal again, as
  // Node would have, so a shell sees a signal's end and stops a loop (0057's 128+N). While the
  // menu or a send handles the signal, this one does nothing.
  for (const signal of Object.keys(SIGNAL_EXIT)) {
    process.on(signal, () => {
      if (process.listenerCount(signal) === 1) {
        process.off("exit", restoreTitle);
        restoreTitle();
        process.removeAllListeners(signal);
        process.kill(process.pid, signal);
      }
    });
  }
}
showTitle();

if (sending) {
  // As the send page checks a chosen file or a typed secret, before signaling, in the page's words
  // (file-problem.ts); the secret's order around the floor request is below. With fidant browser,
  // browser-command.ts makes the same check with no type, as the page does for a handed file.
  const metas: { name: string; type: string; size: number }[] = [];
  for (const file of files) {
    const name = basename(file.path);
    const meta = { name, type: fileType(name), size: file.size };
    const refusal = fileRefusal(meta);
    if (refusal) {
      // Named only among several files, and never beside --secret or --pick.
      const which = unnamed
        ? `a file given with ${unnamed.flag} can't be sent; ${unnamed.why}. `
        : `${printable(name)}: `;
      fail(files.length > 1 ? which + refusal : refusal);
    }
    metas.push(meta);
  }
  if (secret || request) {
    // The secret's META as sender.ts sends it, with the largest size any secret can have
    // (three UTF-8 bytes per UTF-16 unit), so the sender's name is checked before the prompt
    // asks for the secret, and a name that fits this fits every secret. A pick goes the same way,
    // and only the request's form tells whether there is one.
    metas.push({ name: TEXT_NAME, type: TEXT_TYPE, size: 3 * MAX_TEXT_LENGTH });
  }
  // The send page checks the name beside every item; the words name none of them.
  const problem = metas.map((meta) => fromProblem(meta, from)).find(Boolean);
  if (problem) {
    usageError(problem);
  }
  // A piped secret is read and checked before the floor, a typed one after it, so nobody types
  // a secret only to be told to upgrade. fidant submit asks for typed texts later still, once the
  // request's form has come (runSend's `typed`, 0129).
  const piped = secret && !process.stdin.isTTY ? await readSecrets() : undefined;
  const floor = await readFloor(origin);
  if (floor.unreachable) {
    fail(floor.unreachable);
  }
  // Without the menu the notice comes first; with it, once the menu has closed.
  if (floor.notice && !menuOpen) {
    console.error(floor.notice);
  }
  const typed = secret && request && process.stdin.isTTY ? process.stdin : undefined;
  const texts = piped ?? (secret && !typed ? await readSecrets() : []);
  // Links stay on the origin; only the socket goes where its pages connect.
  const { findSignaling, relaysOf } = await import("./signaling.ts");
  const found = values.signaling ? { url: values.signaling } : await findSignaling(origin);
  if ("problem" in found) {
    fail(found.problem);
  }
  const server = { signalingUrl: found.url, relayUrls: relaysOf(floor, values.signaling) };
  let sender: import("./sender.ts").SenderSeams | undefined;
  if (testHooks) {
    const { testSeams } = await import("./test-hooks.ts");
    sender = testSeams(testHooks);
  }
  if (menuOpen) {
    const { runMenu } = await import("./menu.ts");
    const code = await runMenu({
      files,
      texts,
      origin,
      ...server,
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
  // + adds a recipient while the run goes on (0080), read only from a terminal on stdin with
  // the Name: line on a terminal on stderr, with --to names, and only in the terminal's
  // foreground, where raw mode can't stop the job. Otherwise only the prompts for a request's form
  // read stdin (`typed`, `pickOn`). A typed secret's prompt has given the terminal back by now.
  const keys =
    names.length > 0 &&
    process.stdin.isTTY === true &&
    process.stderr.isTTY === true &&
    isForeground(process.pid)
      ? process.stdin
      : undefined;
  process.exit(
    await runSend({
      paths: files.map((file) => file.path),
      texts,
      picks,
      origin,
      ...server,
      waitMs,
      relay,
      from,
      names,
      ...(target && { target }),
      ...(keys && { keys }),
      ...(typed && { typed }),
      ...(mayAsk() && { pickOn: process.stdin }),
      ...(sender && { sender }),
    }),
  );
}

// fidant browser has its one file: --secret and more files were refused above.
const [file] = files as [{ path: string; size: number }];
// The send page needs the origin, not the CLI, so an origin that can't be reached here
// is left for the browser to report.
const { notice } = await readFloor(origin);
if (notice) {
  console.error(notice);
}
const { runBrowser } = await import("./browser-command.ts");
process.exit(await runBrowser({ path: file.path, origin, waitMs, open: !values["no-open"] }));
