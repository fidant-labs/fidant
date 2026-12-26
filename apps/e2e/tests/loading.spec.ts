// What each page loads as it starts and as the visitor moves on: one language, and each page's own
// script and site text part only on that page.

import type { Page } from "@playwright/test";
import { choose, chooseFile, expect, ownScripts, started, test } from "../src/fixtures.ts";

const shown = (page: Page) => page.locator("main:not([hidden] *) h1").first();

/** Holds back a page's script: `requested` resolves once the app asks for it, `release` lets it arrive. */
async function hold(page: Page, script: string) {
  const file = new RegExp(`/assets/${script}-[\\w-]{8}\\.js$`);
  const { promise: held, resolve } = Promise.withResolvers<void>();
  await page.route(file, async (route) => {
    await held;
    await route.continue();
  });
  const requested = page.waitForRequest(file);
  return {
    requested,
    release: async () => {
      resolve();
      await (await (await requested).response())?.finished();
    },
  };
}

/** Every title on screen from now on, up to the frame it is read in: "" for none, without repeats in a row. */
async function titlesShown(page: Page) {
  await page.evaluate(() => {
    const titles: string[] = [];
    const sample = () => {
      const title = document.querySelector("#app main:not([hidden] *) h1")?.textContent ?? "";
      if (title !== titles.at(-1)) {
        titles.push(title);
      }
      requestAnimationFrame(sample);
    };
    sample();
    Object.assign(window, { titles });
  });
  return () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      return (window as unknown as { titles: string[] }).titles;
    });
}

test("a page loads only its own language, and a switch loads the other in place", async ({
  page,
}) => {
  const scripts = ownScripts(page);
  await page.goto("/");
  await started(page);
  expect(scripts).toEqual(["site-en"]);
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await choose(page, "Language", "Svenska");
  await expect(shown(page)).toHaveText("Skicka en fil som bara mottagaren kan öppna.");
  expect(scripts).toEqual(["site-en", "site-sv"]);
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);

  const swedish = ownScripts(page);
  await page.goto("/sv/om");
  await started(page);
  expect([...swedish].sort()).toEqual(["site-info-sv", "site-sv"]);
});

test("/how loads its technical text in the page's language, and a switch loads the other's", async ({
  page,
}) => {
  const scripts = ownScripts(page);
  await page.goto("/how/encryption");
  await started(page);
  expect([...scripts].sort()).toEqual(["HowPage", "en", "site-en"]);
  await choose(page, "Language", "Svenska");
  await expect(page.locator("#encKey-heading")).toHaveText("Var nyckeln kommer ifrån");
  expect([...scripts].sort()).toEqual(["HowPage", "en", "site-en", "site-sv", "sv"]);
});

test("a /how page's own text loads only on that page, in the page's language", async ({ page }) => {
  const scripts = ownScripts(page);
  await page.goto("/how/encryption");
  await started(page);
  expect([...scripts].sort()).toEqual(["HowPage", "en", "site-en"]);
  await page
    .getByRole("navigation", { name: "Documentation" })
    .getByRole("link", { name: "Traces", exact: true })
    .click();
  await expect(page).toHaveURL(/\/how\/traces$/);
  await expect.poll(() => scripts.includes("traces-en")).toBe(true);
  expect(scripts.filter((name) => /^(cli|glossary|protect)-/.test(name))).toEqual([]);
  expect(scripts.filter((name) => name.startsWith("traces"))).toEqual(["traces-en"]);
  await choose(page, "Language", "Svenska");
  await expect.poll(() => scripts.includes("traces-sv")).toBe(true);
  expect(scripts.filter((name) => /^(cli|glossary|protect)-/.test(name))).toEqual([]);
});

test("each page's script loads when the visitor first opens that page", async ({ page }) => {
  const scripts = ownScripts(page);
  await page.goto("/");
  await started(page);
  await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
  await expect(shown(page)).toHaveText("Send something securely");
  expect([...scripts].sort()).toEqual(["SendPage", "site-en", "site-transfer-en"]);
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(shown(page)).toHaveText("What Fidant is");
  expect([...scripts].sort()).toEqual(["HowPage", "SendPage", "en", "site-en", "site-transfer-en"]);
  await page.goBack();
  await expect(shown(page)).toHaveText("Send something securely");
  expect(scripts).toHaveLength(5);
  // A switch loads the text of the pages opened so far, and no other page's.
  await choose(page, "Language", "Svenska");
  await expect(shown(page)).toHaveText("Skicka säkert");
  expect(scripts.slice(5).sort()).toEqual(["site-sv", "site-transfer-sv", "sv"]);
});

/** The hashing scripts the page asked for since the last `clearResourceTimings`, by module. */
const hashing = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .flatMap(({ name }) => /(worker-hasher|hash-worker)-[\w-]{8}\.js$/.exec(name)?.[1] ?? []),
  );

for (const path of ["/send", "/sv/skicka", "/send#secret", "/", `/s/${"A".repeat(22)}`]) {
  test(`the hashing scripts load as ${path === "/" ? "a move inside the app opens the send page" : `${path} opens`}, whatever it sends`, async ({
    page,
  }) => {
    await page.goto(path);
    await started(page);
    if (path === "/") {
      expect(await hashing(page)).toEqual([]);
      await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
    }
    await expect.poll(() => hashing(page)).toEqual(["worker-hasher", "hash-worker"]);
  });
}

test("adding more than 4 MiB asks only for the worker the browser already holds", async ({
  page,
}) => {
  await page.goto("/send");
  await started(page);
  await expect.poll(() => hashing(page)).toEqual(["worker-hasher", "hash-worker"]);
  await page.evaluate(() => performance.clearResourceTimings());
  await chooseFile(page, {
    name: "large.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(9 * 1024 * 1024),
  });
  // The recorder turns the browser's cache off, so whether this one reaches the network can't be seen here.
  await expect.poll(() => hashing(page)).toEqual(["hash-worker"]);
});

test("a switch loads each site text part opened so far in the other language", async ({ page }) => {
  const scripts = ownScripts(page);
  await page.goto("/about");
  await started(page);
  expect([...scripts].sort()).toEqual(["site-en", "site-info-en"]);
  await page.locator("header nav").getByRole("link", { name: "Send", exact: true }).click();
  await expect(shown(page)).toHaveText("Send something securely");
  expect(scripts.slice(2).sort()).toEqual(["SendPage", "site-transfer-en"]);
  await choose(page, "Language", "Svenska");
  await expect(shown(page)).toHaveText("Skicka säkert");
  expect(scripts.slice(4).sort()).toEqual(["site-info-sv", "site-sv", "site-transfer-sv"]);
});

test("moving between pages keeps the last page on screen until the next one's script has loaded", async ({
  page,
}) => {
  // Held back, so the move has to wait for them.
  await page.route(/\/assets\/(SendPage|HowPage|en)-[\w-]{8}\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.goto("/");
  await started(page);
  await page.evaluate(() => {
    const empty: string[] = [];
    const sample = () => {
      const heading = document.querySelector("#app main:not([hidden] *) h1")?.textContent ?? "";
      if (heading.trim() === "") {
        empty.push(location.pathname);
      }
      requestAnimationFrame(sample);
    };
    sample();
    Object.assign(window, { emptyFrames: empty });
  });
  await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(shown(page)).toHaveText("Send a file only the recipient can open.");
  await expect(shown(page)).toHaveText("Send something securely");
  await page.goBack();
  await expect(shown(page)).toHaveText("Send a file only the recipient can open.");
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(shown(page)).toHaveText("What Fidant is");
  await page.goBack();
  await expect(shown(page)).toHaveText("Send a file only the recipient can open.");
  await page.goForward();
  await expect(shown(page)).toHaveText("What Fidant is");
  expect(
    await page.evaluate(() => (window as unknown as { emptyFrames: string[] }).emptyFrames),
  ).toEqual([]);
});

test("a theme or language change while the next page loads keeps the last page on screen", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(/\/assets\/HowPage-[\w-]{8}\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/privacy");
  await started(page);
  const requested = page.waitForRequest(/\/assets\/HowPage-[\w-]{8}\.js$/);
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await requested;
  await choose(page, "Theme", "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(shown(page)).toHaveText("Privacy");
  await expect(page.locator("footer").getByRole("button", { name: "Theme" })).toBeFocused();
  await choose(page, "Language", "Svenska");
  await expect(shown(page)).toHaveText("Integritet");
  release();
  await expect(shown(page)).toHaveText("Vad Fidant är");
  await expect(shown(page)).toBeFocused();
  await expect(page).toHaveURL(/\/sv\/hur$/);
  await page.goBack();
  await expect(shown(page)).toHaveText("Integritet");
});

for (const first of ["overtaken", "newest"] as const) {
  test(`clicks on more links before their pages have loaded keep the last page on screen, the ${first} script first`, async ({
    page,
  }) => {
    const how = await hold(page, "HowPage");
    const request = await hold(page, "RequestPage");
    const send = await hold(page, "SendPage");
    const menu = page.locator("header nav");
    await page.goto("/privacy");
    await started(page);
    const titles = await titlesShown(page);
    await menu.getByRole("link", { name: "How it works" }).click();
    await how.requested;
    await menu.getByRole("link", { name: "Request", exact: true }).click();
    await request.requested;
    await menu.getByRole("link", { name: "Send", exact: true }).click();
    await send.requested;
    await expect(page).toHaveURL(/\/send$/);
    if (first === "overtaken") {
      await how.release();
      await request.release();
    }
    await expect(shown(page)).toHaveText("Privacy");
    await expect(page).toHaveTitle(/^Privacy/);
    await expect(menu.locator("[aria-current=page]")).toHaveText("Privacy");
    await send.release();
    await expect(shown(page)).toHaveText("Send something securely");
    await expect(shown(page)).toBeFocused();
    await expect(menu.locator("[aria-current=page]")).toHaveText("Send");
    await how.release();
    await request.release();
    expect(await titles()).toEqual(["Privacy", "Send something securely"]);
    await page.goBack();
    await expect(shown(page)).toHaveText("Request a file");
    await page.goBack();
    await expect(shown(page)).toHaveText("What Fidant is");
  });
}

test("Back and Forward work while other pages load, and a link to the page shown keeps it", async ({
  page,
}) => {
  const how = await hold(page, "HowPage");
  const send = await hold(page, "SendPage");
  const menu = page.locator("header nav");
  await page.goto("/privacy");
  await started(page);
  const titles = await titlesShown(page);
  await menu.getByRole("link", { name: "How it works" }).click();
  await how.requested;
  await menu.getByRole("link", { name: "Send", exact: true }).click();
  await send.requested;
  await menu.getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/send$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/how$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/privacy$/);
  await how.release();
  await expect(shown(page)).toHaveText("Privacy");
  await page.goForward();
  await expect(shown(page)).toHaveText("What Fidant is");
  expect(await titles()).toEqual(["Privacy", "What Fidant is"]);
  await page.goForward();
  await expect(page).toHaveURL(/\/send$/);
  await expect(shown(page)).toHaveText("What Fidant is");
  await send.release();
  await expect(shown(page)).toHaveText("Send something securely");
  await expect(menu.locator("[aria-current=page]")).toHaveText("Send");
  expect(await titles()).toEqual(["Privacy", "What Fidant is", "Send something securely"]);
});

for (const path of [
  "/",
  "/how",
  "/how/encryption",
  "/how/traces",
  "/send",
  "/send/file",
  "/sv/hur/kryptering",
  "/sv/skicka",
]) {
  test(`the app takes over ${path} as it was sent, without changing what it shows`, async ({
    page,
  }) => {
    // Runs once the page is parsed, before the app's scripts run.
    await page.addInitScript(() => {
      document.addEventListener("readystatechange", () => {
        if (document.readyState !== "interactive") {
          return;
        }
        const main = document.querySelector("#app main");
        const heading = main?.querySelector("h1");
        const sent = { heading: heading?.textContent ?? "", lang: document.documentElement.lang };
        const changed: string[] = [];
        const sample = () => {
          if (!main?.isConnected || !heading?.isConnected) {
            changed.push("the page's main or its heading was replaced");
          } else if (heading.textContent !== sent.heading) {
            changed.push(`the heading became ${heading.textContent}`);
          } else if (document.documentElement.lang !== sent.lang) {
            changed.push(`the language became ${document.documentElement.lang}`);
          }
          requestAnimationFrame(sample);
        };
        sample();
        Object.assign(window, { startup: { sent, changed } });
      });
    });
    await page.goto(path);
    await started(page);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const { sent, changed } = await page.evaluate(
      () =>
        (window as unknown as { startup: { sent: { heading: string }; changed: string[] } })
          .startup,
    );
    expect(sent.heading).not.toBe("");
    expect(changed).toEqual([]);
  });
}

test("a language that fails to load leaves the page as it was", async ({ page }) => {
  await page.route(/\/assets\/site-sv-[\w-]{8}\.js$/, (route) => route.abort());
  await page.goto("/privacy");
  await started(page);
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  const failed = page.waitForEvent("requestfailed");
  await choose(page, "Language", "Svenska");
  await failed;
  await expect(shown(page)).toHaveText("Privacy");
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
});

test("a page whose script fails to load opens as a full page load instead", async ({ page }) => {
  const how = /\/assets\/HowPage-[\w-]{8}\.js$/;
  await page.route(how, (route) => route.abort());
  await page.goto("/privacy");
  await started(page);
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/\/how$/);
  // The page the server sent, which shows even though its script still can't load.
  await expect(page.locator("main h1")).toHaveText("What Fidant is");
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(false);
  // It says so, and Try again loads it once the script can.
  const notice = page.getByRole("alert").filter({ hasText: "This page couldn't load." });
  await expect(notice).toBeVisible();
  await page.unroute(how);
  await notice.getByRole("button", { name: "Try again" }).click();
  await started(page);
  await expect(notice).toBeHidden();
});

test("a page whose script fails to load leaves a kept page and its address alone", async ({
  page,
}) => {
  await page.route(/\/assets\/HowPage-[\w-]{8}\.js$/, (route) => route.abort());
  await page.goto("/send");
  await started(page);
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  const failed = page.waitForEvent("requestfailed");
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await failed;
  await expect(page).toHaveURL(/\/send$/);
  await expect(shown(page)).toHaveText("Send something securely");
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
});

test("a language switch while a page loads keeps the kept page's address in that language", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(/\/assets\/HowPage-[\w-]{8}\.js$/, async (route) => {
    await held;
    await route.abort();
  });
  await page.goto("/send");
  await started(page);
  const requested = page.waitForRequest(/\/assets\/HowPage-[\w-]{8}\.js$/);
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await requested;
  await choose(page, "Language", "Svenska");
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  release();
  await expect(shown(page)).toHaveText("Skicka säkert");
  await expect(page).toHaveURL(/\/sv\/skicka$/);
});
