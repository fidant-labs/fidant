import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// The `fidant <file>` command (apps/cli) as a spec starts it: a Node process run straight from the
// checkout, which sends the file itself and prints one link on stdout (decision 0041).

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));

export interface CommandOptions {
  /** Flags placed before `-y --origin <origin> <path>`, such as `--wait`. */
  args?: string[];
  /** Variables added to the command's environment, over the harness's own. */
  env?: Record<string, string>;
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
  /** Resolves once the process has ended and its output is complete. */
  exited: Promise<Ended>;
}

/** Starts `fidant -y --origin <origin> <path>`, trusting the stack's certificate. */
export function startCommand(
  origin: string,
  path: string,
  { args = [], env = {} }: CommandOptions = {},
): Command {
  const cert = process.env.FIDANT_E2E_SERVER_CERT;
  if (!cert) {
    throw new Error("The stack names no server certificate (FIDANT_E2E_SERVER_CERT).");
  }
  const child: ChildProcess = spawn(
    process.execPath,
    [main, ...args, "-y", "--origin", origin, path],
    {
      // The command must trust the stack's self-signed certificate, or its reach check refuses.
      env: { ...process.env, ...env, NODE_EXTRA_CA_CERTS: cert },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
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
  return { child, link, exited };
}
