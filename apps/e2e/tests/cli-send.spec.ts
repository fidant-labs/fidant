import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canaryFile, expect } from "../src/fixtures.ts";
import { download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file>` command (apps/cli) is a sender itself: with -y it prints one link on stdout
// and sends the file over WebRTC to the receive page that opens it (decision 0041). The command is
// a Node process, not a browser, so the harness doesn't record its signaling socket. Its traffic
// is covered by what the server logs and relays, which the leak checks scan in the server's logs
// and in the recipient's recorded traffic, with the file and the link's key watched.

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
// FIDANT_E2E_CLI names an installed `fidant` instead, such as one from the release tarball (FID-527).
const command = process.env.FIDANT_E2E_CLI;

/** Starts the command. `link` resolves with the link it prints; `exited` resolves once the process has ended and its output is complete. */
function startCommand(origin: string, path: string) {
  const cert = process.env.FIDANT_E2E_SERVER_CERT;
  if (!cert) {
    throw new Error("The stack names no server certificate (FIDANT_E2E_SERVER_CERT).");
  }
  const args = ["-y", "--origin", origin, path];
  const [file, argv] = command ? [command, args] : [process.execPath, [main, ...args]];
  const child: ChildProcess = spawn(file, argv, {
    // The command must trust the stack's self-signed certificate, or its reach check refuses.
    env: { ...process.env, NODE_EXTRA_CA_CERTS: cert },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (data: Buffer) => {
    stdout += data.toString();
  });
  child.stderr?.on("data", (data: Buffer) => {
    stderr += data.toString();
  });
  // `close`, not `exit`: stdio can still be open at `exit`, so the last chunk would be missed.
  const exited = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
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

test("the fidant command sends a file to the receive page", async ({
  demo,
  leaks,
  canary,
  baseURL,
}) => {
  // The command names the file by its name on disk and guesses its type from the extension.
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: ReturnType<typeof startCommand> | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const origin = new URL(baseURL ?? "").origin;
    command = startCommand(origin, path);
    const printed = await command.link;
    const link = new URL(printed);
    expect(link.origin).toBe(origin);
    const secret = link.hash.slice(1);
    expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
    leaks.watchKey("link secret from the command", secret);

    const recipient = await demo.open("recipient");
    await recipient.goto(printed);
    await expect(recipient.getByText(file.name)).toBeVisible();
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

    const ended = await command.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // The link goes to stdout once, and nowhere else the command writes.
    expect(ended.stdout.trim()).toBe(printed);
    expect(ended.stderr).not.toContain(secret);
  } finally {
    if (command) {
      command.child.kill();
      await command.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
