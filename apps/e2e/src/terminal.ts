import { type ChildProcess, spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";

// Runs a program in a pseudo-terminal through script(1), which every macOS and Linux runner has,
// so a spec can drive a program that only opens its full-screen interface when stdin and stdout
// are terminals, such as the `fidant` command's menu, with no native dependency.
//
// macOS's script needs a terminal, a file or a pipe on its stdin: from Node's stdin, a socket
// pair, or from a FIFO, which macOS also builds on sockets, it fails with "tcgetattr/ioctl:
// Operation not supported on socket". So `sh` puts a pipe between them, with a `cat` it starts in
// the background so that it doesn't wait for it, and that ends once Node closes its stdin. Node
// keeps that open until script exits, because script sends ^D to the program at end of input.
//
// Keys sent before the program has put its terminal in raw mode are echoed and held until Enter,
// so a caller waits (`waitFor`) for the program's first output that comes after raw mode before
// it presses a key.

export interface TerminalEnded {
  /** The exit code script passed on from the program, or null if script was ended by a signal. */
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Everything the program wrote, as sent, escape sequences included. */
  transcript: string;
}

export interface Terminal {
  /**
   * The process whose stdio is script's: from `startTerminal`, the `sh` that runs script, which
   * leads the process group of it and its `cat`.
   */
  child: ChildProcess;
  /** Everything the program has written so far, as sent. */
  output(): string;
  /** `output()` without its escape sequences. */
  screen(): string;
  /**
   * Resolves with the first match of `pattern` in `screen()`, or rejects if the program exits or
   * `timeoutMs` passes first.
   */
  waitFor(pattern: RegExp, timeoutMs?: number): Promise<RegExpExecArray>;
  /** Types `keys` into the program's terminal, such as `"\x1b[B"` for Down or `"\r"` for Enter. */
  press(keys: string): Promise<void>;
  /** Resolves once script has exited and its output is complete. */
  exited: Promise<TerminalEnded>;
  /**
   * Kills script (from `startTerminal`, and its `cat`), which hangs up the program's terminal, and
   * resolves once `exited` has. The program can outlive that briefly while it handles SIGHUP.
   */
  kill(): Promise<TerminalEnded>;
}

export interface TerminalOptions {
  env?: NodeJS.ProcessEnv;
}

/**
 * `text` with every URL fragment masked, as a `waitFor` error shows the screen: a link the program
 * shows carries its key in the fragment, and a test's error output is no place for a key.
 */
export const unkeyed = (text: string) => text.replace(/#\S+/g, "#…");

/** Quotes `word` for a POSIX shell. */
export const shellQuote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * The argv of script(1) that runs `file` with `args` and passes on its exit code: BSD script on
 * macOS takes the command as words; util-linux script takes one shell command line after `-c`,
 * and `-e` passes the exit code.
 */
export function scriptArgv(
  file: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  return platform === "darwin"
    ? ["-q", "/dev/null", file, ...args]
    : ["-q", "-e", "-c", [file, ...args].map(shellQuote).join(" "), "/dev/null"];
}

// An asynchronous list's stdin is /dev/null unless redirected, so `cat` reads Node's through fd 3.
// Its stderr goes to /dev/null so that Node's `close` doesn't wait for it. The pipeline's status is
// script's.
const shell = '{ cat <&3 2>/dev/null & } 3<&0 | script "$@"';

/** Starts `file` with `args` in a pseudo-terminal. */
export function startTerminal(
  file: string,
  args: readonly string[],
  { env = process.env }: TerminalOptions = {},
): Terminal {
  // util-linux script runs its `-c` line with $SHELL, so that is pinned to sh. `detached` makes
  // the sh lead a process group, so `kill` reaches script and `cat` too.
  const child = spawn("sh", ["-c", shell, "sh", ...scriptArgv(file, args)], {
    env: { ...env, SHELL: "/bin/sh" },
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  return driveTerminal(child, () => {
    if (child.pid) {
      // SIGKILL, not SIGTERM: util-linux script answers SIGTERM by waiting 2 s before it kills
      // the program. Once script is gone, its side of the terminal closes, and the kernel sends
      // the program SIGHUP.
      process.kill(-child.pid, "SIGKILL");
    }
  });
}

/**
 * Drives a script(1) that `child` runs, wherever it runs, with its stdin, stdout and stderr piped
 * to this process, such as one that `docker compose exec -T` starts in a container. `killScript`
 * kills script; `kill` calls it only while `child` is running, and ignores what it throws, since
 * script may have just exited.
 */
export function driveTerminal(child: ChildProcess, killScript: () => unknown): Terminal {
  let transcript = "";
  let stopped = false;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const onOutput = (data: string) => {
    transcript += data;
    changed();
  };
  // Decoded as a stream, so a character such as ✓ that a read splits stays whole.
  child.stdout?.setEncoding("utf8").on("data", onOutput);
  child.stderr?.setEncoding("utf8").on("data", onOutput);
  // A write after `cat` has gone fails with EPIPE, which `press` reports through its callback.
  child.stdin?.on("error", () => {});

  // `close`, not `exit`: stdio can still be open at `exit`, so the last chunk would be missed.
  const exited = new Promise<TerminalEnded>((resolve) => {
    const end = (code: number | null, signal: NodeJS.Signals | null) => {
      stopped = true;
      // Ends `cat`, the last process of the group.
      child.stdin?.end();
      changed();
      resolve({ code, signal, transcript });
    };
    child.once("close", end);
    child.once("error", (error) => {
      transcript += String(error);
      end(null, null);
    });
  });

  const screen = () => stripVTControlCharacters(transcript);
  const waitFor = (pattern: RegExp, timeoutMs = 30_000) =>
    new Promise<RegExpExecArray>((resolve, reject) => {
      const once = new RegExp(pattern.source, pattern.flags.replace("g", ""));
      const check = () => {
        const found = once.exec(screen());
        if (found) {
          done();
          resolve(found);
        } else if (stopped) {
          done();
          reject(new Error(`the program exited before ${pattern}: ${unkeyed(screen())}`));
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`no ${pattern} within ${timeoutMs} ms: ${unkeyed(screen())}`));
      }, timeoutMs);
      const done = () => {
        clearTimeout(timer);
        listeners.delete(check);
      };
      listeners.add(check);
      check();
    });
  const press = (keys: string) =>
    new Promise<void>((resolve, reject) => {
      if (stopped || !child.stdin) {
        reject(new Error(`the program has exited, so ${JSON.stringify(keys)} was not typed`));
        return;
      }
      child.stdin.write(keys, (error) => (error ? reject(error) : resolve()));
    });
  const kill = async () => {
    if (!stopped) {
      try {
        await killScript();
      } catch {
        // Script has already gone.
      }
    }
    return exited;
  };
  return { child, output: () => transcript, screen, waitFor, press, exited, kill };
}
