import { readFile } from "node:fs/promises";
import { TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import type { Locator, Page } from "@playwright/test";
import {
  allowRelay,
  appReady,
  barText,
  canaryFile,
  canaryKey,
  choose,
  chooseFile,
  continueToLinks,
  delivered,
  expect,
  expectStepAtTop,
  fakeFolderPicker,
  test as harness,
  makeName,
  openTraces,
  recipientRow,
  recordTotals,
} from "../src/fixtures.ts";
import { base32Token, type CanaryFile } from "../src/leaks/canary.ts";
import {
  addRecipient,
  addressFor,
  bundleHash,
  type Demo,
  download,
  FILE_OFFER,
  MiB,
  makeFile,
  messages,
  openSender,
  receive,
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

/** Measures step 2 (the region `recipients`) against the window, and step 3, whose heading is `links`. */
async function measureSteps(recipients: Locator, links: Locator) {
  const step2 = await recipients.evaluate((step) => step.getBoundingClientRect().height);
  const step3 = await links.evaluate((heading) => {
    const step = heading.closest("section");
    if (!step) {
      throw new Error("Share the links is in no section");
    }
    return {
      view: window.innerHeight,
      margin: parseFloat(getComputedStyle(step).scrollMarginTop),
      linksTop: step.getBoundingClientRect().top,
    };
  });
  return { step2, ...step3 };
}

/**
 * Whether step 2 still fills the window below the header, so step 3 waits below the fold. Step 2's
 * min-height leaves room for the header by the same 4rem as step 3's scroll margin.
 */
async function step2Fills(recipients: Locator, links: Locator): Promise<boolean> {
  const { step2, view, margin } = await measureSteps(recipients, links);
  return step2 >= view - margin - 1;
}

/**
 * Records step 3's top, step 2's height and the scroll position on each scroll, before the page
 * reacts to it, and on each resize of step 2, after the page has scrolled back.
 */
async function recordSteps(recipients: Locator, links: Locator) {
  const step2 = await recipients.elementHandle();
  return links.evaluateHandle((heading, step2) => {
    const step3 = heading.closest("section");
    if (!step3) {
      throw new Error("Share the links is in no section");
    }
    const samples: { top: number; h2: number; y: number }[] = [];
    const sample = () => {
      samples.push({
        top: step3.getBoundingClientRect().top,
        h2: step2.getBoundingClientRect().height,
        y: scrollY,
      });
    };
    // On the document, so it runs before the page's own listener on the window.
    document.addEventListener("scroll", sample, { passive: true });
    const observer = new ResizeObserver(sample);
    observer.observe(step2);
    return {
      samples,
      stop: () => {
        document.removeEventListener("scroll", sample);
        observer.disconnect();
      },
    };
  }, step2);
}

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
  // The tab's icon shows the check, on both sides.
  for (const page of [sender, ...received.map(({ page }) => page)]) {
    await expect(tabIcon(page)).toHaveAttribute("href", /^data:image\/svg.*M9%2016\.5l5/);
  }
  const cards = names.map((name) => recipientRow(sender, name));
  for (const scope of [...cards, ...received.map(({ page }) => page)]) {
    await expect(scope.getByText("Direct connection", { exact: true })).toBeVisible();
    // The receive page also explains the connection, with nothing to open.
    if (!cards.some((card) => card === scope)) {
      await expect(
        scope.getByText("The file goes straight between the two devices."),
      ).toBeVisible();
    }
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
    page.addInitScript(() => {
      class AskingNotification {
        static permission: NotificationPermission = "default";
        static requestPermission(answer?: (permission: NotificationPermission) => void) {
          AskingNotification.permission = "granted";
          answer?.("granted");
          return Promise.resolve<NotificationPermission>("granted");
        }
        close() {}
      }
      Object.assign(window, { Notification: AskingNotification });
    }),
  );
  const hosts = async () => await messages(observed, "sender", "host");
  const addSecret = sender.getByRole("button", { name: "Add secret" });
  await expect(sender.getByText(first.name, { exact: true })).toBeVisible();
  const anna = makeName(leaks, canary, "Anna");
  const firstLink = await addRecipient(leaks, sender, anna);
  // Step 2 still fills the window, so step 3 waits below the fold.
  const recipients = sender.getByRole("region", { name: "Add recipients" });
  const links = sender.getByRole("heading", { name: "Share the links" });
  await expect(links).not.toBeInViewport();
  await expect.poll(() => step2Fills(recipients, links)).toBe(true);
  const again = sender.getByRole("button", { name: "Send a new file or secret" });
  // Only once nothing is on its way.
  await expect(again).toHaveCount(0);
  // Step 2's Continue leads to the links until the sender has reached them and one of them moves.
  const toLinks = recipients.getByRole("button", { name: "Continue" });
  await expect(toLinks).toBeEnabled();
  // On its way, so the file can't be swapped for a secret until the new send below. The header's
  // Send shows a live dot only once step 3's heading has been on screen.
  await expect(addSecret).toBeDisabled();
  const liveDot = sender
    .locator("header nav")
    .getByRole("link", { name: "Send", exact: true })
    .locator(".animate-ping");
  await expect(liveDot).toHaveCount(0);
  // Into view, centred, so step 3's top stays short of the top and step 2 keeps its height.
  await links.scrollIntoViewIfNeeded();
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
  // Step 3 is still below the fold, so Continue still leads there.
  await expect(toLinks).toBeEnabled();
  // Paging down from Continue until step 3 reaches the top turns Continue off under the focus,
  // which goes to the first card, as a click would send it, not to the page. The card has
  // delivered and has no button left, so its status line takes it.
  await toLinks.focus();
  await expect(async () => {
    await sender.keyboard.press("PageDown");
    await expect(toLinks).toBeDisabled({ timeout: 500 });
  }).toPass();
  await expect(
    sender.locator("[data-status]", { hasText: `Delivered through ${anna}'s link` }),
  ).toBeFocused();
  // Reaching step 3 closes the gap below step 2.
  // Step 2 drops its min-height, so nothing but its own content holds step 3 below the fold. Its
  // height isn't compared with the window: its content alone can be as tall as the window.
  await expect(recipients).toHaveCSS("min-height", "0px");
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
  await again.click();
  await expect(sender.getByLabel("Add file")).toBeFocused();
  const frames = () =>
    sender.evaluate(() => (window as unknown as { newSendFrames: Frames }).newSendFrames);
  await expect.poll(async () => (await frames()).done).toBe(true);
  expect((await frames()).seen).toBe(false);
  // Cleared, so a secret can be added again.
  await expect(addSecret).toBeVisible();
  await expect(sender.getByText(first.name)).toHaveCount(0);
  await expect(links).toHaveCount(0);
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
  // Each choice is back to its default.
  await expect(who).toHaveValue("");
  await expect(sender.getByRole("radio", { name: "Link", exact: true })).toBeChecked();
  await expect(useEmail).toHaveCount(mail ? 1 : 0);
  if (mail) {
    await expect(useEmail).not.toBeChecked();
  }
  await expect(address).toHaveCount(0);
  await expect(sender.locator("#allow-relay")).not.toBeChecked();
  // Taller than step 2's own content, which the request form made nearly as tall as the default
  // window, so the gap below it that the wheel closes below is more than the test's 100 px.
  await sender.setViewportSize({ width: 1280, height: 900 });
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
  // A new send's first link brings back the tall step 2, so step 3 waits below the fold again.
  await expect(links).not.toBeInViewport();
  await expect.poll(() => step2Fills(recipients, links)).toBe(true);
  // Wheeling down to step 3's heading closes the gap, and the page scrolls back by as much, so the
  // heading doesn't move.
  const { step2: tall, view, margin, linksTop } = await measureSteps(recipients, links);
  const recorder = await recordSteps(recipients, links);
  await sender.mouse.move((sender.viewportSize()?.width ?? 0) / 2, view / 2);
  await sender.mouse.wheel(0, linksTop - margin);
  const samples = () => recorder.evaluate((r) => r.samples);
  await expect.poll(async () => (await samples()).some((s) => s.h2 < tall - 1)).toBe(true);
  await recorder.evaluate((r) => r.stop());
  const recorded = await samples();
  const shut = recorded.findIndex((s) => s.h2 < tall - 1);
  const before = recorded[shut - 1];
  const after = recorded[shut];
  if (!before || !after) {
    throw new Error("no sample from before the gap closed");
  }
  expect(before.h2 - after.h2).toBeGreaterThan(100);
  // Within 2 px, as expectStepAtTop allows: WebKit scrolls by whole pixels.
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
  expect(Math.abs(before.y - after.y - (before.h2 - after.h2))).toBeLessThanOrEqual(2);
  await expectStepAtTop(links);
  await expect.poll(() => step2Fills(recipients, links)).toBe(false);
  // Reached step 3 before any link started, so Continue still leads there until one does.
  await expect(toLinks).toBeEnabled();
  expect(secondLink).not.toBe(firstLink);
  const { bytes } = await receive(demo, "recipient-2", secondLink, second, "2.0 KB", from);
  expect(sha256Hex(bytes)).toBe(sha256Hex(second.bytes));
  await expect(delivered(sender, bo)).toBeAttached();
  // A link has moved, so Continue no longer leads to step 3.
  await expect(toLinks).toBeDisabled();
  // The first link was dropped with the list.
  const late = await demo.open("recipient-3");
  await late.goto(firstLink);
  await expect(late.getByText("This link isn't active")).toBeVisible();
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
  // A tall window, where the page ends soon after the last step unless that step leaves room for
  // the glides (continueToLinks checks step 2's, and step 3's is below).
  const sender = await openSender(demo, makeFile(leaks, canary, 10), "", (page) =>
    page.setViewportSize({ width: 1280, height: 1600 }),
  );
  const anna = makeName(leaks, canary, "Anna");
  const erik = makeName(leaks, canary, "Erik");
  // Step 1's Continue comes first; step 2 has its own.
  const proceed = sender.getByRole("button", { name: "Continue" }).first();
  const recipients = sender.getByRole("region", { name: "Add recipients" });
  const toLinks = recipients.getByRole("button", { name: "Continue" });
  const who = sender.getByLabel("Who is it for?");
  const links = sender.getByRole("heading", { name: "Share the links" });
  await expect(toLinks).toBeDisabled();
  // Where the name field sits in the window once filling has scrolled it into view. Step 1 gets
  // shorter when the list locks the file, so scrollY changes, but scroll anchoring keeps the view.
  const at = async () => (await who.boundingBox())?.y;
  await who.fill(anna);
  const before = await at();
  await addRecipient(leaks, sender, anna);
  // Step 2 is open and holds a link, so step 1's Continue has nothing left to do.
  await expect(proceed).toBeDisabled();
  // The first link opens step 3 and says so, but the page stays put and focus stays for the next name.
  await expect(links).toBeAttached();
  await expect(sender.getByRole("status").filter({ hasText: "Step 3 of 3" })).toHaveText(
    "Step 3 of 3: Share the links",
  );
  // The bottom bar, which named step 2, now tells the sender to keep the tab open.
  await expect(barText(sender, "Keep the tab open")).toBeInViewport();
  await expect(barText(sender, "Step 2 of 3: Add recipients")).toHaveCount(0);
  await expect(who).toBeFocused();
  expect(await at()).toBe(before);
  // Step 2 still fills the window, so step 3 waits below the fold.
  await expect(links).not.toBeInViewport();
  await expect.poll(() => step2Fills(recipients, links)).toBe(true);
  // Step 2's Continue glides to step 3 and moves on to its first button, and the gap below step 2
  // closes with step 3 still at the top.
  await toLinks.click();
  await expectStepAtTop(links);
  await expect.poll(() => step2Fills(recipients, links)).toBe(false);
  await expect(sender.getByRole("button", { name: `Copy link for ${anna}` })).toBeFocused();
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
  await expect(toLinks).toBeDisabled();
  await expect(links).toHaveCount(0);
  // With every link gone, the next first link brings back the tall step 2.
  await addRecipient(leaks, sender, makeName(leaks, canary, "Cleo"));
  await expect.poll(() => step2Fills(recipients, links)).toBe(true);
});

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
  await expect(page.getByText("Your name and the file name are too long together")).toBeVisible();
  await expect(page.getByRole("list", { name: "Recipients" })).toHaveCount(0);

  const from = makeName(leaks, canary, "Al");
  await page.getByLabel("Your name").fill(from);
  await expect(page.getByText("Your name and the file name are too long together")).toHaveCount(0);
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
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  const download = takeButton(recipient);
  await expect(download).toBeVisible();
  const card = recipientRow(sender, name);
  const opened = card.getByText(`${name}'s link has been opened`);
  await expect(opened).toBeVisible();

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

  const downloading = recipient.waitForEvent("download", { timeout: 60_000 });
  await download.click();
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
    timeout: 60_000,
  });
  const bytes = await readFile(await (await downloading).path());
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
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
  await expect(
    sender.getByText(
      "One send holds up to 10 items, and one of them can be a secret. Choose fewer files, or remove some.",
    ),
  ).toBeVisible();
  await expect(listed).toHaveCount(0);
  // Two at once, then one more, which goes again.
  await addFile.setInputFiles([upload(a), upload(b)]);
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
  const downloads = memory.getByRole("link", { name: "Download", exact: true });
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
  const written = await folder.evaluate(
    () => (globalThis as { folder?: Record<string, number[]> }).folder ?? {},
  );
  const hex = Object.entries(written).map(([name, bytes]) => [
    name,
    Buffer.from(bytes).toString("hex"),
  ]);
  expect(Object.fromEntries(hex)).toEqual({
    [a.name]: "",
    [a.name.replace(/(\.[^.]+)$/, " (1)$1")]: Buffer.from(a.bytes).toString("hex"),
    [b.name]: Buffer.from(b.bytes).toString("hex"),
  });
  const inFolder = folder.getByRole("region", { name: "The secret", exact: true });
  await expect.poll(() => inFolder.evaluate((el) => el.textContent)).toBe(text);
  for (const name of names) {
    await expect(delivered(sender, name)).toBeAttached();
  }
  // Progress counts the files alone.
  expect(await totals()).toEqual([a.bytes.length + b.bytes.length]);
});
