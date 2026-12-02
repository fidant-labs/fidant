#!/usr/bin/env node
// fidant <file>: sends the file itself over WebRTC, from a menu in an interactive
//   terminal (menu.ts, FID-522) or with one printed link otherwise (send.ts).
// fidant --browser <file>: opens Fidant's send page with the file chosen (handoff.ts).

import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { hasForbiddenCharacters, metaFits } from "@fidant/transfer/frames";
import { isSignalingUrl } from "@fidant/transfer/signaling-list";
import cli from "../package.json" with { type: "json" };
import { fileType } from "./file-type.ts";
import { handoffUrl, startHandoff } from "./handoff.ts";
import { GAPS, OTHER_GAPS } from "./parity.ts";
import { printable } from "./printable.ts";
import { fromProblem } from "./sender-name.ts";
import { waitMilliseconds } from "./wait.ts";

const usage = `Usage: fidant [options] <file>

Sends the file straight from this machine to each recipient's browser.
In a terminal it opens a menu: choose the relay, add recipients, copy each
recipient's link and follow the transfers. Elsewhere, or with -y, it prints
one link and sends to whoever opens it first.

Options:
  --to <name>          Add a recipient (repeat for more; menu only)
  --from <name>        Your name, shown to each recipient (not verified)
  --relay              Allow our relay when a direct connection fails
  -y, --no-interactive Don't open the menu
  --browser            Open Fidant's send page with the file chosen instead
  --origin <url>       Fidant to use (default https://fidant.se)
  --signaling <url>    Signaling server to use, like wss://fidant.se/signal
                       (default: the one the origin's pages name). Links
                       connect only if the recipients' pages use it too
  --wait <min>         Minutes to wait without the menu (default 10)
  --no-open            With --browser: print the address instead of opening it
  -V, --version        Show the version
  -h, --help           Show this help

Not in the command yet, but on the send page:
${[...new Set([...Object.values(GAPS), ...OTHER_GAPS].filter((gap) => gap.issue).map((gap) => `  - ${gap.why}`))].join("\n")}`;

function fail(message: string): never {
  console.error(`fidant: ${message}`);
  process.exit(1);
}

function openBrowser(url: string) {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  execFile(command, args, (error) => {
    if (error) {
      console.error(`Could not open a browser. Open this address yourself:\n  ${url}`);
    }
  });
}

function parse() {
  try {
    return parseArgs({
      options: {
        origin: { type: "string" },
        signaling: { type: "string" },
        wait: { type: "string" },
        to: { type: "string", multiple: true },
        from: { type: "string" },
        relay: { type: "boolean" },
        "no-interactive": { type: "boolean", short: "y" },
        browser: { type: "boolean" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "V" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${usage}`);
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
// "send" stays as the spike's spelling; a file named send is ./send.
const files = positionals[0] === "send" ? positionals.slice(1) : positionals;
const sending = !values.browser;
if (files.length !== 1) {
  fail(`name one file.\n\n${usage}`);
}
if (!values.browser && values["no-open"]) {
  fail("--no-open only applies with --browser.");
}
if (values.browser) {
  // The send page chooses these itself; taking them here would silently drop them.
  const ignored = [
    values.to && "--to",
    values.relay && "--relay",
    values["no-interactive"] && "--no-interactive",
  ].filter(Boolean);
  if (ignored.length > 0) {
    fail(`${ignored.join(", ")} can't be used with --browser: choose that on the send page.`);
  }
  if (values.signaling !== undefined) {
    fail("--signaling can't be used with --browser: the send page uses its own signaling server.");
  }
  if (values.from !== undefined) {
    fail("--from can't be used with --browser: type your name on the send page.");
  }
}

let origin: string;
try {
  const url = new URL(values.origin ?? "https://fidant.se");
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
    throw new Error();
  }
  origin = url.origin;
} catch {
  fail("--origin must be an https:// origin, like https://fidant.se");
}

if (values.signaling !== undefined && !isSignalingUrl(values.signaling)) {
  fail("--signaling must be a wss:// address ending in /signal, like wss://fidant.se/signal");
}

const waitMs = waitMilliseconds(values.wait ?? "10");
if (waitMs === undefined) {
  fail("--wait must be a positive number of minutes, at most 35791");
}

const path = resolve(files[0] as string);
const info = await stat(path).catch(() => fail(`cannot read ${printable(path)}`));
if (!info.isFile()) {
  fail(`${printable(path)} is not a file`);
}

const relay = values.relay ?? false;
const names = (values.to ?? []).map((name) => name.trim()).filter(Boolean);
// As the send page trims it; one name for the whole run.
const from = values.from?.trim() ?? "";
const menuOpen = !values["no-interactive"] && process.stdin.isTTY && process.stdout.isTTY;
if (sending && !menuOpen && names.length > 0) {
  fail("--to needs the menu; without it the command makes one link.");
}

if (sending) {
  // As the send page checks a chosen file, before anything goes over the network.
  // With --browser the page checks it itself.
  const name = basename(path);
  const type = fileType(name);
  if (hasForbiddenCharacters(name)) {
    fail(
      "This file name contains characters that can't be sent, or three or more spaces in a row. Rename the file and try again.",
    );
  }
  if (!metaFits({ name, type, size: info.size })) {
    fail("This file name is too long to send. Rename the file and try again.");
  }
  const problem = fromProblem({ name, type, size: info.size }, from);
  if (problem) {
    fail(problem);
  }
  const { checkReach } = await import("./reach.ts");
  const unreachable = await checkReach(origin);
  if (unreachable) {
    fail(unreachable);
  }
  // Links stay on the origin; only the socket goes where its pages connect.
  const { findSignaling } = await import("./signaling.ts");
  const found = values.signaling ? { url: values.signaling } : await findSignaling(origin);
  if ("problem" in found) {
    fail(found.problem);
  }
  const signalingUrl = found.url;
  if (menuOpen) {
    const { runMenu } = await import("./menu.ts");
    process.exit(await runMenu({ path, origin, signalingUrl, relay, names, from }));
  }
  const { runSend } = await import("./send-command.ts");
  process.exit(await runSend({ path, origin, signalingUrl, waitMs, relay, from }));
}

const handoff = await startHandoff({ path, name: basename(path), size: info.size, origin });
const url = handoffUrl(origin, handoff.port, handoff.token);
const timer = setTimeout(() => {
  console.error("fidant: no browser took the file in time.");
  void handoff.close().then(() => process.exit(1));
}, waitMs);

if (values["no-open"]) {
  console.log(`Open this address in your browser:\n  ${url}`);
} else {
  console.log(`Opening ${origin} in your browser with ${printable(basename(path))}…`);
  openBrowser(url);
}

const end = await handoff.done;
clearTimeout(timer);
await handoff.close();
if (end === "refused") {
  fail("too many wrong requests; stopped.");
}
if (end === "reused") {
  fail("the address was used twice, so someone else may have read it and taken the file; stopped.");
}
// The command can't tell whose page took the file (decision 0042), so it doesn't say "your browser".
console.log(
  "Handed the file to the page that asked for it. If your browser doesn't show it, someone else on this computer may have taken it.",
);
