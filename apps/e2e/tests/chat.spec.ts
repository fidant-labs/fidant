import type { Page } from "@playwright/test";
import {
  type Actor,
  allowClipboard,
  continueToLinks,
  delivered,
  expect,
  type Leaks,
  makeName,
  started,
  test,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { makeFile, showButton } from "../src/transfer.ts";

const WORDS = {
  en: {
    path: "/send",
    addSecret: "Add secret",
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
    path: "/sv/skicka",
    addSecret: "Lägg till hemlighet",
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

/** A send page's fragment (decision 0110): the item, then `.` and the marker without its `#`. */
const sendHash = (mode: Mode, marker: string) => `#${mode}${marker ? `.${marker.slice(1)}` : ""}`;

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
  await started(page);
  await allowClipboard(context, new URL(page.url()).origin);
  return page;
}

/** Expects the address to be `path` with exactly `hash` after it. */
async function expectAddress(page: Page, path: string, hash: string): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path && url.hash === hash);
}

/** Adds a watched text or file of `mode` in step 1, beside whatever item the page held. */
async function addItem(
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
    if ((await page.getByLabel(words.secret).count()) === 0) {
      await page.getByRole("button", { name: words.addSecret }).click();
    }
    await page.getByLabel(words.secret).fill(text);
  } else {
    const file = makeFile(leaks, canary, 1000);
    await page.locator("#file").setInputFiles({
      name: file.name,
      mimeType: file.mime,
      buffer: file.bytes,
    });
    await expect(page.locator("#continue")).toBeFocused();
  }
}

/** Adds the item of `mode` in step 1 and continues to step 2. */
async function fillAndContinue(
  page: Page,
  lang: Lang,
  mode: Mode,
  leaks: Leaks,
  canary: SeededRandom,
): Promise<void> {
  await addItem(page, lang, mode, leaks, canary);
  await page.locator("#continue").click();
  await expect(page.getByRole("textbox", { name: WORDS[lang].who })).toBeFocused();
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
  test(`${lang}: ${shown} on the ${start} page starts on the safety number for either item and passes on the line`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS[lang];
    const hash = marker === "#chat" ? "#chat" : `#chat.${makeTarget(leaks, canary)}`;
    // A Swedish reader who opens the English address is sent on to the Swedish one, marker and all.
    const page = await openSender(
      actor,
      lang,
      `${WORDS[via ?? lang].path}${sendHash(start, hash)}`,
    );
    await expectAddress(page, words.path, sendHash(start, hash));
    await fillAndContinue(page, lang, start, leaks, canary);
    await expect(page.getByRole("radio", { name: words.kinds.check })).toBeChecked();
    // The other item joins it, and the address keeps the marker.
    await addItem(page, lang, other(start), leaks, canary);
    await expectAddress(page, words.path, sendHash(start, hash));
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
    const page = await openSender(actor, lang, `${words.path}${sendHash(mode, hash)}`);
    await expectAddress(page, words.path, sendHash(mode, hash));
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
  await back.goto("/send#secret.chat");
  await started(back);
  await header(back, "How it works").click();
  await shown(back);
  await header(back, "Send").click();
  await expectAddress(back, "/send", "");
  await shown(back);
  await fillAndContinue(back, "en", "file", leaks, canary);
  await expect(back.getByRole("radio", { name: words.kinds.check })).toBeChecked();
});

test("a new send keeps the marker, and starts on the safety number again", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const hash = `#chat.${makeTarget(leaks, canary)}`;
  const sender = await openSender(actor, "en", `/send${sendHash("file", hash)}`);
  await sender.getByRole("button", { name: words.addSecret }).click();
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  await sender.getByLabel(words.secret).fill(text);
  await continueToLinks(sender);
  await expect(sender.getByRole("radio", { name: words.kinds.check })).toBeChecked();
  // Off the safety number, so the new send below has something to reset.
  await sender.getByRole("radio", { name: words.kinds.plain, exact: true }).check();
  const name = makeName(leaks, canary, "Anna");
  const link = await addWithEnter(sender, "en", leaks, name);

  // A link to another send address shows this same page, which keeps the send and the marker.
  await sender.locator("footer").getByRole("link", { name: "Send a file" }).click();
  await expectAddress(sender, "/send", "");
  await expect(row(sender, "en", name)).toBeVisible();

  const { page: recipient } = await actor("recipient");
  await recipient.goto(link);
  await showButton(recipient).click();
  await expect(delivered(sender, name)).toBeAttached();

  await sender.getByRole("button", { name: "Send a new file or secret" }).click();
  await expectAddress(sender, "/send", "");
  await sender.getByRole("button", { name: words.addSecret }).click();
  await sender.getByLabel(words.secret).fill(text);
  await continueToLinks(sender);
  await expect(sender.getByRole("radio", { name: words.kinds.check })).toBeChecked();
});
