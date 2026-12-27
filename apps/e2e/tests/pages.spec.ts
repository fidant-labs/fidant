import { writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  appReady,
  barText,
  choose,
  chooseFile,
  continueToLinks,
  expect,
  focusSettled,
  makeName,
  openSendPage,
  ownScripts,
  started,
  tabTo,
  test,
} from "../src/fixtures.ts";
import { showButton } from "../src/transfer.ts";

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("/sv/sakerhet is the Swedish security page with its own head", async ({ page }) => {
    await page.goto("/sv/sakerhet");
    await expect(page.locator("main h1")).toHaveText("Säkerhet");
    await expect(page).toHaveTitle("Säkerhet – Fidant");
    await expect(page.locator("html")).toHaveAttribute("lang", "sv");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://fidant.se/sv/sakerhet",
    );
    for (const [lang, href] of [
      ["en", "https://fidant.se/security"],
      ["sv", "https://fidant.se/sv/sakerhet"],
      ["x-default", "https://fidant.se/security"],
    ] as const) {
      await expect(page.locator(`link[rel="alternate"][hreflang="${lang}"]`)).toHaveAttribute(
        "href",
        href,
      );
    }
  });

  test("/apps and /sv/appar list Slack and the CLI", async ({ page }) => {
    for (const [path, h1, title, links] of [
      [
        "/apps",
        "Apps",
        "Apps – Fidant",
        [
          ["Fidant in Slack", "/apps/slack", "Stop leaving passwords in Slack."],
          ["The CLI", "/apps/cli", "The CLI"],
        ],
      ],
      [
        "/sv/appar",
        "Appar",
        "Appar – Fidant",
        [
          ["Fidant i Slack", "/sv/appar/slack", "Sluta lämna lösenord i Slack."],
          ["CLI:t", "/sv/appar/cli", "CLI:t"],
        ],
      ],
    ] as const) {
      await page.goto(path);
      await expect(page.locator("main h1"), path).toHaveText(h1);
      await expect(page, path).toHaveTitle(title);
      await expect(
        page.locator("footer").getByRole("link", { name: h1, exact: true }),
        path,
      ).toHaveAttribute("href", path);
      // The footer's one Apps link replaced the separate Slack and CLI links.
      await expect(
        page.locator("footer").getByRole("link", { name: /Slack|CLI/ }),
        path,
      ).toHaveCount(0);
      for (const [name, href] of links) {
        await expect(
          page.locator("main").getByRole("link", { name, exact: true }),
          path,
        ).toHaveAttribute("href", href);
      }
      // Each link opens its moved page, which shows its own heading.
      for (const [, href, heading] of links) {
        await page.goto(href);
        await expect(page.locator("main h1"), href).toHaveText(heading);
      }
    }
  });

  test("an English page links to the other English pages", async ({ page }) => {
    await page.goto("/how/overview");
    await expect(page.locator("main h1")).toHaveText("How it works");
    await page
      .locator("main")
      .getByRole("link", { name: /Read more/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/how\/file$/);
    await expect(page.locator("main h1")).not.toBeEmpty();
  });
});

test("the send page fetches the same fonts whatever the file is called", async ({ page }) => {
  const fonts: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/assets\/geist-.*\.woff2$/.test(pathname)) {
      fonts.push(pathname.slice("/assets/".length));
    }
  });
  await page.goto("/send");
  await appReady(page);
  await page.evaluate(() => document.fonts.ready);
  expect(fonts.map((name) => name.split("-").slice(0, 2).join("-"))).toEqual(["geist-latin"]);
  const before = [...fonts];
  const name = "Łódź Müller Жук.pdf";
  await page
    .getByLabel("Add file")
    .setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await expect(page.getByText(name).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(fonts).toEqual(before);
});

test("the send page's form is inert until the app takes over, and chooseFile waits for that", async ({
  page,
}) => {
  // A script the app waits for, held back so the page stays the prerendered one.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/assets/site-transfer-en-*.js", async (route) => {
    await held;
    await route.fallback();
  });
  // WebKit fires `load` only once the held script has arrived.
  await page.goto("/send", { waitUntil: "domcontentloaded" });
  await expect(page.locator("[inert] #file")).toBeAttached();
  const chosen = chooseFile(page, {
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  // Too short a wait can't fail the test.
  // real wait: a chooseFile that doesn't wait for the app, to lose the file
  await page.waitForTimeout(300);
  release();
  await chosen;
  await continueToLinks(page);
});

test("every page in the sitemap answers with its own canonical", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? "");
  expect(urls).toHaveLength(74);
  const requestPages = urls.filter((url) => /\/(request|be-om)$/.test(url));
  expect(requestPages).toHaveLength(4);
  for (const url of urls) {
    const res = await request.get(url.replace("https://fidant.se", ""), { maxRedirects: 0 });
    expect(res.status(), url).toBe(200);
    const html = await res.text();
    expect(html, url).toContain(`<link rel="canonical" href="${url}" />`);
    expect(html, url).toContain(`<link rel="alternate" type="text/plain" href="/llms.txt"`);
    expect(html, url).toContain(`<a href="/llms.txt"`);
    if (requestPages.includes(url)) {
      expect(html, url).toContain(`<a href="/request-template.txt"`);
    }
  }
  const format = await request.get("/request-template.txt");
  expect(format.status()).toBe(200);
  expect(format.headers()["content-type"]).toContain("text/plain");
  const llms = await (await request.get("/llms.txt")).text();
  for (const url of urls) {
    expect(llms, url).toContain(`](${url}): `);
  }
});

test("unknown paths are 404 and receive links are noindex", async ({ request }) => {
  for (const path of ["/no-such-page", "/sv/security", "/sv/how/link"]) {
    expect((await request.head(path)).status(), path).toBe(404);
  }
  const receive = await request.head("/r/AAAAAAAAAAAAAAAAAAAAAA");
  expect(receive.status()).toBe(200);
  expect(receive.headers()["x-robots-tag"]).toBe("noindex");
  expect((await request.head("/about")).headers()["x-robots-tag"]).toBeUndefined();
});

test("the not-found page says so and links home", async ({ page }) => {
  await page.goto("/no-such-page");
  await expect(page.locator("main h1")).toHaveText("Page not found");
  await expect(page).toHaveTitle("Page not found – Fidant");
  // The localhost bar's text is shared, not the send page's, so every page can show it.
  await expect(
    page.getByRole("note").filter({ hasText: "This page is open on localhost" }),
  ).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Go to the front page" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a path with // stays the not-found page, and its links still open their pages", async ({
  page,
}) => {
  await page.goto("/send//");
  await expect(page.locator("main h1")).toHaveText("Page not found");
  await expect(page).toHaveTitle("Page not found – Fidant");
  await page.getByRole("banner").getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(page).toHaveTitle("Send something securely – Fidant");
  await page.goto("/r/AAAAAAAAAAAAAAAAAAAAAA//");
  await expect(page.locator("main h1")).toHaveText("This link doesn't work");
});

for (const [width, height] of [
  [1280, 800],
  [390, 844],
] as const) {
  test(`every page but the landing and Slack app pages starts its content as far below the header, ${width} px wide (FID-606)`, async ({
    page,
    request,
  }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();
    const heroes = ["/", "/sv", "/apps/slack", "/sv/appar/slack"];
    const paths = [
      ...[...sitemap.matchAll(/<loc>https:\/\/fidant\.se([^<]+)<\/loc>/g)].map((m) => m[1] ?? ""),
      "/no-such-page",
      "/apps/slack/installed",
      "/apps/slack/not-installed",
      "/sv/appar/slack/installerad",
      "/sv/appar/slack/inte-installerad",
      "/r/AAAAAAAAAAAAAAAAAAAAAA",
      "/s/AAAAAAAAAAAAAAAAAAAAAA",
    ].filter((path) => !heroes.includes(path));
    await page.setViewportSize({ width, height });
    const below: Record<string, number> = {};
    for (const path of paths) {
      await page.goto(path);
      await started(page);
      below[path] = await page.evaluate(() => {
        const main = document.querySelector("main");
        // Over 1 px: a skip link is 1 px high until it has focus.
        const first = [...(main?.children ?? [])].find(
          (el) => el.getBoundingClientRect().height > 1,
        );
        const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        return Math.round((first?.getBoundingClientRect().top ?? 0) - header);
      });
    }
    const about = below["/about"];
    expect(below).toEqual(Object.fromEntries(paths.map((path) => [path, about])));
  });
}

const small = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => ({
    name: `step-one-${from + i}.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  }));

/** Opens the file dialog with `open`, picks in it, and waits for the page to settle. */
async function pickWith(page: Page, open: () => Promise<void>, files: ReturnType<typeof small>) {
  const chooser = page.waitForEvent("filechooser");
  await open();
  await (await chooser).setFiles(files);
  await focusSettled(page);
}

/** Safari gives a control clicked with the mouse no focus; Playwright's WebKit on Linux does. */
const clickFocuses = (browserName: string) =>
  browserName !== "webkit" || process.platform !== "darwin";

const scrolled = (page: Page) => page.evaluate(() => Math.round(scrollY));

for (const [width, height] of [
  [1280, 800],
  [390, 664],
] as const) {
  test(`adding files never scrolls the send page, and the add buttons shrink, ${width} px wide`, async ({
    actor,
    browserName,
  }) => {
    const { page } = await actor("sender");
    await page.setViewportSize({ width, height });
    await openSendPage(page);
    const add = page.locator("#file");
    const addSecret = page.locator("#add-secret");
    const next = page.locator("#continue");
    const rows = page.locator("#files li");
    const heights = async () => [
      Math.round((await add.boundingBox())?.height ?? 0),
      Math.round((await addSecret.boundingBox())?.height ?? 0),
    ];
    const large = await heights();
    expect(Math.min(...large)).toBeGreaterThan(150);

    // Picked with a click. Both boxes are now buttons, tall enough for a finger.
    const start = await scrolled(page);
    const box = await add.boundingBox();
    // By the mouse, since add.click() may scroll first.
    await pickWith(page, () => page.mouse.click((box?.x ?? 0) + 40, (box?.y ?? 0) + 20), small(1));
    await expect(rows).toHaveCount(1);
    expect(await scrolled(page)).toBe(start);
    // Continue takes focus only where it is on screen.
    const kept = clickFocuses(browserName) ? add : page.locator("body");
    await expect(width === 1280 ? next : kept).toBeFocused();
    const compact = await heights();
    expect(Math.max(...compact)).toBeLessThan(60);
    expect(Math.min(...compact)).toBeGreaterThanOrEqual(44);

    // Dropped on the small button. Only Chromium's protocol can drop a real file.
    if (browserName === "chromium") {
      await add.scrollIntoViewIfNeeded();
      const before = await scrolled(page);
      const path = test.info().outputPath("dropped.txt");
      writeFileSync(path, "x");
      const at = await add.boundingBox();
      const cdp = await page.context().newCDPSession(page);
      for (const type of ["dragEnter", "dragOver", "drop"] as const) {
        await cdp.send("Input.dispatchDragEvent", {
          type,
          x: (at?.x ?? 0) + 20,
          y: (at?.y ?? 0) + 20,
          data: { items: [], files: [path], dragOperationsMask: 1 },
        });
      }
      await expect(rows).toHaveCount(2);
      await focusSettled(page);
      expect(await scrolled(page)).toBe(before);
    }

    // The first link locks both and changes neither's size.
    await next.click();
    await page.getByRole("textbox", { name: "Who is it for?" }).fill("Anna");
    await page.keyboard.press("Enter");
    await expect(add).toBeDisabled();
    expect(await heights()).toEqual(compact);
    await page.getByRole("button", { name: "Remove Anna" }).click();
    await expect(add).toBeEnabled();

    // The page is empty again without its last file.
    while ((await rows.count()) > 0) {
      const count = await rows.count();
      await rows.first().getByRole("button").click();
      await expect(rows).toHaveCount(count - 1);
    }
    expect(await heights()).toEqual(large);
    await expect(add).toBeFocused();

    // By keyboard, with enough files to push Add file off the screen: whatever has focus shows.
    await page.getByLabel("Your name").focus();
    await tabTo(page, add);
    await pickWith(page, () => page.keyboard.press("Enter"), small(9));
    await expect(rows).toHaveCount(9);
    await expect(add).toBeFocused();
    await expect(add).toBeInViewport({ ratio: 1 });
    // The last one that fits turns Add file off, so focus can't stay there.
    await pickWith(page, () => page.keyboard.press("Enter"), small(1, 9));
    await expect(add).toBeDisabled();
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
  });
}

for (const [width, height] of [
  [1280, 500],
  [390, 664],
] as const) {
  test(`a mouse pick on a scrolled send page keeps its place and a focused control, ${width} px wide`, async ({
    actor,
    browserName,
  }) => {
    const { page } = await actor("sender");
    await page.setViewportSize({ width, height });
    await openSendPage(page);
    const add = page.locator("#file");
    const next = page.locator("#continue");
    // Scrolls Add file's top to `top`, then picks with a click at `y`, which never scrolls by itself.
    const pickAt = async (top: number, y: number, files: ReturnType<typeof small>) => {
      await add.evaluate((el, to) => scrollBy(0, el.getBoundingClientRect().top - to), top);
      const start = await scrolled(page);
      const x = ((await add.boundingBox())?.x ?? 0) + 40;
      await pickWith(page, () => page.mouse.click(x, y), files);
      expect(await scrolled(page)).toBe(start);
    };
    // The large box is partly under the header.
    await pickAt(-20, 100, small(1));
    await expect(next).toBeFocused();
    await pickAt(100, 120, small(8, 1));
    await expect(next).not.toBeInViewport();
    // The tenth turns Add file off, with Continue under the bottom bar.
    await pickAt(height - 130, height - 110, small(1, 9));
    await expect(add).toBeDisabled();
    // Without focus on Add file there is none to move.
    await expect(clickFocuses(browserName) ? next : page.locator("body")).toBeFocused();
  });
}

test("the send page holds files and a secret together, with Add file and Add secret below them", async ({
  actor,
}) => {
  const { page } = await actor("sender");
  // Taller than step 1, so the footer would show on the first screen without the page's height.
  await page.setViewportSize({ width: 1280, height: 1600 });
  // #secret, as a Slack reply's link has, opens the page with the secret box focused (0110).
  await openSendPage(page, "/send#secret");
  await expect(page.getByLabel("Your secret")).toBeFocused();
  await expect(page.locator("footer")).not.toBeInViewport();
  // The bottom bar shows from the first step, before there is a link.
  await expect(barText(page, "Step 1 of 2: Send something securely")).toBeInViewport();
  // The traces open from an icon button at the bar's end, inside it at a phone's width too.
  const bar = page.locator("[data-page-bar]").filter({ visible: true });
  const details = bar.getByRole("button", { name: /^Traces/ });
  await expect(details).toBeVisible();
  await expect(details).toHaveAttribute("title", /^Traces/);
  // The bar is one height at every width, so the button never makes it taller.
  let barHeight: number | undefined;
  const insideBar = async () => {
    const [outer, inner] = await Promise.all([bar.boundingBox(), details.boundingBox()]);
    expect(outer && inner).toBeTruthy();
    if (outer && inner) {
      expect(inner.width).toBeGreaterThanOrEqual(40);
      expect(inner.x).toBeGreaterThanOrEqual(outer.x);
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
      barHeight ??= outer.height;
      expect(outer.height).toBe(barHeight);
    }
  };
  await insideBar();
  // Focus scrolls a control to above the bar, not under it.
  const scrollPadding = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom);
  expect(await scrollPadding()).toBe("96px");
  const secret = page.getByLabel("Your secret");
  const addFile = page.getByLabel("Add file");
  const addSecret = page.getByRole("button", { name: "Add secret" });
  const box = async (locator: typeof secret) => {
    const found = await locator.boundingBox();
    if (!found) {
      throw new Error("not laid out");
    }
    return found;
  };
  // "Your name" first, then the item, then the two buttons side by side.
  const name = await box(page.getByLabel("Your name"));
  expect((await box(secret)).y).toBeGreaterThan(name.y);
  const [fileButton, secretButton] = [await box(addFile), await box(addSecret)];
  expect(fileButton.y).toBeGreaterThan((await box(secret)).y);
  // The file input lies inside its box's 2 px border, the button is the box itself.
  expect(Math.abs(secretButton.y - fileButton.y)).toBeLessThanOrEqual(2);
  expect(secretButton.x).toBeGreaterThan(fileButton.x + fileButton.width);
  // A file joins the secret, and shows above the buttons; the address stays.
  const file = "joins-the-secret.txt";
  await secret.fill("a secret that stays");
  await addFile.setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(secret).toHaveValue("a secret that stays");
  await expect(page).toHaveURL(/\/send#secret$/);
  const fileRow = page.getByText(file, { exact: true });
  await expect(fileRow).toBeVisible();
  expect((await box(fileRow)).y).toBeLessThan((await box(addFile)).y);
  // A refused file changes nothing: the file and the secret stay, and so does Continue.
  await addFile.setInputFiles({
    name: `${"a".repeat(5000)}.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(page.locator("[id$='file-error']")).toBeVisible();
  await expect(secret).toHaveValue("a secret that stays");
  await expect(fileRow).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  // The secret's Remove takes the box and leaves the file; Add secret brings back an empty box.
  await page.getByRole("button", { name: "Remove secret" }).click();
  await expect(secret).toHaveCount(0);
  await expect(addSecret).toBeFocused();
  await expect(fileRow).toBeVisible();
  await addSecret.click();
  await expect(secret).toBeFocused();
  await expect(secret).toHaveValue("");
  // Back or Forward to an address with #secret never opens the box over a picked file: only a
  // followed link or a load does.
  await page.getByRole("button", { name: "Remove secret" }).click();
  await page.getByRole("button", { name: `Remove ${file}` }).click();
  await expect(fileRow).toHaveCount(0);
  await expect(addFile).toBeFocused();
  await page.getByRole("banner").getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await addFile.setInputFiles({ name: file, mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(fileRow).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/send#secret$/);
  await expect(secret).toHaveCount(0);
  await expect(fileRow).toBeVisible();
  await page.locator("footer").getByRole("link", { name: "How it works" }).first().click();
  await expect(page).toHaveURL(/\/how/);
  await expect.poll(scrollPadding, "the left page's bar takes no room").toBe("0px");
  await page.goBack();
  await expect(secret).toHaveCount(0);
  await expect(fileRow).toBeVisible();
  // The footer's Share a secret link opens the box again, replacing the file (each click is a new place).
  await page.locator("footer").getByRole("link", { name: "Share a secret" }).click();
  await expect(secret).toBeFocused();
  await addSecret.click();
  await expect(page).toHaveTitle("Send something securely – Fidant");
  await expect(barText(page, "Step 1 of 2: Send something securely")).toBeInViewport();
  await page.setViewportSize({ width: 360, height: 1600 });
  await insideBar();
  expect(await scrollPadding()).toBe("96px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // On a phone the buttons stack.
  expect((await box(addSecret)).y).toBeGreaterThanOrEqual(
    (await box(addFile)).y + (await box(addFile)).height,
  );
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto("/send");
  await expect(page).toHaveURL(/\/send$/);
  await expect(page.getByLabel("Your secret")).toHaveCount(0);
  // The secret's old addresses are gone (0110); #secret opens the box in Swedish too.
  for (const old of ["/secret", "/sv/hemlighet", "/send/secret", "/sv/skicka/hemlighet"]) {
    expect((await page.goto(old))?.status(), old).toBe(404);
  }
  await page.goto("/sv/skicka#secret");
  await expect(page.getByLabel("Din hemlighet")).toBeFocused();
});

test("the send page and the CLI's handoff page name /send as their canonical", async ({
  request,
}) => {
  for (const [path, title, canonical] of [
    ["/send", "Send something securely – Fidant", "https://fidant.se/send"],
    ["/send/file", "Send something securely – Fidant", "https://fidant.se/send"],
    ["/sv/skicka", "Skicka säkert – Fidant", "https://fidant.se/sv/skicka"],
    ["/sv/skicka/fil", "Skicka säkert – Fidant", "https://fidant.se/sv/skicka"],
  ] as const) {
    const html = await (await request.get(path, { maxRedirects: 0 })).text();
    expect(html, path).toContain(`<title>${title}</title>`);
    expect(html, path).toContain(`<link rel="canonical" href="${canonical}" />`);
  }
});

test.describe("in a Swedish browser", () => {
  test.use({ locale: "sv-SE" });

  test("/ opens /sv before any English shows", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const seen = JSON.parse(sessionStorage.getItem("seen") ?? "[]");
        seen.push([location.pathname, document.documentElement.hidden]);
        sessionStorage.setItem("seen", JSON.stringify(seen));
      });
    });
    await page.goto("/");
    await expect(page).toHaveURL(/\/sv$/);
    await expect(page.locator("main h1")).toHaveText(
      "Skicka en fil som bara mottagaren kan öppna.",
    );
    const seen: [string, boolean][] = JSON.parse(
      (await page.evaluate(() => sessionStorage.getItem("seen"))) ?? "[]",
    );
    // The English page may never finish parsing; if it did, it was hidden.
    expect(seen.filter(([path, hidden]) => path === "/" && !hidden)).toEqual([]);
  });

  test("/ and /how/encryption download only the Swedish text", async ({ page }) => {
    const scripts = ownScripts(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/sv$/);
    await page.goto("/how/encryption");
    await expect(page).toHaveURL(/\/sv\/hur\/kryptering$/);
    await expect(page.locator("main h1")).toBeVisible();
    expect(scripts).toContain("site-sv");
    expect(scripts).toContain("sv");
    expect(scripts).not.toContain("site-en");
    expect(scripts).not.toContain("en");
  });

  test("a stored choice of English keeps the English page", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("lang", "en"));
    await page.goto("/about");
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.locator("main h1")).toHaveText("About Fidant");
  });
});

test("an English visitor preloads and loads the English text once", async ({ page }) => {
  const scripts = ownScripts(page);
  await page.goto("/how/encryption");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator('link[rel="modulepreload"][href*="/site-en-"]')).toHaveCount(1);
  expect(scripts.filter((s) => s === "site-en")).toHaveLength(1);
  expect(scripts.filter((s) => s === "en")).toHaveLength(1);
  expect(scripts).not.toContain("site-sv");
  expect(scripts).not.toContain("sv");
});

test("switching language while sharing keeps the share, and the recipient still gets it", async ({
  actor,
  leaks,
  canary,
}) => {
  const name = makeName(leaks, canary, "Anna");
  const text = `language-switch-${makeName(leaks, canary, "text")}`;
  leaks.watchContent("text", text);
  const { page: sender } = await actor("sender");
  const scripts = ownScripts(sender);
  await sender.goto("/send#secret");
  await sender.getByLabel("Your secret").fill(text);
  await continueToLinks(sender);
  await sender.locator("#recipient-name").fill(name);
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));

  await sender.evaluate(() => Object.assign(window, { notReloaded: true }));
  expect(scripts).not.toContain("site-sv");
  await choose(sender, "Language", "Svenska");
  await expect(sender).toHaveURL(/\/sv\/skicka#secret$/);
  expect(scripts).toContain("site-sv");
  await expect(sender.locator("html")).toHaveAttribute("lang", "sv");
  expect(await sender.evaluate(() => "notReloaded" in window)).toBe(true);
  await expect(sender.getByLabel(`Länk till ${name}`, { exact: true })).toHaveText(link);

  const { page: recipient } = await actor("recipient");
  await recipient.goto(link);
  await showButton(recipient).click();
  await expect(recipient.getByRole("region", { name: "The secret", exact: true })).toHaveText(text);
});

test("back after a language switch shows the earlier page in the new language", async ({
  page,
}) => {
  await page.goto("/privacy");
  await started(page);
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/\/how$/);
  await choose(page, "Language", "Svenska");
  await expect(page).toHaveURL(/\/sv\/hur$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/sv\/integritet$/);
  await expect(page.locator("main h1")).toHaveText("Integritet");
  await page.locator("header nav").getByRole("link", { name: "Skicka", exact: true }).click();
  await expect(page).toHaveURL(/\/sv\/skicka$/);
});

test("back pressed at once after a language switch shows the earlier page in the new language", async ({
  page,
}) => {
  await page.goto("/privacy");
  await started(page);
  await page.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/\/how$/);
  await page.getByRole("button", { name: /^Language/ }).click();
  await page.getByRole("menuitemradio", { name: "Svenska" }).evaluate((item: HTMLElement) => {
    item.click();
    history.back();
  });
  await expect(page).toHaveURL(/\/sv\/integritet$/);
  await expect(page.locator("main h1")).toHaveText("Integritet");
});

test("back to a scrolled page keeps its scroll position (FID-692)", async ({ page }) => {
  await page.goto("/");
  await started(page);
  const slack = page.locator("main").getByRole("link", { name: /^Slack/ });
  await slack.scrollIntoViewIfNeeded();
  const start = await page.evaluate(() => scrollY);
  expect(start).toBeGreaterThan(0);
  await slack.click();
  await expect(page).toHaveURL(/\/apps\/slack$/);
  await expect(page.locator("main h1")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect(page.locator("main h1")).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - start)).toBeLessThanOrEqual(2);
});

test("back and forward between pages of different height keep the scroll position", async ({
  page,
}) => {
  const heading = page.locator("main:visible h1");
  const scrollTop = () => page.evaluate(() => Math.round(scrollY));
  await page.goto("/privacy");
  await started(page);
  await page.evaluate(() => scrollTo(0, 1000));
  // Not click(), which may scroll first.
  await page
    .locator("header nav")
    .getByRole("link", { name: "Send", exact: true })
    .dispatchEvent("click");
  await expect(heading).not.toHaveText("Privacy");
  await expect(heading).toBeFocused();
  // The send page ends above 1,000 px, so the browser can't restore Privacy's position before it shows.
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
  ).toBeLessThan(1000);
  for (let round = 0; round < 2; round += 1) {
    await page.evaluate(() => scrollTo(0, 200));
    await page.goBack();
    await expect(heading).toHaveText("Privacy");
    await expect(heading).toBeFocused();
    await expect.poll(scrollTop).toBe(1000);
    await page.goForward();
    await expect(heading).not.toHaveText("Privacy");
    await expect(heading).toBeFocused();
    await expect.poll(scrollTop).toBe(200);
  }
});

test("a link scrolls to the top only once the new page shows (FID-933)", async ({ page }) => {
  await page.goto("/");
  await started(page);
  const slack = page.locator("main").getByRole("link", { name: /^Slack/ });
  await slack.scrollIntoViewIfNeeded();
  // The heading shown when the window first reaches the top.
  await page.evaluate(() => {
    const at = window as unknown as { topHeading?: string };
    addEventListener("scroll", () => {
      if (scrollY === 0 && at.topHeading === undefined) {
        at.topHeading = document.querySelector("main h1")?.textContent ?? "";
      }
    });
  });
  await slack.click();
  await expect(page.locator("main h1")).toBeFocused();
  const heading = await page.locator("main h1").textContent();
  expect(await page.evaluate(() => (window as { topHeading?: string }).topHeading)).toBe(heading);
});

test("every internal link on a Swedish page leads to a Swedish page", async ({ page, request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const swedish = [...sitemap.matchAll(/<loc>https:\/\/fidant\.se(\/sv[^<]*)<\/loc>/g)].map(
    (m) => m[1] ?? "",
  );
  expect(swedish).toHaveLength(37);
  const linkable = swedish;
  for (const path of swedish) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", "sv");
    await expect(page.locator("main h1")).not.toBeEmpty();
    const hrefs = await page
      .locator('a[href^="/"]:not([href$=".txt"])')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    expect(hrefs.length, path).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(linkable, `${path} links to ${href}`).toContain(href.split(/[?#]/)[0]);
    }
  }
});

test("switching language on a step page opens its twin and keeps the anchor", async ({ page }) => {
  await page.goto("/sv/hur/kryptering#keys");
  await expect(page.locator("main h1")).not.toBeEmpty();
  await choose(page, "Språk", "English");
  await expect(page).toHaveURL(/\/how\/encryption#keys$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await choose(page, "Language", "Svenska");
  await expect(page).toHaveURL(/\/sv\/hur\/kryptering#keys$/);
});
