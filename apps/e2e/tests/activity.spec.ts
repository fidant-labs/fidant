// The activity log on a link's card (decision 0177): its button adds no height to the card, its
// dialog keeps a failed try after the one that worked, and focus comes back to the button, also when
// the safety number's dialog opened on top of it.

import type { Locator, Page } from "@playwright/test";
import { choose, delivered, expect, makeName, recipientRow } from "../src/fixtures.ts";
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
  const close = log.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();

  // The next try's lines come while the log is open, and the safety number's dialog on top of it.
  const recipient = await demo.open("second");
  await recipient.goto(link);
  await recipientNumber(recipient);
  const number = checkDialog(sender, name);
  await number.getByRole("button", { name: "It matches" }).click();
  await expect(number).toBeHidden();
  await expect(close).toBeFocused();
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
  await close.click();
  await expect(button).toBeFocused();
});
