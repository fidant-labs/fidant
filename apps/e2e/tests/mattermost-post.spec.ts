import type { BrowserContext, Page } from "@playwright/test";
import { type Actor, allowClipboard, expect, type Leaks, makeName, test } from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { makeFile } from "../src/transfer.ts";

const SITE = "https://mm.example.test";
const WHERE = "~town-square (mm.example.test)";

const WORDS = {
  en: {
    paths: { file: "/send/file", secret: "/send/secret" },
    continue: "Continue",
    secret: "Your secret",
    name: "Your name",
    who: "Who is it for?",
    linkFor: (name: string) => `Link for ${name}`,
    copyFor: (name: string) => `Copy link for ${name}`,
    create: "Create a link for ~town-square",
    unposted: "Not posted yet",
    waiting: "Waiting for someone in ~town-square to open it",
    post: `Post in ${WHERE}`,
    postFor: (name: string) => `Post in ${WHERE}, link for ${name}`,
    opened: `Opened ${WHERE} in a new tab to post the link.`,
    over: "This command takes no more posts. Copy the link instead.",
    closed: "This command takes no more posts, so name each recipient and send them their link.",
  },
  sv: {
    paths: { file: "/sv/skicka/fil", secret: "/sv/skicka/hemlighet" },
    continue: "Fortsätt",
    secret: "Din hemlighet",
    name: "Ditt namn",
    who: "Vem ska få den?",
    linkFor: (name: string) => `Länk till ${name}`,
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    create: "Skapa en länk till ~town-square",
    unposted: "Inte postad än",
    waiting: "Väntar på att någon i ~town-square öppnar den",
    post: `Posta i ${WHERE}`,
    postFor: (name: string) => `Posta i ${WHERE}, länken till ${name}`,
    opened: `Öppnade ${WHERE} i en ny flik för att posta länken.`,
    over: "Kommandot tar inte emot fler inlägg. Kopiera länken i stället.",
    closed:
      "Kommandot tar inte emot fler inlägg, så ge varje mottagare ett namn och skicka dem deras länk.",
  },
} as const;

type Lang = keyof typeof WORDS;
type Mode = "file" | "secret";
type Target = { hash: string; token: string };

/** A `#chat.m1.<payload>` marker as the plugin makes it, made `ageMs` ago, its token watched so the scan proves it stays in the browser. */
function marker(
  leaks: Leaks,
  canary: SeededRandom,
  {
    ageMs = 0,
    site = SITE,
    channel = "town-square",
  }: { ageMs?: number; site?: string; channel?: string } = {},
): Target {
  const what = `${ageMs} ${site} ${channel}`;
  const token = base32Token(canary.fork(`token ${what}`), 26).toUpperCase();
  leaks.watchText(`mattermost token ${what}`, token);
  const fields = [site, token, Math.floor((Date.now() - ageMs) / 1000), channel];
  return { hash: `#chat.m1.${Buffer.from(JSON.stringify(fields)).toString("base64url")}`, token };
}

/** Stubs the plugin's server with an empty page and returns the Referer of each page opened on it, "" for none. */
async function stubPlugin(context: BrowserContext): Promise<string[]> {
  const referers: string[] = [];
  await context.route(`${SITE}/**`, async (route) => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      referers.push((await request.allHeaders()).referer ?? "");
    }
    // A doctype, or Firefox logs a quirks mode warning that quotes the address, fragment included.
    await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" });
  });
  return referers;
}

/** Opens `address` as the sender with the plugin stubbed and, for Swedish, Swedish stored. `clock` fakes the page's clock from load. */
async function openSender(
  actor: (name: string) => Promise<Actor>,
  lang: Lang,
  address: string,
  { clock = false }: { clock?: boolean } = {},
): Promise<{ page: Page; referers: string[] }> {
  const { context, page } = await actor("sender");
  if (clock) {
    await page.clock.install();
  }
  if (lang === "sv") {
    await context.addInitScript(() => localStorage.setItem("lang", "sv"));
  }
  const referers = await stubPlugin(context);
  await page.goto(address);
  await allowClipboard(context, new URL(page.url()).origin);
  return { page, referers };
}

/** Fills step 1 of `mode` with a watched text or file and continues to step 2, which asks for a name unless the page can post. */
async function fillAndContinue(
  page: Page,
  lang: Lang,
  mode: Mode,
  leaks: Leaks,
  canary: SeededRandom,
  posts = true,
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
  if (posts) {
    await expect(page.getByRole("button", { name: words.create })).toBeFocused();
    await expect(page.getByRole("textbox", { name: words.who })).toHaveCount(0);
  } else {
    await expect(page.getByRole("textbox", { name: words.who })).toBeFocused();
  }
}

const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

/** Reads `name`'s link and watches its secret, which no request may carry. */
async function linkOf(page: Page, lang: Lang, leaks: Leaks, name: string): Promise<string> {
  const link =
    (await page.getByLabel(WORDS[lang].linkFor(name), { exact: true }).textContent()) ?? "";
  const secret = new URL(link).hash.slice(1);
  expect(secret, `link secret for ${name}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  leaks.watchKey(`link secret for ${name}`, secret, "K");
  return link;
}

/** Creates the next link for ~town-square, expects its card to be called `label`, and returns the link. */
async function create(page: Page, lang: Lang, leaks: Leaks, label: string): Promise<string> {
  await page.getByRole("button", { name: WORDS[lang].create }).click();
  const link = await linkOf(page, lang, leaks, label);
  await expect(card(page, label).getByText(WORDS[lang].unposted, { exact: true })).toBeVisible();
  return link;
}

/** Adds `name` and returns the link. */
async function add(page: Page, lang: Lang, leaks: Leaks, name: string): Promise<string> {
  const who = page.getByRole("textbox", { name: WORDS[lang].who });
  await who.fill(name);
  await who.press("Enter");
  return linkOf(page, lang, leaks, name);
}

/** Posts `name`'s card, expects the plugin's page for `link` in a new tab with no way back to the sender, and the card to say so. */
async function post(page: Page, lang: Lang, name: string, link: string, token: string) {
  const words = WORDS[lang];
  const button = page.getByRole("button", { name: words.postFor(name), exact: true });
  await expect(button).toHaveText(words.post);
  const opening = page.context().waitForEvent("page");
  // From the keyboard: WebKit on macOS gives a clicked button no focus, so there the note takes none either.
  await button.focus();
  await button.press("Enter");
  const tab = await opening;
  const { pathname, hash } = new URL(link);
  await expect(tab).toHaveURL(
    `${SITE}/plugins/se.fidant/post#${token}.${lang}.${pathname.slice(3)}.${hash.slice(1)}`,
  );
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await tab.close();
  expect(page.isClosed()).toBe(false);
  await expect(card(page, name).getByText(words.opened, { exact: true })).toBeFocused();
  await expect(card(page, name).getByText(words.waiting, { exact: true })).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(name), exact: true })).toBeVisible();
}

for (const lang of ["en", "sv"] as const) {
  for (const mode of ["secret", "file"] as const) {
    test(`${lang}: the ${mode} page makes links for ~town-square, and each card opens the plugin's page with its own link`, async ({
      actor,
      leaks,
      canary,
    }) => {
      const words = WORDS[lang];
      const { hash, token } = marker(leaks, canary);
      const { page, referers } = await openSender(actor, lang, `${words.paths[mode]}${hash}`);
      await fillAndContinue(page, lang, mode, leaks, canary);
      const first = await create(page, lang, leaks, "~town-square");
      const second = await create(page, lang, leaks, "~town-square (2)");
      await post(page, lang, "~town-square", first, token);
      await expect(
        card(page, "~town-square (2)").getByText(words.unposted, { exact: true }),
      ).toBeVisible();
      await post(page, lang, "~town-square (2)", second, token);
      expect(referers).toEqual(["", ""]);
    });
  }
}

test("en: after five posts step 2 asks for a name again, and the sixth card offers copying only", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const { hash, token } = marker(leaks, canary);
  const { page, referers } = await openSender(actor, "en", `${words.paths.secret}${hash}`);
  await fillAndContinue(page, "en", "secret", leaks, canary);
  for (const label of ["~town-square", ...[2, 3, 4, 5].map((n) => `~town-square (${n})`)]) {
    await post(page, "en", label, await create(page, "en", leaks, label), token);
  }
  await expect(page.getByRole("button", { name: words.create })).toHaveCount(0);
  await expect(
    page.locator("p:not(.sr-only)").getByText(words.closed, { exact: true }),
  ).toBeVisible();
  const last = makeName(leaks, canary, "Fia");
  await add(page, "en", leaks, last);
  await expect(card(page, last).getByText(words.over, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: words.postFor(last) })).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(last) })).toBeVisible();
  expect(referers).toEqual(["", "", "", "", ""]);
});

test("en: the page stops offering the post once the target is 30 minutes old", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  // The page's clock starts at the real time and runs on, so the target has 45 s left, less the setup's time.
  const { hash } = marker(leaks, canary, { ageMs: 30 * 60_000 - 45_000 });
  const { page, referers } = await openSender(actor, "en", `${words.paths.file}${hash}`, {
    clock: true,
  });
  await fillAndContinue(page, "en", "file", leaks, canary);
  const label = "~town-square";
  await create(page, "en", leaks, label);
  const button = page.getByRole("button", { name: words.postFor(label), exact: true });
  const over = card(page, label).getByText(words.over, { exact: true });
  await expect(button).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(button).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect(over).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: words.who })).toBeVisible();
  await expect(
    page.locator("p:not(.sr-only)").getByText(words.closed, { exact: true }),
  ).toBeVisible();
  expect(referers).toEqual([]);
});

const NO_POST: ReadonlyArray<{
  what: string;
  hash: (leaks: Leaks, canary: SeededRandom) => string;
}> = [
  {
    what: "a target 30 minutes old",
    hash: (leaks, canary) => marker(leaks, canary, { ageMs: 30 * 60_000 }).hash,
  },
  {
    what: "an http: site",
    hash: (leaks, canary) => marker(leaks, canary, { site: "http://mm.example.test" }).hash,
  },
  {
    what: "a direct message's empty channel",
    hash: (leaks, canary) => marker(leaks, canary, { channel: "" }).hash,
  },
  { what: "a malformed target", hash: (leaks, canary) => `${marker(leaks, canary).hash}.x` },
];

for (const { what, hash } of NO_POST) {
  test(`en: a card offers no post with ${what}, only copying`, async ({ actor, leaks, canary }) => {
    const words = WORDS.en;
    const { page, referers } = await openSender(
      actor,
      "en",
      `${words.paths.secret}${hash(leaks, canary)}`,
    );
    await fillAndContinue(page, "en", "secret", leaks, canary, false);
    const anna = makeName(leaks, canary, "Anna");
    await add(page, "en", leaks, anna);
    await expect(page.getByRole("button", { name: words.copyFor(anna) })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Post in/ })).toHaveCount(0);
    await expect(card(page, anna).getByText(words.over)).toHaveCount(0);
    expect(referers).toEqual([]);
  });
}
