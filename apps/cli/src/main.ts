#!/usr/bin/env node
// fidant <file>: opens Fidant's send page in the default browser with the file chosen.

import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { handoffUrl, startHandoff } from "./handoff.ts";
import { waitMilliseconds } from "./wait.ts";

const usage = `Usage: fidant [options] <file>

Opens Fidant's send page in your browser with the file already chosen.
The file goes from this machine to your browser only; you send it from there.

Options:
  --origin <url>   Fidant to use (default https://fidant.se)
  --wait <min>     Minutes to wait for the browser (default 10)
  --no-open        Print the address instead of opening a browser
  -h, --help       Show this help`;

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
        wait: { type: "string" },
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
if (positionals.length !== 1) {
  fail(`name one file.\n\n${usage}`);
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
  fail("--wait must be a positive number of minutes, at most 35791");
}

const path = resolve(positionals[0] as string);
const info = await stat(path).catch(() => fail(`cannot read ${path}`));
if (!info.isFile()) {
  fail(`${path} is not a file`);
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
  console.log(`Opening ${origin} in your browser with ${basename(path)}…`);
  openBrowser(url);
}

const end = await handoff.done;
clearTimeout(timer);
await handoff.close();
if (end === "refused") {
  fail("too many wrong requests; stopped.");
}
console.log("Handed the file to your browser. Send it from there.");
