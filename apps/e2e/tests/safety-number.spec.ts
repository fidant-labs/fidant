// The safety number: both pages show the same number, each side confirms it from the mouse or the
// keyboard, and a number that differs, expires or fails five times sends nothing. A recipient page
// never reconnects or skips the check by itself.

import { maskAddress } from "@fidant/protocol";
import type { Page } from "@playwright/test";
import {
  clearFinished,
  delivered,
  expect,
  makeName,
  openTraces,
  recipientRow,
  tabTo,
} from "../src/fixtures.ts";
import type { Signal } from "../src/interpose.ts";
import {
  addEmailed,
  addRecipient,
  addressFor,
  CUT_OFF,
  cardHeights,
  checkDialog,
  download,
  enterCode,
  FILE_OFFER,
  MISMATCHED,
  MISMATCHED_BEFORE,
  makeFile,
  NUMBER,
  openSender,
  receive,
  recipientNumber,
  requestCode,
  senderNumber,
  sha256Hex,
  takeButton,
  test,
  watchToken,
} from "../src/transfer.ts";

// Each test's transfers and the leak scan after it can take longer than Playwright's default.
test.describe.configure({ timeout: 90_000 });

/** Both pages show the same safety number; returns it. */
async function sameNumber(sender: Page, name: string, recipient: Page): Promise<string> {
  const theirs = await recipientNumber(recipient);
  await expect.poll(() => senderNumber(sender, name)).toBe(theirs);
  return theirs;
}

/** The recipient says the numbers differ; both pages say so and nothing was offered. */
async function differ(sender: Page, name: string, recipient: Page): Promise<void> {
  await recipient.getByRole("button", { name: "They said it differs" }).click();
  await expect(recipient.getByRole("heading", { name: "The numbers didn't match" })).toBeVisible();
  const card = recipientRow(sender, name);
  await expect(card.getByText("The link still works. Ask them to press Try again")).toBeVisible();
  await expect(card.getByText(MISMATCHED, { exact: true })).toBeVisible();
  await expect(takeButton(recipient)).toHaveCount(0);
}

test.describe("safety number", () => {
  test("an emailed recipient and the sender see the same safety number, the file waits for both, and the card keeps its height", async ({
    demo,
    leaks,
    canary,
  }) => {
    test.skip(!process.env.FIDANT_E2E_MAILPIT, "needs Mailpit");
    const file = makeFile(leaks, canary, 100_001);
    const sender = await openSender(demo, file);
    const name = makeName(leaks, canary, "Anna");
    // At 320 px "Code entered:" wraps before this address in English, and "Email sent to" doesn't.
    const to = addressFor(canary, "Anna").replace("example.com", "team.example.com");
    // The email goes out too fast to stop at, so each change of the page reads the card.
    await sender.setViewportSize({ width: 320, height: 800 });
    const sending = await sender.evaluateHandle(() => {
      const seen = new Set<string>();
      new MutationObserver(() => {
        const card = document.querySelector("#recipients li:has([data-status])");
        const mail = card?.querySelector("p[data-verified]")?.textContent?.split(" ")[0];
        const share = [...(card?.querySelectorAll("button[aria-label*='link for']") ?? [])];
        if (card && mail) {
          seen.add(
            JSON.stringify({
              mail,
              height: Number(card.getBoundingClientRect().height.toFixed(2)),
              link: card.innerHTML.includes("/r/"),
              shown: share.some((b) =>
                b.parentElement?.checkVisibility({ visibilityProperty: true }),
              ),
              enabled: share.some((b) => b.matches(":enabled")),
            }),
          );
        }
      }).observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      });
      return seen;
    });
    const emailed = await addEmailed(leaks, sender, name, to, "", true);
    const seen = await sending.evaluate((seen) => [...seen].map((read) => JSON.parse(read)));
    const heights = await cardHeights(sender);
    const height = heights["English, 320 px"];
    expect(seen).toEqual([
      { mail: "Emailing", height, link: false, shown: false, enabled: false },
      { mail: "Email", height, link: true, shown: true, enabled: true },
    ]);
    const recipient = await demo.open("recipient");
    await recipient.goto(emailed.link);
    const code = await requestCode(recipient, to);
    await expect(
      recipientRow(sender, name).getByText(`Code sent to ${maskAddress(to)}`),
    ).toBeVisible();
    expect(await cardHeights(sender), "code sent").toEqual(heights);
    await enterCode(recipient, code);
    await sameNumber(sender, name, recipient);
    await watchToken(leaks, recipient, emailed, name);
    await expect(recipient.getByRole("heading", { name: "Safety number" })).toBeFocused();
    await expect(recipient.getByText("Read this number to the sender.")).toBeVisible();
    await expect(
      checkDialog(sender, name).getByText(
        `Ask ${name} to read the number on their screen. Does it match?`,
      ),
    ).toBeVisible();

    await checkDialog(sender, name).getByRole("button", { name: "It matches" }).click();
    await expect(
      recipientRow(sender, name).getByText("Waiting for them to confirm too"),
    ).toBeVisible();
    // The sender's click alone sends nothing about the file.
    await expect(takeButton(recipient)).toHaveCount(0);
    await expect(recipient.getByRole("heading", { name: "Safety number" })).toBeVisible();
    await expect(
      recipientRow(sender, name).getByText(`Code entered: ${maskAddress(to)}`),
    ).toBeVisible();
    expect(await cardHeights(sender), "code entered, during the check").toEqual(heights);

    await recipient.getByRole("button", { name: "They said it matches" }).click();
    await expect(recipient.getByRole("heading", { name: FILE_OFFER })).toBeVisible({
      timeout: 30_000,
    });
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(delivered(sender, name)).toBeAttached();
    expect(await cardHeights(sender), "delivered").toEqual(heights);
    // Clearing the finished transfer takes the link's token (watchToken) with it.
    await clearFinished(recipient, true);
    expect(await recipient.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
  });

  test("it differs: nothing is offered, and the warning stays through later joins until a new number matches", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const first = await sameNumber(sender, name, recipient);
    const dialog = checkDialog(sender, name);
    await expect(dialog.getByText(MISMATCHED_BEFORE)).toHaveCount(0);
    await sender.evaluate((sentence) => {
      const g = Object.assign(globalThis, { announced: 0 });
      new MutationObserver((changes) => {
        for (const { type, target, addedNodes } of changes) {
          for (const node of type === "characterData" ? [target] : addedNodes) {
            g.announced += node.textContent?.includes(sentence) ? 1 : 0;
          }
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    }, MISMATCHED);
    await differ(sender, name, recipient);
    const card = recipientRow(sender, name);
    const warning = card.getByText(MISMATCHED, { exact: true });
    // The warning came while the dialog kept the card out of reach, so the line that takes focus says it too.
    const status = card.locator("[data-status]");
    await expect(status).toBeFocused();
    await expect(status).toHaveAccessibleDescription(MISMATCHED);

    await recipient.getByRole("button", { name: "Try again" }).click();
    const second = await sameNumber(sender, name, recipient);
    expect(second).not.toBe(first);
    await expect(warning).toBeVisible();
    // Heard with the title, and before the number.
    await expect(dialog.getByRole("heading")).toHaveAccessibleDescription(MISMATCHED_BEFORE);
    await expect(dialog).toContainText(/check every digit\.\s*\d{3} \d{3}/);

    // Whoever joined leaves, and someone joins again.
    await recipient.close();
    await expect(dialog).toBeHidden();
    await expect(warning).toBeVisible();
    const other = await demo.open("other-recipient");
    await other.goto(link);
    await sameNumber(sender, name, other);
    await expect(warning).toBeVisible();
    await other.getByRole("button", { name: "They said it matches" }).click();
    await expect(warning).toBeVisible();
    await dialog.getByRole("button", { name: `It matches for ${name}` }).click();
    await expect(takeButton(other)).toBeVisible();
    await expect(warning).toHaveCount(0);
    await expect(status).toHaveAccessibleDescription("");
    expect(await sender.evaluate(() => (globalThis as { announced?: number }).announced)).toBe(1);
  });

  test("the recipient answers from the keyboard: focus stays and the wait is announced", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await sameNumber(sender, name, recipient);
    expect(await recipient.locator("#receive [role=status]:empty").count()).toBeGreaterThan(0);

    const matches = recipient.getByRole("button", { name: "They said it matches" });
    // As in the sender's dialog, Tab skips the answer buttons for the number's first half second.
    await expect(matches).toBeEnabled();
    await tabTo(recipient, matches);
    await recipient.keyboard.press("Enter");
    await expect(recipient.getByRole("heading", { name: "Safety number" })).toBeFocused();
    await expect(
      recipient.locator("[role=status]", {
        hasText: "Waiting for the sender to say it matches too.",
      }),
    ).toBeVisible();
  });

  test("the sender answers from the keyboard: the dialog names the recipient, focus goes to the card and the wait is announced", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await sameNumber(sender, name, recipient);
    const card = recipientRow(sender, name);

    const dialog = checkDialog(sender, name);
    await expect(dialog.getByRole("button", { name: `It differs for ${name}` })).toBeVisible();
    const matches = dialog.getByRole("button", { name: `It matches for ${name}` });
    // The answer buttons are disabled for the dialog's first half second, and Tab skips them until then.
    await expect(matches).toBeEnabled();
    await tabTo(sender, matches);
    await sender.keyboard.press("Enter");
    const status = card.locator("[data-status]");
    await expect(status).toBeFocused();
    await expect(status).toHaveAttribute("aria-live", "polite");
    await expect(status).toHaveText("Waiting for them to confirm too");
  });

  test("the sender saying it differs stops both pages", async ({ demo, leaks, canary }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await sameNumber(sender, name, recipient);
    await checkDialog(sender, name).getByRole("button", { name: "It differs" }).click();
    await expect(
      recipient.getByRole("heading", { name: "The numbers didn't match" }),
    ).toBeVisible();
    const card = recipientRow(sender, name);
    await expect(card.getByText("The link still works. Ask them to press Try again")).toBeVisible();
    await expect(card.getByText(MISMATCHED, { exact: true })).toBeVisible();
    await expect(takeButton(recipient)).toHaveCount(0);
  });

  test("two recipients each see their own number", async ({ demo, leaks, canary }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const names = [makeName(leaks, canary, "Anna"), makeName(leaks, canary, "Erik")];
    // Both are added before either link is opened: the dialog is modal and shows one at a time.
    const links: string[] = [];
    for (const name of names) {
      links.push(await addRecipient(leaks, sender, name, true));
    }
    // The Traces panel, open beside the page on this wide screen, leaves Escape to the dialog.
    // openSender closed it.
    await expect(sender.getByRole("dialog", { name: "Traces" })).toHaveCount(0);
    const traces = await openTraces(sender);
    await expect(traces).toBeVisible();
    const pages: Page[] = [];
    const numbers: string[] = [];
    for (const [i, name] of names.entries()) {
      const page = await demo.open(`recipient-${i + 1}`);
      await page.goto(links[i] as string);
      pages.push(page);
      numbers.push(await sameNumber(sender, name, page));
      // Put it off, so the dialog is free for the next recipient: once with Escape, once with the button.
      if (i === 0) {
        await sender.keyboard.press("Escape");
      } else {
        await checkDialog(sender, name).getByRole("button", { name: "Not now" }).click();
      }
      await expect(checkDialog(sender, name)).toHaveCount(0);
    }
    await expect(traces).toBeVisible();
    // Six digits from each connection's own fingerprints: a clash is one chance in a million.
    expect(numbers[0]).not.toBe(numbers[1]);
    // Reopening a card's check shows that recipient's number again.
    for (const [i, name] of names.entries()) {
      await recipientRow(sender, name)
        .getByRole("button", { name: `Compare number for ${name}` })
        .click();
      expect(await senderNumber(sender, name)).toBe(numbers[i]);
      await checkDialog(sender, name).getByRole("button", { name: "Not now" }).click();
    }
  });

  test("a recipient who reloads mid-check gets a new number on both sides", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const first = await sameNumber(sender, name, recipient);
    const card = recipientRow(sender, name);
    const cut = card.getByText(CUT_OFF, { exact: true });
    await expect(cut).toHaveCount(0);
    await recipient.reload();
    const second = await sameNumber(sender, name, recipient);
    expect(second).not.toBe(first);

    // The card says that the first check was cut off, and goes on saying it, but not as a warning.
    await expect(cut).toBeVisible();
    await expect(checkDialog(sender, name).getByText(MISMATCHED_BEFORE)).toHaveCount(0);
    await recipient.close();
    const status = card.locator("[data-status]");
    await expect(status).toHaveText(`Waiting for ${name}'s link to be opened again`);
    await expect(status).toBeFocused();
    await expect(status).toHaveAccessibleDescription(CUT_OFF);
    await expect(card.getByText(MISMATCHED)).toHaveCount(0);
  });

  test("five failed checks, a reload among them, end the link", async ({ demo, leaks, canary }) => {
    test.setTimeout(120_000);
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    for (let i = 1; i <= 5; i++) {
      await sameNumber(sender, name, recipient);
      if (i === 2) {
        // A reload drops the attempt, which counts like a check that differs.
        await recipient.reload();
      } else if (i < 5) {
        await differ(sender, name, recipient);
        await recipient.getByRole("button", { name: "Try again" }).click();
      }
    }
    await recipient.getByRole("button", { name: "They said it differs" }).click();
    const card = recipientRow(sender, name);
    await expect(
      card.getByText(
        "The check failed 5 times, so this link no longer works. Add the recipient under another name for a new link.",
      ),
    ).toBeVisible();
    await expect(card.getByText(MISMATCHED, { exact: true })).toBeVisible();
    await expect(recipientRow(sender, name).getByRole("button", { name: /^Copy/ })).toHaveCount(0);
    await recipient.getByRole("button", { name: "Try again" }).click();
    await expect(recipient.getByRole("heading", { name: "This link isn't active" })).toBeVisible();

    // What the card advises works, and leaves the warning where it was.
    const fresh = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna again"), true);
    expect(fresh).not.toBe(link);
    await expect(card.getByText(MISMATCHED, { exact: true })).toBeVisible();
  });

  test("an unconfirmed safety number ends 5 minutes after it opens", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10), "", (page) =>
      page.clock.install(),
    );
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const number = await sameNumber(sender, name, recipient);
    await expect(recipient.getByText("The safety number expires after 5 minutes.")).toBeVisible();
    const card = recipientRow(sender, name);
    const expired = card.getByText("The safety number wasn't confirmed within 5 minutes");

    await sender.clock.fastForward(290_000);
    await expect(checkDialog(sender, name).getByText(number)).toBeVisible();
    await expect(expired).toHaveCount(0);
    await sender.clock.fastForward(10_000);
    await expect(expired).toBeVisible();
    await expect(checkDialog(sender, name)).toBeHidden();
    await expect(sender.getByText(number)).toHaveCount(0);
    await expect(
      recipient.getByRole("heading", { name: "The safety number wasn't confirmed" }),
    ).toBeVisible();
    await recipient.getByRole("button", { name: "Try again" }).click();
    expect(await sameNumber(sender, name, recipient)).not.toBe(number);
  });

  // Someone in the middle learns the recipient's number from its answer, before the channel opens,
  // so every new connection would be another guess: none may happen without the recipient's click.
  test("a recipient page doesn't reconnect by itself once it answered the sender's offer", async ({
    demo,
    leaks,
    canary,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    let joins = 0;
    await recipient.routeWebSocket("/signal", (ws) => {
      const server = ws.connectToServer();
      let relays = 0;
      ws.onMessage((text) => {
        const message = JSON.parse(text.toString()) as Signal;
        joins += message.t === "join" ? 1 : 0;
        server.send(text);
        // The version marker, the commit, then the answer: drop the socket as soon as the answer went out.
        if (message.t === "relay" && ++relays === 3) {
          ws.close();
          server.close();
        }
      });
      server.onMessage((text) => ws.send(text));
    });
    await recipient.goto(link);
    await expect(recipient.getByText("Couldn't connect to the sender's device")).toBeVisible({
      timeout: 10_000,
    });
    expect(joins, "joins").toBe(1);
  });

  // Our server forwards `refused`, so it can forge the CLI's ask to join again once the channel is
  // open. A new connection would need a new number, which only the recipient's Try again starts.
  test("a recipient page ignores a relay refusal once its channel is open", async ({
    demo,
    leaks,
    canary,
  }) => {
    const file = makeFile(leaks, canary, 100_001);
    const sender = await openSender(demo, file);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const recipient = await demo.open("recipient");
    let joins = 0;
    let forge: (() => void) | undefined;
    await recipient.routeWebSocket("/signal", (ws) => {
      const server = ws.connectToServer();
      forge = () => ws.send(JSON.stringify({ t: "refused", reason: "turn" }));
      ws.onMessage((text) => {
        joins += (JSON.parse(text.toString()) as Signal).t === "join" ? 1 : 0;
        server.send(text);
      });
      server.onMessage((text) => ws.send(text));
    });
    await recipient.goto(link);
    await sameNumber(sender, name, recipient);
    forge?.();

    await checkDialog(sender, name).getByRole("button", { name: "It matches" }).click();
    await recipient.getByRole("button", { name: "They said it matches" }).click();
    await expect(recipient.getByRole("heading", { name: FILE_OFFER })).toBeVisible();
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(delivered(sender, name)).toBeAttached();
    expect(joins, "joins").toBe(1);
  });

  test("a recipient page ignores a token it didn't ask for", async ({ demo, leaks, canary }) => {
    test.skip(!process.env.FIDANT_E2E_MAILPIT, "needs Mailpit");
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const name = makeName(leaks, canary, "Anna");
    const emailed = await addEmailed(leaks, sender, name, addressFor(canary, "Anna"), "", true);
    const recipient = await demo.open("recipient");
    let joins = 0;
    let injected = false;
    await recipient.routeWebSocket("/signal", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((text) => {
        joins += (JSON.parse(text.toString()) as Signal).t === "join" ? 1 : 0;
        server.send(text);
      });
      server.onMessage((text) => {
        ws.send(text);
        if ((JSON.parse(text.toString()) as Signal).t === "gate" && !injected) {
          injected = true;
          ws.send(JSON.stringify({ t: "token", link: emailed.linkId, token: "A".repeat(22) }));
          // The page handles messages in order, so once it shows this one it has handled the token.
          ws.send(JSON.stringify({ t: "code", link: emailed.linkId, result: "wrong" }));
        }
      });
    });
    await recipient.goto(emailed.link);
    await expect(
      recipient.getByRole("heading", { name: "Confirm your email to open this link" }),
    ).toBeVisible();
    await expect(recipient.getByText("That code is wrong. Try again.")).toBeVisible();
    await expect(
      recipient.getByRole("heading", { name: "Confirm your email to open this link" }),
    ).toBeVisible();
    expect(injected, "injected a token").toBe(true);
    expect(joins, "joins").toBe(0);
  });

  test("a copied link without the check shows no number", async ({ demo, leaks, canary }) => {
    const file = makeFile(leaks, canary, 100_001);
    const sender = await openSender(demo, file);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const { page } = await receive(demo, "recipient", link, file, "100 KB");
    await expect(page.getByText(NUMBER)).toHaveCount(0);
    await expect(sender.getByText(NUMBER)).toHaveCount(0);
  });
});
