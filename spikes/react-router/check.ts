// Hand-run checks of each variant in Chromium, Firefox and WebKit: lazy page code, scroll on Back,
// Forward, the kept page, the language switch with Back, a page whose code fails to load, and
// prerendered hydration. Builds a missing dist (or every one with --build), serves it with
// `vite preview`, and writes results/<date>-check.json. A failed check is a finding, not an exit code.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Browser,
  type BrowserType,
  chromium,
  firefox,
  type Page,
  webkit,
} from "@playwright/test";
import { preview } from "vite";
import { sv } from "../../apps/web/src/i18n/site-sv.ts";

const root = import.meta.dirname;
const variants = ["none", "rr", "iso"] as const;
type Variant = (typeof variants)[number];
type Result = {
  variant: Variant;
  engine: string;
  check: string;
  pass: boolean | null;
  detail: string;
};

const results: Result[] = [];
const slackChunk = /\/SlackPage-[^/]*\.js$/;

/** A page that records console errors and the paths it fetched. */
async function open(browser: Browser) {
  const page = await browser.newPage();
  const errors: string[] = [];
  const fetched: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") {
      errors.push(m.text());
    }
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("request", (r) => fetched.push(new URL(r.url()).pathname));
  return { page, errors, fetched };
}

/** A DOM click: Playwright's click scrolls the link into view first, which moves scrollY. */
const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement).click(), selector);

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** Waits up to 2 s for scrollY to reach `want`, then reads it once it has settled. */
async function settledScroll(page: Page, want: number) {
  await page
    .waitForFunction((w) => Math.abs(window.scrollY - w) <= 2, want, { timeout: 2000 })
    .catch(() => {});
  // Real wait: scroll restoration is the browser's (or the router's after render), not a page timer.
  await page.waitForTimeout(200);
  return scrollY(page);
}

async function scrollTo(page: Page, y: number) {
  await page.evaluate((v) => window.scrollTo(0, v), y);
  return settledScroll(page, y);
}

/** Follows an in-app link, or for the control, which has no client routing, loads the address. */
async function follow(page: Page, variant: Variant, base: string, selector: string, path: string) {
  if (variant === "none") {
    await page.goto(base + path);
  } else {
    await click(page, selector);
    await page.waitForURL(base + path);
  }
}

type Check = (
  page: Awaited<ReturnType<typeof open>>,
  base: string,
  variant: Variant,
) => Promise<[boolean, string]>;

const checks: Record<string, { variants: readonly Variant[]; run: Check }> = {
  lazy: {
    variants: ["rr", "iso"],
    async run({ page, fetched }, base) {
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      const early = fetched.some((p) => slackChunk.test(p));
      await click(page, 'main a[href="/apps/slack"]');
      await page.waitForURL(`${base}/apps/slack`);
      await page.locator("main h1", { hasText: "Slack" }).first().waitFor();
      const late = fetched.some((p) => slackChunk.test(p));
      return [!early && late, `chunk on /: ${early}, after click: ${late}`];
    },
  },
  backScroll: {
    variants,
    async run({ page }, base, variant) {
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      const start = await scrollTo(page, 1500);
      await follow(page, variant, base, 'main a[href="/apps/slack"]', "/apps/slack");
      await page.locator("main h1", { hasText: "Slack" }).first().waitFor();
      const there = await scrollY(page);
      await page.goBack();
      await page.waitForURL(`${base}/`);
      const back = await settledScroll(page, start);
      return [
        start > 0 && there === 0 && Math.abs(back - start) <= 2,
        `start ${start}, on Slack ${there}, after Back ${back}`,
      ];
    },
  },
  backScrollSlack: {
    variants,
    async run({ page }, base, variant) {
      await page.goto(`${base}/apps/slack`);
      await page.waitForLoadState("networkidle");
      const start = await scrollTo(page, 800);
      await follow(page, variant, base, 'nav a[href="/"]', "/");
      const there = await settledScroll(page, 0);
      await page.goBack();
      await page.waitForURL(`${base}/apps/slack`);
      const back = await settledScroll(page, start);
      return [
        start > 0 && there === 0 && Math.abs(back - start) <= 2,
        `start ${start}, on / ${there}, after Back ${back}`,
      ];
    },
  },
  forward: {
    variants,
    async run({ page }, base, variant) {
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      await follow(page, variant, base, 'main a[href="/apps/slack"]', "/apps/slack");
      await page.goBack();
      await page.waitForURL(`${base}/`);
      await page.locator("main h1", { hasText: "Slack" }).waitFor({ state: "detached" });
      await page.locator("main h1").first().waitFor();
      await page.goForward();
      await page.waitForURL(`${base}/apps/slack`);
      const h1 = await page
        .locator("main h1", { hasText: "Slack" })
        .first()
        .textContent({ timeout: 2000 })
        .catch(() => null);
      return [h1 !== null, `h1 after Forward: ${h1}, scrollY ${await scrollY(page)}`];
    },
  },
  kept: {
    variants: ["rr", "iso"],
    async run({ page }, base) {
      await page.clock.install();
      await page.goto(`${base}/`);
      await click(page, 'nav a[href="/send"]');
      await page.waitForURL(`${base}/send`);
      const ticks = page.locator("#kept-ticks");
      await ticks.waitFor();
      await page.clock.runFor(1000);
      const before = Number(await ticks.textContent());
      await click(page, 'nav a[href="/apps/slack"]');
      await page.waitForURL(`${base}/apps/slack`);
      await page.locator("main h1", { hasText: "Slack" }).first().waitFor();
      await page.clock.runFor(1000);
      const hidden = await ticks.isHidden();
      const after = Number(await ticks.textContent());
      return [
        hidden && after >= before + 9,
        `mounted and hidden on Slack: ${hidden}, ticks ${before} -> ${after} over 1 s on Slack`,
      ];
    },
  },
  langBack: {
    variants: ["rr", "iso"],
    async run({ page }, base) {
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      await click(page, 'nav a[href="/apps/slack"]');
      await page.waitForURL(`${base}/apps/slack`);
      await page.locator("main h1", { hasText: "Slack" }).first().waitFor();
      await click(page, "#switch-lang");
      await page.waitForURL(`${base}/sv/appar/slack`);
      await page.goBack();
      await page.waitForURL(`${base}/sv`);
      // The Swedish landing page's heading, not the Slack page's, must render.
      const h1 = await page
        .locator("main h1", { hasText: sv.landing.title })
        .first()
        .textContent({ timeout: 2000 })
        .catch(() => null);
      const path = new URL(page.url()).pathname;
      const lang = await page.evaluate(() => document.documentElement.lang);
      const home = await page.locator('nav a[href="/sv"]').count();
      return [
        h1 !== null && path === "/sv" && lang === "sv" && home === 1,
        `after Back: ${path}, lang ${lang}, nav links Swedish: ${home === 1}, Swedish landing h1: ${h1 !== null}`,
      ];
    },
  },
  failNotKept: {
    variants: ["rr", "iso"],
    async run({ page }, base) {
      let loads = 0;
      page.on("load", () => loads++);
      await page.route(slackChunk, (r) => r.abort());
      await page.goto(`${base}/`);
      await page.waitForLoadState("networkidle");
      const before = loads;
      await click(page, 'nav a[href="/apps/slack"]');
      // Real wait: a reload, or a second one, comes from the failed fetch, not from a page timer.
      await page.waitForTimeout(1500);
      const reloads = loads - before;
      return [reloads === 1, `reloads ${reloads}, at ${new URL(page.url()).pathname}`];
    },
  },
  failKept: {
    variants: ["rr", "iso"],
    async run({ page }, base) {
      let loads = 0;
      page.on("load", () => loads++);
      await page.route(slackChunk, (r) => r.abort());
      await page.goto(`${base}/`);
      await click(page, 'nav a[href="/send"]');
      await page.locator("#kept-ticks").waitFor();
      const before = loads;
      await click(page, 'nav a[href="/apps/slack"]');
      // Real wait: as failNotKept, to show that no reload arrives.
      await page.waitForTimeout(1500);
      const reloads = loads - before;
      const visible = await page.locator("#kept-ticks").isVisible();
      return [
        reloads === 0 && visible,
        `reloads ${reloads}, kept visible ${visible}, at ${new URL(page.url()).pathname}`,
      ];
    },
  },
  prerender: {
    variants: ["rr", "iso"],
    async run({ page, errors }, base) {
      await page.addInitScript(() => {
        const w = window as unknown as { removedH1: number };
        w.removedH1 = 0;
        new MutationObserver((records) => {
          for (const r of records) {
            for (const n of r.removedNodes) {
              if (n instanceof Element && (n.matches("h1") || n.querySelector("h1"))) {
                w.removedH1++;
              }
            }
          }
        }).observe(document, { subtree: true, childList: true });
      });
      const html = await (await fetch(`${base}/apps/slack`)).text();
      const prerendered = /<h1[^>]*>[^<]*Slack/.test(html);
      await page.goto(`${base}/apps/slack`);
      await page.waitForLoadState("networkidle");
      await page.locator("#switch-lang").waitFor();
      const removed = await page.evaluate(
        () => (window as unknown as { removedH1: number }).removedH1,
      );
      return [
        prerendered && removed === 0 && errors.length === 0,
        `h1 in served html: ${prerendered}, h1 nodes replaced: ${removed}, console errors: ${errors.length ? errors.join(" | ") : "none"}`,
      ];
    },
  },
};

const engines: Record<string, BrowserType> = { chromium, firefox, webkit };
const build = process.argv.includes("--build");
const browserVersions: Record<string, string> = {};

for (const variant of variants) {
  if (build || !existsSync(resolve(root, "dist", variant, "index.html"))) {
    execFileSync("pnpm", ["exec", "vite", "build", "--mode", variant], {
      cwd: root,
      stdio: "inherit",
    });
  }
  const server = await preview({
    root,
    mode: variant,
    logLevel: "warn",
    preview: { port: 0, open: false },
  });
  const base = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
  if (!base) {
    throw new Error(`vite preview for ${variant} gave no address`);
  }
  try {
    for (const [engine, type] of Object.entries(engines)) {
      let browser: Browser;
      try {
        browser = await type.launch();
      } catch (error) {
        results.push({
          variant,
          engine,
          check: "launch",
          pass: null,
          detail: `skipped: ${String(error).split("\n")[0]}`,
        });
        continue;
      }
      browserVersions[engine] = browser.version();
      try {
        for (const [name, { variants: only, run }] of Object.entries(checks)) {
          if (!only.includes(variant)) {
            continue;
          }
          const opened = await open(browser);
          try {
            const [pass, detail] = await run(opened, base, variant);
            results.push({ variant, engine, check: name, pass, detail });
          } catch (error) {
            results.push({
              variant,
              engine,
              check: name,
              pass: false,
              detail: `threw: ${String(error).split("\n")[0]}`,
            });
          } finally {
            await opened.page.close();
          }
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await server.close();
  }
}

const version = (name: string) =>
  (
    JSON.parse(readFileSync(resolve(root, "node_modules", name, "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
const date = new Date().toISOString().slice(0, 10);
mkdirSync(resolve(root, "results"), { recursive: true });
const file = resolve(root, "results", `${date}-check.json`);
writeFileSync(
  file,
  `${JSON.stringify(
    {
      date,
      versions: {
        "react-router": version("react-router"),
        preact: version("preact"),
        "preact-iso": version("preact-iso"),
        "@playwright/test": version("@playwright/test"),
        browsers: browserVersions,
      },
      results,
    },
    null,
    2,
  )}\n`,
);

const mark = (pass: boolean | null) => (pass === null ? "skip" : pass ? "pass" : "FAIL");
console.table(
  results.map((r) => ({
    variant: r.variant,
    engine: r.engine,
    check: r.check,
    result: mark(r.pass),
    detail: r.detail,
  })),
);
console.log(`Wrote ${file}`);
