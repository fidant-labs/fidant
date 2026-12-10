// Opens the request page as `pnpm start` serves it, in a browser with WebMCP on, with the tools of
// tools.ts added. Nothing but this machine can be reached.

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
import { MAX_LABEL_LENGTH, MAX_OPTIONS } from "../../packages/transfer/src/form.ts";
import { registerTools } from "./tools.ts";

const root = resolve(import.meta.dirname, "../..");
// The spike has no package of its own, so it uses the end-to-end harness's Playwright.
const { chromium, firefox } = createRequire(join(root, "apps/e2e/package.json"))(
  "@playwright/test",
) as typeof import("@playwright/test");

export const BROWSERS = ["chrome", "chromium", "firefox"] as const;
export type BrowserName = (typeof BROWSERS)[number];

/** The real server on a free port with a throwaway certificate. Its log is dropped. */
export async function startServer(): Promise<{ url: string; stop(): Promise<void> }> {
  const certDir = await mkdtemp(join(tmpdir(), "fidant-webmcp-"));
  const child = spawn(process.execPath, [join(root, "apps/server/src/main.ts")], {
    env: { ...process.env, PORT: "0", CERT_DIR: certDir },
    stdio: ["ignore", "pipe", "inherit"],
  });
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
};

/** Opens /request in a fresh profile, with the browser's WebMCP setting on or off. */
export async function openRequestPage(
  name: BrowserName,
  url: string,
  webmcp: boolean,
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
  const page = context.pages()[0] ?? (await context.newPage());
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  // Copy template link must never reach the real clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          Reflect.set(window, "copied", text);
        },
      },
    });
  });
  await page.addInitScript(registerTools, { label: MAX_LABEL_LENGTH, options: MAX_OPTIONS });
  // Idle, so the app has taken over the prerendered page.
  await page.goto(`${url}/request`, { waitUntil: "networkidle" });
  return {
    context,
    page,
    debugUrl: debugPort ? `http://127.0.0.1:${debugPort}` : undefined,
    errors,
  };
}
