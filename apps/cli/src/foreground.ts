// Whether the command runs in its terminal's foreground process group (0080). A background job
// (`fidant … > links.tsv &`) that switches the terminal to raw mode gets SIGTTOU, and one that
// reads it gets SIGTTIN, and the shell then stops it; so the command reads keys only in the
// foreground. Node has no tcgetpgrp, so this asks ps(1), which on macOS and Linux prints the
// process's group (pgid) and its terminal's foreground group (tpgid, 0 or -1 without one).

import { execFileSync } from "node:child_process";

/** Runs a program and returns its stdout; throws when it can't run or fails. */
export type RunProgram = (file: string, args: string[]) => string;

const runPs: RunProgram = (file, args) =>
  execFileSync(file, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 2000,
  });

/** True only when ps says `pid`'s group is its terminal's foreground group. False on any doubt. */
export function isForeground(pid: number, run: RunProgram = runPs): boolean {
  let out: string;
  try {
    out = run("ps", ["-o", "pgid=", "-o", "tpgid=", "-p", String(pid)]);
  } catch {
    return false;
  }
  const match = /^(\d+)\s+(\d+)$/.exec(out.trim());
  if (!match) {
    return false;
  }
  const pgid = Number(match[1]);
  return pgid > 0 && pgid === Number(match[2]);
}
