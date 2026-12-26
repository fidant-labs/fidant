// The activity log on a link's card (decision 0177): its button adds no height to the card, its
// dialog keeps a failed try after the one that worked, and focus comes back to the button, also when
// the safety number's dialog opened on top of it. A group request's log has each sender's
// connections in order, and the pages ask for the log's script by themselves.

import type { Locator, Page } from "@playwright/test";
import {
  appReady,
  breakableSender,
  choose,
  chooseFile,
  continueToLinks,
  delivered,
  expect,
  makeName,
  recipientRow,
  submitted,
} from "../src/fixtures.ts";
import { base32Token } from "../src/leaks/canary.ts";
import {
  addRecipient,
  checkDialog,
  download,
  makeFile,
  openSender,
  recipientNumber,
  test,
} from "../src/transfer.ts";

test.describe.configure({ timeout: 90_000 });

/** Each line of the open log, without its time. */
const lines = (dialog: Locator) => dialog.getByRole("listitem").locator("time + span");

// Rounded: Firefox's last decimals depend on where the card is on the page.
const height = async (card: Locator) =>
  Number((await card.evaluate((el) => el.getBoundingClientRect().height)).toFixed(2));

/** The card is as tall as it is without `button` and the box that places it, on a phone and a wide screen. */
async function addsNoHeight(page: Page, button: Locator): Promise<void> {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(button).toBeVisible();
    const [drawn, bare] = await button.evaluate((el) => {
      const card = el.closest("li") as HTMLElement;
      const tall = () => card.getBoundingClientRect().height;
      const title = el.closest("[data-slot=card-content] > div");
      const box = [...(title?.children ?? [])].find((each) => each.contains(el)) as HTMLElement;
      const before = tall();
      box.style.display = "none";
      const after = tall();
      box.style.display = "";
      return [before, after];
    });
    expect.soft(drawn, `${width} px`).toBe(bare);
  }
}

test("a link's activity log lists a failed try and the one that worked, and never moves its card", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 1000);
  const sender = await openSender(demo, file);
  const name = makeName(leaks, canary, "Anna");
  // At 320 px its button has no room beside the name, so it lies over the link's row.
  const long = makeName(leaks, canary, "Maximilian");
  const link = await addRecipient(leaks, sender, name, true);
  await addRecipient(leaks, sender, long);
  const card = recipientRow(sender, name);
  const button = card.getByRole("button", { name: /^Activity \(\d+\) for / });
  await expect(button).toHaveText("Activity (1)");
  for (const each of [name, long]) {
    const row = recipientRow(sender, each);
    await addsNoHeight(sender, row.getByRole("button", { name: /^Activity/ }));
  }
  await choose(sender, "Language", "Svenska");
  for (const each of [name, long]) {
    const row = sender.locator("#recipients li").filter({ hasText: each });
    await addsNoHeight(sender, row.getByRole("button", { name: /^Logg/ }));
  }
  await choose(sender, "Språk", "English");
  await sender.setViewportSize({ width: 390, height: 800 });
  const waiting = await height(card);

  // Its peer never answers the offer, and it leaves while connecting.
  const first = await demo.open("recipient");
  await first.addInitScript(() => {
    RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => {});
  });
  await first.goto(link);
  await expect(button).toHaveText("Activity (2)");
  await first.close();
  await expect(card.getByText("couldn't connect")).toBeVisible();
  await expect(button).toHaveText("Activity (3)");

  await button.click();
  const log = sender.getByRole("dialog", { name: `Activity for ${name}` });
  await expect(lines(log)).toHaveText(["Link created", "Link opened", "Couldn't connect"]);
  const title = log.getByRole("heading");
  await expect(title).toBeFocused();

  // The next try's lines come while the log is open, and the safety number's dialog on top of it.
  const recipient = await demo.open("second");
  await recipient.goto(link);
  await recipientNumber(recipient);
  const number = checkDialog(sender, name);
  await number.getByRole("button", { name: "It matches" }).click();
  await expect(number).toBeHidden();
  await expect(title).toBeFocused();
  await expect(lines(log)).toHaveText([
    "Link created",
    "Link opened",
    "Couldn't connect",
    "Link opened",
    "Connected directly",
  ]);
  await sender.keyboard.press("Escape");
  await expect(log).toBeHidden();
  await expect(button).toBeFocused();
  expect(await height(card), "with five lines").toBe(waiting);

  await recipient.getByRole("button", { name: "They said it matches" }).click();
  await download(recipient, file);
  await expect(delivered(sender, name)).toBeVisible();
  expect(await height(card), "delivered").toBe(waiting);
  await button.press("Enter");
  await expect(lines(log)).toHaveText([
    "Link created",
    "Link opened",
    "Couldn't connect",
    "Link opened",
    "Connected directly",
    "Safety number confirmed",
    "Sending started",
    "Delivered",
  ]);
  await log.getByRole("button", { name: "Close" }).click();
  await expect(button).toBeFocused();
});

/** Every script `page` asks for from now on, by name. */
function scriptsOf(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const name = /^\/assets\/(.+)-[\w-]{8}\.js$/.exec(new URL(request.url()).pathname)?.[1];
    if (name) {
      seen.push(name);
    }
  });
  return seen;
}

test("the send page asks for the log's script as it opens, and for none on Continue or Activity", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 1000);
  const name = makeName(leaks, canary, "Anna");
  const page = await demo.open("sender");
  const scripts = scriptsOf(page);
  await page.goto("/send");
  await expect.poll(() => scripts).toContain("ActivityLog");
  await appReady(page);
  await page.waitForLoadState("networkidle");
  const before = [...scripts];
  await chooseFile(page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
  await continueToLinks(page);
  await addRecipient(leaks, page, name);
  await recipientRow(page, name)
    .getByRole("button", { name: /^Activity/ })
    .click();
  await expect(page.getByRole("dialog", { name: `Activity for ${name}` })).toBeVisible();
  expect(scripts).toEqual(before);
});

test("a group request's log has a sender's two connections in order, and what Stop cut", async ({
  demo,
  leaks,
  canary,
}) => {
  const label = `${base32Token(canary.fork("label"), 20)}`;
  const text = `${base32Token(canary.fork("text"), 40)}`;
  leaks.watchText("label", label);
  leaks.watchContent("text", text);
  const page = await demo.open("recipient");
  // The card's 5 s retries before a page pairs run on its faked clock.
  await page.clock.install();
  const scripts = scriptsOf(page);
  await page.goto("/request");
  await expect.poll(() => scripts).toContain("ActivityLog");
  await appReady(page);
  await page.waitForLoadState("networkidle");
  const before = [...scripts];
  await page.getByRole("button", { name: "Add a text field" }).click();
  await page.getByLabel("Label", { exact: true }).fill(label);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: "A group" }).check();
  await page.getByRole("button", { name: "Add link" }).click();
  await page.getByRole("button", { name: "Continue" }).nth(1).click();
  const shown = page.getByRole("status", { name: "Request link for Group 1" });
  await expect(shown).toHaveText(/#[A-Za-z0-9_-]{87}$/);
  const { pathname, hash } = new URL((await shown.textContent()) ?? "");

  await page.getByRole("button", { name: /^Activity/ }).click();
  const log = page.getByRole("dialog", { name: "Activity for Group 1" });
  await expect(lines(log)).toHaveText(["Link created"]);
  expect(scripts).toEqual(before);

  const sender = await demo.open("sender");
  await sender.clock.install();
  await sender.goto(pathname + hash);
  const read = [
    "Link created",
    "Sender 1: Link opened",
    "Sender 1: Connected directly",
    "Sender 1: Connection ended",
  ];
  await expect(sender.getByLabel(label)).toBeVisible();
  await expect(lines(log)).toHaveText(read);
  await sender.getByLabel(label).fill(text);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const retried = (from: Page, shown: Locator) =>
    expect(async () => {
      for (const each of [page, from]) {
        await each.clock.fastForward(5_000);
      }
      await expect(shown).toBeVisible({ timeout: 2_000 });
    }).toPass();
  await retried(sender, submitted(sender));
  const sent = [
    ...read,
    "Sender 1: Link opened",
    "Sender 1: Connected directly",
    "Sender 1: Receiving started",
    "Sender 1: Received",
  ];
  await expect(lines(log)).toHaveText(sent);

  // The next sender stalls after its first chunk, and Stop cuts it.
  const stalls = await demo.open("sender-b");
  await stalls.addInitScript(breakableSender);
  await stalls.clock.install();
  await stalls.goto(pathname + hash);
  await stalls.evaluate(() => Object.assign(globalThis, { stallAt: 1 }));
  await stalls.getByLabel(label).fill(text);
  await stalls.getByRole("button", { name: "Submit", exact: true }).click();
  await retried(stalls, log.getByText("Sender 2: Receiving started"));
  await log.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Stop collecting" }).click();
  await page
    .getByRole("group", { name: /^Stop collecting\?/ })
    .getByRole("button", { name: "Stop collecting" })
    .click();
  await page.getByRole("button", { name: /^Activity/ }).click();
  await expect(lines(log)).toHaveText([
    ...sent,
    "Sender 2: Link opened",
    "Sender 2: Connected directly",
    "Sender 2: Connection ended",
    "Sender 2: Link opened",
    "Sender 2: Connected directly",
    "Sender 2: Receiving started",
    "Sender 2: Receiving interrupted",
    "Link no longer works",
  ]);
});
