import { createHmac, createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { APIRequestContext, Page } from "@playwright/test";
// ponytail: relative import of the server's signer, for targets the command can't make (old, wrong key).
import { postTarget } from "../../server/src/slack.ts";
import {
  type Actor,
  allowClipboard,
  appReady,
  clearFinished,
  expect,
  focusSettled,
  type Leaks,
  loseReceipt,
  makeName,
  test,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { testTargetKey } from "../src/stack/slack.ts";
import { makeFile, showButton, takeButton } from "../src/transfer.ts";

const RESPONSE_URL = "https://hooks.slack.com/commands/T0001/1/x";
const WHERE = "#general (example.slack.com)";
const USER = "U0E2E0001";

const WORDS = {
  en: {
    path: "/send",
    addSecret: "Add secret",
    continue: "Continue",
    secret: "Your secret",
    name: "Your name",
    who: "Who is it for?",
    linkFor: (name: string) => `Link for ${name}`,
    copyFor: (name: string) => `Copy link for ${name}`,
    removeFor: (name: string) => `Remove ${name}`,
    removeChannel: (label: string) => `Remove the link for ${label}`,
    create: "Create a link for #general",
    unposted: "Not posted yet",
    waiting: "Waiting for someone in #general to open it",
    opened: "Opened in #general",
    linkOpened: (label: string) => `The link for ${label} has been opened`,
    askThere:
      "Ask whoever opened the link in #general to read the number on their screen. Does it match?",
    ask: "Ask the person the link is for to read the number on their screen. Does it match?",
    numberFor: (label: string) => `Safety number for ${label}`,
    later: "Not now",
    link: "Link",
    now: (who: string) => `What you sent may have arrived, so ask ${who} before you send it again.`,
    earlier: (who: string) =>
      `An earlier try may have arrived, so ask ${who} before you send it again.`,
    inChannel: "in #general",
    person: "the person the link is for",
    lead: "shared something through Fidant:",
    post: `Post in ${WHERE}`,
    postFor: (name: string) => `Post in ${WHERE}, link for ${name}`,
    posted: /^Posted in #general at \d{2}:\d{2}$/,
    failed: `Couldn't post in ${WHERE}. Copy the link instead.`,
    over: "Slack takes no more posts from this command. Copy the link instead.",
    closed:
      "Slack takes no more posts from this command, so name each recipient and send them their link.",
    line: "Open this link now. It works once, and only while the sender's Fidant page is open.",
  },
  sv: {
    path: "/sv/skicka",
    addSecret: "Lägg till hemlighet",
    continue: "Fortsätt",
    secret: "Din hemlighet",
    name: "Ditt namn",
    who: "Vem ska få det?",
    linkFor: (name: string) => `Länk till ${name}`,
    copyFor: (name: string) => `Kopiera länken till ${name}`,
    removeFor: (name: string) => `Ta bort ${name}`,
    removeChannel: (label: string) => `Ta bort länken till ${label}`,
    create: "Skapa en länk till #general",
    unposted: "Inte postad än",
    waiting: "Väntar på att någon i #general öppnar den",
    opened: "Öppnad i #general",
    linkOpened: (label: string) => `Länken till ${label} har öppnats`,
    askThere: "Be den som öppnade länken i #general läsa upp numret på sin skärm. Stämmer det?",
    ask: "Be den som länken är till för läsa upp numret på sin skärm. Stämmer det?",
    numberFor: (label: string) => `Kontrollnummer för ${label}`,
    later: "Inte nu",
    link: "Länk",
    now: (who: string) =>
      `Det du skickade kan ha kommit fram, så fråga ${who} innan du skickar igen.`,
    earlier: (who: string) =>
      `Ett tidigare försök kan ha kommit fram, så fråga ${who} innan du skickar igen.`,
    inChannel: "i #general",
    person: "den som länken är till för",
    lead: "delade något via Fidant:",
    post: `Posta i ${WHERE}`,
    postFor: (name: string) => `Posta i ${WHERE}, länken till ${name}`,
    posted: /^Postad i #general kl\. \d{2}:\d{2}$/,
    failed: `Det gick inte att posta i ${WHERE}. Kopiera länken i stället.`,
    over: "Slack tar inte emot fler inlägg från det här kommandot. Kopiera länken i stället.",
    closed:
      "Slack tar inte emot fler inlägg från det här kommandot, så ge varje mottagare ett namn och skicka dem deras länk.",
    line: "Öppna länken nu. Den fungerar en gång, och bara medan avsändarens Fidant-sida är öppen.",
  },
} as const;

type Lang = keyof typeof WORDS;
type Mode = "file" | "secret";

/** A send page's fragment (decision 0110): the item, then `.` and the marker without its `#`. */
const sendHash = (mode: Mode, marker: string) => `#${mode}${marker ? `.${marker.slice(1)}` : ""}`;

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
  name: "/fidant" | "/fidant-file",
): Promise<string> {
  const secret = (
    await readFile(process.env.FIDANT_E2E_SLACK_SIGNING_SECRET_FILE ?? "", "utf8")
  ).trim();
  const body = new URLSearchParams({
    command: name,
    response_url: RESPONSE_URL,
    channel_name: "general",
    team_domain: "example",
    user_id: USER,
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

/** The body the page must post for `link`: exactly the link and its line, after a line that mentions the sender when the target names them. */
const postBody = (lang: Lang, link: string, mention = false) =>
  JSON.stringify({
    response_type: "in_channel",
    replace_original: false,
    unfurl_links: false,
    unfurl_media: false,
    text: `${mention ? `<@${USER}> ${WORDS[lang].lead}\n` : ""}${WORDS[lang].line}\n${link}`,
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
  await appReady(page);
  await allowClipboard(context, new URL(page.url()).origin);
  return { page, posts };
}

/** Adds a watched text or file of `mode` in step 1, replacing any other item, and continues to step 2, which asks for a name unless the page can post to the channel. */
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
    await focusSettled(page);
  }
  await page.locator("#continue").click();
  if (posts) {
    await expect(page.getByRole("button", { name: words.create })).toBeFocused();
    await expect(page.getByRole("textbox", { name: words.who })).toHaveCount(0);
  } else {
    await expect(page.getByRole("textbox", { name: words.who })).toBeFocused();
  }
}

/** Watches `link`'s secret and, when `posted`, allows it only in the post to Slack. */
function watchLink(leaks: Leaks, label: string, link: string, posted: boolean): void {
  const { pathname, hash } = new URL(link);
  const secret = hash.slice(1);
  expect(secret, `link secret for ${label}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const allowed = { link: pathname.slice(3), frames: [], post: RESPONSE_URL };
  leaks.watchKey(`link secret for ${label}`, secret, "K", posted ? allowed : undefined);
}

/** Creates the next link for #general, expects its card to be called `label`, and returns the link. */
async function create(
  page: Page,
  lang: Lang,
  leaks: Leaks,
  label: string,
  posted: boolean,
): Promise<string> {
  await page.getByRole("button", { name: WORDS[lang].create }).click();
  const link =
    (await page.getByLabel(WORDS[lang].linkFor(label), { exact: true }).textContent()) ?? "";
  watchLink(leaks, label, link, posted);
  await expect(card(page, label).getByText(WORDS[lang].unposted, { exact: true })).toBeVisible();
  await expect(announced(page, `${label}: ${WORDS[lang].unposted}`)).toHaveCount(1);
  return link;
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
  watchLink(leaks, name, link, posted);
  return link;
}

const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

const announced = (page: Page, text: string) =>
  page.locator("p.sr-only[role=status]", { hasText: text });

/** Posts `name`'s card and expects it to say so at the same height, with copying still offered. */
async function post(page: Page, lang: Lang, name: string): Promise<void> {
  const words = WORDS[lang];
  const button = page.getByRole("button", { name: words.postFor(name), exact: true });
  await expect(button).toHaveText(words.post);
  await expect(card(page, name).locator("p[aria-live]:not([data-status])")).toHaveJSProperty(
    "childNodes.length",
    0,
  );
  const height = async () => (await card(page, name).boundingBox())?.height;
  const before = await height();
  // From the keyboard, as WebKit on macOS gives a clicked button no focus to pass on to the note.
  await button.press("Enter");
  const note = card(page, name).getByText(words.posted);
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("aria-live", "polite");
  await expect(announced(page, words.unposted)).toHaveCount(0);
  await expect(card(page, name).getByText(words.waiting, { exact: true })).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(name), exact: true })).toBeVisible();
  expect(await height()).toBeCloseTo(before ?? 0);
}

// The post is worded the same whatever is sent (0172), whichever address the command's link opened.
for (const { lang, mode, sends, name } of [
  { lang: "en", mode: "secret", sends: "secret", name: "/fidant" },
  { lang: "sv", mode: "file", sends: "file", name: "/fidant-file" },
  { lang: "en", mode: "secret", sends: "file", name: "/fidant" },
] as const) {
  test(`${lang}: ${name} opens the send page, which makes links for #general, and a card posts its ${sends}'s link into the channel once, naming the sender`, async ({
    actor,
    leaks,
    canary,
    request,
  }) => {
    const words = WORDS[lang];
    const opened = await command(request, name);
    const hash = new URL(opened, "https://x").hash;
    expect(hash.startsWith(`#${mode}.chat.`)).toBe(true);
    leaks.watchText("chat target", hash.slice(`#${mode}.chat.`.length));
    const { page, posts } = await openSender(actor, lang, opened);
    await expect(page).toHaveURL((url) => url.pathname === words.path && url.hash === hash);
    // #secret opens the page with the secret box focused, #file with none.
    if (mode === "secret") {
      await expect(page.getByLabel(words.secret)).toBeFocused();
    } else {
      await expect(page.getByLabel(words.secret)).toHaveCount(0);
    }
    await fillAndContinue(page, lang, sends, leaks, canary);
    const link = await create(page, lang, leaks, "#general", true);
    await create(page, lang, leaks, "#general (2)", false);
    await post(page, lang, "#general");
    await expect(
      card(page, "#general (2)").getByText(words.unposted, { exact: true }),
    ).toBeVisible();
    expect(posts).toEqual([
      { url: RESPONSE_URL, method: "POST", type: "text/plain", body: postBody(lang, link, true) },
    ]);
  });
}

test("sv: a secret and then a file share the command's five posts, and the cards after them offer copying only", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.sv;
  const { page, posts } = await openSender(
    actor,
    "sv",
    `${words.path}${sendHash("secret", marker(leaks))}`,
  );
  const links: string[] = [];
  await fillAndContinue(page, "sv", "secret", leaks, canary.fork("secret"));
  const first = ["#general", "#general (2)", "#general (3)"];
  for (const label of first) {
    links.push(await create(page, "sv", leaks, label, true));
    await post(page, "sv", label);
  }
  // Removing everyone unlocks step 1, so the secret can make way for a file.
  for (const label of first) {
    await page.getByRole("button", { name: words.removeChannel(label), exact: true }).click();
  }
  await page.getByRole("button", { name: "Ta bort hemligheten", exact: true }).click();
  await fillAndContinue(page, "sv", "file", leaks, canary.fork("file"));
  for (const label of ["#general", "#general (2)"]) {
    links.push(await create(page, "sv", leaks, label, true));
    await post(page, "sv", label);
  }
  // Slack takes no more posts, so step 2 asks for a name again.
  await expect(page.getByRole("button", { name: words.create })).toHaveCount(0);
  const last = makeName(leaks, canary, "Fia");
  await page.getByRole("radio", { name: "Länk", exact: true }).check();
  const link = await add(page, "sv", leaks, last, false);
  links.push(link);
  const over = card(page, last).getByText(words.over, { exact: true });
  await expect(over).toBeVisible();
  await expect(page.getByRole("button", { name: words.postFor(last) })).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.copyFor(last) })).toBeVisible();
  expect(posts.map((p) => p.body)).toEqual(links.slice(0, 5).map((link) => postBody("sv", link)));

  // On a phone the note is taller than the post button, and its space stays once the link is opened.
  await page.setViewportSize({ width: 320, height: 800 });
  const height = async () => (await card(page, last).boundingBox())?.height;
  const before = await height();
  const { page: recipient } = await actor("recipient");
  await recipient.goto(link);
  await expect(takeButton(recipient)).toBeVisible();
  await expect(over).toBeHidden();
  expect(await card(page, last).ariaSnapshot()).not.toContain(words.over);
  expect(await height()).toBeCloseTo(before ?? 0);
});

for (const stop of ["the fifth post", "the target's age"] as const) {
  test(`sv: a card keeps its height from the moment its link is opened when ${stop} ends the posts`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS.sv;
    const hash = marker(leaks, { ageMs: 20 * 60_000 });
    const { page } = await openSender(actor, "sv", `${words.path}${sendHash("secret", hash)}`, {
      clock: true,
    });
    await fillAndContinue(page, "sv", "secret", leaks, canary);
    await page.getByRole("radio", { name: "Länk", exact: true }).check();
    await page.setViewportSize({ width: 320, height: 800 });
    const [delivered, opened, waiting] = ["#general", "#general (2)", "#general (3)"] as const;
    const links = [
      await create(page, "sv", leaks, delivered, false),
      await create(page, "sv", leaks, opened, false),
    ];
    await create(page, "sv", leaks, waiting, false);
    const height = async (name: string) =>
      Number((await card(page, name).boundingBox())?.height.toFixed(2));
    const before = await height(waiting);
    const postButton = (name: string) =>
      card(page, name).locator(`button[aria-label="${words.postFor(name)}"]`);
    await expect(postButton(opened)).toBeEnabled();
    for (const [i, link] of links.entries()) {
      const { page: recipient } = await actor(`recipient-${i}`);
      await recipient.goto(link);
      await expect(takeButton(recipient)).toBeVisible();
      if (i === 0) {
        await takeButton(recipient).click();
        await expect(
          card(page, delivered).getByRole("button", { name: words.removeChannel(delivered) }),
        ).toHaveCount(0);
      }
    }
    for (const name of [delivered, opened]) {
      await expect(postButton(name)).toBeDisabled();
      expect(await height(name), `${name} once opened`).toBe(before);
    }

    if (stop === "the fifth post") {
      for (const n of [4, 5, 6, 7, 8]) {
        await create(page, "sv", leaks, `#general (${n})`, true);
        await post(page, "sv", `#general (${n})`);
      }
    } else {
      await page.clock.fastForward(10 * 60_000);
    }
    await expect(card(page, waiting).getByText(words.over, { exact: true })).toBeVisible();
    expect(await height(waiting), "the note is taller than the button").toBeGreaterThan(before);
    for (const name of [delivered, opened]) {
      expect(await height(name), `${name} once the posts ended`).toBe(before);
    }
  });
}

test("en: a post Slack refuses says so on the card, and copying the link stays the way on", async ({
  actor,
  browserName,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const { page, posts } = await openSender(
    actor,
    "en",
    `${words.path}${sendHash("file", marker(leaks))}`,
    {
      status: 404,
    },
  );
  await fillAndContinue(page, "en", "file", leaks, canary);
  const label = "#general";
  const link = await create(page, "en", leaks, label, true);
  await page.getByRole("button", { name: words.postFor(label), exact: true }).click();
  const note = card(page, label).getByText(words.failed, { exact: true });
  await expect(note).toBeVisible();
  // WebKit on macOS gives a clicked button no focus, so the note has none to take.
  if (browserName !== "webkit" || process.platform !== "darwin") {
    await expect(note).toBeFocused();
  }
  await expect(page.getByRole("button", { name: words.postFor(label) })).toHaveCount(0);
  await expect(card(page, label).getByText(words.unposted, { exact: true })).toBeVisible();
  await expect(card(page, label).getByText(words.waiting, { exact: true })).toHaveCount(0);
  expect(posts.map((p) => p.body)).toEqual([postBody("en", link)]);
  await page.getByRole("button", { name: words.copyFor(label), exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`${words.line}\n${link}`);
});

for (const lang of ["en", "sv"] as const) {
  test(`${lang}: a card and its number say a link was opened in #general only if it was posted there`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS[lang];
    const address = `${words.path}${sendHash("secret", marker(leaks))}`;
    const { page, posts } = await openSender(actor, lang, address, { status: 404 });
    await fillAndContinue(page, lang, "secret", leaks, canary);
    const [unposted, refused, posted] = ["#general", "#general (2)", "#general (3)"] as const;
    const links = [
      await create(page, lang, leaks, unposted, false),
      await create(page, lang, leaks, refused, true),
      await create(page, lang, leaks, posted, true),
    ];
    await page.getByRole("button", { name: words.postFor(refused), exact: true }).click();
    await expect(card(page, refused).getByText(words.failed, { exact: true })).toBeVisible();
    // Slack takes the next post.
    const taken = await stubSlack(page, 200);
    await post(page, lang, posted);
    expect([posts.length, taken.length]).toEqual([1, 1]);

    for (const [i, label] of [unposted, refused, posted].entries()) {
      const there = label === posted;
      const { page: recipient } = await actor(`recipient-${i}`);
      await recipient.goto(links[i] ?? "");
      const dialog = page.getByRole("dialog", { name: words.numberFor(label) });
      await expect(dialog).toContainText(there ? words.askThere : words.ask);
      await dialog.getByRole("button", { name: words.later }).click();
      await expect(card(page, label).locator("[data-status]")).toHaveText(
        there ? words.opened : words.linkOpened(label),
      );
    }
  });
}

for (const lang of ["en", "sv"] as const) {
  test(`${lang}: a send that may have arrived says to ask in #general only if its link was posted there`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const words = WORDS[lang];
    const address = `${words.path}${sendHash("secret", marker(leaks))}`;
    const { page } = await openSender(actor, lang, address);
    await fillAndContinue(page, lang, "secret", leaks, canary);
    await page.getByRole("radio", { name: words.link, exact: true }).check();
    const [unposted, posted] = ["#general", "#general (2)"] as const;
    const links = [
      await create(page, lang, leaks, unposted, false),
      await create(page, lang, leaks, posted, true),
    ];
    await post(page, lang, posted);

    for (const [i, label] of [unposted, posted].entries()) {
      const who = label === posted ? words.inChannel : words.person;
      const { page: first } = await actor(`first-${i}`);
      await first.addInitScript(loseReceipt);
      await first.goto(links[i] ?? "");
      await showButton(first).click();
      await expect(card(page, label).getByText(words.now(who), { exact: true })).toBeVisible();
      const { page: second } = await actor(`second-${i}`);
      await second.goto(links[i] ?? "");
      await expect(card(page, label).getByText(words.earlier(who), { exact: true })).toBeVisible();
    }
  });
}

test("en: a cleared send takes the channel and its posts with it", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  const { page, posts } = await openSender(
    actor,
    "en",
    `${words.path}${sendHash("secret", marker(leaks))}`,
  );
  await fillAndContinue(page, "en", "secret", leaks, canary.fork("cleared"));
  await page.getByRole("radio", { name: "Link", exact: true }).check();
  const link = await create(page, "en", leaks, "#general", false);
  const { page: recipient } = await actor("recipient");
  await recipient.goto(link);
  await showButton(recipient).click();
  await expect(
    page.getByText("Delivered straight to their device, through the link for #general"),
  ).toBeAttached();

  await clearFinished(page);
  // Back's address still holds the marker, which counts only when a page loads with it.
  await page.goBack();
  await expect(page).toHaveURL(/#secret\.chat\./);
  await fillAndContinue(page, "en", "secret", leaks, canary.fork("next"), false);
  await expect(page.getByRole("radio", { name: "Link", exact: true })).toBeChecked();
  await add(page, "en", leaks, makeName(leaks, canary, "Anna"), false);
  await expect(page.getByRole("button", { name: /Post in/ })).toHaveCount(0);
  await expect(page.getByText("#general")).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("en: the page stops offering the post once the target is 30 minutes old", async ({
  actor,
  leaks,
  canary,
}) => {
  const words = WORDS.en;
  // The page's clock starts at the real time and runs on, so the target has 45 s left, less the setup's time.
  const hash = marker(leaks, { ageMs: 30 * 60_000 - 45_000 });
  const { page, posts } = await openSender(
    actor,
    "en",
    `${words.path}${sendHash("secret", hash)}`,
    {
      clock: true,
    },
  );
  await fillAndContinue(page, "en", "secret", leaks, canary);
  const label = "#general";
  await create(page, "en", leaks, label, false);
  const button = page.getByRole("button", { name: words.postFor(label), exact: true });
  const over = card(page, label).getByText(words.over, { exact: true });
  await expect(button).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(button).toBeVisible();
  await expect(over).toHaveCount(0);
  await page.clock.fastForward(15_000);
  await expect(over).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(card(page, label).getByText(words.unposted, { exact: true })).toBeVisible();
  await expect(card(page, label).getByText(words.waiting, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: words.who })).toBeVisible();
  await expect(
    page.locator("p:not(.sr-only)").getByText(words.closed, { exact: true }),
  ).toBeVisible();
  await expect(page.locator("p.sr-only[role=status]").getByText(words.closed)).toHaveCount(1);
  const lookalike = "#general (2)";
  await add(page, "en", leaks, lookalike, false);
  await expect(card(page, lookalike).getByText(words.unposted, { exact: true })).toHaveCount(0);
  await expect(card(page, lookalike).getByText(/^Waiting for someone in /)).toHaveCount(0);
  await expect(
    card(page, lookalike).getByRole("button", { name: words.postFor(lookalike) }),
  ).toHaveCount(0);
  await expect(
    card(page, lookalike).getByText(`Waiting for ${lookalike}'s link to be opened`, {
      exact: true,
    }),
  ).toBeVisible();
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
    const { page, posts } = await openSender(
      actor,
      "en",
      `${words.path}${sendHash("secret", hash(leaks))}`,
    );
    await fillAndContinue(page, "en", "secret", leaks, canary, false);
    const anna = makeName(leaks, canary, "Anna");
    await add(page, "en", leaks, anna, false);
    await expect(page.getByRole("button", { name: words.copyFor(anna) })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Post in/ })).toHaveCount(0);
    await expect(card(page, anna).getByText(words.over)).toHaveCount(0);
    expect(posts).toEqual([]);
  });
}
