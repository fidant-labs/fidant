import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Page } from "@playwright/test";
import { fileType } from "../../cli/src/file-type.ts";
import { type Cli, needsCliAfter, startCli } from "../src/cli.ts";
import {
  type Actor,
  chooseFile,
  continueToLinks,
  delivered,
  expect,
  fakeSavePicker,
  type Leaks,
  makeName,
  test,
} from "../src/fixtures.ts";
import { type LargeCanaryFile, type SeededRandom, writeLargeCanary } from "../src/leaks/canary.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { sampleRss } from "../src/rss.ts";
import { bundleHash, takeButton } from "../src/transfer.ts";

test.skip(
  ({ browserName }) => process.env.FIDANT_E2E_LARGE !== "1" || browserName !== "chromium",
  "Sends gigabytes, so it runs only with FIDANT_E2E_LARGE=1, in Chromium",
);

const GB = 1e9;
// About twice the most each grew in the nightly: 197 MB in 25 nights, and 74 MB in 14 for fidant request.
const MAX_GROWTH = 400e6;
const MAX_REQUEST_GROWTH = 150e6;
const MB = (bytes: number) => Math.round(bytes / 1e6);

const sizes = [
  { gb: 1, minutes: 8 },
  { gb: 5, minutes: 24 },
];

/** Writes a watched canary of about `gb` GB into a new folder, runs `send` with it and removes the folder. */
async function withCanary(
  leaks: Leaks,
  canary: SeededRandom,
  gb: number,
  send: (file: LargeCanaryFile) => Promise<void>,
) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-large-"));
  try {
    await send(
      leaks.watch(await writeLargeCanary(canary, dir, { min: gb * GB, max: gb * GB + 1e7 })),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Opens `link` in a recipient whose save dialog is `fakeSavePicker`, presses Receive and waits for
 * the checked file, sampling the RSS of every process this worker started (the browsers, and the
 * CLI when it sends). Expects the dialog got exactly the file's bytes, no browser download (the
 * file never went into a Blob), the checksum `hash` and less than `MAX_GROWTH` of growth.
 */
async function receiveLarge(
  actor: (name: string) => Promise<Actor>,
  link: string,
  file: LargeCanaryFile,
  hash: string,
  gb: number,
  label: string,
): Promise<Page> {
  const { context, page: recipient } = await actor("recipient");
  await context.addInitScript(fakeSavePicker);
  let downloads = 0;
  recipient.on("download", () => downloads++);
  await recipient.goto(link);
  const receive = takeButton(recipient);
  await expect(receive).toBeVisible({ timeout: 30_000 });
  const rss = await sampleRss();
  const started = performance.now();
  try {
    await receive.click();
    await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
      timeout: gb * 2 * 60_000,
    });
  } catch (error) {
    await rss.end().catch(() => {});
    throw error;
  }
  const memory = await rss.end();
  const seconds = (performance.now() - started) / 1000;
  console.log(
    `${label}, ${gb} GB: ${(file.size / 1e6 / seconds).toFixed(1)} MB/s over ${seconds.toFixed(0)} s; ` +
      `RSS ${MB(memory.baselineBytes)} MB before Receive, peak ${MB(memory.peakBytes)} MB ` +
      `(${memory.processes} processes, ${memory.samples} samples)`,
  );

  expect(await recipient.evaluate(() => (globalThis as { written?: number }).written)).toBe(
    file.size,
  );
  expect(downloads, "browser downloads").toBe(0);
  await expect(recipient.getByText(hash)).toBeVisible();
  expect(memory.baselineBytes).toBeGreaterThan(0);
  expect(memory.peakBytes - memory.baselineBytes).toBeLessThan(MAX_GROWTH);
  return recipient;
}

for (const { gb, minutes } of sizes) {
  test(`sends a ${gb} GB file from the page into the save dialog with bounded memory`, async ({
    actor,
    leaks,
    canary,
  }) => {
    test.setTimeout(minutes * 60_000);
    await withCanary(leaks, canary.fork("file"), gb, async (file) => {
      // The pages show the checksum of the bundle the file goes in (0111). The browser types a
      // file it opens by path from its extension, which a canary's is not, so it has none.
      const hash = await bundleHash({ ...file, mime: "" });

      const { page: sender } = await actor("sender");
      await sender.goto("/send");
      await chooseFile(sender, file.path);
      await continueToLinks(sender);
      await sender.getByRole("button", { name: /^Traces/ }).click();
      await expect(sender.getByText(hash)).toBeVisible({ timeout: gb * 2 * 60_000 });
      await sender.getByRole("button", { name: "Close" }).click();
      const name = makeName(leaks, canary, "Anna");
      await sender.getByLabel("Who is it for?").fill(name);
      await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
      const link =
        (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
      leaks.watchKey("link secret", new URL(link).hash.slice(1));

      await receiveLarge(actor, link, file, hash, gb, "page");
      await expect(delivered(sender, name)).toBeAttached();
    });
  });
}

test.describe("from the CLI", () => {
  // The CLI sends a bundle after 0.9.0, the newest release that sends the file plain (0111).
  needsCliAfter("0.9.0");

  for (const { gb, minutes } of sizes) {
    test(`sends a ${gb} GB file from the CLI into the save dialog with bounded memory`, async ({
      actor,
      leaks,
      canary,
      baseURL,
      recordingProxy,
    }) => {
      test.setTimeout(minutes * 60_000);
      await withCanary(leaks, canary.fork("file"), gb, async (file) => {
        // The CLI types the file by its extension, which a canary's is not.
        const hash = await bundleHash({ ...file, mime: fileType(file.name) });
        let cli: Cli | undefined;
        let printed: string | undefined;
        try {
          const proxy = await recordingProxy("cli", {
            sends: ["host", "relay", "refuse", "path", "resume"],
          });
          cli = startCli(proxy.origin, proxy.cert, file.path);
          printed = await cli.link;
          const link = new URL(printed);
          leaks.watchKey("link secret from the CLI", link.hash.slice(1));

          // The recipient opens the link at the stack itself, not through the CLI's proxy.
          await receiveLarge(
            actor,
            new URL(link.pathname + link.hash, baseURL).href,
            file,
            hash,
            gb,
            "CLI",
          );
          const ended = await cli.exited;
          expect(ended.code, ended.stderr).toBe(0);
          expect(ended.stderr).toContain("Delivered");
        } finally {
          if (cli) {
            cli.child.kill();
            leaks.capture(cliOutputCaptures("cli", await cli.exited, printed));
          }
        }
      });
    });
  }
});

test("fidant request saves a 1 GB file from fidant submit with bounded memory", async ({
  leaks,
  canary,
  recordingProxy,
}) => {
  // fidant request streams a bundle to disk after 0.11.0 (decision 0114).
  needsCliAfter("0.11.0");
  test.setTimeout(8 * 60_000);
  const dir = await realpath(await mkdtemp(join(tmpdir(), "fidant-e2e-large-")));
  const folder = join(dir, "in");
  try {
    await mkdir(folder);
    const file = leaks.watch(
      await writeLargeCanary(canary.fork("file"), dir, { min: GB, max: GB + 1e7 }),
    );
    const proxy = await recordingProxy("cli", { sends: ["join", "relay"] });
    const request = startCli(proxy.origin, proxy.cert, folder, { yes: false, args: ["request"] });
    const link = new URL(await request.link);
    const rss = await sampleRss(request.child.pid);
    const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
    const submit = startCli(proxyB.origin, proxyB.cert, file.path, {
      yes: false,
      args: ["submit", new URL(link.pathname + link.hash, proxyB.origin).href],
    });
    const started = performance.now();
    const [received, sent] = await Promise.all([request.exited, submit.exited]).finally(() => {
      request.child.kill();
      submit.child.kill();
    });
    const memory = await rss.end();
    const seconds = (performance.now() - started) / 1000;
    console.log(
      `1 GB to fidant request: ${(file.size / 1e6 / seconds).toFixed(1)} MB/s over ${seconds.toFixed(0)} s; ` +
        `RSS ${MB(memory.baselineBytes)} MB before the submit, peak ${MB(memory.peakBytes)} MB`,
    );

    expect(sent.code, sent.stderr).toBe(0);
    expect(received.code, received.stderr).toBe(0);
    expect(await readdir(folder), "no partial or other file").toEqual([file.name]);
    const digest = createHash("sha256");
    await pipeline(createReadStream(join(folder, file.name)), digest);
    expect(digest.digest("hex")).toBe(file.sha256.toString("hex"));
    expect(memory.baselineBytes).toBeGreaterThan(0);
    expect(memory.peakBytes - memory.baselineBytes).toBeLessThan(MAX_REQUEST_GROWTH);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
