// FID-519 spike check: `fidant <file>` without the menu delivers a file to the unmodified receive
// page in headless Chromium. Needs a running local server (`PORT=8460 pnpm
// start`) and Playwright's Chromium (`pnpm --filter @fidant/e2e exec
// playwright install chromium`).
//
//   node apps/cli/scripts/spike-check.ts [--origin https://localhost:8460] [--large <MiB>]
//
// For each file it starts the command, opens the link it prints, downloads the
// file and compares the bytes, then waits for the command to exit 0. The link
// is never printed: it carries the key.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type Browser, chromium } from "@playwright/test";

const { values } = parseArgs({
  options: { origin: { type: "string" }, large: { type: "string" } },
});
const origin = values.origin ?? "https://localhost:8460";
const here = dirname(fileURLToPath(import.meta.url));
const main = resolve(here, "../src/main.ts");
const certs = process.env.CERT_DIR ?? resolve(here, "../../../.certs");

const cases = [
  { name: "tiny.txt", bytes: Buffer.from("hello from the command line\n") },
  { name: "random-5mb.bin", bytes: randomBytes(5 * 1024 * 1024) },
];
if (values.large) {
  cases.push({ name: "large.bin", bytes: randomBytes(Number(values.large) * 1024 * 1024) });
}

async function run(browser: Browser, dir: string, name: string, bytes: Buffer): Promise<void> {
  const path = join(dir, name);
  await writeFile(path, bytes);
  const started = performance.now();
  const child = spawn(process.execPath, [main, path, "--origin", origin, "--wait", "2"], {
    env: { ...process.env, NODE_EXTRA_CA_CERTS: join(certs, "cert.pem") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stderr: string[] = [];
  createInterface({ input: child.stderr }).on("line", (line) => stderr.push(line));
  const exited = new Promise<number | null>((done) => child.on("exit", done));
  const link = await new Promise<string>((done, fail) => {
    createInterface({ input: child.stdout }).once("line", done);
    child.once("exit", () => fail(new Error(`the command exited early:\n${stderr.join("\n")}`)));
  });

  const context = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true });
  try {
    await context.addInitScript(() => {
      // The Blob fallback, so the file arrives as a download Playwright can read.
      delete (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => stderr.push(`page error: ${error.name}`));
    await page.goto(link);
    await page.getByRole("heading", { name: "You've been sent a file" }).waitFor();
    const downloading = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Download" }).click();
    await page.getByText("this is exactly the file that was sent").waitFor({ timeout: 60_000 });
    const saved = await downloading;
    const received = await readFile(await saved.path());
    const code = await exited;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    const same = received.equals(bytes);
    console.log(
      `${name}: ${bytes.length} bytes, received ${received.length}, ` +
        `${same ? "identical" : "DIFFERENT"}, name ${saved.suggestedFilename()}, ` +
        `command exit ${code}, ${seconds} s`,
    );
    console.log(stderr.map((line) => `  | ${line}`).join("\n"));
    if (!same || code !== 0 || saved.suggestedFilename() !== name) {
      throw new Error(`${name} failed`);
    }
  } finally {
    child.kill();
    await context.close();
  }
}

const dir = await mkdtemp(join(tmpdir(), "fidant-spike-"));
const browser = await chromium.launch();
try {
  for (const { name, bytes } of cases) {
    await run(browser, dir, name, bytes);
  }
  console.log("spike check passed");
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
