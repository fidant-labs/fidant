import type { Page } from "@playwright/test";
import {
  canaryFile,
  choose,
  chooseFile,
  continueToLinks,
  expect,
  makeName,
  recipientRow,
  test,
} from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";

const nav = (page: Page) => page.locator("header nav");

const footer = (page: Page) => page.locator("footer");

// Why the File/Secret toggle is off while a send is held, on its way or delivered and not cleared.
const reason =
  "You can only send one thing at a time. To change what you send, remove everyone, or once every link has delivered, choose Send a new file or secret.";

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
  for (const path of ["/send/secret", "/r/x#k"]) {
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

  // One send at a time: the toggle is off but still reachable, says why, and the secret mode's link
  // leads back to the file.
  const announced = page.getByRole("status").filter({ hasText: reason });
  const toggle = page.getByRole("navigation", { name: "What to send" });
  const secretMode = toggle.getByRole("button", { name: "Secret" });
  await expect(secretMode).toBeDisabled();
  await expect(secretMode).toHaveAccessibleDescription(reason);
  await expect(toggle.getByRole("button", { name: "File" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // The note is only the buttons' description until a locked mode is tapped, so the lock moves nothing.
  const note = page.locator("#mode-locked");
  const noteHeight = async () => (await note.boundingBox())?.height ?? 0;
  expect(await noteHeight()).toBeLessThanOrEqual(1);
  await secretMode.focus();
  await expect(secretMode).toBeFocused();
  await secretMode.click({ force: true });
  await expect(page).toHaveURL(/\/send$/);
  await expect.poll(noteHeight).toBeGreaterThan(1);
  await expect(note).toHaveText(reason);
  // Nothing led elsewhere yet, so nothing is announced.
  await expect(announced).toHaveCount(0);
  // The link leads to the page already shown, so it adds no history entry, and says why.
  const entries = await page.evaluate(() => history.length);
  await page.locator("footer").getByRole("link", { name: "Share a secret" }).click();
  await expect(page).toHaveURL(/\/send$/);
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await expect(announced).toHaveCount(1);
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Your secret")).toBeHidden();

  // The lock ends with the last recipient. The next send's lock announces nothing until it redirects.
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(toggle.getByRole("link", { name: "Secret" })).toBeVisible();
  await expect(announced).toHaveCount(0);
  await page.getByLabel("Who is it for?").fill(name);
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  await expect(recipientRow(page, name)).toBeVisible();
  // Locked again, so a leftover announcement would be in the page by now.
  await expect(secretMode).toBeDisabled();
  await expect(announced).toHaveCount(0);
  expect(await noteHeight()).toBeLessThanOrEqual(1);

  // From another page the same link pushes exactly one entry to the locked page, says why, and Back
  // returns.
  await nav(page).getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  const fromPrivacy = await page.evaluate(() => history.length);
  await footer(page).getByRole("link", { name: "Share a secret" }).click();
  await expect(page).toHaveURL(/\/send\/file$/);
  expect(await page.evaluate(() => history.length)).toBe(fromPrivacy + 1);
  await expect(announced).toHaveCount(1);
  await expect(page.getByText(file.name, { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/privacy$/);
});

test("the footer links both ways to send, and a secret on its way keeps its page", async ({
  page,
  leaks,
  canary,
}) => {
  await page.goto("/");
  await expect(footer(page).getByRole("link", { name: "Send a file" })).toHaveAttribute(
    "href",
    "/send/file",
  );
  await expect(footer(page).getByRole("link", { name: "Share a secret" })).toHaveAttribute(
    "href",
    "/send/secret",
  );

  const name = makeName(leaks, canary, "Anna");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  // Through the file mode, so Back has the other mode's entry to land on once the secret is open.
  await page.goto("/send/file");
  await page
    .getByRole("navigation", { name: "What to send" })
    .filter({ visible: true })
    .getByRole("link", { name: "Secret" })
    .click();
  await expect(page).toHaveURL(/\/send\/secret$/);
  await page.getByLabel("Your secret").fill(text);
  await continueToLinks(page);
  await page.locator("#secret-recipient-name").fill(name);
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = await page.getByLabel(`Link for ${name}`, { exact: true }).textContent();
  leaks.watchKey("link secret", new URL(link ?? "").hash.slice(1));

  await expect(
    page.getByRole("navigation", { name: "What to send" }).getByRole("button", { name: "File" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("navigation", { name: "What to send" }).getByRole("button", { name: "File" }),
  ).toHaveAccessibleDescription(reason);
  const announced = page.getByRole("status").filter({ hasText: reason });
  await expect(announced).toHaveCount(0);
  // Back to the file mode's entry leads to the secret too, and says why.
  await page.goBack();
  await expect(page).toHaveURL(/\/send\/secret$/);
  await expect(announced).toHaveCount(1);
  const entries = await page.evaluate(() => history.length);
  await footer(page).getByRole("link", { name: "Send a file" }).click();
  await expect(page).toHaveURL(/\/send\/secret$/);
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await expect(announced).toHaveCount(1);
  await expect(recipientRow(page, name)).toBeVisible();

  // The landing page's button and the menu's Send, which lead to /send unlocked, lead to the secret.
  await page.locator("header").getByRole("link", { name: "Fidant", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
  await expect(page).toHaveURL(/\/send\/secret$/);
  await expect(recipientRow(page, name)).toBeVisible();
  await nav(page).getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await nav(page).getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send\/secret$/);
  await expect(recipientRow(page, name)).toBeVisible();

  // The same in Swedish, with the secret still open: from another page the file link pushes one
  // entry to the locked page, and Back returns.
  await choose(page, "Language", "Svenska");
  await nav(page).getByRole("link", { name: "Integritet" }).click();
  await expect(page).toHaveURL(/\/sv\/integritet$/);
  const fromIntegritet = await page.evaluate(() => history.length);
  await footer(page).getByRole("link", { name: "Skicka en fil" }).click();
  await expect(page).toHaveURL(/\/sv\/skicka\/hemlighet$/);
  expect(await page.evaluate(() => history.length)).toBe(fromIntegritet + 1);
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/sv\/integritet$/);

  await page.goto("/sv");
  await expect(footer(page).getByRole("link", { name: "Skicka en fil" })).toHaveAttribute(
    "href",
    "/sv/skicka/fil",
  );
  await expect(footer(page).getByRole("link", { name: "Dela en hemlighet" })).toHaveAttribute(
    "href",
    "/sv/skicka/hemlighet",
  );
});

test("the menu's Send and the landing page's button open /send", async ({ page }) => {
  await page.goto("/privacy");
  await nav(page).getByRole("link", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(page.getByLabel("Choose a file")).toBeAttached();

  await page.goto("/");
  // Prerendered pages already carry their title, so only a page that didn't reload tests the update.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await page.getByRole("main").getByRole("link", { name: "Send a file", exact: true }).click();
  await expect(page).toHaveURL(/\/send$/);
  await expect(page.getByLabel("Choose a file")).toBeAttached();
  // The tab title follows in-app navigation and a language switch.
  await expect(page).toHaveTitle("Send a file – Fidant");
  await choose(page, "Language", "Svenska");
  await expect(page).toHaveTitle("Skicka en fil – Fidant");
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
  // The send page grows once the server's hello says whether it sends mail. Scroll only after
  // that has rendered, or scroll anchoring moves the page as it grows and the checks below fail.
  const hello = page
    .waitForEvent("websocket")
    .then((socket) =>
      socket.waitForEvent("framereceived", (frame) => String(frame.payload).includes('"hello"')),
    );
  await page.goto("/send");
  await hello;
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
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

test("focus moved into the page while the traces panel slides out stays there", async ({
  page,
}) => {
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

test("ArrowDown before a pointer open's toggle event still enters the menu", async ({ page }) => {
  await page.goto("/privacy");
  const button = footer(page).getByRole("button", { name: "Theme" });
  // One task, so the popover's toggle event runs after the key.
  await button.evaluate((node: HTMLElement) => {
    node.click();
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  // Set by the toggle event, so the focus is checked after it ran.
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("menuitemradio", { name: "System" })).toBeFocused();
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
