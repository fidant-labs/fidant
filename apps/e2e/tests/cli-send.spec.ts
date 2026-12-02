import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canaryFile, expect } from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";
import { commandOutputCaptures } from "../src/leaks/captures.ts";
import { download, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file>` command (apps/cli) is a sender itself: with -y it prints one link on stdout
// and sends the file over WebRTC to the receive page that opens it (decision 0041). The command is
// a Node process, not a browser, so its `--origin` is a recording proxy in front of the stack
// (0001's "Signaling frames" point, decision 0049): its reach check and every signaling frame
// both ways are recorded as the actor "command", scanned by the leak check and checked against
// the protocol. Its stdout and stderr are scanned too, in memory, with the link allowed once on
// stdout. The recipient opens the same link at the stack itself, in a recorded browser. With
// `--secret`, the command sends a secret text it reads from a pipe instead of a file.

const main = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
// FIDANT_E2E_CLI names an installed `fidant` instead, such as one from the release tarball (FID-527).
const command = process.env.FIDANT_E2E_CLI;

/**
 * Starts the command with `-y` at `origin` and the further arguments `rest`, adding the PEM
 * certificate `cert` to the roots it trusts. With `stdin`, the command reads it from a pipe that
 * ends after it; without, its stdin is closed. `link` resolves with the link it prints; `exited`
 * resolves once the process has ended and its output is complete.
 */
function startCommand(origin: string, cert: string, rest: string[], stdin?: string) {
  const args = ["-y", "--origin", origin, ...rest];
  const [file, argv] = command ? [command, args] : [process.execPath, [main, ...args]];
  const child: ChildProcess = spawn(file, argv, {
    // The proxy's throwaway certificate, not the stack's: the command doesn't trust the stack's
    // own certificate, so it reaches the stack only through the proxy.
    env: { ...process.env, NODE_EXTRA_CA_CERTS: cert },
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
  observed,
  recordingProxy,
}) => {
  // The command names the file by its name on disk and guesses its type from the extension.
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: ReturnType<typeof startCommand> | undefined;
  let printed: string | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxy = await recordingProxy("command", { sends: ["host", "relay", "refuse", "path"] });
    command = startCommand(proxy.origin, proxy.cert, [path]);
    printed = await command.link;
    const link = new URL(printed);
    expect(link.origin, "the link names the origin the command was given").toBe(proxy.origin);
    const secret = link.hash.slice(1);
    expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
    leaks.watchKey("link secret from the command", secret);
    const id = /^\/r\/([^/]+)$/.exec(link.pathname)?.[1];
    expect(id, "the link's ID").toBeTruthy();

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const recipient = await demo.open("recipient");
    await recipient.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(recipient.getByText(file.name)).toBeVisible();
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

    const ended = await command.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // The link goes to stdout once, and nowhere else the command writes.
    expect(ended.stdout.trim()).toBe(printed);
    expect(ended.stderr).not.toContain(secret);

    // Guards that the proxy saw the command's traffic, so the leak and shape checks had it to scan.
    const signal = `${proxy.origin.replace(/^https:/, "wss:")}/signal`;
    // The proxy sees the socket close a moment after the command has exited.
    await expect
      .poll(async () =>
        (await observed("command").records()).some(
          (record) => record.type === "websocket-close" && record.url === signal,
        ),
      )
      .toBe(true);
    const records = await observed("command").records();
    expect(
      records.some(
        (record) =>
          record.type === "request" &&
          record.method === "HEAD" &&
          record.url === `${proxy.origin}/`,
      ),
      "the reach check was recorded",
    ).toBe(true);
    const answered = (url: string, status: number) =>
      records.some(
        (record) => record.type === "response" && record.url === url && record.status === status,
      );
    expect(answered(`${proxy.origin}/`, 200), "the reach check's response was recorded").toBe(true);
    expect(
      records.some(
        (record) =>
          record.type === "request" &&
          record.method === "GET" &&
          record.url === `${proxy.origin}/signals.json`,
      ),
      "the /signals.json request was recorded",
    ).toBe(true);
    expect(
      answered(`${proxy.origin}/signals.json`, 404),
      "the /signals.json response was recorded",
    ).toBe(true);
    expect(
      records.some((record) => record.type === "request" && record.url === signal),
      "the /signal handshake was recorded",
    ).toBe(true);
    expect(
      records.some((record) => record.type === "websocket-open" && record.url === signal),
    ).toBe(true);
    const frames = (type: "frame-sent" | "frame-received") =>
      records.flatMap((record) =>
        record.type === type && record.url === signal && !record.base64
          ? [JSON.parse(record.payload) as { t: string; links?: string[] }]
          : [],
      );
    const sent = frames("frame-sent");
    const received = frames("frame-received");
    expect(
      sent.some((message) => message.t === "host" && message.links?.includes(id ?? "")),
      "a host message names the link",
    ).toBe(true);
    const sentTypes = new Set(sent.map((message) => message.t));
    const receivedTypes = new Set(received.map((message) => message.t));
    for (const type of ["path", "relay"]) {
      expect(sentTypes, `the command sent ${type}`).toContain(type);
    }
    for (const type of ["hello", "joined", "relay"]) {
      expect(receivedTypes, `the command received ${type}`).toContain(type);
    }
  } finally {
    if (command) {
      command.child.kill();
      const ended = await command.exited;
      // In memory only, never written to observations/; the link may appear once, on stdout.
      leaks.capture(commandOutputCaptures("command", ended, printed));
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test("the fidant command sends a secret text from stdin to the receive page", async ({
  actor,
  leaks,
  canary,
  baseURL,
  observed,
  recordingProxy,
}) => {
  // Multi-line and not ASCII, as on /send/secret, and long enough that any 16 bytes of it count.
  const random = canary.fork("text");
  const text = `${base32Token(random, 40)}\n${base32Token(random, 40)} åäö €`;
  leaks.watchContent("text", text);
  let command: ReturnType<typeof startCommand> | undefined;
  let printed: string | undefined;
  try {
    const proxy = await recordingProxy("command", { sends: ["host", "relay", "refuse", "path"] });
    // The command drops the one line break that ends the piped text.
    command = startCommand(proxy.origin, proxy.cert, ["--secret"], `${text}\n`);
    printed = await command.link;
    const link = new URL(printed);
    expect(link.origin, "the link names the origin the command was given").toBe(proxy.origin);
    const secret = link.hash.slice(1);
    expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
    leaks.watchKey("link secret from the command", secret);

    // The recipient opens the link at the stack itself, not through the command's proxy.
    const { page } = await actor("recipient");
    await page.goto(new URL(link.pathname + link.hash, baseURL).href);
    await expect(page.getByRole("heading", { name: "You've been sent a secret" })).toBeVisible();
    await page.getByRole("button", { name: "Show", exact: true }).click();
    const shown = page.getByRole("region", { name: "The secret", exact: true });
    await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);

    const ended = await command.exited;
    expect(ended.code, ended.stderr).toBe(0);
    expect(ended.stderr).toContain("Delivered");
    // The link goes to stdout once, and nothing else does; the text goes nowhere on screen.
    expect(ended.stdout.trim()).toBe(printed);
    expect(ended.stderr).not.toContain(secret);
    expect(ended.stdout).not.toContain(text);
    expect(ended.stderr).not.toContain(text);

    // Guards that the proxy saw the command's signaling, so the leak and shape checks had it to scan.
    const signal = `${proxy.origin.replace(/^https:/, "wss:")}/signal`;
    await expect
      .poll(async () =>
        (await observed("command").records()).some(
          (record) => record.type === "websocket-close" && record.url === signal,
        ),
      )
      .toBe(true);
  } finally {
    if (command) {
      command.child.kill();
      const ended = await command.exited;
      // In memory only, never written to observations/; the link may appear once, on stdout.
      leaks.capture(commandOutputCaptures("command", ended, printed));
    }
  }
});
