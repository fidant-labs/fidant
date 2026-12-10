// Opens the request page as `pnpm start` serves it, with the tools of tools.ts and a guard against
// request links added or left out. Nothing but this machine can be reached.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { BrowserContext, Page } from "@playwright/test";
import { parsePort } from "../../apps/e2e/src/stack/port.ts";
import { freePort } from "../../apps/e2e/src/stack/server.ts";
import {
  MAX_LABEL_LENGTH,
  MAX_OPTIONS,
  parseTemplate,
  type Template,
} from "../../packages/transfer/src/form.ts";
import { registerTools } from "./tools.ts";

const root = resolve(import.meta.dirname, "../..");
// The spike has no package of its own, so it uses the end-to-end harness's Playwright.
export const { chromium, firefox } = createRequire(join(root, "apps/e2e/package.json"))(
  "@playwright/test",
) as typeof import("@playwright/test");

export const BROWSERS = ["chrome", "chromium", "firefox"] as const;
export type BrowserName = (typeof BROWSERS)[number];

export const REQUEST_LINK = /\/s\/[\w-]{22}#[\w-]{87}/g;

/** The real server on a free port with a throwaway certificate. Its log is dropped. */
export async function startServer(): Promise<{ url: string; stop(): Promise<void> }> {
  const certDir = await mkdtemp(join(tmpdir(), "fidant-webmcp-"));
  const child = spawn(process.execPath, [join(root, "apps/server/src/main.ts")], {
    env: { ...process.env, PORT: "0", CERT_DIR: certDir },
    stdio: ["ignore", "pipe", "inherit"],
  });
  process.once("exit", () => child.kill());
  const closed = once(child, "close");
  const stop = async () => {
    child.kill();
    await closed;
    await rm(certDir, { recursive: true, force: true });
  };
  // Reading on drains the log, so the server never blocks on it.
  const port = await new Promise<number | undefined>((found) => {
    createInterface({ input: child.stdout })
      .on("line", (line) => found(parsePort(line)))
      .on("close", () => found(undefined));
  });
  if (port === undefined) {
    await stop();
    throw new Error("The server didn't start. Build the web client first (README.md).");
  }
  return { url: `https://localhost:${port}`, stop };
}

export type RequestPage = {
  context: BrowserContext;
  page: Page;
  /** Where an agent attaches over the DevTools protocol. Firefox has none. */
  debugUrl: string | undefined;
  errors: string[];
  /** How many times the guard stopped a form from being sent, in any tab. */
  blockedSubmits(): number;
};

export type PageOptions = {
  /** The browser's WebMCP setting. */
  webmcp: boolean;
  /** Whether the page registers the tools of tools.ts. */
  tools: boolean;
  /** Stops every submit, so Add link makes no request link, however it is pressed. */
  guard: boolean;
};

/** Opens /request in a fresh profile. */
export async function openRequestPage(
  name: BrowserName,
  url: string,
  { webmcp, tools, guard }: PageOptions,
): Promise<RequestPage> {
  const options = { locale: "en-US", ignoreHTTPSErrors: true };
  const debugPort = name === "firefox" ? undefined : await freePort();
  // A persistent context is the browser's default one, which an attached agent works in.
  const context =
    name === "firefox"
      ? await firefox.launchPersistentContext("", {
          ...options,
          proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" },
          firefoxUserPrefs: {
            "network.proxy.failover_direct": false,
            "dom.modelcontext.enabled": webmcp,
            "dom.modelcontext.testing.enabled": webmcp,
          },
        })
      : await chromium.launchPersistentContext("", {
          ...options,
          channel: name,
          args: [
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
            `--remote-debugging-port=${debugPort}`,
            ...(webmcp ? ["--enable-features=WebMCP"] : []),
          ],
        });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    // On the context, not the page, so a tab that an agent opens gets them too.
    let blocked = 0;
    if (guard) {
      await context.exposeBinding("submitBlocked", () => {
        blocked++;
      });
      await context.addInitScript(() => {
        // First in line: the capture phase on window, added before the page's own scripts run.
        addEventListener(
          "submit",
          (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            Reflect.get(window, "submitBlocked")();
          },
          true,
        );
      });
    }
    // Copy template link must never reach the real clipboard.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            Reflect.set(window, "copied", text);
          },
        },
      });
    });
    if (tools) {
      await context.addInitScript(registerTools, { label: MAX_LABEL_LENGTH, options: MAX_OPTIONS });
    }
    // Idle, so the app has taken over the prerendered page.
    await page.goto(`${url}/request`, { waitUntil: "networkidle" });
    return {
      context,
      page,
      debugUrl: debugPort ? `http://127.0.0.1:${debugPort}` : undefined,
      errors,
      blockedSubmits: () => blocked,
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** The form as the page's own Copy template link gives it, or undefined while that is off. */
export async function copiedTemplate(page: Page): Promise<Template | undefined> {
  const copy = page.getByRole("button", { name: /^(Copy template link|Copied)$/ });
  if (await copy.isDisabled()) {
    return undefined;
  }
  await copy.click();
  const copied = await page.evaluate(() => String(Reflect.get(window, "copied")));
  const read = parseTemplate(new URL(copied).hash);
  return read === "invalid" ? undefined : read;
}
