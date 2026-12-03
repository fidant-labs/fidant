import { createHmac, createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { APIRequestContext, Page } from "@playwright/test";
// ponytail: relative import of the server's signer, for targets the command can't make (old, wrong key).
import { postTarget } from "../../server/src/slack.ts";
import { type Actor, allowClipboard, expect, type Leaks, makeName, test } from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { testTargetKey } from "../src/stack/slack.ts";
import { makeFile } from "../src/transfer.ts";

const RESPONSE_URL = "https://hooks.slack.com/commands/T0001/1/x";
const WHERE = "#general (example)";

const WORDS = {
  en: {
    paths: { file: "/send/file", secret: "/send/secret" },
    modes: { label: "What to send", file: "File", secret: "Secret" },
    continue: "Continue",
    secret: "Your secret",
    name: "Your name",
    who: "Who is it for?",
    linkFor: (name: string) => `Link for ${name}`,
    copyFor: (name: string) => `Copy link for ${name}`,
    removeFor: (name: string) => `Remove ${name}`,
    post: `Post in ${WHERE}`,
    postFor: (name: string) => `Post in ${WHERE}, link for ${name}`,
    posted: `Posted in ${WHERE}.`,
    failed: `Couldn't post in ${WHERE}. Copy the link instead.`,
    over: "Slack takes no more posts from this command. Copy the link instead.",
    line: "Open this link now. It works once, and only while the sender's Fidant page is open.",
  },
  sv: {
    paths: { file: "/sv/skicka/fil", secret: "/sv/skicka/hemlighet" },
    modes: { label: "Vad du vill skicka", file: "Fil", secret: "Hemlighet" },
    continue: "Fortsätt",
    secret: "Din hemlighet",
    name: "Ditt namn",
    who: "Vem ska få den?",
    linkFor: (name: string) => `Länk till ${name}`,
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    removeFor: (name: string) => `Ta bort ${name}`,
    post: `Posta i ${WHERE}`,
    postFor: (name: string) => `Posta i ${WHERE}, länken till ${name}`,
    posted: `Postad i ${WHERE}.`,
    failed: `Det gick inte att posta i ${WHERE}. Kopiera länken i stället.`,
    over: "Slack tar inte emot fler inlägg från det här kommandot. Kopiera länken i stället.",
    line: "Öppna länken nu. Den fungerar en gång, och bara medan avsändarens Fidant-sida är öppen.",
  },
} as const;

type Lang = keyof typeof WORDS;
type Mode = "file" | "secret";

const testKey = createPrivateKey({
  key: Buffer.from(testTargetKey, "base64"),
  format: "der",
  type: "pkcs8",
});

/** A `#chat.<target>` marker signed by `key`, made `ageMs` ago, watched so the scan proves it stays in the browser. */
function marker(
  leaks: Leaks,
  {
    ageMs = 0,
    key = testKey,
    url = RESPONSE_URL,
  }: { ageMs?: number; key?: KeyObject; url?: string } = {},
): string {
  const target = postTarget(key, [url, "general", "example"], Date.now() - ageMs);
  leaks.watchText(`chat target ${ageMs} ${url}`, target);
  return `#chat.${target}`;
}

/** Runs a Slack command against the stack, signed as Slack signs it, and returns the path and fragment of its reply's link. */
async function command(
  request: APIRequestContext,
  name: "/fidant" | "/send-file",
): Promise<string> {
  const secret = (
    await readFile(process.env.FIDANT_E2E_SLACK_SIGNING_SECRET_FILE ?? "", "utf8")
  ).trim();
  const body = new URLSearchParams({
    command: name,
    response_url: RESPONSE_URL,
    channel_name: "general",
    team_domain: "example",
    text: "",
  }).toString();
  const timestamp = Math.floor(Date.now() / 1000);
  const res = await request.post("/slack/command", {
    data: body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": String(timestamp),
      "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
    },
  });
  expect(res.status()).toBe(200);
  const address = new URL(/<([^|>]+)\|/.exec((await res.json()).text)?.[1] ?? "");
  return address.pathname + address.hash;
}

type Post = { url: string; method: string; type: string | undefined; body: string };

/** Routes the page's requests to Slack's hooks to a stub that answers `status` with Slack's CORS header, and returns what it got. */
async function stubSlack(page: Page, status: number): Promise<Post[]> {
  const posts: Post[] = [];
  await page.route("https://hooks.slack.com/**", async (route) => {
    const request = route.request();
    posts.push({
      url: request.url(),
      method: request.method(),
      type: (await request.allHeaders())["content-type"],
      body: request.postData() ?? "",
    });
    await route.fulfill({
      status,
      headers: { "access-control-allow-origin": "*", "content-type": "text/plain" },
      body: status === 200 ? "ok" : "expired_url",
    });
  });
  return posts;
}

/** The body the page must post for `link`: exactly the link and its line. */
const postBody = (lang: Lang, link: string) =>
  JSON.stringify({
    response_type: "in_channel",
    replace_original: false,
    unfurl_links: false,
    unfurl_media: false,
    text: `${WORDS[lang].line}\n${link}`,
  });

/**
 * Opens `address` as the sender with Slack stubbed to answer `status`, the clipboard allowed and, for Swedish, Swedish stored.
 * `clock` fakes the page's clock from load, starting at the real time, for a test to move it with `page.clock`.
 */
async function openSender(
  actor: (name: string) => Promise<Actor>,
  lang: Lang,
  address: string,
  { status = 200, clock = false }: { status?: number; clock?: boolean } = {},
): Promise<{ page: Page; posts: Post[] }> {
  const { context, page } = await actor("sender");
  if (clock) {
    await page.clock.install();
  }
  if (lang === "sv") {
    await context.addInitScript(() => localStorage.setItem("lang", "sv"));
  }
  const posts = await stubSlack(page, status);
  await page.goto(address);
  await allowClipboard(context, new URL(page.url()).origin);
  return { page, posts };
}

/** Fills step 1 of `mode` with a watched text or file and continues to step 2. */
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

/** Adds `name` and returns the link, its secret watched and, when `posted`, allowed only in the post to Slack. */
async function add(
  page: Page,
  lang: Lang,
  leaks: Leaks,
  name: string,
  posted: boolean,
): Promise<string> {
  const who = page.getByRole("textbox", { name: WORDS[lang].who });
  await who.fill(name);
  await who.press("Enter");
  const link =
    (await page.getByLabel(WORDS[lang].linkFor(name), { exact: true }).textContent()) ?? "";
  const { pathname, hash } = new URL(link);
  const secret = hash.slice(1);
  expect(secret, `link secret for ${name}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const allowed = { link: pathname.slice(3), frames: [], post: RESPONSE_URL };
  leaks.watchKey(`link secret for ${name}`, secret, "K", posted ? allowed : undefined);
  return link;
}

const card = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

/** Posts `name`'s card and expects it to say so, with copying still offered. */
async function post(page: Page, lang: Lang, name: string): Promise<void> {
  const words = WORDS[lang];
  const button = page.getByRole("button", { name: words.postFor(name), exact: true });
  await expect(button).toHaveText(words.post);
  await expect(card(page, name).locator("p[aria-live]:not([data-status])")).toHaveJSProperty(
    "childNodes.length",
    0,
  );
  await button.click();
  const note = card(page, name).getByText(words.posted, { exact: true });
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("aria-live", "polite");
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(name) })).toBeVisible();
}

for (const { lang, mode, name } of [
  { lang: "en", mode: "secret", name: "/fidant" },
  { lang: "sv", mode: "file", name: "/send-file" },
] as const) {
  test(`${lang}: ${name} opens the ${mode} page, whose card posts its link and line into the channel once`, async ({
    actor,
    leaks,
    canary,
    request,
  }) => {
    const words = WORDS[lang];
    const opened = await command(request, name);
    const hash = new URL(opened, "https://x").hash;
    leaks.watchText("chat target", hash.slice("#chat.".length));
    const { page, posts } = await openSender(actor, lang, opened);
    await expect(page).toHaveURL((url) => url.pathname === words.paths[mode] && url.hash === hash);
    await fillAndContinue(page, lang, mode, leaks, canary);
    const anna = makeName(leaks, canary, "Anna");
    const link = await add(page, lang, leaks, anna, true);
    await post(page, lang, anna);
    expect(posts).toEqual([
      { url: RESPONSE_URL, method: "POST", type: "text/plain", body: postBody(lang, link) },
    ]);
  });
}

test("sv: both modes share the command's five posts, and the cards after them offer copying only", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.sv;
  const { page, posts } = await openSender(actor, "sv", `${words.paths.secret}${marker(leaks)}`);
  const links: string[] = [];
  await fillAndContinue(page, "sv", "secret", leaks, canary.fork("secret"));
  const first = ["Anna", "Bo", "Cia"].map((first) => makeName(leaks, canary, first));
  for (const name of first) {
    links.push(await add(page, "sv", leaks, name, true));
    await post(page, "sv", name);
  }
  // Removing everyone ends the one-send lock, so the other mode opens.
  for (const name of first) {
    await page.getByRole("button", { name: words.removeFor(name) }).click();
  }
  await page
    .getByRole("navigation", { name: words.modes.label })
    .filter({ visible: true })
    .getByRole("link", { name: words.modes.file })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === words.paths.file);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await fillAndContinue(page, "sv", "file", leaks, canary.fork("file"));
  const next = ["Dan", "Eva", "Fia"].map((first) => makeName(leaks, canary, first));
  for (const [i, name] of next.entries()) {
    links.push(await add(page, "sv", leaks, name, i < 2));
    if (i < 2) {
      await post(page, "sv", name);
    }
  }
  const last = next[2] ?? "";
  await expect(card(page, last).getByText(words.over, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: words.postFor(last) })).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(last) })).toBeVisible();
  expect(posts.map((p) => p.body)).toEqual(links.slice(0, 5).map((link) => postBody("sv", link)));
});

test("en: a post Slack refuses says so on the card, and copying the link stays the way on", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const { page, posts } = await openSender(actor, "en", `${words.paths.file}${marker(leaks)}`, {
    status: 404,
  });
  await fillAndContinue(page, "en", "file", leaks, canary);
  const anna = makeName(leaks, canary, "Anna");
  const link = await add(page, "en", leaks, anna, true);
  await page.getByRole("button", { name: words.postFor(anna), exact: true }).click();
  await expect(card(page, anna).getByText(words.failed, { exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: words.postFor(anna) })).toHaveCount(0);
  expect(posts.map((p) => p.body)).toEqual([postBody("en", link)]);
  await page.getByRole("button", { name: words.copyFor(anna) }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`${words.line}\n${link}`);
});

test("en: the page stops offering the post once the target is 30 minutes old", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  // The page's clock starts at the real time and runs on, so the target has 45 s left, less the setup's time.
  const hash = marker(leaks, { ageMs: 30 * 60_000 - 45_000 });
  const { page, posts } = await openSender(actor, "en", `${words.paths.secret}${hash}`, {
    clock: true,
  });
  await fillAndContinue(page, "en", "secret", leaks, canary);
  const anna = makeName(leaks, canary, "Anna");
  await add(page, "en", leaks, anna, false);
  const button = page.getByRole("button", { name: words.postFor(anna), exact: true });
  const over = card(page, anna).getByText(words.over, { exact: true });
  await expect(button).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(button).toBeVisible();
  await expect(over).toHaveCount(0);
  await page.clock.fastForward(15_000);
  await expect(over).toBeVisible();
  await expect(button).toHaveCount(0);
  expect(posts).toEqual([]);
});

const other = generateKeyPairSync("ed25519").privateKey;
const NO_POST: ReadonlyArray<{ what: string; hash: (leaks: Leaks) => string }> = [
  { what: "no marker", hash: () => "" },
  { what: "#chat alone", hash: () => "#chat" },
  { what: "a target 30 minutes old", hash: (leaks) => marker(leaks, { ageMs: 30 * 60_000 }) },
  { what: "a target signed by another key", hash: (leaks) => marker(leaks, { key: other }) },
  {
    what: "a tampered target",
    hash: (leaks) => {
      const [chat, version, , sig] = marker(leaks).split(".");
      const payload = Buffer.from(
        JSON.stringify([RESPONSE_URL, "random", "example", Math.floor(Date.now() / 1000)]),
      );
      return `${chat}.${version}.${payload.toString("base64url")}.${sig}`;
    },
  },
  {
    what: "a target that posts elsewhere",
    hash: (leaks) => marker(leaks, { url: "https://hooks.slack.com.example/commands/x" }),
  },
];

for (const { what, hash } of NO_POST) {
  test(`en: a card offers no post with ${what}, only copying`, async ({ actor, leaks, canary }) => {
    const words = WORDS.en;
    const { page, posts } = await openSender(actor, "en", `${words.paths.secret}${hash(leaks)}`);
    await fillAndContinue(page, "en", "secret", leaks, canary);
    const anna = makeName(leaks, canary, "Anna");
    await add(page, "en", leaks, anna, false);
    await expect(page.getByRole("button", { name: words.copyFor(anna) })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Post in/ })).toHaveCount(0);
    await expect(card(page, anna).getByText(words.over)).toHaveCount(0);
    expect(posts).toEqual([]);
  });
}
