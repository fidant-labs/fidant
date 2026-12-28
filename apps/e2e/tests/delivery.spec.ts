import { readFile } from "node:fs/promises";
import { TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import type { Page } from "@playwright/test";
import {
  allowRelay,
  appReady,
  askingNotification,
  barText,
  canaryFile,
  canaryKey,
  choose,
  chooseFile,
  continueToLinks,
  delivered,
  expect,
  fakeFolderPicker,
  goBackTo,
  test as harness,
  leave,
  makeName,
  openTraces,
  pill,
  recipientRow,
  recordTotals,
} from "../src/fixtures.ts";
import { holdSignal } from "../src/interpose.ts";
import { base32Token, type CanaryFile } from "../src/leaks/canary.ts";
import {
  addRecipient,
  addressFor,
  bundleHash,
  checkDialog,
  closing,
  type Demo,
  download,
  FILE_OFFER,
  MiB,
  makeFile,
  messages,
  mistyped,
  openSender,
  receive,
  recipientNumber,
  sha256Hex,
  takeButton,
  test,
} from "../src/transfer.ts";

// Delivering a file end to end: a sender page sends one file to named recipients, each recipient on
// their own link and in their own browser context. The other transfer specs beside this one cover
// interruptions, a hostile path, the safety number, a server restart and emailed links. The
// harness's leak check runs after every test and searches everything the browsers sent and
// received and everything the server logged for the file, its name, type and size, the link
// secrets and the sender and recipient names.

// The 8 MiB transfer and its leak scan take longer than Playwright's default.
test.describe.configure({ timeout: 90_000 });

test("delivers a file to two recipients with a verified checksum", async ({
  demo,
  leaks,
  canary,
}) => {
  // Odd size so the last chunk is partial and padding is exercised.
  const file = makeFile(leaks, canary, 8 * MiB + 321);
  const from = makeName(leaks, canary, "David");
  const sender = await openSender(demo, file, from);
  const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Erik")];
  const links: string[] = [];
  for (const name of names) {
    links.push(await addRecipient(leaks, sender, name));
  }
  const shareTip = sender.getByText("Send each link in a private message, not in a group.");
  await expect(shareTip).toBeVisible();
  // While links wait for delivery, the tab's icon is the header's green dot, not the logo.
  const tabIcon = (page: Page) => page.locator('link[rel="icon"][type="image/svg+xml"]');
  await expect(tabIcon(sender)).toHaveAttribute("href", /^data:image\/svg.*%2310b981/);

  // Both recipients read the sender's traces at once: each would click the button, and the second click closes them.
  await openTraces(sender);
  const received = await Promise.all(
    links.map((link, i) => receive(demo, `recipient-${i + 1}`, link, file, "8.4 MB", from, sender)),
  );
  for (const { bytes } of received) {
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  }

  for (const name of names) {
    await expect(delivered(sender, name)).toBeAttached();
  }
  await expect(shareTip).toBeHidden();
  for (const { page } of received) {
    await expect(page.getByText("Fidant doesn't scan them for viruses.")).toBeVisible();
  }
  // The tab's icon shows the check, on both sides.
  for (const page of [sender, ...received.map(({ page }) => page)]) {
    await expect(tabIcon(page)).toHaveAttribute("href", /^data:image\/svg.*M9%2016\.5l5/);
  }
  const cards = names.map((name) => recipientRow(sender, name));
  for (const scope of [...cards, ...received.map(({ page }) => page)]) {
    const said = cards.some((card) => card === scope)
      ? "Delivered straight to their device"
      : "It came straight from the sender's device";
    await expect(scope.getByText(said)).toBeVisible();
    await expect(scope.getByText("It didn't go through our relay.")).toBeVisible();
    await expect(scope.getByRole("link", { name: /More about how it works/ })).toHaveAttribute(
      "href",
      "/how/direct",
    );
  }
  // The receive page hides nothing behind a disclosure.
  for (const { page } of received) {
    await expect(page.locator("details")).toHaveCount(0);
  }

  // The drawer's trace log names each link by its server-side prefix, never the file.
  const prefix = (link: string) => `${new URL(link).pathname.replace(/^\/r\//, "").slice(0, 6)}…`;
  const senderTraces = await openTraces(sender);
  await expect(senderTraces).toContainText(/Passed on [1-9]\d* encrypted setup messages? \(/);
  for (const link of links) {
    await expect(senderTraces).toContainText(`link ID ${prefix(link)}`);
  }
  await expect(senderTraces).toContainText(/Connection, [^:]*: Route: direct, /);
  await expect(senderTraces).not.toContainText(file.name);
  // The Traces button counts the traces still kept, in its name.
  await expect(sender.getByRole("button", { name: /^Traces/ })).toHaveAccessibleName(
    /^Traces, \d+ still kept$/,
  );

  const recipientPage = received[0]?.page;
  if (!recipientPage) {
    throw new Error("no recipient");
  }
  const recipientTraces = await openTraces(recipientPage);
  // Once the transfer is done, this page's connection to our server has closed.
  await expect(recipientTraces).toContainText(
    /Server, Memory, lasted [^:]*: This page connected\./,
  );
  await expect(recipientTraces).toContainText(/Passed on [1-9]\d* encrypted setup messages? \(/);
  await expect(recipientTraces).toContainText(`link ID ${prefix(links[0] ?? "")}`);
  await expect(recipientTraces).toContainText(/CDN, Reports, [^:]*: Saw this page's address/);
  await expect(recipientTraces).not.toContainText(file.name);
});

// A chunk is 48 KiB in Chromium (min(48 KiB, maxMessageSize - 64)): empty, one byte short of a
// chunk, exactly one, and one byte over.
for (const size of [0, 48 * 1024 - 1, 48 * 1024, 48 * 1024 + 1]) {
  test(`delivers a ${size}-byte file with a verified checksum`, async ({ demo, leaks, canary }) => {
    const file = makeFile(leaks, canary, size);
    const sender = await openSender(demo, file);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);

    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const bytes = await download(recipient, file);
    expect(bytes.length).toBe(size);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(delivered(sender, name)).toBeAttached();
  });
}

test("Send a new file or secret clears the page, keeps the name, and a new file delivers", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const first = makeFile(leaks, canary, 1000);
  const from = makeName(leaks, canary, "David");
  // A browser that asks, and allows on the first ask, so "Notify me" gets an answer to clear.
  const sender = await openSender(demo, first, from, (page) =>
    page.addInitScript(askingNotification),
  );
  const hosts = async () => await messages(observed, "sender", "host");
  const addSecret = sender.getByRole("button", { name: "Add secret" });
  await expect(sender.getByText(first.name, { exact: true })).toBeVisible();
  const anna = makeName(leaks, canary, "Anna");
  const firstLink = await addRecipient(leaks, sender, anna);
  const again = sender.getByRole("button", { name: "Send a new file or secret" });
  // Only once nothing is on its way.
  await expect(again).toHaveCount(0);
  // The locked name's hint names the way out there is, and changing it moves nothing below it.
  const removeHint = sender.getByText("Remove everyone to change your name or what you send.");
  const againHint = sender.getByText(
    "To change your name or what you send, choose Send a new file or secret in the green bar at the bottom.",
  );
  const step2Top = () =>
    sender
      .locator("#recipients")
      .evaluate((step) => step.getBoundingClientRect().top + window.scrollY);
  await expect(removeHint).toBeVisible();
  await expect(againHint).toBeHidden();
  const topWhileSending = await step2Top();
  // On its way, so the file can't be swapped for a secret until the new send below. The header's
  // Send shows a live dot from the first link on.
  await expect(addSecret).toBeDisabled();
  const liveDot = sender
    .locator("header nav")
    .getByRole("link", { name: "Send", exact: true })
    .locator(".animate-ping");
  await expect(liveDot).toHaveCount(1);
  // An answer to Notify me, which the new send clears; asked only while a link is on its way.
  await sender.getByRole("button", { name: "Notify me" }).click();
  await expect(sender.locator("#notify-answer")).toHaveText("Notifications on");
  const recipient = await demo.open("recipient");
  await recipient.goto(firstLink);
  await download(recipient, first);
  await expect(delivered(sender, anna)).toBeAttached();
  // Every link has delivered: nothing is on its way, so the live dot goes, but the file stays
  // locked until the send is cleared.
  await expect(liveDot).toHaveCount(0);
  await expect(addSecret).toBeDisabled();
  await expect(againHint).toBeVisible();
  await expect(removeHint).toBeHidden();
  expect(await step2Top()).toBe(topWhileSending);
  // With one more link on its way neither hint is true: Anna's can't be removed, and the button is gone.
  const dora = makeName(leaks, canary, "Dora");
  await addRecipient(leaks, sender, dora);
  await expect(again).toHaveCount(0);
  await expect(againHint).toBeHidden();
  await expect(removeHint).toBeHidden();
  await sender.getByRole("button", { name: `Remove ${dora}` }).click();
  await expect(againHint).toBeVisible();
  // Choices the new send puts back: the relay, ticked here, goes to the server at once.
  await allowRelay(sender);
  await expect.poll(async () => (await hosts()).at(-1)?.turn).toBe(true);
  // A next recipient half entered, which the new send drops.
  const who = sender.getByLabel("Who is it for?");
  await who.fill(makeName(leaks, canary, "Carl"));
  await sender.getByRole("radio", { name: "Safety number" }).check();
  const useEmail = sender.getByLabel("Email the link for me (less private)");
  const address = sender.getByLabel("Their email address");
  // The page offers email only where the server can send it.
  const mail = Boolean(process.env.FIDANT_E2E_MAILPIT);
  if (mail) {
    await useEmail.check();
    // Never added, so it may show nowhere.
    const carl = addressFor(canary, "Carl");
    leaks.watchText("address for Carl", carl);
    await address.fill(carl);
  }

  // On a 320 px phone the done text beside the button keeps to three rows, in Swedish too, where the
  // button's label is longest, so the bar row is no taller than at every other step.
  const size = sender.viewportSize();
  await sender.setViewportSize({ width: 320, height: size?.height ?? 720 });
  const row = sender.locator("[data-bar-row]").filter({ visible: true });
  const grown = () =>
    row.evaluate(
      (el) => el.getBoundingClientRect().height - Number.parseFloat(getComputedStyle(el).minHeight),
    );
  await expect.poll(grown).toBeLessThan(1);
  await choose(sender, "Language", "Svenska");
  await expect(sender.getByRole("button", { name: "Skicka ny fil eller hemlighet" })).toBeVisible();
  await expect.poll(grown).toBeLessThan(1);
  await choose(sender, "Språk", "English");
  if (size) {
    await sender.setViewportSize(size);
  }

  // Every frame from the click on, until the old send is gone: none may show it next to an Add
  // secret that is already on. A frame callback sees the page as that frame paints it.
  type Frames = { seen: boolean; done: boolean };
  await sender.evaluate((name) => {
    const frames: Frames = { seen: false, done: false };
    (window as unknown as { newSendFrames: Frames }).newSendFrames = frames;
    const sample = () => {
      const button = document.getElementById("add-secret");
      const on =
        button instanceof HTMLButtonElement && !button.disabled && button.checkVisibility();
      // biome-ignore lint/performance/useDomNodeTextContent: only text the frame renders counts, not text on a hidden page.
      const shown = document.body.innerText.includes(name);
      frames.seen ||= on && shown;
      if (shown) {
        requestAnimationFrame(sample);
      } else {
        frames.done = true;
      }
    };
    requestAnimationFrame(sample);
  }, first.name);
  const cleared = sender.getByRole("status").filter({
    hasText: "Ready for a new file or secret. The old links are gone from this page.",
  });
  await expect(cleared).toHaveCount(0);
  await again.click();
  await expect(sender.getByLabel("Add file")).toBeFocused();
  await expect(cleared).toHaveCount(1);
  const frames = () =>
    sender.evaluate(() => (window as unknown as { newSendFrames: Frames }).newSendFrames);
  await expect.poll(async () => (await frames()).done).toBe(true);
  expect((await frames()).seen).toBe(false);
  // Cleared, so a secret can be added again.
  await expect(addSecret).toBeVisible();
  await expect(sender.getByText(first.name)).toHaveCount(0);
  await expect(sender.getByRole("region", { name: "Add recipients" })).toHaveCount(0);
  await expect(sender.locator("#from")).toHaveValue(from);
  await expect(sender.locator("#from")).toBeEnabled();
  await expect(recipientRow(sender, anna)).toHaveCount(0);
  await expect(liveDot).toHaveCount(0);
  // Add secret opens an empty box and focuses it; its Remove takes it away again.
  await addSecret.click();
  await expect(sender.getByLabel("Your secret")).toBeFocused();
  await expect(sender.getByLabel("Your secret")).toHaveValue("");
  await sender.getByRole("button", { name: "Remove secret" }).click();
  await expect(sender.getByLabel("Your secret")).toHaveCount(0);

  const second = leaks.watch(canaryFile(canary.fork("second file"), { size: 2000 }));
  await chooseFile(sender, { name: second.name, mimeType: second.mime, buffer: second.bytes });
  await continueToLinks(sender);
  // Each choice is back to its default.
  await expect(who).toHaveValue("");
  await expect(sender.getByRole("radio", { name: "Link", exact: true })).toBeChecked();
  await expect(useEmail).toHaveCount(mail ? 1 : 0);
  if (mail) {
    await expect(useEmail).not.toBeChecked();
  }
  await expect(address).toHaveCount(0);
  await expect(sender.locator("#allow-relay")).not.toBeChecked();
  const hostsBefore = (await hosts()).length;
  const bo = makeName(leaks, canary, "Bo");
  const secondLink = await addRecipient(leaks, sender, bo);
  // The new link is hosted with the relay refused, and the browser's earlier answer is gone: it
  // allowed notifications, so there is nothing to ask and nothing to say.
  const boId = new URL(secondLink).pathname.slice("/r/".length);
  await expect.poll(async () => (await hosts()).at(-1)?.links).toEqual([boId]);
  const added = (await hosts()).slice(hostsBefore);
  expect(added.at(-1)?.turn).toBe(false);
  expect(added.map((h) => h.turn)).not.toContain(true);
  // Nor is the relay allowed for any link alone (`turnLinks`, 0036).
  expect(added.every((h) => !("turnLinks" in h))).toBe(true);
  await expect(sender.locator("#notify-answer")).toHaveCount(0);
  await expect(sender.getByRole("button", { name: "Notify me" })).toBeHidden();
  expect(secondLink).not.toBe(firstLink);
  const { bytes } = await receive(demo, "recipient-2", secondLink, second, "2.0 KB", from);
  expect(sha256Hex(bytes)).toBe(sha256Hex(second.bytes));
  await expect(delivered(sender, bo)).toBeAttached();
  // The first link was dropped with the list.
  const late = await demo.open("recipient-3");
  await late.goto(firstLink);
  await expect(late.getByText("This link isn't active")).toBeVisible();
  // Said again for the next new send, because the region was emptied in between.
  await expect(cleared).toHaveCount(0);
  await again.click();
  await expect(cleared).toHaveCount(1);
});

/** Which of `texts` are in a heap snapshot of `page`, which only Chromium takes. */
async function inHeap(page: Page, texts: string[]): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  let heap = "";
  cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => {
    heap += chunk;
  });
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.takeHeapSnapshot");
  await cdp.detach();
  return texts.filter((text) => heap.includes(text));
}

test("a finished transfer still in the tab says so on other pages, and Clear it empties its page", async ({
  demo,
  leaks,
  canary,
  browserName,
}) => {
  const file = makeFile(leaks, canary, 1000);
  const from = makeName(leaks, canary, "David");
  const sender = await openSender(demo, file, from);
  const anna = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, anna);
  const clear = (page: Page) => pill(page).getByRole("button", { name: /^Clear/ });

  // On its way, the send can only be gone back to.
  await leave(sender);
  await expect(pill(sender)).toContainText("still on its way");
  await expect(clear(sender)).toHaveCount(0);
  await pill(sender).getByRole("link", { name: "Go back to it" }).click();
  await leave(sender);

  // The next page's script is held back, so the send finishes and is cleared while it loads.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await sender.route(/\/assets\/HowPage-[\w-]{8}\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  const heading = sender.locator("main:visible h1");
  const last = await heading.innerText();
  const requested = sender.waitForRequest(/\/assets\/HowPage-[\w-]{8}\.js$/);
  await sender.locator("header nav").getByRole("link", { name: "How it works" }).click();
  await requested;
  const { page: recipient } = await receive(demo, "recipient", link, file, "1.0 KB", from);
  await expect(pill(sender)).toContainText("What you sent is still in this tab.");
  await expect(heading).toHaveText(last);
  await expect(sender.getByText(link)).toBeAttached();
  await clear(sender).press("Enter");
  await expect(pill(sender)).toHaveCount(0);
  await expect(sender.getByText(link)).toHaveCount(0);
  await expect(heading).toHaveText(last);
  await expect(heading).toBeFocused();
  await expect(sender.getByRole("status").filter({ hasText: "Transfer cleared." })).toHaveCount(1);
  release();
  await expect(heading).toHaveText("What Fidant is");
  await expect(heading).toBeFocused();
  await expect(sender.locator('link[rel="icon"][type="image/svg+xml"]')).not.toHaveAttribute(
    "href",
    /M9%2016\.5l5/,
  );
  await sender.goBack();
  await expect(heading).toHaveText(last);
  await sender.goBack();
  await expect(sender).toHaveURL(/\/send$/);
  await expect(sender.getByLabel("Add file")).toBeEnabled();
  await expect(sender.locator("#from")).toHaveValue("");
  await expect(sender.getByText(file.name)).toHaveCount(0);
  await expect(sender.getByRole("region", { name: "Add recipients" })).toHaveCount(0);

  await leave(recipient);
  await goBackTo(recipient, link);
  // The received file may exist nowhere else, so its page asks first.
  await leave(recipient);
  await expect(pill(recipient)).toContainText("What you received is still in this tab.");
  const backAt = async () =>
    (await pill(recipient).getByRole("link", { name: "Go back to it" }).boundingBox())?.x;
  const at = await backAt();
  await clear(recipient).dblclick();
  await expect(pill(recipient)).toContainText("What you received is lost unless saved.");
  await expect(clear(recipient)).toHaveText("Clear anyway");
  expect(await backAt(), "the buttons stay under the pointer").toBe(at);
  await expect(recipient.getByText(file.name)).toHaveCount(1);
  // Not the sender's page: Playwright holds its file input, and with it the page's state (0171).
  const kept = [file.name.split("-räk")[0] ?? "", from];
  if (browserName === "chromium") {
    expect(await inHeap(recipient, kept)).toEqual(kept);
  }
  await clear(recipient).click();
  await expect(pill(recipient)).toHaveCount(0);
  await expect(recipient.getByText(file.name)).toHaveCount(0);
  if (browserName === "chromium") {
    await expect.poll(() => inHeap(recipient, kept)).toEqual([]);
  }

  // The sender's page no longer hosts the link, so going back to it finds nothing.
  await recipient.goBack();
  await expect(recipient.getByText("This link isn't active")).toBeVisible();
});

test("a link with one letter of its key wrong says so on both sides, and the right link still works", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  const mistaken = await demo.open("mistaken");
  await mistaken.goto(mistyped(leaks, link));
  await expect(mistaken.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await expect(
    mistaken.getByText(
      "Part of it may be missing or wrong. Copy the whole link again, or ask the sender to send it again.",
    ),
  ).toBeVisible();
  await expect(mistaken.getByText("The link can't be used")).toBeVisible();
  await expect(mistaken.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(
    sender.getByText(
      "was opened, but part of it seems to be wrong. The link still works, so send them the whole link again.",
    ),
  ).toBeVisible();

  const { bytes } = await receive(demo, "recipient", link, file, "100 KB");
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
});

test("a recipient who reloads while the sender's signals for the page before are on their way still gets the file", async ({
  demo,
  leaks,
  canary,
  observed,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await demo.open("sender");
  let signals = 0;
  // From the offer on, the sender's first signal after its version marker.
  const late = await holdSignal(sender, (m, sent) => sent && m.t === "relay" && ++signals > 1);
  await sender.goto("/send");
  await chooseFile(sender, { name: file.name, mimeType: file.mime, buffer: file.bytes });
  await continueToLinks(sender);
  const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));

  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  await expect.poll(late.held).toBeGreaterThan(0);
  await recipient.reload();
  // Now the server passes them to the new page, ahead of what the sender sends that one.
  await expect
    .poll(async () => (await messages(observed, "recipient", "joined", "frame-received")).length)
    .toBe(2);
  late.release();
  await expect(takeButton(recipient)).toBeVisible({ timeout: 10_000 });
});

test("refuses used, unknown and malformed links", async ({ demo, leaks, canary, baseURL }) => {
  const file = makeFile(leaks, canary, 100_001);
  // Records the sender's notifications, with the page out of focus so it sends them.
  const sender = await openSender(demo, file, "", (page) =>
    page.addInitScript(() => {
      const titles: string[] = [];
      Object.assign(window, {
        titles,
        Notification: class {
          static permission = "granted";
          constructor(title: string) {
            titles.push(title);
          }
          close() {}
        },
      });
      document.hasFocus = () => false;
    }),
  );
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  // A language switch while the link is hosted reaches the delivery notification.
  await choose(sender, "Language", "Svenska");
  const first = await receive(demo, "recipient", link, file, "100 KB");
  expect(sha256Hex(first.bytes)).toBe(sha256Hex(file.bytes));
  await expect
    .poll(() => sender.evaluate(() => (window as unknown as { titles: string[] }).titles))
    .toEqual(["Allt levererat"]);
  await choose(sender, "Språk", "English");
  await expect(delivered(sender, name)).toBeAttached();
  await first.page.context().close();

  const reopened = await demo.open("reopened");
  await reopened.goto(link);
  await expect(reopened.getByText("This link has already been used")).toBeVisible();
  // It may be the person who received it, so the bar doesn't say that nothing was.
  await expect(reopened.getByText("The link can't be used")).toBeVisible();
  await expect(reopened.getByText("Not received")).toHaveCount(0);

  // Well formed, but no sender hosts it: the server refuses.
  const unlistedSecret = canaryKey(canary.fork("unlisted secret")).text;
  leaks.watchKey("unlisted link secret", unlistedSecret);
  const linkId = canary.fork("unlisted link id").bytes(16).toString("base64url");
  const unlisted = await demo.open("unlisted");
  await unlisted.goto(`${baseURL}/r/${linkId}#${unlistedSecret}`);
  await expect(unlisted.getByText("This link isn't active")).toBeVisible();

  const malformed = await demo.open("malformed");
  await malformed.goto("/r/not-a-link#nope");
  await expect(malformed.getByText("This link doesn't work")).toBeVisible();
  await expect(malformed.getByRole("button", { name: /^Traces/ })).toHaveCount(0);
});

// No one joins here, so the sender receives no signaling and the demo fixture's frame checks don't apply.
harness("a held Enter on Remove removes only one recipient", async ({ actor, leaks, canary }) => {
  const demo: Demo = { open: async (name) => (await actor(name)).page };
  // A tall window, where the page ends soon after step 2 unless it leaves room for the glide that
  // continueToLinks checks.
  const sender = await openSender(demo, makeFile(leaks, canary, 10), "", (page) =>
    page.setViewportSize({ width: 1280, height: 1600 }),
  );
  const anna = makeName(leaks, canary, "Anna");
  const erik = makeName(leaks, canary, "Erik");
  const proceed = sender.getByRole("button", { name: "Continue" });
  const who = sender.getByLabel("Who is it for?");
  // Where the name field sits in the window once filling has scrolled it into view. Step 1 gets
  // shorter when the list locks the file, so scrollY changes, but scroll anchoring keeps the view.
  const at = async () => (await who.boundingBox())?.y;
  await who.fill(anna);
  const before = await at();
  await addRecipient(leaks, sender, anna);
  // Step 2 is open and holds a link, so Continue has nothing left to do.
  await expect(proceed).toBeDisabled();
  // The page says the link came, but stays put, and focus stays for the next name.
  await expect(
    sender.locator("p.sr-only[role=status]", {
      hasText: `Waiting for ${anna}'s link to be opened`,
    }),
  ).toBeAttached();
  await expect(sender.getByRole("button", { name: `Copy link for ${anna}` })).toBeInViewport();
  // The bottom bar, which named step 2, now tells the sender to keep the tab open.
  await expect(barText(sender, "Keep the tab open")).toBeInViewport();
  await expect(barText(sender, "Step 2 of 2: Add recipients")).toHaveCount(0);
  await expect(who).toBeFocused();
  expect(await at()).toBe(before);
  await addRecipient(leaks, sender, erik);

  await sender.getByRole("button", { name: `Remove ${anna}` }).focus();
  await sender.keyboard.down("Enter");
  await expect(sender.getByRole("button", { name: `Remove ${erik}` })).toBeFocused();
  await sender.keyboard.down("Enter"); // auto-repeat while held
  await sender.keyboard.up("Enter");
  await expect(recipientRow(sender, anna)).toHaveCount(0);
  await expect(sender.getByRole("button", { name: `Copy link for ${erik}` })).toBeVisible();

  await sender.keyboard.down("Enter");
  await expect(recipientRow(sender, erik)).toHaveCount(0);
  await expect(who).toBeFocused();
  await sender.keyboard.down("Enter"); // the repeat lands on the empty name field
  await sender.keyboard.up("Enter");
  await expect(sender.getByText("Enter a name.")).toHaveCount(0);
  await expect(proceed).toBeEnabled();
});

// How many lines each state's text takes, which would change the card's height, depends on the width.
for (const width of [320, 360, 390]) {
  test(`on a ${width} px phone, Enter in Your name continues, and a card shows its buttons at once and keeps its height until delivered`, async ({
    demo,
    leaks,
    canary,
  }) => {
    const file = makeFile(leaks, canary, 1000);
    const sender = await demo.open("sender");
    await sender.setViewportSize({ width, height: 740 });
    await sender.goto("/send");
    await appReady(sender);
    const from = sender.getByLabel("Your name");
    const who = sender.getByLabel("Who is it for?");
    await from.fill(makeName(leaks, canary, "David"));
    // Nothing to send yet, so Continue is off and Enter does nothing.
    await from.press("Enter");
    await expect(from).toBeFocused();
    await expect(who).toHaveCount(0);
    await chooseFile(sender, { name: file.name, mimeType: file.mime, buffer: file.bytes });
    await from.press("Enter");
    await expect(who).toBeFocused();

    // The safety number's card has the most states.
    await sender.getByRole("radio", { name: "Safety number" }).check();
    const name = makeName(leaks, canary, "Anna");
    await who.fill(name);
    await who.press("Enter");
    const card = recipientRow(sender, name);
    const link = (await card.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
    leaks.watchKey(`link secret for ${name}`, new URL(link).hash.slice(1));
    // Whole, above the bottom bar, with the field for the next name still on screen.
    const copy = card.getByRole("button", { name: `Copy link for ${name}` });
    const bar = sender.locator("[data-page-bar]").filter({ visible: true });
    const gap = async () =>
      ((await bar.boundingBox())?.y ?? 0) -
      ((await copy.boundingBox())?.y ?? 0) -
      ((await copy.boundingBox())?.height ?? 0);
    await expect.poll(gap).toBeGreaterThan(0);
    await expect(who).toBeInViewport({ ratio: 1 });
    await expect(who).toBeFocused();

    // A second card doesn't scroll the page. With less motion a scroll would be done in one frame.
    await sender.emulateMedia({ reducedMotion: "reduce" });
    const second = makeName(leaks, canary, "Bo");
    await who.fill(second);
    const y = () =>
      sender.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(scrollY))));
    const before = await y();
    await who.press("Enter");
    const other = recipientRow(sender, second).getByLabel(`Link for ${second}`, { exact: true });
    leaks.watchKey(
      `link secret for ${second}`,
      new URL((await other.textContent()) ?? "").hash.slice(1),
    );
    expect(await y()).toBe(before);
    await expect(who).toBeInViewport({ ratio: 1 });
    await expect(who).toBeFocused();

    const heights = await card.evaluateHandle((element) => {
      const seen = new Set<number>();
      new ResizeObserver(() => seen.add(element.getBoundingClientRect().height)).observe(element);
      return seen;
    });
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await recipientNumber(recipient);
    for (const scope of [recipient, checkDialog(sender, name)]) {
      await expect(scope.getByText("Do it in a call or face to face")).toBeVisible();
    }
    await checkDialog(sender, name).getByRole("button", { name: "Not now" }).click();
    await card.getByRole("button", { name: `Compare number for ${name}` }).click();
    await checkDialog(sender, name).getByRole("button", { name: "It matches" }).click();
    await expect(card.getByText("Waiting for them to confirm too")).toBeVisible();
    await expect(card.getByText("Direct connection", { exact: true })).toBeVisible();
    await recipient.getByRole("button", { name: "They said it matches" }).click();
    const virusTip = recipient.getByText("Fidant doesn't scan them for viruses.");
    await expect(takeButton(recipient)).toHaveAccessibleDescription(/^Not expecting this\?/);
    await expect(virusTip).toBeHidden();
    const below = () =>
      recipient
        .getByText("This link works once, and only while")
        .evaluate((element) => element.getBoundingClientRect().top + scrollY);
    const offered = await below();
    await download(recipient, file);
    await expect(virusTip).toBeVisible();
    expect(await below()).toBe(offered);
    await expect(delivered(sender, name)).toBeVisible();
    expect(await heights.evaluate((seen) => [...seen])).toHaveLength(1);
  });
}

test("the sender's name must fit with the file name, and stray drops are ignored", async ({
  demo,
  leaks,
  canary,
}) => {
  // A canary file whose name is padded to 884 characters: too long with a 100-character sender name, short enough with a short one.
  const base = canaryFile(canary.fork("long file name"), { size: 5, ext: "bin" });
  const file = leaks.watch({
    ...base,
    name: base.name.replace(/\.bin$/, `${"r".repeat(884 - base.name.length)}.bin`),
  });
  const page = await demo.open("sender");
  await page.goto("/send");
  await appReady(page);
  await page.getByLabel("Your name").fill("x".repeat(100));
  await chooseFile(page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
  await continueToLinks(page);
  // Focus moved on to step 2, so the status region says which file was taken.
  await expect(page.getByRole("status").filter({ hasText: "File chosen:" })).toHaveText(
    `File chosen: ${file.name}, 5 bytes`,
  );
  // Whether a dragover and a drop of what `fill` adds (nothing: no DataTransfer) onto `selector` are cancelled.
  const cancelled = async (selector: string, fill = "") => {
    const results = [];
    for (const type of ["dragover", "drop"]) {
      results.push(
        await page.evaluate(`(() => {
          const dt = ${fill ? "new DataTransfer()" : "null"};
          ${fill};
          const e = new DragEvent("${type}", { bubbles: true, cancelable: true, dataTransfer: dt });
          document.querySelector("${selector}").dispatchEvent(e);
          return e.defaultPrevented;
        })()`),
      );
    }
    return results;
  };
  const someFile = `dt.items.add(new File(["x"], "x.bin"))`;
  const text = `dt.setData("text/plain", "x")`;
  expect(await cancelled("#file", someFile)).toEqual([false, false]);
  expect(await cancelled("#file", text)).toEqual([true, true]);
  expect(await cancelled("#recipient-name", text)).toEqual([false, false]);
  expect(await cancelled("#recipient-name", someFile)).toEqual([true, true]);
  const name = makeName(leaks, canary, "Anna");
  await page.getByLabel("Who is it for?").fill(name);
  await page.getByRole("button", { name: "Add recipient", exact: true }).click();
  await expect(page.getByText("Your name and a file name are too long together")).toBeVisible();
  await expect(page.getByRole("list", { name: "Recipients" })).toHaveCount(0);

  const from = makeName(leaks, canary, "Al");
  await page.getByLabel("Your name").fill(from);
  await expect(page.getByText("Your name and a file name are too long together")).toHaveCount(0);
  const link = await addRecipient(leaks, page, name);
  await expect(page.getByLabel("Your name")).toBeDisabled();

  expect(await cancelled("#from", text)).toEqual([true, true]);
  expect(await cancelled("body")).toEqual([true, true]);

  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  await expect(recipient.getByRole("heading", { name: FILE_OFFER })).toBeVisible();
  await expect(recipient.getByText(`From ${from}`, { exact: true })).toBeVisible();
});

test("the connection line's link to /how keeps a transfer alive on both pages", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  // Allowed but not used, so the delivery still says that it went straight.
  await allowRelay(sender);
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const card = recipientRow(sender, name);
  await card.getByRole("button", { name: `Copy link for ${name}` }).focus();

  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  const download = takeButton(recipient);
  await expect(download).toBeVisible();
  const opened = card.getByText(`${name}'s link has been opened`);
  await expect(opened).toBeVisible();
  // The share buttons are gone, so the status line has the focus one of them held.
  await expect(card.locator("[data-status]")).toBeFocused();

  // A remounted receive page would rejoin from the same URL, so only node identity tells it apart.
  const kept = [await card.elementHandle(), await recipient.locator("#receive h1").elementHandle()];
  for (const [page, scope] of [
    [sender, card],
    [recipient, recipient],
  ] as const) {
    await expect(scope.getByText("Direct connection", { exact: true })).toBeVisible();
    const back = page.url();
    await scope.getByRole("link", { name: "More about how it works" }).click();
    await expect(page).toHaveURL(/\/how\/direct$/);
    await expect(page.locator("main:not([hidden] *) h1").first()).toHaveText(
      "The file goes straight to them, locked",
    );
    await page.goBack();
    await expect(page).toHaveURL(back);
  }
  for (const node of kept) {
    expect(await node.evaluate((n) => n.isConnected)).toBe(true);
  }
  await expect(download).toBeVisible();
  await expect(opened).toBeVisible();

  const more = card.getByRole("link", { name: "More about how it works" });
  await more.focus();
  const downloading = recipient.waitForEvent("download", { timeout: 60_000 });
  await download.click();
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
    timeout: 60_000,
  });
  const bytes = await readFile(await (await downloading).path());
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(card.getByText("Delivered straight to their device")).toBeVisible();
  await expect(card.getByText("It didn't go through our relay.")).toBeVisible();
  await expect(more).toBeFocused();
});

test("sends two files and a secret on one link, to memory and into a picked folder", async ({
  demo,
  leaks,
  canary,
}) => {
  // Over a chunk, so the first file spans CHUNKs, and a small one.
  const files = [
    leaks.watch(canaryFile(canary.fork("first file"), { size: 48 * 1024 + 1 })),
    leaks.watch(canaryFile(canary.fork("second file"), { size: 321 })),
  ];
  const [a, b] = files as [CanaryFile, CanaryFile];
  const extra = leaks.watch(canaryFile(canary.fork("removed file"), { size: 7 }));
  const random = canary.fork("text");
  const text = `${base32Token(random, 40)}\n${base32Token(random, 40)} åäö €`;
  leaks.watchContent("text", text);
  const upload = (file: CanaryFile) => ({
    name: file.name,
    mimeType: file.mime,
    buffer: Buffer.from(file.bytes),
  });

  const sender = await demo.open("sender");
  await sender.goto("/send");
  await appReady(sender);
  const addFile = sender.getByLabel("Add file");
  const listed = sender.locator("#files > li");
  // A pick of 11 files is refused whole.
  await addFile.setInputFiles(
    Array.from({ length: 11 }, (_, i) => ({
      name: `${i}.bin`,
      mimeType: "application/octet-stream",
      buffer: Buffer.from([i]),
    })),
  );
  const fileError = sender.locator("#file-error");
  const noneAdded = "None of the files you just chose were added.";
  await expect(fileError).toHaveText(
    `One send holds up to 10 items, files and secrets together. Choose fewer files, or remove some. ${noneAdded}`,
  );
  await expect(listed).toHaveCount(0);
  // So is a pick with a file that can't be sent, and the error says which when there are others.
  const refused = { name: "x   y.txt", mimeType: "text/plain", buffer: Buffer.from("x") };
  await addFile.setInputFiles(refused);
  await expect(fileError).toHaveText(/^This file name contains .* try again\.$/);
  await addFile.setInputFiles([upload(a), refused]);
  await expect(fileError).toHaveText(/^x\?y\.txt: This file name contains /);
  await expect(fileError).toContainText(noneAdded);
  await expect(listed).toHaveCount(0);
  // Two at once, then one more, which goes again.
  await addFile.setInputFiles([upload(a), upload(b)]);
  await addFile.setInputFiles(refused);
  await expect(fileError).toHaveText(/^x\?y\.txt: .* try again\.$/);
  await addFile.setInputFiles(upload(extra));
  await expect(listed).toHaveCount(3);
  await sender.getByRole("button", { name: `Remove ${extra.name}` }).click();
  await expect(listed).toHaveCount(2);
  await expect(listed.nth(0)).toContainText(a.name);
  await expect(listed.nth(1)).toContainText(b.name);
  await sender.getByRole("button", { name: "Add secret" }).click();
  await sender.getByLabel("Your secret").fill(text);
  const hash = await bundleHash([
    a,
    b,
    { name: TEXT_NAME, mime: TEXT_TYPE, bytes: Buffer.from(text) },
  ]);
  const traces = await openTraces(sender);
  await expect(traces).toContainText(hash);
  // The whole send's size would show the secret's length beside the files' sizes (FID-781).
  await expect(traces).not.toContainText("bytes");
  const totals = await recordTotals(sender);
  await sender.getByRole("button", { name: "Close" }).click();
  await continueToLinks(sender);
  const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Erik")];
  const [toMemory, toFolder] = [
    await addRecipient(leaks, sender, names[0] ?? ""),
    await addRecipient(leaks, sender, names[1] ?? ""),
  ];
  // The items are fixed once a link is made.
  await expect(sender.getByRole("button", { name: /^Remove (secret|fidant-)/ })).toHaveCount(0);

  // Without a folder picker, every item goes to memory: each file with its own Download.
  const memory = await demo.open("recipient");
  await memory.goto(toMemory);
  await takeButton(memory).click();
  await expect(memory.getByText("We checked it: this is exactly what was sent.")).toBeVisible({
    timeout: 60_000,
  });
  await expect(memory.getByText(hash)).toBeVisible();
  await expect(memory.getByText("It came straight from the sender's device")).toBeVisible();
  const downloads = memory.getByRole("link", { name: /^Download(ed)?$/ });
  await expect(downloads).toHaveCount(2);
  for (const [i, file] of files.entries()) {
    const saving = memory.waitForEvent("download");
    await downloads.nth(i).click();
    const saved = await saving;
    expect(saved.suggestedFilename().normalize()).toBe(file.name);
    expect(sha256Hex(await readFile(await saved.path()))).toBe(sha256Hex(file.bytes));
  }
  const shown = memory.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => shown.evaluate((el) => el.textContent)).toBe(text);
  await expect(memory.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(
    memory.getByText("The secret isn't saved anywhere. Copy it before you close this tab."),
  ).toBeVisible();

  // With one, both files go into the picked folder, beside a file of the first one's name.
  const folder = await demo.open("folder");
  await folder.context().addInitScript(fakeFolderPicker);
  await folder.goto(toFolder);
  await folder.evaluate((taken) => {
    const { folder } = globalThis as { folder?: Record<string, number[]> };
    if (folder) {
      folder[taken] = [];
    }
  }, a.name);
  await takeButton(folder).click();
  await expect(folder.getByText("Saved in the folder you chose")).toHaveCount(2, {
    timeout: 60_000,
  });
  const second = a.name.replace(/(\.[^.]+)$/, " (1)$1");
  await expect(folder.getByText("Saved in the folder you chose")).toHaveText([
    `Saved in the folder you chose, as ${second}`,
    "Saved in the folder you chose",
  ]);
  const written = await folder.evaluate(
    () => (globalThis as { folder?: Record<string, number[]> }).folder ?? {},
  );
  const hex = Object.entries(written).map(([name, bytes]) => [
    name,
    Buffer.from(bytes).toString("hex"),
  ]);
  expect(Object.fromEntries(hex)).toEqual({
    [a.name]: "",
    [second]: Buffer.from(a.bytes).toString("hex"),
    [b.name]: Buffer.from(b.bytes).toString("hex"),
  });
  const inFolder = folder.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => inFolder.evaluate((el) => el.textContent)).toBe(text);
  for (const name of names) {
    await expect(delivered(sender, name)).toBeAttached();
  }
  await expect(
    sender
      .getByRole("status")
      .getByText("Every link has delivered what you sent. You can close this tab.", {
        exact: true,
      }),
  ).toBeAttached();
  // The files and the secret each have a line, with where they are and for how long.
  for (const [page, lines] of [
    [
      sender,
      [
        "Recipient, Disk, until deleted: The files this page sent, checked on arrival.",
        "Recipient, Memory, until tab closes: The secret, checked on arrival.",
      ],
    ],
    [
      memory,
      [
        "Recipient, Disk, until deleted: What you save, where you save it.",
        "Recipient, Memory, until tab closes: The secret, in this page's memory.",
      ],
    ],
  ] as const) {
    const log = await openTraces(page);
    for (const line of lines) {
      await expect(log).toContainText(line);
    }
  }
  // Progress counts the files alone.
  expect(await totals()).toEqual([a.bytes.length + b.bytes.length]);
});

test("asks before the tab closes until each file held in it is downloaded", async ({
  demo,
  leaks,
  canary,
}) => {
  const files = [
    leaks.watch(canaryFile(canary.fork("first file"), { size: 2048 })),
    leaks.watch(canaryFile(canary.fork("second file"), { size: 321 })),
  ];
  const sender = await demo.open("sender");
  await sender.goto("/send");
  await appReady(sender);
  await sender.getByLabel("Add file").setInputFiles(
    files.map((file) => ({
      name: file.name,
      mimeType: file.mime,
      buffer: Buffer.from(file.bytes),
    })),
  );
  await continueToLinks(sender);
  const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));

  const page = await demo.open("recipient");
  await page.goto(link);
  await takeButton(page).click();
  // Narrow, so the sentence above the buttons takes two lines.
  await page.setViewportSize({ width: 390, height: 844 });
  const downloads = page.getByRole("link", { name: /^Download(ed)?$/ });
  await expect(downloads).toHaveCount(2, { timeout: 60_000 });
  const places = () => Promise.all([0, 1].map((i) => downloads.nth(i).boundingBox()));
  const before = await places();
  const check = page.locator('link[rel="icon"][type="image/svg+xml"][href*="M9%2016.5l5"]');

  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  const reload = () => page.evaluate(() => setTimeout(() => location.reload()));
  const says = page.getByRole("status").filter({ hasText: / saved yet\. |Nothing left/ });
  for (const [i, [words, next]] of [
    [
      "2 files aren't saved yet. Download them before you close this tab.",
      "Press Download for each file",
    ],
    [
      "One file isn't saved yet. Download it before you close this tab.",
      "Press Download to save the file",
    ],
  ].entries()) {
    await reload();
    await expect.poll(() => dialogs.length).toBe(i + 1);
    await expect(says).toHaveText(words ?? "");
    await expect(barText(page, "Received but not saved yet")).toBeVisible();
    await expect(barText(page, next ?? "")).toBeVisible();
    await expect(check).toHaveCount(0);
    const saving = page.waitForEvent("download");
    await downloads.nth(i).click();
    await (await saving).path();
    await expect(downloads.nth(i)).toHaveText(/Downloaded/, { useInnerText: true });
  }
  await expect(says).toHaveText("Nothing left to download.");
  await expect(barText(page, "Download complete")).toBeVisible();
  await expect(check).toHaveCount(1);
  expect(await places(), "no button moved").toEqual(before);
  const again = page.waitForEvent("download");
  await downloads.first().click();
  expect((await again).suggestedFilename().normalize()).toBe(files[0]?.name);
  // Not a real reload: once a question was dismissed, Playwright's Firefox ignores one on any page.
  expect(await closing(page), "no question once downloaded").toBe(false);
  expect(dialogs).toEqual(["beforeunload", "beforeunload"]);
});
