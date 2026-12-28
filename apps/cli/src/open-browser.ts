// Opens the handoff's address in the default browser with its token in no program's arguments,
// which other users of the computer can read (decision 0234). macOS gets the address on
// osascript's stdin. Linux gets the path of a file only this user can read, which redirects to it.

import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SIGNAL_EXIT } from "./exit-codes.ts";

/** Opens the https address on its stdin. It exits 2, opening nothing, on any other text. */
export const OPEN_SCRIPT = `ObjC.import("AppKit");
ObjC.import("stdlib");
const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const text = $.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding);
if (text.isNil() || !text.js.startsWith("https://")) $.exit(2);
if (!$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(text))) $.exit(1);`;

/** The page that sends the browser on to `url`. It loads nothing itself and sends no referrer. */
export function redirectPage(url: string): string {
  const href = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=${href}">
<title>Fidant</title>
<a href="${href}">Open Fidant</a>
</html>
`;
}

// Removed once `taken` settles or the process ends, except by a signal not listed, such as SIGKILL.
// In the home folder and not hidden: a browser from Snap can read neither /tmp nor a hidden folder.
function writeRedirect(url: string, taken: Promise<unknown>): string {
  const folder = mkdtempSync(join(homedir(), "fidant-"));
  const remove = () => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Its token is worth nothing once this process ends.
    }
  };
  process.on("exit", remove);
  for (const signal of [...Object.keys(SIGNAL_EXIT), "SIGQUIT"]) {
    process.once(signal, () => {
      remove();
      process.kill(process.pid, signal);
    });
  }
  void taken.then(remove);
  const path = join(folder, "open.html");
  writeFileSync(path, redirectPage(url), { mode: 0o600, flag: "wx" });
  return path;
}

/** Opens `url` in the default browser, or says to open it by hand. `taken`: a page has the file. */
export function openBrowser(
  url: string,
  taken: Promise<unknown>,
  err: (line: string) => void = console.error,
  platform: NodeJS.Platform = process.platform,
): void {
  const failed = () => err(`Could not open a browser. Open this address yourself:\n  ${url}`);
  const done = (error: unknown) => {
    if (error) {
      failed();
    }
  };
  if (platform === "darwin") {
    const child = execFile("osascript", ["-l", "JavaScript", "-e", OPEN_SCRIPT], done);
    child.stdin?.on("error", () => {});
    child.stdin?.end(url);
    return;
  }
  if (platform === "win32") {
    execFile("rundll32", ["url.dll,FileProtocolHandler", url], done);
    return;
  }
  let path: string;
  try {
    path = writeRedirect(url, taken);
  } catch {
    failed();
    return;
  }
  err("If Fidant's page doesn't show, press Ctrl-C and run fidant browser again with --no-open.");
  execFile("xdg-open", [path], done);
}
