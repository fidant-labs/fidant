import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { namePlaceholder } from "./leaks/captures.ts";

// Runs a program in a pseudo-terminal through script(1), which every macOS and Linux runner has,
// so a spec can drive a program that only opens its full-screen interface when stdin and stdout
// are terminals, such as the CLI's menu, with no native dependency.
//
// macOS's script needs a terminal, a file or a pipe on its stdin: from Node's stdin, a socket
// pair, or from a FIFO, which macOS also builds on sockets, it fails with "tcgetattr/ioctl:
// Operation not supported on socket". So `sh` puts a pipe between them, with a `cat` it starts in
// the background so that it doesn't wait for it, and that ends once Node closes its stdin. Node
// keeps that open until script exits, because script sends ^D to the program at end of input.
//
// The program's stderr goes to a file of its own, not to the terminal (`withStderr`), so the
// transcript holds only what the program wrote to the terminal, and a caller scans stderr with
// nothing masked (decisions 0041 and 0049). The program opens its menu when stdin and stdout are
// terminals, whatever stderr is. A caller's own `wrap` line can leave stderr on the terminal
// instead, and send stdout elsewhere: then stderr is in the transcript.
//
// Keys sent before the program has put its terminal in raw mode are echoed and held until Enter,
// so a caller waits (`waitFor`) for the program's first output that comes after raw mode before
// it presses a key.

export interface TerminalEnded {
  /** The exit code script passed on from the program, or null if script was ended by a signal. */
  code: number | null;
  signal: NodeJS.Signals | null;
  /**
   * Everything the program wrote to its terminal, as sent, escape sequences included, and
   * anything script itself wrote to its stderr. Not the program's stderr, unless a `wrap` line left
   * it on the terminal.
   */
  transcript: string;
  /**
   * Everything the program wrote to its stderr, read once script has exited, or "" when a `wrap`
   * line left stderr on the terminal.
   */
  stderr: string;
}

export interface Terminal {
  /**
   * The process whose stdio is script's: from `startTerminal`, the `sh` that runs script, which
   * leads the process group of it and its `cat`.
   */
  child: ChildProcess;
  /** Everything the program has written to its terminal so far, as sent. */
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
  /** The `sh -c` line that runs the program, as `withStderr` takes it. */
  wrap?: string;
}

/**
 * `text` with every URL fragment masked, as a `waitFor` error shows the screen: a link the program
 * shows carries its key in the fragment, and a test's error output is no place for a key.
 */
export const unkeyed = (text: string) => text.replace(/#\S+/g, "#…");

/**
 * `text` with every copy of `secret`, every URL fragment and every copy of each of `names`, such
 * as the file's name the menu draws in its header, masked.
 */
export const withoutKey = (text: string, secret: string, names: readonly string[] = []) =>
  names.reduce(
    (masked, name) => (name ? masked.replaceAll(name, namePlaceholder) : masked),
    unkeyed(secret ? text.replaceAll(secret, "…") : text),
  );

/**
 * Masks `error`'s message and stack, and each error in an `AggregateError`, with `withoutKey`, so
 * a failure that quotes the screen or a link, as a failed `waitFor`, `expect` or `goto` may, prints
 * no key and none of `names`.
 */
export function maskError(error: unknown, secret: string, names: readonly string[] = []): void {
  if (error instanceof Error) {
    // Defined, not assigned: a DOMException's message has only a getter, and assigning it throws.
    for (const field of ["message", "stack"] as const) {
      const value = error[field];
      if (value) {
        Object.defineProperty(error, field, {
          value: withoutKey(value, secret, names),
          configurable: true,
          writable: true,
        });
      }
    }
    if (error instanceof AggregateError) {
      for (const each of error.errors) {
        maskError(each, secret, names);
      }
    }
  }
}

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

/**
 * The file to run and its arguments for running `file` with `args` with its stderr written to
 * `stderrPath`, outside the terminal: `sh` points its stderr there and `exec`s the program, so the
 * program keeps the PID and its exit code is the shell's. A caller's `wrap` line runs instead,
 * with `$0` the stderr path and `"$@"` the program, and may leave stderr on the terminal, such as
 * `exec "$@" >out`, which writes stdout to `out`; the stderr file is then never written.
 */
export function withStderr(
  stderrPath: string,
  file: string,
  args: readonly string[],
  wrap = 'exec "$@" 2>"$0"',
): [string, string[]] {
  return ["sh", ["-c", wrap, stderrPath, file, ...args]];
}

// An asynchronous list's stdin is /dev/null unless redirected, so `cat` reads Node's through fd 3.
// Its stderr goes to /dev/null so that Node's `close` doesn't wait for it. The pipeline's status is
// script's.
const shell = '{ cat <&3 2>/dev/null & } 3<&0 | script "$@"';

/**
 * Starts `file` with `args` in a pseudo-terminal, with its stderr in a file of a directory of its
 * own, unless `wrap` leaves it on the terminal. The directory goes once script has exited and the
 * file has been read.
 */
export function startTerminal(
  file: string,
  args: readonly string[],
  { env = process.env, wrap }: TerminalOptions = {},
): Terminal {
  const dir = mkdtempSync(join(tmpdir(), "fidant-terminal-"));
  const stderrPath = join(dir, "stderr");
  const [program, programArgs] = withStderr(stderrPath, file, args, wrap);
  // util-linux script runs its `-c` line with $SHELL, so that is pinned to sh. `detached` makes
  // the sh lead a process group, so `kill` reaches script and `cat` too.
  const child = spawn("sh", ["-c", shell, "sh", ...scriptArgv(program, programArgs)], {
    env: { ...env, SHELL: "/bin/sh" },
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  return driveTerminal(
    child,
    () => {
      if (child.pid) {
        // SIGKILL, not SIGTERM: util-linux script answers SIGTERM by waiting 2 s before it kills
        // the program. Once script is gone, its side of the terminal closes, and the kernel sends
        // the program SIGHUP.
        process.kill(-child.pid, "SIGKILL");
      }
    },
    readStderr(stderrPath, dir),
  );
}

/**
 * Reads the stderr file at `path`, or "" if the program never got to write it, then removes
 * `dir`, which holds it. A failed removal keeps what was read, so the leak scan still gets it.
 */
export const readStderr = (path: string, dir: string) => async () => {
  try {
    return await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return "";
      }
      throw error;
    });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
};

/**
 * Drives a script(1) that `child` runs, wherever it runs, with its stdin, stdout and stderr piped
 * to this process, such as one that `docker compose exec -T` starts in a container. `killScript`
 * kills script; `kill` calls it only while `child` is running, and ignores what it throws, since
 * script may have just exited. `stderr`, called once `child` has closed, gives the program's
 * stderr for `exited`, kept apart from the terminal as `withStderr` keeps it, unless its `wrap`
 * leaves it there.
 */
export function driveTerminal(
  child: ChildProcess,
  killScript: () => unknown,
  stderr: () => Promise<string> = async () => "",
): Terminal {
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
  // Decoded as a stream, so a character such as ✓ that a read splits stays whole. The child's
  // stderr is script's own (or docker's), never the program's.
  child.stdout?.setEncoding("utf8").on("data", onOutput);
  child.stderr?.setEncoding("utf8").on("data", onOutput);
  // A write after `cat` has gone fails with EPIPE, which `press` reports through its callback.
  child.stdin?.on("error", () => {});

  // `close`, not `exit`: stdio can still be open at `exit`, so the last chunk would be missed.
  // A stderr that can't be read rejects `exited`, and so `kill`, which fails the test rather than
  // let the scan of the program's stderr pass on nothing. A test that had already failed then
  // reports that read error instead of its own, unless it kills in a `withUndo` step.
  const exited = new Promise<TerminalEnded>((resolve, reject) => {
    const end = (code: number | null, signal: NodeJS.Signals | null) => {
      stopped = true;
      // Ends `cat`, the last process of the group.
      child.stdin?.end();
      changed();
      stderr().then((text) => resolve({ code, signal, transcript, stderr: text }), reject);
    };
    child.once("close", end);
    child.once("error", (error) => {
      transcript += String(error);
      end(null, null);
    });
  });

  // Callers await it later, from `kill` or `exited`; until then a rejection isn't unhandled.
  exited.catch(() => {});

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
