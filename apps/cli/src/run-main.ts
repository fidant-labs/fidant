// Runs the CLI for main*.test.ts, which are split so node --test runs them in parallel (FID-792).
import { execFile, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const main = fileURLToPath(new URL("./main.ts", import.meta.url));

/**
 * Runs the CLI without a terminal, so the menu stays closed. With `stdin`, the CLI
 * reads it from a pipe that then closes. `env` adds to the environment, which clears `CI` unless
 * `env` sets it: GitHub Actions sets `CI=true`, which refuses --print-links into a pipe.
 */
export function run(
  args: string[],
  stdin?: string | Uint8Array,
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [main, ...args],
      { timeout: 30_000, env: { ...process.env, CI: "", ...env } },
      (error, stdout, stderr) =>
        resolve({ code: error ? ((error as { code?: number }).code ?? null) : 0, stdout, stderr }),
    );
    if (stdin !== undefined) {
      // The CLI may exit before it reads it all, as it does past its read cap.
      child.stdin?.on("error", () => {});
      child.stdin?.end(stdin);
    }
  });
}

// Nothing listens there, so a floor check would fail with another message.
export const UNREACHABLE = ["--origin", "https://127.0.0.1:9"];

export const SECRET_ARGUMENT =
  "fidant: --secret takes no argument: pipe the secret in, or type it at the prompt.\n";

export const NEEDS_FLAG =
  "fidant: Without the menu, the link goes only to stdout: add --print-links. Whatever reads stdout gets the link and its key.\n";

/** Runs the CLI with --print-links in CI, with stdout opened on `out`. */
export async function runIntoFile(
  out: string,
  env: NodeJS.ProcessEnv,
): Promise<{ code: number | null; stderr: string }> {
  const fd = openSync(out, "w");
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [main, "--print-links", ...UNREACHABLE, main], {
        env: { ...process.env, CI: "true", ...env },
        stdio: ["ignore", fd, "pipe"],
        timeout: 30_000,
      });
      let stderr = "";
      child.stderr?.on("data", (data: Buffer) => {
        stderr += data.toString();
      });
      child.once("close", (code) => resolve({ code, stderr }));
    });
  } finally {
    closeSync(fd);
  }
}
