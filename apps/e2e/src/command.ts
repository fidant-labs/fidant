import { type ChildProcess, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HANDOFF_FRAGMENT } from "@fidant/protocol";
import { compareVersions, isVersion } from "@fidant/transfer/command-floor";
import { expect, test } from "@playwright/test";
import { installKindOf, upgradeHow } from "../../cli/src/install.ts";
import type { ObservationRecord } from "./observations.ts";
import { startTerminal, type Terminal } from "./terminal.ts";

// The `fidant <file>` command (apps/cli) as a spec starts it: a Node process run straight from the
// checkout, which sends the file itself and, with --print-links, prints one link on stdout, or one
// `name<TAB>link` line per --to name (decisions 0041, 0061 and 0070). A spec runs
// it through the `recordingProxy` fixture, so its floor check and signaling are recorded (0049).

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
// FIDANT_E2E_CLI names an installed `fidant` instead, such as one from the release tarball (FID-527).
const installed = process.env.FIDANT_E2E_CLI;

/**
 * The release that FIDANT_E2E_CLI_RELEASE names, X.Y.Z, or undefined when it is unset or empty.
 * It names which published release the command that FIDANT_E2E_CLI names is, as ci.yml's
 * command-compat job sets the two (decision 0076), so it means nothing without FIDANT_E2E_CLI:
 * throws then, and on a value that isn't X.Y.Z.
 */
export function commandRelease(
  release: string | undefined,
  cli: string | undefined,
): string | undefined {
  if (!release) {
    return undefined;
  }
  if (!cli) {
    throw new Error(
      "FIDANT_E2E_CLI_RELEASE names the release of the command that FIDANT_E2E_CLI names; set both or neither",
    );
  }
  if (!isVersion(release)) {
    throw new Error(`FIDANT_E2E_CLI_RELEASE takes a version X.Y.Z, not ${JSON.stringify(release)}`);
  }
  return release;
}

const release = commandRelease(process.env.FIDANT_E2E_CLI_RELEASE, installed);

/**
 * Whether a spec marked `needsCommandAfter(version)` skips for the released command `release`:
 * only when one is set and it is `version` or older. Throws when `version` isn't X.Y.Z.
 */
export function lacksCommandAfter(release: string | undefined, version: string): boolean {
  if (!isVersion(version)) {
    throw new Error(`needsCommandAfter takes a version X.Y.Z, not ${JSON.stringify(version)}`);
  }
  return release !== undefined && compareVersions(release, version) <= 0;
}

/**
 * Marks a test, or every test of a describe, as needing a command newer than `version`, the
 * newest release that lacks what it checks. It skips when FIDANT_E2E_CLI_RELEASE names that
 * release or an older one, and runs against the checkout's command and every newer release
 * (decision 0076).
 */
export function needsCommandAfter(version: string): void {
  test.skip(
    lacksCommandAfter(release, version),
    `fidant ${release} lacks what this checks, which came after ${version}`,
  );
}

/**
 * The upgrade the command names for how the copy a spec runs was installed: the checkout's, or
 * for FIDANT_E2E_CLI the one its own module's path gives, as Node resolves its symlinks.
 */
export const commandUpgradeHow = () =>
  upgradeHow(installKindOf(pathToFileURL(installed ? realpathSync(installed) : main).href));

/**
 * The file to run and its arguments for `fidant <argv>`: the checkout's `main.ts` under this
 * Node, or the command that FIDANT_E2E_CLI names. Every spec that starts the command goes
 * through this, so the knob reaches each one.
 */
export const commandLaunch = (argv: readonly string[]): [string, string[]] =>
  installed ? [installed, [...argv]] : [process.execPath, [main, ...argv]];

/**
 * Starts `fidant --browser --no-open --origin <origin> <path>` (decision 0040) and resolves with
 * the address it prints, a promise of its exit and output, and its output so far.
 */
export async function startHandoff(origin: string, path: string) {
  const child: ChildProcess = spawn(
    ...commandLaunch(["--browser", "--no-open", "--origin", origin, path]),
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const exited = new Promise<{ code: number | null; output: string }>((resolve) =>
    child.on("exit", (code) => resolve({ code, output })),
  );
  const address = await new Promise<string>((resolve, reject) => {
    const onData = (data: Buffer) => {
      output += data.toString();
      const found = output
        .split(/\s+/)
        .find((word) => word.startsWith("https:") && word.includes(HANDOFF_FRAGMENT));
      if (found) {
        resolve(found);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => reject(new Error(`the command exited with ${code}: ${output}`)));
  });
  return { child, address, exited, output: () => output };
}

export interface CommandOptions {
  /** Flags placed before `-y --print-links --origin <origin> <path>`, such as `--wait`. */
  args?: string[];
  /** False leaves out `-y` and `--print-links`, as `--browser` needs. */
  yes?: boolean;
  /** Variables added to the command's environment, over the harness's own. */
  env?: Record<string, string>;
  /** Piped to the command's stdin, which then ends; without it, stdin is closed. */
  stdin?: string;
  /** Names given as `--to`, in order, after `args`; `links` resolves with one link per name. */
  to?: readonly string[];
}

export interface Ended {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface Command {
  child: ChildProcess;
  /** Resolves with the link the command prints, or rejects if it exits first. */
  link: Promise<string>;
  /**
   * With `to`, resolves with each `name<TAB>link` line's link by its name once there is one line
   * per name, or rejects if the command exits first.
   */
  links: Promise<Map<string, string>>;
  /** Resolves once the process has ended and its output is complete. */
  exited: Promise<Ended>;
}

/**
 * The file to run and its arguments for
 * `fidant <args> [--to <name>]… <flags> --origin <origin> <path>`: the checkout's main.ts under
 * this Node, or the command FIDANT_E2E_CLI names.
 */
function commandArgv(
  origin: string,
  path: string,
  { args, to, flags = [] }: { args: readonly string[]; to: readonly string[]; flags?: string[] },
): [string, string[]] {
  const named = to.flatMap((name) => ["--to", name]);
  const argv = [...args, ...named, ...flags, "--origin", origin, path];
  return commandLaunch(argv);
}

/**
 * The command's environment. `cert` always wins over a NODE_EXTRA_CA_CERTS in `env` or the
 * harness's own environment. CI is cleared: the harness reads stdout itself through a pipe, which
 * the command refuses to print into when CI is set (decision 0061). `env` can still set it.
 */
const commandEnv = (cert: string, env: Record<string, string>): NodeJS.ProcessEnv => ({
  ...process.env,
  CI: "",
  ...env,
  NODE_EXTRA_CA_CERTS: cert,
});

/**
 * Starts `fidant -y --print-links --origin <origin> <path>`, or with `--secret` as `path` the secret command
 * that reads `stdin`, adding the PEM certificate `cert` to the roots it
 * trusts: the recording proxy's throwaway certificate, not the stack's, so the command reaches the
 * stack only through the proxy (decision 0049).
 */
export function startCommand(
  origin: string,
  cert: string,
  path: string,
  { args = [], yes = true, env = {}, stdin, to = [] }: CommandOptions = {},
): Command {
  const [file, fileArgs] = commandArgv(origin, path, {
    args,
    to,
    flags: yes ? ["-y", "--print-links"] : [],
  });
  const child: ChildProcess = spawn(file, fileArgs, {
    env: commandEnv(cert, env),
    stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  child.stdin?.end(stdin);
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (data: Buffer) => {
    stdout += data.toString();
  });
  child.stderr?.on("data", (data: Buffer) => {
    stderr += data.toString();
  });
  // `close`, not `exit`: stdio can still be open at `exit`, so the last chunk would be missed.
  const exited = new Promise<Ended>((resolve) => {
    child.once("close", (code) => resolve({ code, stdout, stderr }));
    child.once("error", (error) => resolve({ code: null, stdout, stderr: `${stderr}${error}` }));
  });
  const link = new Promise<string>((resolve, reject) => {
    child.stdout?.on("data", () => {
      const found = /^https:\S+#\S+$/m.exec(stdout)?.[0];
      if (found) {
        resolve(found);
      }
    });
    void exited.then((ended) =>
      reject(new Error(`the command exited with ${ended.code}: ${ended.stdout}${ended.stderr}`)),
    );
  });
  const links = new Promise<Map<string, string>>((resolve, reject) => {
    child.stdout?.on("data", () => {
      const found = new Map<string, string>();
      for (const [, name = "", url = ""] of stdout.matchAll(/^([^\t\n]+)\t(https:\S+#\S+)$/gm)) {
        found.set(name, url);
      }
      if (to.length > 0 && found.size >= to.length) {
        resolve(found);
      }
    });
    void exited.then((ended) =>
      reject(new Error(`the command exited with ${ended.code}: ${ended.stdout}${ended.stderr}`)),
    );
  });
  // A spec awaits only one of the two, so neither one's rejection on exit is unhandled.
  link.catch(() => {});
  links.catch(() => {});
  return { child, link, links, exited };
}

export interface MenuOptions {
  /** Flags placed before the `--to` names, such as `--wait`. */
  args?: string[];
  /** Variables added to the command's environment, over the harness's own. */
  env?: Record<string, string>;
  /** Names given as `--to`, in order, after `args`. */
  to?: readonly string[];
  /**
   * The `sh -c` line that runs the command in the terminal (`startTerminal`), such as
   * `exec "$@" >out` to keep stderr on the terminal and write stdout to `out`.
   */
  wrap?: string;
}

/**
 * Starts `fidant --origin <origin> <path>` in a pseudo-terminal, with no `-y` and no
 * `--print-links`, so it opens its menu (decision 0041), in the environment `startCommand` gives
 * it and with TERM=xterm-256color. With `--print-links` in `args` it runs the command without the
 * menu. A spec waits for the menu's first draw, which comes after raw mode, before it presses a
 * key (see terminal.ts).
 */
export function startMenu(
  origin: string,
  cert: string,
  path: string,
  { args = [], env = {}, to = [], wrap }: MenuOptions = {},
): Terminal {
  const [file, fileArgs] = commandArgv(origin, path, { args, to });
  return startTerminal(file, fileArgs, {
    env: commandEnv(cert, { TERM: "xterm-256color", ...env }),
    ...(wrap && { wrap }),
  });
}

/** A signaling message the command sent or received, as the proxy recorded it. */
export interface Frame {
  t: string;
  link?: string;
  links?: string[];
  turnLinks?: string[];
  reason?: string;
}

/** The `/signal` URL of the proxy at `origin`. */
const signalOf = (origin: string) => `${origin.replace(/^https:/, "wss:")}/signal`;

/** The text frames the command sent or received on the proxy's `/signal`, parsed. */
export function framesOf(
  records: readonly ObservationRecord[],
  origin: string,
  type: "frame-sent" | "frame-received",
): Frame[] {
  const signal = signalOf(origin);
  return records.flatMap((record) =>
    record.type === type && record.url === signal && !record.base64
      ? [JSON.parse(record.payload) as Frame]
      : [],
  );
}

/**
 * Guards that the proxy at `origin` saw the command's traffic, so the leak and shape checks had it
 * to scan: its floor check (`/command.json`) and `/signals.json` with their responses, and the
 * `/signal` handshake.
 */
export function expectRecorded(records: readonly ObservationRecord[], origin: string) {
  const signal = signalOf(origin);
  const requested = (method: string, url: string) =>
    records.some(
      (record) => record.type === "request" && record.method === method && record.url === url,
    );
  const answered = (url: string, status: number) =>
    records.some(
      (record) => record.type === "response" && record.url === url && record.status === status,
    );
  const floor = `${origin}/command.json`;
  expect(requested("GET", floor), "the floor check was recorded").toBe(true);
  expect(answered(floor, 200), "the floor check's response was recorded").toBe(true);
  expect(
    records.filter(
      (record) => record.type === "request" && record.url.startsWith(floor) && record.url !== floor,
    ),
    "the floor check carries no query",
  ).toEqual([]);
  expect(requested("GET", `${origin}/signals.json`), "the /signals.json request was recorded").toBe(
    true,
  );
  expect(answered(`${origin}/signals.json`, 404), "the /signals.json response was recorded").toBe(
    true,
  );
  expect(
    records.some((record) => record.type === "request" && record.url === signal),
    "the /signal handshake was recorded",
  ).toBe(true);
  expect(
    records.some((record) => record.type === "websocket-open" && record.url === signal),
    "the /signal socket's opening was recorded",
  ).toBe(true);
}

/**
 * Whether the proxy has seen every `/signal` socket the command opened close. A test that cuts
 * one (decision 0033) sees that socket end while the command goes on with the next.
 */
export const closed = (records: readonly ObservationRecord[], origin: string) => {
  const count = (type: string) =>
    records.filter((record) => record.type === type && record.url === signalOf(origin)).length;
  const opened = count("websocket-open");
  return opened > 0 && count("websocket-close") === opened;
};

/**
 * The codes of the close frames the command sent on the proxy's `/signal`. The proxy records a
 * close frame before it records the socket's end, so once `closed` holds, this list is complete.
 * A command that exits before its close frame goes out leaves none: the proxy records no 1006.
 * Nor does a socket the proxy cut, which the command saw drop and never closed itself, so a
 * command that sent the close frame on its last socket leaves exactly one.
 */
export const closeCodes = (records: readonly ObservationRecord[], origin: string) =>
  records.flatMap((record) =>
    record.type === "control-sent" && record.opcode === "close" && record.url === signalOf(origin)
      ? [record.code]
      : [],
  );
