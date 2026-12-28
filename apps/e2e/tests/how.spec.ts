import type { Page } from "@playwright/test";
import { allowClipboard, expect, started, tabKey, tabTo, test } from "../src/fixtures.ts";

// The drawings animate, which the config's reduced motion would turn off.
test.use({ reducedMotion: "no-preference" });

const SECTIONS = [
  "stays",
  "secret",
  "encryption",
  "link",
  "open",
  "direct",
  "relay",
  "never",
  "protection",
];

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(String(error)));
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function expectNoOverflow(page: Page, width = 360) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto("/how");
  await expect(page.locator("main h1")).toBeVisible();
  // Below 26rem Privacy is only in the footer.
  await expect(page.locator("header nav").getByRole("link")).toHaveCount(width < 416 ? 3 : 4);
  const measured = await page.evaluate(async () => {
    await document.fonts.ready;
    const items = [...document.querySelectorAll("header nav li")];
    return {
      scroll: document.documentElement.scrollWidth,
      right: Math.max(...items.map((item) => item.getBoundingClientRect().right)),
      inner: innerWidth,
    };
  });
  expect(measured.scroll).toBeLessThanOrEqual(measured.inner);
  expect(measured.right).toBeLessThanOrEqual(measured.inner);
}

async function expectFinalFrames(page: Page) {
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const notFinal = await page.evaluate(
    () =>
      [...document.querySelectorAll("main svg *")].filter((element) => {
        const style = getComputedStyle(element);
        return (
          style.opacity !== "1" ||
          style.translate !== "none" ||
          !["0", "0px"].includes(style.strokeDashoffset)
        );
      }).length,
  );
  expect(notFinal).toBe(0);
}

async function expectBelowHeader(page: Page, selector: string) {
  await expect
    .poll(() =>
      page.evaluate((selector) => {
        const top = document.querySelector(selector)?.getBoundingClientRect().top ?? -1;
        const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        return top >= header && top < innerHeight;
      }, selector),
    )
    .toBe(true);
}

test("the landing page links to the introduction, and the overview lists the steps and ends with /privacy", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Read how it works" }).click();
  await expect(page).toHaveURL(/\/how$/);
  await expect(page.locator("main h1")).toHaveText("What Fidant is");
  await expect(page).toHaveTitle("What Fidant is – Fidant");
  await expect(page.locator("main").getByRole("link", { name: "Share a secret" })).toHaveAttribute(
    "href",
    "/send#secret",
  );
  await expect(page.locator("footer").getByRole("link", { name: "How it works" })).toHaveAttribute(
    "href",
    "/how",
  );

  await page.goto("/how/overview");
  await expect(page.locator("main h1")).toHaveText("How it works");
  const sections = page.locator("main section");
  await expect(sections).toHaveCount(SECTIONS.length);
  for (const [index, id] of SECTIONS.entries()) {
    await expect(sections.nth(index)).toHaveId(id);
    await expect(sections.nth(index).locator("h2")).toHaveCount(1);
    await expect(sections.nth(index).locator(':scope > svg[aria-hidden="true"]')).toHaveCount(1);
  }
  await expect(page.getByRole("link", { name: "Read the privacy page" })).toHaveAttribute(
    "href",
    "/privacy",
  );
});

test("the docs menu groups the pages, lists the open page's headings and marks the one in view", async ({
  page,
}) => {
  await page.goto("/how/link");
  const menu = page.getByRole("navigation", { name: "Documentation" });
  for (const [name, href] of [
    ["Introduction", "/how"],
    ["Send", "/how/send"],
    ["Request", "/how/request"],
    ["Slack", "/how/slack"],
    ["CLI", "/how/cli"],
    ["Overview", "/how/overview"],
    ["Link", "/how/link"],
  ] as const) {
    await expect(menu.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  await expect(menu.getByRole("link", { name: "Link", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const risks = menu.getByRole("link", { name: "Who can see the key" });
  await expect(risks).toHaveAttribute("href", "#linkWho");
  await risks.click();
  await expect(risks).toHaveAttribute("aria-current", "location");
});

test("on a short window the docs menu scrolls to its last entry, and Tab can skip the menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/how/link");
  await started(page);
  const menu = page.getByRole("navigation", { name: "Documentation" });
  const last = menu.getByRole("list", { name: "Details" }).getByRole("link").last();
  await page.evaluate(() => scrollTo(0, 900));
  await expect(menu.getByRole("link", { name: "Link", exact: true })).toBeInViewport();
  await expect(last).not.toBeInViewport();
  const { x = 0 } = (await menu.boundingBox()) ?? {};
  await page.mouse.move(x + 50, 300);
  await page.mouse.wheel(0, 700);
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(900);

  await page.goto("/how/overview");
  await started(page);
  const skip = page.getByRole("link", { name: "Skip the menu" });
  await tabTo(page, skip);
  await page.keyboard.press("Enter");
  await expect(page.locator("main h1")).toBeFocused();
});

test("going back up the scrolled docs menu with Shift+Tab keeps the focused entry in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/how/link");
  await started(page);
  await page.evaluate(() => scrollTo(0, 900));
  const menu = page.getByRole("navigation", { name: "Documentation" });
  const links = menu.getByRole("link");
  const open = await links.evaluateAll((all) =>
    all.findIndex((link) => link.getAttribute("aria-current") === "page"),
  );
  await links.last().focus();
  for (let i = (await links.count()) - 1; i >= open; i--) {
    const link = links.nth(i);
    await expect(link).toBeFocused();
    await expect
      .poll(
        () =>
          link.evaluate((el) => {
            const { top, bottom } = el.getBoundingClientRect();
            const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
            return top >= header && bottom <= innerHeight;
          }),
        `${await link.textContent()} is below the header and inside the window`,
      )
      .toBe(true);
    await page.keyboard.press(`Shift+${tabKey(page)}`);
  }
});

test("each step has a Read more page with the docs menu and the previous and next page", async ({
  page,
}) => {
  const slugs = [
    "file",
    "secret",
    "encryption",
    "link",
    "connect",
    "direct",
    "relay",
    "traces",
    "protection",
  ];
  await page.goto("/how/overview");
  await started(page);
  const menu = page.getByRole("navigation", { name: "Documentation" });
  const item = (name: string) => menu.getByRole("link", { name, exact: true });
  await expect(item("Overview")).toHaveAttribute("aria-current", "page");
  const readMore = page.getByRole("link", { name: /^Read more/ });
  await expect(readMore).toHaveCount(slugs.length);
  for (const [index, slug] of slugs.entries()) {
    await expect(readMore.nth(index)).toHaveAttribute("href", `/how/${slug}`);
  }

  await readMore.first().click();
  await expect(page).toHaveURL(/\/how\/file$/);
  await expect(page.locator("main h1")).toHaveText("Your file stays on your computer");
  await expect(page.locator("main h1")).toBeFocused();
  await expect(page).toHaveTitle("Your file stays on your computer – Fidant");
  await expect(item("File")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#onComputer")).toBeVisible();

  const pages = page.getByRole("navigation", { name: "Previous and next page" });
  await expect(pages.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "href",
    "/how/overview",
  );
  await pages.getByRole("link", { name: "Secret" }).click();
  await expect(page).toHaveURL(/\/how\/secret$/);
  await expect(item("Secret")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Read more: Shared secrets" })).toHaveAttribute(
    "href",
    "/how/sharing-secrets",
  );

  await item("Encryption").click();
  await expect(page).toHaveURL(/\/how\/encryption$/);
  await expect(item("Encryption")).toHaveAttribute("aria-current", "page");

  await item("Link").click();
  await expect(page).toHaveURL(/\/how\/link$/);
  await expect(page.getByRole("heading", { name: "What's in the link" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who can see the key" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Read more: Links and recipients" })).toHaveAttribute(
    "href",
    "/how/recipients",
  );

  // A technical word links to its entry in the word list, which scrolls into view and takes focus.
  await page.goto("/how/direct");
  await started(page);
  await page.locator('main a[href="/how/tech#stun"]').first().click();
  await expect(page).toHaveURL(/\/how\/tech#stun$/);
  await expect(page.locator("#stun h2")).toBeFocused();
  await expectBelowHeader(page, "#stun");

  // An in-app link to the entry already in the address still brings it back into view.
  await page.goto("/how/tech#dtls");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.locator('#aes a[href="/how/tech#dtls"]').click();
  await expect(page).toHaveURL(/\/how\/tech#dtls$/);
  await expectBelowHeader(page, "#dtls");
  await expect(page.locator("#dtls h2")).toBeFocused();

  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const slug of slugs) {
      await page.goto(`/how/${slug}`);
      await expect(page.locator("main h1")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  }
});

test("the word relay links to the relay step, except on that step and in an address", async ({
  page,
}) => {
  // Body text only: the previous/next links sit in a nav that points at /how/relay from /how/direct.
  const body = 'main section a[href="/how/relay"]';
  await page.goto("/how/direct");
  await expect(page.locator("main h1")).toBeVisible();
  const first = page.locator(body).first();
  await expect(first).toBeVisible();
  await expect(first).toHaveText(/^[Rr]elay$/);
  await expect(page.locator("main section nav")).toHaveCount(0);
  await page.goto("/how/relay");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator(body)).toHaveCount(0);
  await page.goto("/how/link");
  await expect(page.locator("main h1")).toBeVisible();
  const address = page.getByText("limit@relay.fidant.se").first();
  await expect(address).toBeVisible();
  // The whole address is in one text node, so a reader can select and copy it.
  expect(
    await address.evaluate((el) =>
      [...el.childNodes].some(
        (node) => node.nodeType === 3 && node.textContent?.includes("limit@relay.fidant.se"),
      ),
    ),
  ).toBe(true);
  expect(await address.evaluate((el) => el.closest("a") !== null)).toBe(false);
  await expect(page.locator('main a:has-text("limit@relay")')).toHaveCount(0);
});

test("the old /technical address opens /how", async ({ page }) => {
  await page.goto("/technical");
  await expect(page).toHaveURL(/\/how$/);
  await expect(page.locator("main h1")).toHaveText("What Fidant is");
});

test("a heading's button copies a link to its section", async ({ page, context }) => {
  await page.goto("/how/link");
  await started(page);
  await allowClipboard(context, new URL(page.url()).origin);
  await page.locator("#linkWho h2").hover();
  await page.locator("#linkWho").getByRole("button", { name: "Copy link to this part" }).click();
  const origin = new URL(page.url()).origin;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${origin}/how/link#linkWho`,
  );
  await expect(page.locator("#linkWho [aria-live]")).toHaveText("Link copied");
});

test("the top nav links to How it works between Request and Privacy", async ({ page }) => {
  await page.goto("/how");
  const links = page.locator("header nav").getByRole("link");
  await expect(links).toHaveText(["Send", "Request", "How it works", "Privacy"]);
  await expect(links.nth(0)).toHaveAttribute("href", "/send");
  await expect(links.nth(2)).toHaveAttribute("href", "/how");
  await expect(links.nth(2)).toHaveAttribute("aria-current", "page");
  await expect(
    page.locator("footer").getByRole("link", { name: "Share a secret" }),
  ).toHaveAttribute("href", "/send#secret");
});

test.describe("in Swedish", () => {
  test.use({ locale: "sv-SE" });

  test("the page is in Swedish", async ({ page }) => {
    await page.goto("/how");
    await expect(page.locator("main h1")).toHaveText("Vad Fidant är");
    await expect(page).toHaveTitle("Vad Fidant är – Fidant");
    await page.goto("/how/overview");
    await expect(page.locator("main h1")).toHaveText("Så fungerar det");
    await expect(page.locator("#relay h2")).toHaveText("Ibland går den via vårt relä");
  });

  test("an old address of a step opens it in Swedish", async ({ page }) => {
    await page.goto("/how#relay");
    await expect(page).toHaveURL(/\/sv\/hur\/oversikt#relay$/);
    await expectBelowHeader(page, "#relay h2");
  });

  test("the Swedish page fits a phone screen", async ({ page }) => {
    await expectNoOverflow(page);
  });

  test("the Swedish header fits all four links at 768 px", async ({ page }) => {
    await expectNoOverflow(page, 768);
  });

  test("on a phone or tablet the Swedish docs menu is a bar", async ({ page }) => {
    await expectMenuBar(page, "Dokumentation", "Länken", /\/sv\/hur\/lanken$/);
  });
});

test("opening /how/overview#relay, or its old address, shows the relay step below the header", async ({
  page,
}) => {
  await page.goto("/how/overview#relay");
  await expectBelowHeader(page, "#relay h2");
  await page.goto("/how#relay");
  await expect(page).toHaveURL(/\/how\/overview#relay$/);
  await expectBelowHeader(page, "#relay h2");
});

test("an in-app link to /how/overview#relay shows and focuses the relay step", async ({ page }) => {
  await page.goto("/");
  await started(page);
  await page.evaluate(() => {
    history.pushState(null, "", "/how/overview#relay");
    dispatchEvent(new PopStateEvent("popstate"));
    scrollTo(0, 0);
  });
  await expect(page.locator("#relay h2")).toBeFocused();
  await expectBelowHeader(page, "#relay h2");
});

test("with reduced motion nothing animates", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/how/overview");
  await expect(page.locator("main h1")).toHaveText("How it works");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  for (const id of SECTIONS) {
    const drawing = page.locator(`#${id} > svg`);
    await drawing.scrollIntoViewIfNeeded();
    await expect(drawing).toHaveAttribute("data-seen", "");
  }
  await expectFinalFrames(page);
});

test("printing shows every drawing at its final frame", async ({ page }) => {
  await page.emulateMedia({ media: "print" });
  await page.goto("/how/overview");
  await expect(page.locator("main h1")).toHaveText("How it works");
  await expectFinalFrames(page);
});

test("a drawing below the fold waits, and each one plays once scrolled into view", async ({
  page,
}) => {
  await page.goto("/how/overview");
  const states = (id: string) =>
    page
      .locator(`#${id} > svg`)
      .evaluate((svg) => svg.getAnimations({ subtree: true }).map((a) => a.playState));
  const never = page.locator("#never > svg");
  await expect(never).toBeAttached();
  await expect(never).not.toHaveAttribute("data-seen");
  const before = await states("never");
  expect(before.length).toBeGreaterThan(0);
  expect(before.every((state) => state === "paused")).toBe(true);

  for (const id of SECTIONS) {
    const drawing = page.locator(`#${id} > svg`);
    await drawing.scrollIntoViewIfNeeded();
    await expect(drawing).toHaveAttribute("data-seen", "");
    await expect
      .poll(async () => {
        const after = await states(id);
        return after.length > 0 && after.every((s) => s === "running" || s === "finished");
      })
      .toBe(true);
  }
});

test("every drawing on the Get started pages plays once scrolled into view", async ({ page }) => {
  for (const [path, count] of [
    ["/how", 4],
    ["/how/send", 4],
    ["/how/request", 6],
  ] as const) {
    await page.goto(path);
    const drawings = page.locator("main section > svg");
    await expect(drawings).toHaveCount(count);
    for (const drawing of await drawings.all()) {
      await drawing.scrollIntoViewIfNeeded();
      await expect(drawing).toHaveAttribute("data-seen", "");
    }
  }
});

/**
 * Below 1024 px the docs menu folds into a bar under the header, so a page's heading is in the
 * first screen. The bar opens from the keyboard, fits 320 px, and closes once a page is chosen.
 */
async function expectMenuBar(page: Page, label: string, linkName: string, linkPath: RegExp) {
  for (const [width, height] of [
    [375, 667],
    [768, 1024],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/how/keys");
    const box = await page.locator("main h1").boundingBox();
    expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
  }

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/how/keys");
  const bar = page.locator("details[data-docs-bar]");
  const summary = bar.locator("summary");
  await expect(summary).toContainText(label);
  const fits = await summary.evaluate((element) => element.getBoundingClientRect().right);
  expect(fits).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const menu = page.getByRole("navigation", { name: label });
  await expect(menu).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await menu.getByRole("link", { name: linkName, exact: true }).click();
  await expect(page).toHaveURL(linkPath);
  await expect(bar).not.toHaveAttribute("open");
  await expect(menu).toBeHidden();
}

test("on a phone or tablet the docs menu is a bar, so the text comes first", async ({ page }) => {
  await expectMenuBar(page, "Documentation", "Link", /\/how\/link$/);
});

test("the page fits a phone screen", async ({ page }) => {
  await expectNoOverflow(page);
});

test("only the How it works page looks up its fragment as an anchor", async ({ page }) => {
  const fragment = "A".repeat(43);
  await page.addInitScript(() => {
    const calls: string[] = [];
    Object.assign(window, { idLookups: calls });
    const original = document.getElementById.bind(document);
    document.getElementById = (id: string) => {
      calls.push(id);
      return original(id);
    };
  });
  const lookups = () =>
    page.evaluate(() => (window as unknown as { idLookups: string[] }).idLookups);

  for (const [path, title] of [
    [`/r/unknown#${fragment}`, "Receive – Fidant"],
    [`/#${fragment}`, "Fidant: private file transfer"],
  ] as const) {
    await page.goto(path);
    await started(page);
    await expect(page).toHaveTitle(title);
    expect(await lookups()).not.toContain(fragment);
  }
  await page.goto("/how/overview#relay");
  await expect(page).toHaveTitle("How it works – Fidant");
  await expect.poll(lookups).toContain("relay");
});
