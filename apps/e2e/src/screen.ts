import { execFileSync } from "node:child_process";

/** Whether `ioreg -n Root -d1`, printed by macOS, says the screen is locked. */
export const isLocked = (ioreg: string) => /"CGSSessionScreenIsLocked"\s*=\s*Yes/.test(ioreg);

/**
 * Throws when `browser` is WebKit on a Mac whose screen is locked: its clicks then land in the wrong
 * place, and Playwright blames whatever is there, such as `<html>` or the header (FID-715).
 * ponytail: reads only the lock flag, which was set each time the display was off. If clicks go
 * astray without it, check the display's power state too.
 */
export function assertUnlocked(browser: string | undefined): void {
  if (browser !== "webkit" || process.platform !== "darwin") {
    return;
  }
  if (isLocked(execFileSync("ioreg", ["-n", "Root", "-d1"], { encoding: "utf8" }))) {
    throw new Error(
      "This Mac's screen is locked or off, and WebKit's clicks then land in the wrong place. Unlock it, and keep it on with `caffeinate -d` in front of the command.",
    );
  }
}
