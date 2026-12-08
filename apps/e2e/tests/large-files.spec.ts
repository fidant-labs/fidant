import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { needsCliAfter, startCli } from "../src/cli.ts";
import { chooseFile, delivered, expect, fakeSavePicker, makeName, test } from "../src/fixtures.ts";
import { writeLargeCanary } from "../src/leaks/canary.ts";
import { sampleRss } from "../src/rss.ts";
import { takeButton } from "../src/transfer.ts";

test.skip(
  ({ browserName }) => process.env.FIDANT_E2E_LARGE !== "1" || browserName !== "chromium",
  "Sends gigabytes, so it runs only with FIDANT_E2E_LARGE=1, in Chromium",
);

const GB = 1e9;
const GiB = 1024 ** 3;
const MB = (bytes: number) => Math.round(bytes / 1e6);

for (const { gb, minutes } of [
  { gb: 1, minutes: 8 },
  { gb: 5, minutes: 24 },
]) {
  test(`sends a ${gb} GB file into the save dialog with bounded memory`, async ({
    actor,
    leaks,
    canary,
  }) => {
    test.setTimeout(minutes * 60_000);
    const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-large-"));
    try {
      const file = leaks.watch(
        await writeLargeCanary(canary.fork("file"), dir, { min: gb * GB, max: gb * GB + 1e7 }),
      );
      const sha256 = file.sha256.toString("hex");

      const { page: sender } = await actor("sender");
      await sender.goto("/send");
      await chooseFile(sender, file.path);
      await sender.getByRole("button", { name: /^Traces/ }).click();
      await expect(sender.getByText(sha256)).toBeVisible({ timeout: gb * 2 * 60_000 });
      await sender.getByRole("button", { name: "Close" }).click();
      const name = makeName(leaks, canary, "Anna");
      await sender.getByLabel("Who is it for?").fill(name);
      await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
      const link =
        (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
      leaks.watchKey("link secret", new URL(link).hash.slice(1));

      const { context, page: recipient } = await actor("recipient");
      await context.addInitScript(fakeSavePicker);
      await recipient.goto(link);
      const download = takeButton(recipient);
      await expect(download).toBeVisible({ timeout: 30_000 });
      const rss = await sampleRss();
      const started = performance.now();
      try {
        await download.click();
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
        `${gb} GB: ${(file.size / 1e6 / seconds).toFixed(1)} MB/s over ${seconds.toFixed(0)} s; ` +
          `browser RSS ${MB(memory.baselineBytes)} MB before Download, peak ${MB(memory.peakBytes)} MB ` +
          `(${memory.processes} processes, ${memory.samples} samples)`,
      );

      expect(await recipient.evaluate(() => (globalThis as { written?: number }).written)).toBe(
        file.size,
      );
      await expect(recipient.getByText(sha256)).toBeVisible();
      await expect(delivered(sender, name)).toBeAttached();
      expect(memory.baselineBytes).toBeGreaterThan(0);
      expect(memory.peakBytes - memory.baselineBytes).toBeLessThan(GiB);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("fidant request saves a 1 GB file from fidant submit with bounded memory", async ({
  leaks,
  canary,
  recordingProxy,
}) => {
  // fidant request streams a bundle to disk after 0.10.0 (decision 0112).
  needsCliAfter("0.10.0");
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
    expect(memory.peakBytes - memory.baselineBytes).toBeLessThan(512 * 1024 ** 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
