import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHandoffFragment } from "@fidant/protocol";
import type { Page } from "@playwright/test";
import { startHandoff } from "../src/cli.ts";
import {
  chooseFile,
  continueToLinks,
  delivered,
  expect,
  fakeSavePicker,
  makeName,
  test,
} from "../src/fixtures.ts";
import { writeLargeCanary } from "../src/leaks/canary.ts";
import { addRecipient, bundleHash, takeButton } from "../src/transfer.ts";

// Measures how fast the send page sends a file handed over by `fidant browser` (read from the
// CLI range by range, decision 0085) next to the same file picked by hand, to 1 and to 3
// recipients at once (FID-698). It asserts no speed; it logs one line per test.

test.skip(
  ({ browserName }) => process.env.FIDANT_E2E_SPEED !== "1" || browserName === "webkit",
  "Sends a gigabyte per recipient, so it runs only with FIDANT_E2E_SPEED=1, and not in WebKit, which blocks the handoff",
);

// FIDANT_E2E_SPEED_BYTES sets a smaller file, to try the spec quickly.
const size = Number(process.env.FIDANT_E2E_SPEED_BYTES || 1e9);
const minutes = 20;

for (const recipients of [1, 3]) {
  for (const how of ["picked", "handed"] as const) {
    test(`sends a ${how} file to ${recipients} recipient(s)`, async ({
      actor,
      leaks,
      canary,
      baseURL,
      loopback,
      browserName,
    }) => {
      test.setTimeout(minutes * 60_000);
      const wait = { timeout: (minutes / 2) * 60_000 };
      const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-speed-"));
      let cli: Awaited<ReturnType<typeof startHandoff>> | undefined;
      try {
        const file = leaks.watch(
          await writeLargeCanary(canary.fork("file"), dir, { min: size, max: size + 1e6 }),
        );
        const { context, page: sender } = await actor("sender");
        // ponytail: the recorder's context.route("**/*") costs a driver round trip per request,
        // and a handed send makes ~20,000 range requests per recipient, so with it this would
        // measure Playwright. The request and response events, which the records and the leak
        // scan read, don't need the route; only the sender's block of hosts outside the stack
        // goes, and the page reaches none.
        await context.unrouteAll();
        if (how === "picked") {
          await sender.goto("/send");
          await chooseFile(sender, file.path);
        } else {
          cli = await startHandoff(new URL(baseURL ?? "").origin, file.path);
          const { port } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
          loopback(`http://127.0.0.1:${port}`);
          // Tall enough that Continue is on screen, so it takes focus.
          await sender.setViewportSize({ width: 1280, height: 1000 });
          await sender.goto(cli.address);
          await sender.getByRole("button", { name: "Take the file" }).click();
          await expect(
            sender.getByRole("status").filter({ hasText: "File chosen:" }),
          ).toContainText(file.name);
          await expect(sender.locator("#continue")).toBeFocused();
        }
        await continueToLinks(sender);
        // The checksum reads the whole file once before any recipient joins; it isn't timed.
        await sender.getByRole("button", { name: /^Traces/ }).click();
        await expect(sender.getByText(await bundleHash({ ...file, mime: "" }))).toBeVisible(wait);
        await sender.getByRole("button", { name: "Close" }).click();

        const names = ["Anna", "Bo", "Cleo"]
          .slice(0, recipients)
          .map((first) => makeName(leaks, canary, first));
        const pages: Page[] = [];
        for (const [i, name] of names.entries()) {
          const link = await addRecipient(leaks, sender, name);
          // In Firefox too: this measures the sender, and Firefox's Blob fallback would hold every
          // recipient's copy in memory.
          const { context: theirs, page } = await actor(`recipient-${i + 1}`);
          await theirs.addInitScript(fakeSavePicker);
          await page.goto(link);
          await expect(takeButton(page)).toBeVisible(wait);
          pages.push(page);
        }

        const started = performance.now();
        await Promise.all(pages.map((page) => takeButton(page).click()));
        await Promise.all(
          pages.map((page) =>
            expect(page.getByText("this is exactly the file that was sent")).toBeVisible(wait),
          ),
        );
        const seconds = (performance.now() - started) / 1000;
        const each = file.size / 1e6 / seconds;
        console.log(
          `${browserName} ${how} x${recipients}: ${(each * recipients).toFixed(1)} MB/s total, ` +
            `${each.toFixed(1)} MB/s each, ${seconds.toFixed(0)} s`,
        );

        for (const [i, page] of pages.entries()) {
          expect(await page.evaluate(() => (globalThis as { written?: number }).written)).toBe(
            file.size,
          );
          await expect(delivered(sender, names[i] ?? "")).toBeAttached();
        }
      } finally {
        cli?.child.kill();
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
}
