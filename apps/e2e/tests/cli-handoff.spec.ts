import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canaryFile, continueToLinks, delivered, expect, makeName } from "../src/fixtures.ts";
import { addRecipient, download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant --browser <file>` command (apps/cli) serves one file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`, and the page takes the file from there (decision 0040). Here the
// command runs with --no-open, and the test opens the address it prints in a recorded sender.

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));

/** Starts the command and resolves with the address it prints and a promise of its exit and output. */
async function startCommand(origin: string, path: string) {
  const child: ChildProcess = spawn(
    process.execPath,
    [main, "--browser", "--no-open", "--origin", origin, path],
    {
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const exited = new Promise<{ code: number | null; output: string }>((resolve) =>
    child.on("exit", (code) => resolve({ code, output })),
  );
  const address = await new Promise<string>((resolve, reject) => {
    const onData = (data: Buffer) => {
      output += data.toString();
      const found = /https:\S+#local=\S+/.exec(output)?.[0];
      if (found) {
        resolve(found);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => reject(new Error(`the command exited with ${code}: ${output}`)));
  });
  return { child, address, exited };
}

test("the fidant command hands a file to the send page, which sends it", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  observed,
}) => {
  // The command names the file by its name on disk and gives it no type.
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, file.name);
  await writeFile(path, file.bytes);
  const origin = new URL(baseURL ?? "").origin;
  const command = await startCommand(origin, path);
  try {
    const handoff = new URL(command.address);
    expect(handoff.origin).toBe(origin);
    expect(handoff.pathname).toBe("/send/file");
    const [, port, token] = /^#local=(\d+)\.([A-Za-z0-9_-]{43})$/.exec(handoff.hash) ?? [];
    expect(token, "the handoff token").toBeTruthy();
    loopback(`http://127.0.0.1:${port}`);

    const sender = await demo.open("sender");
    await sender.goto(command.address);
    // The page takes the token out of the address at once.
    await expect(sender).toHaveURL(`${origin}/send/file`);
    await expect(sender.getByRole("status").filter({ hasText: "File chosen:" })).toHaveText(
      `File chosen: ${file.name}, 300 KB`,
    );
    await expect(sender.getByLabel("Your name").filter({ visible: true })).toBeFocused();
    await continueToLinks(sender);
    const ended = await command.exited;
    expect(ended.code, ended.output).toBe(0);
    expect(ended.output).toContain("Handed the file to your browser.");

    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await expect(recipient.getByText(file.name)).toBeVisible();
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(delivered(sender, name)).toBeVisible();

    // The token goes only to the command: in the request's Authorization header, never elsewhere.
    for (const actor of ["sender", "recipient"]) {
      for (const record of await observed(actor).records()) {
        const seen = JSON.stringify(record);
        if (record.url.startsWith(`http://127.0.0.1:${port}/`)) {
          continue;
        }
        expect(seen, `${actor} ${record.type} ${record.url}`).not.toContain(token);
      }
    }
    const asked = (await observed("sender").records()).filter(
      (record) => record.type === "request" && record.url === `http://127.0.0.1:${port}/file`,
    );
    expect(asked.map((record) => record.type === "request" && record.method)).toContain("GET");
    // The handoff's answer, the file's name and size in its headers, is the one the scan skips.
    const answers = (await observed("sender").records()).filter(
      (record) => record.type === "response" && record.url.startsWith(`http://127.0.0.1:${port}/`),
    );
    expect(answers).toEqual([expect.objectContaining({ status: 200, local: true })]);
    for (const record of asked) {
      expect(record.type === "request" && record.headers.referer).toBeFalsy();
      expect(record.type === "request" && record.headers.cookie).toBeFalsy();
    }
  } finally {
    command.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});
