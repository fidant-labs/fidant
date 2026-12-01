#!/usr/bin/env node
// fidant <file>: sends the file itself over WebRTC, from a menu in an interactive
//   terminal (menu.ts, FID-522) or with one printed link otherwise (send.ts).
// fidant --browser <file>: opens Fidant's send page with the file chosen (browser-command.ts).

import { open, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { GAPS, OTHER_GAPS } from "./parity.ts";
import { errorReason, printable } from "./printable.ts";
import { waitMilliseconds } from "./wait.ts";

const usage = `Usage: fidant [options] <file>

Sends the file straight from this machine to each recipient's browser.
In a terminal it opens a menu: choose the relay, add recipients, copy each
recipient's link and follow the transfers. Elsewhere, or with -y, it prints
one link and sends to whoever opens it first.

Options:
  --to <name>          Add a recipient (repeat for more; menu only)
  --relay              Allow our relay when a direct connection fails
  -y, --no-interactive Don't open the menu
  --browser            Open Fidant's send page with the file chosen instead
  --origin <url>       Fidant to use (default https://fidant.se)
  --wait <min>         Minutes to wait without the menu (default 10;
                       at least 1 second, at most 35791 minutes)
  --no-open            With --browser: print the address instead of opening it
  -h, --help           Show this help

Not in the command yet, but on the send page:
${[...new Set([...Object.values(GAPS), ...OTHER_GAPS].filter((gap) => gap.issue).map((gap) => `  - ${gap.why}`))].join("\n")}`;

function fail(message: string): never {
  console.error(`fidant: ${message}`);
  process.exit(1);
}

function parse() {
  try {
    return parseArgs({
      options: {
        origin: { type: "string" },
        wait: { type: "string" },
        to: { type: "string", multiple: true },
        relay: { type: "boolean" },
        "no-interactive": { type: "boolean", short: "y" },
        browser: { type: "boolean" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" },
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

const waitMs = waitMilliseconds(values.wait ?? "10");
if (waitMs === undefined) {
  fail("--wait must be at least 1 second and at most 35791 minutes");
}

const path = resolve(files[0] as string);
const cannotRead = (error: unknown) =>
  fail(`cannot read ${printable(path)}: ${errorReason(error)}`);
const info = await stat(path).catch(cannotRead);
if (!info.isFile()) {
  fail(`${printable(path)} is not a file`);
}
// stat needs no read permission: open it once, so an unreadable file is refused now, in every mode,
// and not after the address or link is out. Only after the file check, since a FIFO would block.
await open(path)
  .then((handle) => handle.close())
  .catch(cannotRead);

const relay = values.relay ?? false;
const names = (values.to ?? []).map((name) => name.trim()).filter(Boolean);
const menuOpen = !values["no-interactive"] && process.stdin.isTTY && process.stdout.isTTY;
if (sending && !menuOpen && names.length > 0) {
  fail("--to needs the menu; without it the command makes one link.");
}

if (sending) {
  const { checkReach } = await import("./reach.ts");
  const problem = await checkReach(origin);
  if (problem) {
    fail(problem);
  }
}
if (sending && menuOpen) {
  const { runMenu } = await import("./menu.ts");
  process.exit(await runMenu({ path, origin, relay, names }));
}
if (sending) {
  const { runSend } = await import("./send-command.ts");
  process.exit(await runSend({ path, origin, waitMs, relay }));
}

const { runBrowser } = await import("./browser-command.ts");
process.exit(await runBrowser({ path, origin, waitMs, open: !values["no-open"] }));
