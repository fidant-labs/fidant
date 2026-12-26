import type { Locator, Page } from "@playwright/test";
import {
  canaryFile,
  choose,
  chooseFile,
  continueToLinks,
  expect,
  expectStepAtTop,
  makeName,
  openSendPage,
  recipientRow,
  started,
  test,
} from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";

const nav = (page: Page) => page.locator("header nav");

const footer = (page: Page) => page.locator("footer");

for (const path of ["/privacy", "/privacy/"]) {
  test(`${path} shows the Privacy page`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("main h1")).toHaveText("Privacy");
    await expect(nav(page).getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
}

test("without a secure connection, transfer pages say so and Privacy still opens", async ({
  page,
}) => {
  // The stack always serves HTTPS, so pretend the context is insecure.
  await page.addInitScript(() =>
    Object.defineProperty(window, "isSecureContext", { value: false }),
  );
  const icon = page.locator('link[rel="icon"][type="image/svg+xml"]');
  await page.goto("/send");
  await expect(page.locator("main h1")).toHaveText("This page needs a secure connection");
  // The tab names the screen it shows (WCAG 2.4.2) and its icon is the red stop sign.
  await expect(page).toHaveTitle("Secure connection needed – Fidant");
  await expect(icon).toHaveAttribute("href", /%23dc2626/);
  for (const path of ["/send#secret", "/r/x#k"]) {
    await page.goto(path);
    await expect(page).toHaveTitle("Secure connection needed – Fidant");
  }
  await page.goto("/sv/skicka");
  await expect(page).toHaveTitle("Säker anslutning krävs – Fidant");
  await page.goto("/privacy");
  await expect(page.locator("main h1")).toHaveText("Privacy");
  await expect(page).toHaveTitle("Privacy – Fidant");
  await expect(icon).not.toHaveAttribute("href", /%23dc2626/);
});

test("leaving /send for Privacy and going back keeps the file and recipient", async ({
  page,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file")));
  const name = makeName(leaks, canary, "Anna");
  await page.goto("/send");
  await chooseFile(page, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(page);
  await page.getByLabel("Who is it for?").fill(name);
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = await page.getByLabel(`Link for ${name}`, { exact: true }).textContent();
  leaks.watchKey("link secret", new URL(link ?? "").hash.slice(1));
  const pages = page.context().pages().length;

  // A reload would drop the transfer, so the in-app navigation must not reload.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await nav(page).getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.locator("main:visible h1")).toHaveText("Privacy");
  expect(page.context().pages()).toHaveLength(pages);

  await page.goBack();
  await expect(page).toHaveURL(/\/send$/);
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await expect(recipientRow(page, name)).toBeVisible();
  await expect(page.getByLabel(`Link for ${name}`, { exact: true })).toHaveText(link ?? "");

  // Once a link exists the file is locked: Add file and Add secret are off, and the footer's
  // secret link opens this same page with the file and its link, and no secret box.
  await expect(page.getByRole("button", { name: "Add secret" })).toBeDisabled();
  await expect(page.getByLabel("Add file")).toBeDisabled();
  await footer(page).getByRole("link", { name: "Share a secret" }).click();
  await expect(page).toHaveURL(/\/send#secret$/);
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await expect(recipientRow(page, name)).toBeVisible();
  await expect(page.getByLabel("Your secret")).toHaveCount(0);
});

/** Opens step 2 of the send page with a file, and leaves for Privacy by the menu. */
async function leaveAtStep2(page: Page): Promise<Locator> {
  await page.goto("/send");
  await chooseFile(page, {
    name: "a.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(8),
  });
  await continueToLinks(page);
  await follow(page, "Privacy");
  await expect(page.locator("main:visible h1")).toHaveText("Privacy");
  return page.getByRole("heading", { name: "Add recipients" });
}

/** Follows a menu link by the mouse, since link.click() may scroll first. */
async function follow(page: Page, name: string): Promise<void> {
  const box = await nav(page).getByRole("link", { name, exact: true }).boundingBox();
  if (!box) {
    throw new Error(`the ${name} link has no box`);
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

const scrolled = (page: Page) => page.evaluate(() => Math.round(scrollY));

test("the menu's Send leads to the open step, and Back to where the page was", async ({ page }) => {
  const step2 = await leaveAtStep2(page);
  await follow(page, "Send");
  await expect(step2).toBeFocused();
  await expectStepAtTop(step2);
  await page.evaluate(() => scrollTo(0, 150));
  await follow(page, "Privacy");
  await expect(page.locator("main:visible h1")).toHaveText("Privacy");
  await page.goBack();
  await expect(step2).toBeFocused();
  expect(await scrolled(page)).toBe(150);

  // With step 2 below the screen, focus goes to the title, so the first Tab keeps the place.
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(step2).not.toBeInViewport();
  await follow(page, "Privacy");
  await expect(page.locator("main:visible h1")).toHaveText("Privacy");
  await page.goBack();
  await expect(page.locator("main:visible h1")).toBeFocused();
  await expect(page.locator("main:visible h1")).not.toHaveText("Privacy");
  expect(await scrolled(page)).toBe(0);
});

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  /** Stops the page's clock, so a glide moves only with `runFor`. */
  const pauseClock = async (page: Page) => {
    await page.clock.install();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  };
  /** Runs the page's clock frame by frame until `done` passes. */
  const runUntil = (page: Page, done: () => Promise<void>) =>
    expect(async () => {
      await page.clock.runFor(16);
      await done();
    }).toPass({ intervals: [1] });

  test("Back during a glide to a step stops it", async ({ page }) => {
    const step2 = await leaveAtStep2(page);
    await page.evaluate(() => scrollTo(0, 1000));
    await pauseClock(page);
    await follow(page, "Send");
    await runUntil(page, async () => {
      expect(await step2.isVisible()).toBe(true);
      expect(await scrolled(page)).toBeGreaterThan(50);
    });
    await page.goBack();
    await expect(page.locator("main:visible h1")).toHaveText("Privacy");
    // At least: Firefox restores it further down, by as much as Privacy is taller than the send page.
    await expect.poll(() => scrolled(page)).toBeGreaterThanOrEqual(1000);
    const restored = await scrolled(page);
    await page.clock.runFor(1_000);
    expect(await scrolled(page)).toBe(restored);
  });

  test("a link followed during a glide to a step stops it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await openSendPage(page);
    await chooseFile(page, {
      name: "a.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(8),
    });
    const next = page.getByRole("button", { name: "Continue" });
    await next.scrollIntoViewIfNeeded();
    const start = await scrolled(page);
    expect(start).toBeGreaterThan(100);
    await pauseClock(page);
    // A double click starts two glides.
    await next.evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
    await runUntil(page, async () => {
      expect(await scrolled(page)).toBeGreaterThan(start + 20);
    });
    await follow(page, "Privacy");
    await runUntil(page, async () => {
      expect(await page.locator("main:visible h1").textContent()).toBe("Privacy");
    });
    // The new page opens at its top and never leaves it.
    for (let ms = 0; ms < 500; ms += 16) {
      await page.clock.runFor(16);
      expect(await scrolled(page)).toBe(0);
    }
  });
});

test("the footer links both ways to send, and every send address keeps a secret on its way", async ({
  page,
  leaks,
  canary,
}) => {
  await page.goto("/");
  await expect(footer(page).getByRole("link", { name: "Send a file" })).toHaveAttribute(
    "href",
    "/send",
  );
  await expect(footer(page).getByRole("link", { name: "Share a secret" })).toHaveAttribute(
    "href",
    "/send#secret",
  );

  const name = makeName(leaks, canary, "Anna");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  // The secret link, followed within the app, opens the one send page with the secret box.
  await page.goto("/send");
  await footer(page).getByRole("link", { name: "Share a secret" }).click();
  await expect(page).toHaveURL(/\/send#secret$/);
  await expect(page.getByLabel("Your secret")).toBeFocused();
  await page.getByLabel("Your secret").fill(text);
  await continueToLinks(page);
  await page.locator("#recipient-name").fill(name);
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = await page.getByLabel(`Link for ${name}`, { exact: true }).textContent();
  leaks.watchKey("link secret", new URL(link ?? "").hash.slice(1));
  await expect(page.getByLabel("Add file")).toBeDisabled();

  // Every way to the send page leads to the same page, which keeps the secret and its link.
  await nav(page).getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await footer(page).getByRole("link", { name: "Send a file" }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(recipientRow(page, name)).toBeVisible();
  await expect(page.getByLabel("Your secret")).toHaveValue(text);
  await nav(page).getByRole("link", { name: "Privacy" }).click();
  await nav(page).getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(recipientRow(page, name)).toBeVisible();

  await page.goto("/sv");
  await expect(footer(page).getByRole("link", { name: "Skicka en fil" })).toHaveAttribute(
    "href",
    "/sv/skicka",
  );
  await expect(footer(page).getByRole("link", { name: "Dela en hemlighet" })).toHaveAttribute(
    "href",
    "/sv/skicka#secret",
  );
});

test("the menu's Send and the landing page's button open /send", async ({ page }) => {
  await page.goto("/privacy");
  await nav(page).getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(page.getByLabel("Add file")).toBeAttached();

  await page.goto("/");
  await started(page);
  // Prerendered pages already carry their title, so only a page that didn't reload tests the update.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(page.getByLabel("Add file")).toBeAttached();
  // The tab title follows in-app navigation and a language switch.
  await expect(page).toHaveTitle("Send something securely – Fidant");
  await choose(page, "Language", "Svenska");
  await expect(page).toHaveTitle("Skicka säkert – Fidant");
  expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
});

test("the language menu switches language and the choice survives a reload", async ({ page }) => {
  await page.goto("/privacy");
  await choose(page, "Language", "Svenska");
  await expect(page.locator("main h1")).toHaveText("Integritet");
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  await expect(page).toHaveURL(/\/sv\/integritet$/);
  await page.reload();
  await expect(page.locator("main h1")).toHaveText("Integritet");

  await choose(page, "Språk", "English");
  await expect(page.locator("main h1")).toHaveText("Privacy");
  await expect(page).toHaveURL(/\/privacy$/);
  await page.reload();
  await expect(page.locator("main h1")).toHaveText("Privacy");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("the theme menu sets System, Light and Dark, and the choice survives a reload", async ({
  page,
}) => {
  const html = page.locator("html");
  await page.goto("/privacy");
  await expect(html).not.toHaveAttribute("data-theme");
  for (const [option, value] of [
    ["Light", "light"],
    ["Dark", "dark"],
    ["System", undefined],
  ] as const) {
    await choose(page, "Theme", option);
    for (const step of ["chosen", "reloaded"]) {
      if (value) {
        await expect(html).toHaveAttribute("data-theme", value);
      } else {
        await expect(html).not.toHaveAttribute("data-theme");
      }
      await footer(page).getByRole("button", { name: "Theme" }).click();
      await expect(page.getByRole("menuitemradio", { name: option })).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toBeHidden();
      if (step === "chosen") {
        await page.reload();
      }
    }
  }
});

for (const [locale, lang, headings] of [
  ["en-GB", "en", { security: "Security", about: "About Fidant", terms: "Terms of use" }],
  ["sv-SE", "sv", { security: "Säkerhet", about: "Om Fidant", terms: "Användarvillkor" }],
] as const) {
  test.describe(`in ${locale}`, () => {
    test.use({ locale, viewport: { width: 360, height: 800 } });

    test("the info pages open in the browser's language and fit a phone screen", async ({
      page,
    }) => {
      for (const [path, heading] of Object.entries(headings)) {
        await page.goto(`/${path}`);
        await expect(page.locator("main h1")).toHaveText(heading);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        const width = await page.evaluate(async () => {
          await document.fonts.ready;
          return document.documentElement.scrollWidth;
        });
        expect(width, path).toBeLessThanOrEqual(360);
      }
    });
  });
}

for (const [locale, names] of [
  ["en-GB", ["Send", "Request", "How it works", "Privacy"]],
  ["sv-SE", ["Skicka", "Be om", "Så fungerar det", "Integritet"]],
] as const) {
  test.describe(`in ${locale}`, () => {
    test.use({ locale });

    test("the menu fits a 320 px phone with large enough links, and shows Privacy where it fits", async ({
      page,
    }) => {
      const [send, request, how, privacy] = names;
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      for (const name of [send, request, how]) {
        const link = nav(page).getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        // A finger-sized target: Apple and Google ask for 44 to 48 px.
        expect((await link.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
      }
      // Privacy is in the footer on a phone this narrow.
      await expect(nav(page).getByRole("link", { name: privacy })).toBeHidden();
      await expect(footer(page).getByRole("link", { name: privacy })).toBeVisible();
      const fits = async () =>
        (await nav(page)
          .locator("ul")
          .evaluate((list) => list.getBoundingClientRect().right)) <=
          (page.viewportSize()?.width ?? 0) &&
        (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      expect(await fits()).toBe(true);
      // A phone turned sideways has room for all four.
      await page.setViewportSize({ width: 568, height: 320 });
      await expect(nav(page).getByRole("link", { name: privacy })).toBeVisible();
      expect(await fits()).toBe(true);
    });
  });
}

test("going back from /send with the traces drawer open leaves the next page usable", async ({
  page,
}) => {
  // A phone, where the button opens the traces as a modal drawer.
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/privacy");
  await nav(page).getByRole("link", { name: "Send" }).click();
  await page.getByRole("button", { name: "Traces" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // A modal dialog left open in the hidden page would make this page inert.
  await nav(page).getByRole("link", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/send$/);
});

test("scrolling over the traces drawer leaves the page behind it where it was", async ({
  page,
}) => {
  // Wide enough for the side drawer, short enough that both the page and the drawer scroll.
  await page.setViewportSize({ width: 1000, height: 400 });
  await openSendPage(page);
  const button = page.getByRole("button", { name: "Traces" });
  // The button is on the bar fixed to the screen's bottom, so scroll the page itself.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await button.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  // Up past the drawer's top, then over the dimmed page: without the lock, both scroll the page.
  await drawer.hover();
  await page.mouse.wheel(0, -2000);
  await page.mouse.move(100, 200);
  await page.mouse.wheel(0, -2000);
  // A wheel scroll lands a frame or so after the event: wait two before checking the page didn't move.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  // A text selection that ends on the dimmed page keeps the drawer open; a click there closes it.
  const box = await drawer.getByRole("heading", { name: "Traces" }).boundingBox();
  if (!box) {
    throw new Error("the drawer's heading has no box");
  }
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(100, 200);
  await page.mouse.up();
  await expect(drawer).toBeVisible();
  await page.mouse.click(100, 200);
  await expect(drawer).toBeHidden();
  await button.click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(drawer).toBeHidden();
  // Closing gives the focus back to the button that opened the drawer.
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

// The CSP blocks an inline <style>, so the traces sheet and the footer's menus must add none (0059).
test("the traces sheet and the theme menu open without a CSP violation", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { cspViolations: string[] }).cspViolations = seen;
    document.addEventListener("securitypolicyviolation", (event) =>
      seen.push(`${event.effectiveDirective} ${event.blockedURI}`),
    );
  });
  const logged: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /content.security.policy/i.test(message.text())) {
      logged.push(message.text());
    }
  });
  const violations = () =>
    page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations);
  await page.goto("/send");
  const button = page.getByRole("button", { name: "Traces" });
  const sheet = page.getByRole("dialog", { name: "Traces" });
  // A phone, where it is a drawer over the page, and the default 1280 px, where it is a panel.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await button.click();
    await expect(sheet).toBeVisible();
    // Checked while open, as a modal sheet's overlay would also block the clicks that follow.
    expect(await violations(), `${width} px, open`).toEqual([]);
    expect(logged, `${width} px, open`).toEqual([]);
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);
  }
  // The footer's theme menu, a popover.
  await page.locator("footer").getByRole("button", { name: "Theme" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  expect(await violations(), "theme menu, open").toEqual([]);
  expect(logged, "theme menu, open").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  expect(await violations()).toEqual([]);
  expect(logged).toEqual([]);
  // The check sees a violation: an inline <style> like the one a modal dialog adds is reported.
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "html { color: red }";
    document.head.append(style);
  });
  await expect.poll(violations).toEqual([expect.stringMatching(/^style-src/)]);
  await expect.poll(() => logged.length).toBe(1);
});

// The panel's space beside the page goes with it, so a panel that left later would move the page under a click (FID-567).
test("with reduced motion, the traces leave with the click that closes them", async ({ page }) => {
  await page.goto("/send");
  const sheet = page.getByRole("dialog", { name: "Traces" });
  // A phone, where it is a drawer over the page, and the default 1280 px, where it is a panel.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await page.getByRole("button", { name: "Traces" }).click();
    await expect(sheet).toBeVisible();
    const left = await sheet.getByRole("button", { name: "Close" }).evaluate(async (close) => {
      const panel = close.closest("[role=dialog]");
      const sliding = panel?.getAnimations().length;
      (close as HTMLButtonElement).click();
      // A task later the click's render is done, long before a slide would be.
      await new Promise((done) => setTimeout(done));
      return { sliding, gone: !panel?.isConnected };
    });
    expect(left, `${width} px`).toEqual({ sliding: 0, gone: true });
  }
});

test("focus moved into the page while the traces panel slides out stays there", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // The default 1280 px, where the traces are a panel beside the page.
  await page.goto("/send");
  const button = page.getByRole("button", { name: "Traces" });
  const panel = page.getByRole("dialog", { name: "Traces" });
  const name = page.getByLabel("Your name");
  await button.click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  // While the panel slides out.
  await name.focus();
  await expect(panel).toHaveCount(0);
  await expect(name).toBeFocused();
  // Focus left on Close still goes back to the button.
  await button.click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("the footer menus work from the keyboard, and a pointer open leaves the focus on the button", async ({
  page,
}) => {
  await page.goto("/privacy");
  await started(page);
  const html = page.locator("html");
  const button = footer(page).getByRole("button", { name: "Theme" });
  const menu = page.getByRole("menu");
  const item = (name: string) => page.getByRole("menuitemradio", { name });
  await button.focus();
  // Enter opens the menu on the checked choice; the arrows wrap, and Home and End jump.
  await page.keyboard.press("Enter");
  await expect(item("System")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Light")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("Dark")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("System")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item("Dark")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(item("System")).toBeFocused();
  // Enter on a choice takes it, closes the menu and gives the focus back to the button.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(button).toBeFocused();
  await expect(footer(page).locator("button:focus-visible")).toHaveAccessibleName(/^Theme/);
  // ArrowDown on the button opens the menu and enters it; Escape closes it onto the button.
  await page.keyboard.press("ArrowDown");
  await expect(item("Light")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  // Space opens it too, and Tab leaves it closed.
  await page.keyboard.press("Space");
  await expect(item("Light")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  // A pointer open leaves the focus on the button, from where ArrowDown enters the menu.
  await button.click();
  await expect(menu).toBeVisible();
  await expect(button).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Light")).toBeFocused();
  // Escape, or Tab, from a menu a pointer opened takes the focus to the button before the menu closes.
  await page.evaluate(() => {
    (window as unknown as { closing: Promise<string> }).closing = new Promise((resolve) =>
      document.addEventListener(
        "beforetoggle",
        (event) =>
          event.newState === "closed" &&
          resolve(document.activeElement?.getAttribute("aria-haspopup") ?? ""),
        { once: true, capture: true },
      ),
    );
  });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  expect(
    await page.evaluate(() => (window as unknown as { closing: Promise<string> }).closing),
  ).toBe("menu");
  await expect(button).toBeFocused();
  await button.click();
  await page.keyboard.press("ArrowDown");
  await expect(item("Light")).toBeFocused();
  const closing = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener(
          "beforetoggle",
          (event) =>
            event.newState === "closed" &&
            resolve(document.activeElement?.getAttribute("aria-haspopup") ?? ""),
          { once: true, capture: true },
        );
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
        );
      }),
  );
  expect(closing).toBe("menu");
  await expect(menu).toBeHidden();
  await button.click();
  await expect(menu).toBeVisible();
  // A second click on the button closes the menu.
  await button.click();
  await expect(menu).toBeHidden();
  await choose(page, "Theme", "System");
  await expect(html).not.toHaveAttribute("data-theme");
});

test("the footer menus enter from the keyboard around a late toggle event", async ({ page }) => {
  await page.goto("/privacy");
  await started(page);
  const button = footer(page).getByRole("button", { name: "Theme" });
  const checked = page.getByRole("menuitemradio", { name: "System" });
  // One task, so a pointer open's toggle event runs after the key.
  await button.evaluate((node: HTMLElement) => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  // Set by the toggle event, so the focus is checked after it ran.
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(checked).toBeFocused();
  // The menu closes as Space goes down, so its toggle event runs before Space comes up and clicks.
  await button.focus();
  await button.evaluate((node) =>
    document.addEventListener(
      "keydown",
      () => (node.nextElementSibling as HTMLElement).hidePopover(),
      { once: true, capture: true },
    ),
  );
  await page.keyboard.down("Space");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.up("Space");
  await expect(checked).toBeFocused();
});

// Holds the page's script until the returned function runs.
async function holdScript(page: Page) {
  const { promise: held, resolve: run } = Promise.withResolvers<void>();
  await page.route("**/assets/index-*.js", async (route) => {
    await held;
    await route.continue();
  });
  return run;
}

test("a footer menu opened before the page's script runs takes the focus once it does", async ({
  page,
}) => {
  const run = await holdScript(page);
  // The sent page holds the footer, whose buttons open their menus without any script.
  await page.goto("/privacy", { waitUntil: "commit" });
  const button = footer(page).getByRole("button", { name: "Theme" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(button).toBeFocused();
  run();
  await expect(page.getByRole("menuitemradio", { name: "System" })).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "true");
});

test("a footer menu the focus left before the page's script runs closes once it does, and the focus stays", async ({
  page,
}) => {
  const run = await holdScript(page);
  await page.goto("/privacy", { waitUntil: "commit" });
  await footer(page).getByRole("button", { name: "Language" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  // As Tab does, except in WebKit, whose Tab skips buttons.
  const theme = footer(page).getByRole("button", { name: "Theme" });
  await theme.focus();
  await expect(page.getByRole("menu")).toBeVisible();
  run();
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(theme).toBeFocused();
});

test("Tab wraps inside the traces drawer, and moves on out of the panel beside the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/send");
  const button = page.getByRole("button", { name: "Traces" });
  const sheet = page.getByRole("dialog", { name: "Traces" });
  const close = sheet.getByRole("button", { name: "Close" });
  // The drawer covers the page and takes the focus.
  await button.click();
  await expect(close).toBeFocused();
  await sheet.evaluate((node) => {
    const extra = document.createElement("button");
    extra.type = "button";
    extra.textContent = "Extra";
    node.append(extra);
  });
  const last = sheet.getByRole("button", { name: "Extra" });
  await page.keyboard.press("Shift+Tab");
  await expect(last).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(button).toBeFocused();
  // From lg the panel sits beside the page: it takes no focus, and Tab moves on out of it.
  await page.setViewportSize({ width: 1280, height: 700 });
  await button.click();
  await expect(sheet).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));
  await expect(sheet.locator(":focus")).toHaveCount(0);
  await close.focus();
  await page.keyboard.press("Tab");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator(":focus")).toHaveCount(0);
});
