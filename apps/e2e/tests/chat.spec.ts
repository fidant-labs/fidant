import type { Page } from "@playwright/test";
import {
  type Actor,
  allowClipboard,
  continueToLinks,
  delivered,
  expect,
  type Leaks,
  makeName,
  test,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { makeFile } from "../src/transfer.ts";

const WORDS = {
  en: {
    paths: { file: "/send/file", secret: "/send/secret" },
    modes: { label: "What to send", file: "File", secret: "Secret" },
    continue: "Continue",
    secret: "Your secret",
    name: "Your name",
    who: "Who is it for?",
    kinds: { plain: "Link", check: "Safety number" },
    add: { plain: "Add recipient", check: "Add recipient with safety number" },
    recipients: "Recipients",
    linkFor: (name: string) => `Link for ${name}`,
    copyFor: (name: string) => `Copy link for ${name}`,
    shareFor: (name: string) => `Share link for ${name}`,
    line: "Open this link now. It works once, and only while the sender's Fidant page is open.",
  },
  sv: {
    paths: { file: "/sv/skicka/fil", secret: "/sv/skicka/hemlighet" },
    modes: { label: "Vad du vill skicka", file: "Fil", secret: "Hemlighet" },
    continue: "Fortsätt",
    secret: "Din hemlighet",
    name: "Ditt namn",
    who: "Vem ska få den?",
    kinds: { plain: "Länk", check: "Kontrollnummer" },
    add: { plain: "Lägg till mottagare", check: "Lägg till mottagare med kontrollnummer" },
    recipients: "Mottagare",
    linkFor: (name: string) => `Länk till ${name}`,
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    shareFor: (name: string) => `Dela länken till ${name}`,
    line: "Öppna länken nu. Den fungerar en gång, och bara medan avsändarens Fidant-sida är öppen.",
  },
} as const;

type Lang = keyof typeof WORDS;
type Mode = "file" | "secret";
const other = (mode: Mode): Mode => (mode === "file" ? "secret" : "file");

/** A target as long as a real one would be, watched, so the scan proves none of it leaves the browser. */
function makeTarget(leaks: Leaks, canary: SeededRandom): string {
  const target = base32Token(canary.fork("chat target"), 48);
  leaks.watchText("chat target", target);
  return target;
}

/** Opens `address` as the sender, with the clipboard allowed, `navigator.share` recorded and, for Swedish, Swedish stored as the language. */
async function openSender(
  actor: (name: string) => Promise<Actor>,
  lang: Lang,
  address: string,
): Promise<Page> {
  const { context, page } = await actor("sender");
  await context.addInitScript((sv: boolean) => {
    const g = globalThis as { shared?: unknown[] };
    g.shared = [];
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: unknown) => {
        g.shared?.push(JSON.parse(JSON.stringify(data)));
      },
    });
    if (sv) {
      localStorage.setItem("lang", "sv");
    }
  }, lang === "sv");
  await page.goto(address);
  await allowClipboard(context, new URL(page.url()).origin);
  return page;
}

const toggleOf = (page: Page, lang: Lang) =>
  page.getByRole("navigation", { name: WORDS[lang].modes.label }).filter({ visible: true });

/** Expects the address to be `path` with exactly `hash` after it. */
async function expectAddress(page: Page, path: string, hash: string): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path && url.hash === hash);
}

/** Switches to `mode` with the page's toggle and expects its address to end with `hash`. */
async function switchMode(page: Page, lang: Lang, mode: Mode, hash: string): Promise<void> {
  await toggleOf(page, lang).getByRole("link", { name: WORDS[lang].modes[mode] }).click();
  await expectAddress(page, WORDS[lang].paths[mode], hash);
  // The app moves focus to the heading after the page shows; wait for it, so it takes no focus later.
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
}

/** Fills step 1 of `mode`, a watched text or file, and continues to step 2. */
async function fillAndContinue(
  page: Page,
  lang: Lang,
  mode: Mode,
  leaks: Leaks,
  canary: SeededRandom,
): Promise<void> {
  const words = WORDS[lang];
  if (mode === "secret") {
    const text = base32Token(canary.fork(`text ${lang}`), 40);
    leaks.watchContent(`text ${lang}`, text);
    await page.getByLabel(words.secret).fill(text);
  } else {
    const file = makeFile(leaks, canary, 1000);
    await page.locator("#file").setInputFiles({
      name: file.name,
      mimeType: file.mime,
      buffer: file.bytes,
    });
    await expect(page.getByLabel(words.name).filter({ visible: true })).toBeFocused();
  }
  await page.getByRole("button", { name: words.continue }).click();
  await expect(page.getByRole("textbox", { name: words.who })).toBeFocused();
}

/** Adds `name` with Enter, which adds the kind the toggle holds, and returns the link, its secret watched. */
async function addWithEnter(page: Page, lang: Lang, leaks: Leaks, name: string): Promise<string> {
  const who = page.getByRole("textbox", { name: WORDS[lang].who });
  await who.fill(name);
  await who.press("Enter");
  const link =
    (await page.getByLabel(WORDS[lang].linkFor(name), { exact: true }).textContent()) ?? "";
  const secret = new URL(link).hash.slice(1);
  expect(secret, `link secret for ${name}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  leaks.watchKey(`link secret for ${name}`, secret);
  return link;
}

/** Copies and shares `name`'s link from its card, and expects `copied` on the clipboard and `shared` passed to share. */
async function expectPassedOn(
  page: Page,
  lang: Lang,
  name: string,
  copied: string,
  shared: Record<string, string>,
): Promise<void> {
  const words = WORDS[lang];
  // The canary repeats under --repeat-each, so a clipboard left by an earlier run would pass.
  await page.evaluate(() => navigator.clipboard.writeText("not the link"));
  await page.getByRole("button", { name: words.copyFor(name) }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(copied);
  await page.getByRole("button", { name: words.shareFor(name) }).click();
  await expect
    .poll(() => page.evaluate(() => (globalThis as { shared?: unknown[] }).shared))
    .toEqual([shared]);
}

const row = (page: Page, lang: Lang, name: string) =>
  page
    .getByRole("list", { name: WORDS[lang].recipients })
    .getByRole("listitem")
    .filter({ hasText: name });

const OPENED: ReadonlyArray<{ lang: Lang; start: Mode; marker: "#chat" | "target"; via?: "en" }> = [
  { lang: "en", start: "file", marker: "#chat" },
  { lang: "en", start: "secret", marker: "target" },
  { lang: "sv", start: "secret", marker: "target", via: "en" },
  { lang: "sv", start: "file", marker: "#chat" },
];

for (const { lang, start, marker, via } of OPENED) {
  const shown = marker === "#chat" ? "#chat" : "#chat.<target>";
  test(`${lang}: ${shown} on the ${start} page starts both modes on the safety number and passes on the line`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS[lang];
    const hash = marker === "#chat" ? "#chat" : `#chat.${makeTarget(leaks, canary)}`;
    // A Swedish reader who opens the English address is sent on to the Swedish one, marker and all.
    const page = await openSender(actor, lang, `${WORDS[via ?? lang].paths[start]}${hash}`);
    await expectAddress(page, words.paths[start], hash);
    const toggle = toggleOf(page, lang);
    // With no interaction: the modes' links carry the marker from the first paint on.
    for (const mode of ["file", "secret"] as const) {
      await expect(toggle.getByRole("link", { name: words.modes[mode] })).toHaveAttribute(
        "href",
        `${words.paths[mode]}${hash}`,
      );
    }
    const mode = other(start);
    await switchMode(page, lang, mode, hash);
    await switchMode(page, lang, start, hash);
    await fillAndContinue(page, lang, start, leaks, canary);
    await expect(page.getByRole("radio", { name: words.kinds.check })).toBeChecked();
    await switchMode(page, lang, mode, hash);
    await fillAndContinue(page, lang, mode, leaks, canary);
    await expect(page.getByRole("radio", { name: words.kinds.check })).toBeChecked();
    await expect(page.getByRole("button", { name: words.add.check, exact: true })).toBeVisible();

    const name = makeName(leaks, canary, "Anna");
    const link = await addWithEnter(page, lang, leaks, name);
    const card = row(page, lang, name);
    await expect(card.getByText(words.line, { exact: true })).toBeVisible();
    const passed = `${words.line}\n${link}`;
    await expectPassedOn(page, lang, name, passed, { text: passed });
  });
}

const NOT_OPENED: ReadonlyArray<{ lang: Lang; mode: Mode; hash: string }> = [
  { lang: "en", mode: "secret", hash: "" },
  { lang: "en", mode: "file", hash: "#chatty" },
  { lang: "sv", mode: "secret", hash: "#chat." },
];

for (const { lang, mode, hash } of NOT_OPENED) {
  test(`${lang}: the ${mode} page with ${hash || "no fragment"} starts on Link and passes on the bare link`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS[lang];
    const page = await openSender(actor, lang, `${words.paths[mode]}${hash}`);
    await expectAddress(page, words.paths[mode], hash);
    const toggle = toggleOf(page, lang);
    for (const shown of ["file", "secret"] as const) {
      await expect(toggle.getByRole("link", { name: words.modes[shown] })).toHaveAttribute(
        "href",
        words.paths[shown],
      );
    }
    await fillAndContinue(page, lang, mode, leaks, canary);
    await expect(page.getByRole("radio", { name: words.kinds.plain, exact: true })).toBeChecked();
    await expect(page.getByRole("button", { name: words.add.plain, exact: true })).toBeVisible();

    const name = makeName(leaks, canary, "Anna");
    const link = await addWithEnter(page, lang, leaks, name);
    await expect(row(page, lang, name).getByText(words.line)).toHaveCount(0);
    await expectPassedOn(page, lang, name, link, { url: link });
  });
}

test("the marker counts only when a send page loads with it, and holds after the address drops it", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const header = (page: Page, name: string) =>
    page.locator("header nav").getByRole("link", { name, exact: true });
  const shown = async (page: Page) =>
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  const fromHow = await openSender(actor, "en", "/how#chat");
  await header(fromHow, "Send").click();
  await expectAddress(fromHow, "/send", "");
  await shown(fromHow);
  await fillAndContinue(fromHow, "en", "file", leaks, canary);
  await expect(fromHow.getByRole("radio", { name: words.kinds.plain, exact: true })).toBeChecked();

  const { page: back } = await actor("back");
  await back.goto("/send/secret#chat");
  await header(back, "How it works").click();
  await shown(back);
  await header(back, "Send").click();
  await expectAddress(back, "/send", "");
  await shown(back);
  await fillAndContinue(back, "en", "file", leaks, canary);
  await expect(back.getByRole("radio", { name: words.kinds.check })).toBeChecked();
});

test("the lock and a new send keep the marker, and the new send starts on the safety number again", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const hash = `#chat.${makeTarget(leaks, canary)}`;
  const sender = await openSender(actor, "en", `/send/file${hash}`);
  await switchMode(sender, "en", "secret", hash);
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  await sender.getByLabel(words.secret).fill(text);
  await continueToLinks(sender);
  await expect(sender.getByRole("radio", { name: words.kinds.check })).toBeChecked();
  // Off the safety number, so the new send below has something to reset.
  await sender.getByRole("radio", { name: words.kinds.plain, exact: true }).check();
  const name = makeName(leaks, canary, "Anna");
  const link = await addWithEnter(sender, "en", leaks, name);

  // Under the lock, a link to the file page leads back here with no new history entry.
  const entries = await sender.evaluate(() => history.length);
  await sender.locator("footer").getByRole("link", { name: "Send a file" }).click();
  await expectAddress(sender, "/send/secret", hash);
  expect(await sender.evaluate(() => history.length)).toBe(entries);
  // Back to the file page's entry shows the secret page, which takes that entry's address.
  await sender.goBack();
  await expectAddress(sender, "/send/secret", hash);

  const { page: recipient } = await actor("recipient");
  await recipient.goto(link);
  await recipient.getByRole("button", { name: "Show", exact: true }).click();
  await expect(delivered(sender, name)).toBeAttached();

  await sender.getByRole("button", { name: "Send a new file or secret" }).click();
  await expectAddress(sender, "/send/file", hash);
  await switchMode(sender, "en", "secret", hash);
  await sender.getByLabel(words.secret).fill(text);
  await continueToLinks(sender);
  await expect(sender.getByRole("radio", { name: words.kinds.check })).toBeChecked();
});

/** Opens `/send/secret#chat.x`, holds the secret lock with one link, then leaves to /how and, when `bare`, returns through the header's bare "Send". */
async function lockedAndLeft(
  actor: (name: string) => Promise<Actor>,
  leaks: Leaks,
  canary: SeededRandom,
  hash: string,
  bare: boolean,
): Promise<Page> {
  const sender = await openSender(actor, "en", `/send/secret${hash}`);
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  await sender.getByLabel(WORDS.en.secret).fill(text);
  await continueToLinks(sender);
  await addWithEnter(sender, "en", leaks, makeName(leaks, canary, "Anna"));
  const header = (name: string) =>
    sender.locator("header nav").getByRole("link", { name, exact: true });
  await header("How it works").click();
  await expectAddress(sender, "/how", "");
  if (bare) {
    await header("Send").click();
    await expectAddress(sender, "/send/secret", "");
  }
  return sender;
}

test("a link to the mode that isn't open replaces the entry when the address lost the marker", async ({
  actor,
  leaks,
  canary,
}) => {
  const sender = await lockedAndLeft(
    actor,
    leaks,
    canary,
    `#chat.${makeTarget(leaks, canary)}`,
    true,
  );
  const entries = await sender.evaluate(() => history.length);
  await sender.locator("footer").getByRole("link", { name: "Send a file" }).click();
  await expectAddress(sender, "/send/secret", "");
  expect(await sender.evaluate(() => history.length)).toBe(entries);
});

test("a link from another page to the mode that isn't open leads to the open one with the marker", async ({
  actor,
  leaks,
  canary,
}) => {
  const hash = `#chat.${makeTarget(leaks, canary)}`;
  const sender = await lockedAndLeft(actor, leaks, canary, hash, false);
  await sender.locator("footer").getByRole("link", { name: "Send a file" }).click();
  await expectAddress(sender, "/send/secret", hash);
});
