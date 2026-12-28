import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";
import {
  type Actor,
  allowClipboard,
  breakableSender,
  canaryFile,
  continueToLinks,
  delivered,
  expect,
  type Leaks,
  makeName,
  openTraces,
  recipientRow,
  recordTotals,
  serverSwitch,
  test,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { closing, SECRET_OFFER, sha256Hex, showButton } from "../src/transfer.ts";

/** A watched text, unique to this run, long enough that any 16 bytes of it count. */
function makeText(leaks: Leaks, canary: SeededRandom): string {
  const random = canary.fork("text");
  const text = `${base32Token(random, 40)}\n${base32Token(random, 40)} åäö €`;
  leaks.watchContent("text", text);
  return text;
}

/** Fills the text and the sender's name on /send#secret, continues to step 2, adds a recipient and returns their link, with its secret watched. */
async function share(leaks: Leaks, sender: Page, text: string, from: string, name: string) {
  await sender.getByLabel("Your secret").fill(text);
  await expect(sender.getByLabel("Your secret")).toHaveAttribute("writingsuggestions", "false");
  if (from) {
    await sender.locator("#from").fill(from);
  }
  await continueToLinks(sender);
  return addLink(leaks, sender, name);
}

/** Adds a recipient on /send#secret and returns their link, with its secret watched. With `check`, the link has the safety number on. */
async function addLink(leaks: Leaks, sender: Page, name: string, check = false) {
  await sender.locator("#recipient-name").fill(name);
  await sender.getByRole("radio", { name: check ? "Safety number" : "Link", exact: true }).check();
  await sender
    .getByRole("button", {
      name: check ? "Add recipient with safety number" : "Add recipient",
      exact: true,
    })
    .click();
  const link = (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
  const secret = new URL(link).hash.slice(1);
  expect(secret, `link secret for ${name}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  leaks.watchKey(`link secret for ${name}`, secret);
  return link;
}

/** Opens `link` as the recipient, with the clipboard allowed and save pickers and downloads counted. */
async function openRecipient(
  actor: (name: string) => Promise<Actor>,
  link: string,
  name = "recipient",
) {
  const { context, page } = await actor(name);
  await allowClipboard(context, new URL(link).origin);
  await context.addInitScript(() => {
    const g = globalThis as {
      showSaveFilePicker?: (...args: unknown[]) => unknown;
      pickerCalls?: number;
    };
    const picker = g.showSaveFilePicker;
    g.pickerCalls = 0;
    if (picker) {
      g.showSaveFilePicker = (...args) => {
        g.pickerCalls = (g.pickerCalls ?? 0) + 1;
        return Reflect.apply(picker, globalThis, args);
      };
    }
  });
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await page.goto(link);
  return { page, downloads };
}

test("a text goes from the send page to the recipient, who shows and copies it", async ({
  actor,
  leaks,
  canary,
  browserName,
}) => {
  const body = makeText(leaks, canary);
  // Starts with a byte order mark, which Blob.text() would drop on the recipient's side.
  const text = `\uFEFF${body}`;
  leaks.watchContent("text with its byte order mark", text);
  // WebKit ends the box's selected text with a line break, and on macOS its clipboard drops the mark.
  const selected = browserName === "webkit" ? `${text}\n` : text;
  const copied = browserName === "webkit" && process.platform === "darwin" ? body : text;
  const from = makeName(leaks, canary, "David");
  const name = makeName(leaks, canary, "Anna");

  const { page: sender } = await actor("sender");
  await sender.goto("/send");
  await expect(sender).toHaveTitle("Send something securely – Fidant");
  const addSecret = sender.getByRole("button", { name: "Add secret" });
  await addSecret.click();
  const field = sender.getByLabel("Your secret");
  await expect(field).toBeFocused();
  await expect(field).toHaveId("text");
  await expect(sender).toHaveURL(/\/send$/);
  // Playwright's Firefox crashes the page on toHaveJSProperty after a role or label query.
  await expect
    .poll(() => field.evaluate((el) => (el as HTMLTextAreaElement).spellcheck))
    .toBe(false);
  await expect.poll(() => field.evaluate((el) => (el as HTMLElement).translate)).toBe(false);
  for (const [attribute, value] of [
    ["autocomplete", "off"],
    ["autocorrect", "off"],
    ["autocapitalize", "off"],
  ] as const) {
    await expect(field).toHaveAttribute(attribute, value);
  }
  const link = await share(leaks, sender, text, from, name);
  // On its way, so the secret can't be swapped for a file.
  const addFile = sender.getByLabel("Add file");
  await expect(addFile).toBeDisabled();
  await expect(addSecret).toBeDisabled();
  await expect(field).toBeVisible();
  await expect.poll(() => field.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe(text);
  const senderTraces = await openTraces(sender);
  await expect(senderTraces).toContainText("never the part of the link that unlocks it");
  await expect(senderTraces).not.toContainText(/\bfiles?\b/i);

  const totals = await recordTotals(sender);

  const { page, downloads } = await openRecipient(actor, link);
  await expect(page.getByRole("heading", { name: SECRET_OFFER })).toBeFocused();
  await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
  await expect(page.getByText("not verified", { exact: true })).toBeVisible();
  const recipientTraces = await openTraces(page);
  await expect(recipientTraces).toContainText(/Connection, [^:]*: Route: direct, /);
  await expect(recipientTraces).not.toContainText(/\bfiles?\b/i);
  const show = showButton(page);
  await expect(show).toBeVisible();
  // The page sends a bundle, whose offer doesn't say it holds a secret before Receive (0111).
  await expect(page.getByRole("heading", { name: "You've been sent something" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("secret.txt");
  await show.click();

  const shown = page.getByRole("region", { name: "The secret", exact: true });
  await expect(shown).toBeVisible();
  await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
  await expect.poll(() => shown.evaluate((el) => (el as HTMLElement).translate)).toBe(false);
  await expect(shown).toHaveAttribute("tabindex", "0");
  // Browsers save form controls' values with the session, so none may hold the text.
  const [firstLine = body] = body.split("\n");
  const values = await page
    .locator("input, textarea, select")
    .evaluateAll((controls) => controls.map((control) => (control as HTMLInputElement).value));
  expect(values.filter((value) => value.includes(firstLine))).toEqual([]);
  await expect(page.locator("body")).not.toContainText("secret.txt");
  // Select-all inside the box takes only the text, not the page's headings and buttons.
  await shown.focus();
  await page.keyboard.press("ControlOrMeta+A");
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(selected);
  // A Cyrillic layout gives "ф" for the A key. Shift or Alt with A, and Ctrl+Q on AZERTY
  // (the A key giving "q"), are other shortcuts.
  const keyDown = (init: {
    key: string;
    code: string;
    ctrlKey: true;
    shiftKey?: true;
    altKey?: true;
  }) =>
    shown.evaluate((box, init) => {
      getSelection()?.removeAllRanges();
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      box.dispatchEvent(event);
      return { prevented: event.defaultPrevented, selected: getSelection()?.toString() };
    }, init);
  expect(await keyDown({ key: "ф", code: "KeyA", ctrlKey: true })).toEqual({
    prevented: true,
    selected,
  });
  for (const extra of [{ shiftKey: true as const }, { altKey: true as const }]) {
    expect(await keyDown({ key: "A", code: "KeyA", ctrlKey: true, ...extra })).toEqual({
      prevented: false,
      selected: "",
    });
  }
  expect(await keyDown({ key: "q", code: "KeyA", ctrlKey: true })).toEqual({
    prevented: false,
    selected: "",
  });

  // The canary repeats under --repeat-each, so a clipboard left by an earlier run would pass.
  await page.evaluate(() => navigator.clipboard.writeText("not the text"));
  await page.getByRole("button", { name: "Copy secret" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(copied);

  // The connection card says how it is encrypted; a secret has no checksum, size or type to show.
  await expect(page.getByText("Encryption", { exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("SHA-256");
  await expect(page.locator("main")).not.toContainText("bytes");

  await expect(delivered(sender, name)).toBeAttached();
  expect(await totals(), "progress would show the secret's length").toEqual([]);
  // Its only link has delivered, but the secret stays locked until the send is cleared.
  await expect(addFile).toBeDisabled();
  expect(await page.evaluate(() => (globalThis as { pickerCalls?: number }).pickerCalls)).toBe(0);
  expect(downloads).toEqual([]);

  // Clearing the send empties the page: the box closes, and opens again empty.
  await sender.getByRole("button", { name: "Send a new file or secret" }).click();
  await expect(sender).toHaveURL(/\/send$/);
  await expect(addFile).toBeFocused();
  await expect(field).toHaveCount(0);
  await addSecret.click();
  await expect(field).toHaveValue("");
  await expect(recipientRow(sender, name)).toHaveCount(0);
  await expect(sender.locator("#from")).toHaveValue(from);
});

test("several secrets go on one link, numbered on both pages", async ({ actor, leaks, canary }) => {
  const [one = "", two = "", three = "", gone = ""] = ["one", "two", "three", "gone"].map(
    (label) => {
      const text = base32Token(canary.fork(`secret ${label}`), 40);
      leaks.watchContent(`secret ${label}`, text);
      return text;
    },
  );
  const name = makeName(leaks, canary, "Anna");
  const { page: sender } = await actor("sender");
  await sender.goto("/send#secret");
  const addSecret = sender.getByRole("button", { name: "Add secret" });
  const box = (n: number) => sender.getByLabel(`Secret ${n}`, { exact: true });
  const boxes = sender.locator("#secrets textarea");
  await sender.getByLabel("Your secret").fill(one);
  await addSecret.click();
  await expect(box(2)).toBeFocused();
  await expect(box(1)).toHaveValue(one);
  // The last box is still empty, so another press only goes back to it.
  await addSecret.click();
  await expect(box(2)).toBeFocused();
  await expect(boxes).toHaveCount(2);
  await box(2).fill(gone);
  for (const text of [two, three]) {
    await addSecret.click();
    await expect(boxes.last()).toBeFocused();
    await boxes.last().fill(text);
  }
  // A box dragged taller keeps its height, and its Remove is another button than the one pressed,
  // so a screen reader reads where focus went.
  await box(3).evaluate((el) => {
    el.style.height = "300px";
  });
  const removeNext = await sender.getByRole("button", { name: "Remove Secret 3" }).elementHandle();
  await sender.getByRole("button", { name: "Remove Secret 2" }).click();
  await expect(sender.getByRole("button", { name: "Remove Secret 2" })).toBeFocused();
  expect(await removeNext?.evaluate((el) => el === document.activeElement)).toBe(true);
  await expect(box(2)).toHaveCSS("height", "300px");
  await expect(box(2)).toHaveValue(two);
  await expect(box(3)).toHaveValue(three);
  await addSecret.click();
  await expect(boxes).toHaveCount(4);
  await continueToLinks(sender);
  const totals = await recordTotals(sender);
  const link = await addLink(leaks, sender, name);
  await expect(boxes, "an empty box goes with the first link").toHaveCount(3);
  await expect(addSecret).toBeDisabled();

  const { page } = await openRecipient(actor, link);
  await showButton(page).click();
  for (const [i, text] of [one, two, three].entries()) {
    const shown = page.getByRole("region", { name: `Secret ${i + 1}`, exact: true });
    await expect(page.getByRole("heading", { name: `Secret ${i + 1}`, exact: true })).toBeVisible();
    await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
  }
  await expect(page.getByText("Here are the secrets", { exact: true })).toBeVisible();
  await expect(page.getByText("Download complete")).toHaveCount(0);
  await expect(
    page.getByText("The secrets aren't saved anywhere. Copy them before you close this tab."),
  ).toBeVisible();
  const copies = page.getByRole("button", { name: /^Cop(y secret|ied)$/ });
  for (const [i, text] of [one, two, three].entries()) {
    await expect(copies.nth(i)).toHaveAccessibleDescription(`Secret ${i + 1}`);
    await copies.nth(i).click();
    await expect(copies.nth(i)).toHaveAccessibleName("Copied");
    await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveText(
      `Secret ${i + 1}: Copied`,
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  }
  await expect(delivered(sender, name)).toBeAttached();
  expect(await totals(), "progress would show the secrets' length").toEqual([]);
  expect(await closing(sender), "no question once all is delivered").toBe(false);
});

test("a full send takes no more secrets, and an empty box counts as none for the relay", async ({
  actor,
  leaks,
  canary,
}) => {
  const text = makeText(leaks, canary);
  const { page: sender } = await actor("sender");
  await sender.goto("/send");
  const addFile = sender.getByLabel("Add file");
  const fileError = sender.locator("#file-error");
  const boxes = sender.locator("#secrets textarea");
  const removeFile = sender.locator("#files").getByRole("button");
  const picks = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      name: `${i}.bin`,
      mimeType: "application/octet-stream",
      buffer: Buffer.from([i]),
    }));
  await addFile.setInputFiles(picks(10));
  await expect(sender.locator("#files > li")).toHaveCount(10);
  await sender.getByRole("contentinfo").getByRole("link", { name: "Share a secret" }).click();
  await expect(sender).toHaveURL(/\/send#secret$/);
  await expect(fileError).toContainText("One send holds up to 10 items");
  await expect(boxes).toHaveCount(0);

  await removeFile.first().click();
  await expect(fileError).toHaveCount(0);
  await removeFile.first().click();
  await sender.getByRole("button", { name: "Add secret" }).click();
  await addFile.setInputFiles(picks(2));
  await expect(fileError).toContainText("One send holds up to 10 items");
  await sender.getByRole("button", { name: "Remove secret" }).click();
  await expect(fileError).toHaveCount(0);

  for (let left = 8; left > 0; left--) {
    await removeFile.first().click();
  }
  await sender.getByRole("button", { name: "Add secret" }).click();
  await boxes.fill(text);
  await sender.getByRole("button", { name: "Add secret" }).click();
  await expect(boxes).toHaveCount(2);
  await continueToLinks(sender);
  await sender.getByText("Connection options").click();
  const relayHint = sender.getByText(/^Some networks block direct connections\./);
  await expect(relayHint).not.toContainText("size");
  await boxes.nth(1).fill("another");
  await expect(relayHint).toContainText("size");
});

test("a pasted text over 10,000 characters stays whole and can't be shared until shortened", async ({
  actor,
  leaks,
  canary,
}) => {
  const long = base32Token(canary.fork("long text"), 12_000);
  leaks.watchContent("long text", long);
  const { page: sender } = await actor("sender");
  await sender.goto("/send#secret");
  const field = sender.getByLabel("Your secret");
  const error = sender.locator("#text-error");
  const live = error.locator("[role=status]");
  const add = sender.getByRole("button", { name: "Add recipient", exact: true });
  await expect(live).toBeAttached();
  await expect(live).toBeEmpty();
  // Step 2 stays once shown, so the secret can grow too long after Continue.
  await field.fill("x");
  await continueToLinks(sender);
  await field.fill("");

  await field.focus();
  // The editing path a paste takes; maxlength used to cut it here without a word.
  await sender.keyboard.insertText(long);
  await expect(field).toHaveValue(long);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(error).toHaveText("12,000 of 10,000 characters. Shorten the secret to share it.");
  await expect(live).toHaveText("Shorten the secret to share it.");
  await expect(field).toHaveAccessibleDescription(
    "12,000 of 10,000 characters. Shorten the secret to share it. Up to 10,000 characters.",
  );
  await expect(add).toBeDisabled();
  await expect(sender.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(sender.locator("#recipient-name")).toBeDisabled();
  await expect(sender.locator("#recipient-hint")).toHaveText("Shorten the secret to share it.");
  await expect(sender.getByText("Write or paste the secret first.")).toHaveCount(0);

  await field.fill(long.slice(0, 10_000));
  await expect(field).toHaveAttribute("aria-invalid", "false");
  await expect(error).toBeEmpty();
  await expect(field).toHaveAccessibleDescription("Up to 10,000 characters.");
  await expect(add).toBeEnabled();
});

test("a long text grows both boxes to two thirds of the window, and a short one keeps six rows", async ({
  actor,
  leaks,
  canary,
}) => {
  const random = canary.fork("long lines");
  const lines = Array.from({ length: 160 }, () => base32Token(random, 64));
  const long = lines.join("\n").slice(0, 10_000);
  leaks.watchContent("long text", long);
  const box = async (locator: ReturnType<Page["locator"]>) =>
    await locator.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      line: Number.parseFloat(getComputedStyle(el).lineHeight),
      window: innerHeight,
      scrolls: el.scrollHeight > el.clientHeight,
    }));

  const { page: sender } = await actor("sender");
  // A phone's window for the sender, a laptop's for the recipient.
  await sender.setViewportSize({ width: 390, height: 844 });
  await sender.goto("/send#secret");
  const field = sender.getByLabel("Your secret");
  await field.fill("one line");
  // Six lines, the padding and the border: the height the box had before it grew.
  const short = await box(field);
  expect(short.height).toBeCloseTo(6 * short.line + 18, 0);
  expect(short.scrolls).toBe(false);
  const link = await share(leaks, sender, long, "", makeName(leaks, canary, "Anna"));
  const grown = await box(field);
  expect(grown.height).toBeCloseTo(grown.window * 0.66, 0);
  expect(grown.scrolls).toBe(true);

  const { page } = await openRecipient(actor, link);
  await page.setViewportSize({ width: 1280, height: 900 });
  await showButton(page).click();
  const shown = page.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(long);
  const received = await box(shown);
  expect(received.height).toBeCloseTo(received.window * 0.66, 0);
  expect(received.scrolls).toBe(true);
});

test("declining a text keeps the link working until a new send drops it", async ({
  actor,
  leaks,
  canary,
}) => {
  const text = makeText(leaks, canary);
  const name = makeName(leaks, canary, "Erik");
  const { page: sender } = await actor("sender");
  await sender.goto("/send#secret");
  const link = await share(leaks, sender, text, "", name);

  const { page } = await openRecipient(actor, link);
  const offer = page.getByRole("heading", { name: SECRET_OFFER });
  await expect(offer).toBeFocused();
  await expect(page.getByText("From Sender", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Decline" }).click();
  // A sent bundle is declined before it says whether it holds a file or a secret (0111).
  await expect(page.getByRole("heading", { name: "You declined", exact: true })).toBeFocused();
  await expect(
    recipientRow(sender, name).getByText(
      `${name}'s link was opened, but the recipient declined. The link still works.`,
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Show it again" }).click();
  await expect(offer).toBeVisible();
  await showButton(page).click();
  const shown = page.getByRole("region", { name: "The secret", exact: true });
  await expect(shown).toBeVisible();
  await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
  await expect(delivered(sender, name)).toBeAttached();

  // A new send on /send#secret closes the box and focuses Add file, though the address
  // still asks for a secret.
  await sender.getByRole("button", { name: "Send a new file or secret" }).click();
  await expect(sender).toHaveURL(/\/send#secret$/);
  await expect(sender.getByLabel("Add file")).toBeFocused();
  await expect(sender.getByLabel("Your secret")).toHaveCount(0);
  // The secret's link was dropped with the list.
  const late = await actor("late");
  await late.page.goto(link);
  await expect(late.page.getByText("This link isn't active")).toBeVisible();
});

test("a recipient who loses the sender during a secret's offer isn't told it was a secret", async ({
  actor,
  leaks,
  canary,
}) => {
  const text = makeText(leaks, canary);
  const { page: sender } = await actor("sender");
  await sender.addInitScript(breakableSender);
  await sender.goto("/send#secret");

  const ida = await share(leaks, sender, text, "", makeName(leaks, canary, "Ida"));
  const { page: cut } = await openRecipient(actor, ida, "ida");
  await expect(showButton(cut)).toBeVisible();
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect(cut.getByText("The connection to the sender was lost")).toBeVisible();
  // The bundle's list of items, which says it is a secret, comes only after Receive (0111).
  await expect(cut.getByText("The secret wasn't shown.")).toHaveCount(0);
  await expect(cut.getByText(/^Nothing was received\./)).toBeVisible();

  const greta = await addLink(leaks, sender, makeName(leaks, canary, "Greta"));
  const { page: closed } = await openRecipient(actor, greta, "greta");
  await expect(showButton(closed)).toBeVisible();
  await closed.clock.install();
  await sender.close();
  await expect(closed.getByRole("heading", { name: "Connecting to the sender…" })).toBeVisible();
  await closed.clock.fastForward(15_000);
  await expect(
    closed.getByRole("heading", { name: "The sender is no longer connected" }),
  ).toBeVisible();
  await expect(closed.getByText("The secret wasn't shown.")).toHaveCount(0);
  await expect(
    closed.getByText(/^Ask the sender to check that the link is still there/),
  ).toBeVisible();
});

for (const check of [false, true]) {
  test(`a connection too small to carry a text in one chunk fails the card and sends ${check ? "only INIT and CHECK, after the check" : "nothing"}`, async ({
    actor,
    leaks,
    canary,
  }) => {
    const text = makeText(leaks, canary);
    const name = makeName(leaks, canary, "Hugo");
    const { page: sender } = await actor("sender");
    await sender.addInitScript(() => {
      const g = globalThis as { sent?: number };
      g.sent = 0;
      Object.defineProperty(RTCSctpTransport.prototype, "maxMessageSize", { get: () => 32_831 });
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (this: RTCDataChannel, ...args: unknown[]) {
        g.sent = (g.sent ?? 0) + 1;
        Reflect.apply(send, this, args);
      } as RTCDataChannel["send"];
    });
    await sender.goto("/send#secret");
    await sender.getByLabel("Your secret").fill(text);
    await continueToLinks(sender);
    const link = await addLink(leaks, sender, name, check);

    const { page } = await openRecipient(actor, link);
    if (check) {
      // As for a file: INIT goes and the check runs, so the link's holder can't tell a secret from a file before both confirm.
      await expect(page.getByRole("heading", { name: "Safety number" })).toBeVisible();
      await sender
        .getByRole("dialog", { name: `Safety number for ${name}` })
        .getByRole("button", { name: "It matches" })
        .click();
      await page.getByRole("button", { name: "They said it matches" }).click();
    }
    await expect(
      recipientRow(sender, name).getByText(
        `The secret wasn't sent through ${name}'s link this time, because its length would have shown on this connection. The link still works.`,
      ),
    ).toBeVisible();
    expect(await sender.evaluate(() => (globalThis as { sent?: number }).sent)).toBe(check ? 2 : 0);
    await expect(showButton(page)).toHaveCount(0);
  });
}

test("a sender whose first connection to the server hangs is told so after 10 s", async ({
  actor,
}) => {
  const { page: sender } = await actor("sender");
  const setDown = await serverSwitch(sender, "hangs");
  await sender.clock.install();
  const socket = sender.waitForEvent("websocket");
  await sender.goto("/send");
  await socket;
  const alert = sender.getByRole("alert");
  // The page waits LOST_AFTER_MS (10 s) before it says so.
  await sender.clock.pauseAt((await sender.evaluate(() => Date.now())) + 3_000);
  await sender.clock.fastForward(2000);
  await expect(alert).toHaveCount(0);
  await sender.clock.fastForward(8000);
  await expect(alert).toHaveText(
    "Lost the connection to the server. Trying to reconnect… Anything already on its way can finish. Nobody new can connect until it's back, so keep this page open.",
  );
  await sender.clock.resume();
  await setDown(false);
  // A retry waits up to 30 s (retryDelay).
  await sender.clock.fastForward(30_000);
  await expect(alert).toHaveCount(0);
});

test("a sender who loses the server sees the text wording", async ({ actor }) => {
  const { page: sender } = await actor("sender");
  const setDown = await serverSwitch(sender);
  await sender.clock.install();
  await sender.goto("/send#secret");
  await setDown(true);
  // The page waits LOST_AFTER_MS (10 s) before it says so.
  await sender.clock.fastForward(10_000);
  const alert = sender.getByRole("alert");
  // It is one bar just below the header, and nothing on the page lies under it.
  const expectOneBar = async () => {
    await expect(alert).toHaveCount(1);
    await expect(alert).toHaveAttribute("data-banner", "lost-server");
    await expect(alert).toHaveText(
      "Lost the connection to the server. Trying to reconnect… Anything already on its way can finish. Nobody new can connect until it's back, so keep this page open.",
    );
    const header = await sender.getByRole("banner").boundingBox();
    const bar = await alert.boundingBox();
    expect(header && bar).toBeTruthy();
    if (header && bar) {
      expect(bar.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
      expect(bar.y).toBeLessThanOrEqual(header.y + header.height + 1);
      expect(bar.width).toBe(header.width);
    }
    return bar;
  };
  const bar = await expectOneBar();
  const title = await sender.getByRole("heading", { level: 1 }).boundingBox();
  expect(bar && title).toBeTruthy();
  if (bar && title) {
    expect(title.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  }
  // Step 2 shows the same bar, still under the header after the glide, and no second copy.
  await sender.getByLabel("Your secret").fill("x");
  await continueToLinks(sender);
  await expectOneBar();

  // Kept hidden under a docs page, the bar changes nothing there: the docs menu bar still sets the scroll padding.
  await sender.setViewportSize({ width: 1000, height: 600 });
  await sender.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await expect(sender.locator("details[data-docs-bar]")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect(sender.locator('[data-banner="lost-server"]')).toHaveCount(1);
  for (const height of [600, 800]) {
    await sender.setViewportSize({ width: 1000, height });
    const [padding, anchor] = await sender.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return [style.scrollPaddingTop, style.overflowAnchor];
    });
    expect(padding, `at ${height}px`).toBe("114px");
    expect(anchor, `at ${height}px`).not.toBe("none");
  }
});

for (const [title, withFile] of [
  ["a recipient whose browser can't read the received text", false],
  ["a recipient whose browser can't read the text received with a file", true],
] as const) {
  test(`${title} is told so, with nothing to copy`, async ({ actor, leaks, canary }) => {
    const text = makeText(leaks, canary);
    const name = makeName(leaks, canary, "Jon");
    const { page: sender } = await actor("sender");
    await sender.goto("/send#secret");
    const file = withFile ? leaks.watch(canaryFile(canary.fork("file"), { size: 321 })) : undefined;
    if (file) {
      await sender
        .getByLabel("Add file")
        .setInputFiles({ name: file.name, mimeType: file.mime, buffer: Buffer.from(file.bytes) });
    }
    const link = await share(leaks, sender, text, "", name);

    const { page } = await openRecipient(actor, link);
    const show = showButton(page);
    await expect(show).toBeVisible();
    // decodeText is the only Blob.arrayBuffer() caller on the recipient's side.
    await page.evaluate(() => {
      // The file then goes to memory, with no save dialog to answer.
      Reflect.deleteProperty(globalThis, "showSaveFilePicker");
      Blob.prototype.arrayBuffer = () =>
        new Promise((_, reject) => {
          (globalThis as { failRead?: () => void }).failRead = () =>
            reject(new Error("unreadable"));
        });
    });
    await show.click();
    await page.waitForFunction(
      () => (globalThis as { failRead?: () => void }).failRead !== undefined,
    );
    await expect(page.getByRole("button", { name: "Copy secret" })).toBeDisabled();
    const box = page.getByRole("region", { name: "The secret", exact: true });
    if (file) {
      await box.focus();
    }
    await page.evaluate(() => (globalThis as { failRead?: () => void }).failRead?.());
    if (file) {
      await expect(page.getByRole("alert")).toHaveCount(1);
      await expect(box.getByRole("alert")).toContainText("The secret couldn't be shown");
      await expect(box).toBeFocused();
      const downloading = page.waitForEvent("download");
      await page.getByRole("link", { name: "Download", exact: true }).click();
      const saved = await downloading;
      expect(saved.suggestedFilename().normalize()).toBe(file.name);
      expect(sha256Hex(await readFile(await saved.path()))).toBe(sha256Hex(file.bytes));
    } else {
      await expect(
        page.getByRole("heading", { name: "The secret couldn't be shown" }),
      ).toBeFocused();
    }
    await expect(page.getByRole("button", { name: "Copy secret" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(delivered(sender, name)).toBeAttached();
  });
}
