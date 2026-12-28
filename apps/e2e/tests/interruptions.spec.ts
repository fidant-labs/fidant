// Transfers that don't go to plan: a connection that fails, a declined offer, a recipient that can't
// connect or reach the server, a sender that goes offline, a channel stuck on connecting, a transfer
// dropped halfway and resumed, a recipient who leaves, a picked file that goes away, and a save
// dialog that is cancelled or fails.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import type { Page } from "@playwright/test";
import {
  appReady,
  breakableSender,
  canaryFile,
  canaryKey,
  choose,
  continueToLinks,
  delivered,
  expect,
  fakeSavePicker,
  focusSettled,
  test as harness,
  loseReceipt,
  makeName,
  openTraces,
  recipientRow,
} from "../src/fixtures.ts";
import type { Signal } from "../src/interpose.ts";
import { base32Token } from "../src/leaks/canary.ts";
import {
  addRecipient,
  bundleHash,
  checkDialog,
  type Demo,
  download,
  MiB,
  makeFile,
  messages,
  openSender,
  recipientNumber,
  senderNumber,
  sha256Hex,
  takeButton,
  test,
} from "../src/transfer.ts";

// Each test's transfers and the leak scan after it can take longer than Playwright's default.
test.describe.configure({ timeout: 90_000 });

test("a sender whose connection setup fails logs why and lets the recipient try again", async ({
  demo,
  observed,
  leaks,
  canary,
}) => {
  const sender = await openSender(demo, makeFile(leaks, canary, 10), "", (page) =>
    page.addInitScript(() => {
      RTCPeerConnection.prototype.setLocalDescription = () =>
        Promise.reject(new DOMException("injected", "OperationError"));
    }),
  );
  const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));
  const recipient = await demo.open("recipient");
  await recipient.goto(link);

  const logged = async () =>
    (await observed("sender").records()).flatMap((r) => (r.type === "console" ? [r.text] : []));
  await expect
    .poll(logged)
    .toContain("fidant: sender dropped a connection: setup-failed (OperationError)");
  expect((await logged()).filter((text) => text.includes("injected"))).toEqual([]);

  const refusals = async () =>
    (await observed("recipient").records()).flatMap((r) => {
      if (r.type !== "frame-received" || r.base64) {
        return [];
      }
      const message = JSON.parse(r.payload) as { t: string; reason?: string };
      return message.t === "refused" ? [message.reason] : [];
    });
  await expect.poll(refusals).toEqual(["drop"]);
  await expect(
    recipient.getByRole("heading", { name: "Couldn't connect to the sender's device" }),
  ).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(recipient.getByText("This link is busy")).toHaveCount(0);
});

test("a declined offer shows as declined, and the link can be reopened", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  const name = makeName(leaks, canary, "Erik");
  const link = await addRecipient(leaks, sender, name);

  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  const opened = recipientRow(sender, name).getByText(`${name}'s link has been opened`);
  await expect(opened).toBeVisible();
  const decline = recipient.getByRole("button", { name: "Decline" });
  await expect(decline).toBeVisible();
  const offerHeading = await recipient.locator("#receive h1").elementHandle();
  await expect(recipient.locator("#receive h1")).toBeFocused();
  // From the keyboard, so the browser would show a focus ring on the next focused element.
  await decline.focus();
  await recipient.keyboard.press("Enter");
  // A sent bundle is declined before it says whether it holds a file or a secret (0111).
  const declined = recipient.getByRole("heading", { name: "You declined", exact: true });
  await expect(declined).toBeFocused();
  // Script moved focus there to announce the step; a heading isn't a control, so no ring.
  await expect(declined).toHaveCSS("outline-style", "none");
  // A new heading node, not the offer's heading with new text, so screen readers announce it.
  expect(await offerHeading.evaluate((h) => h.isConnected)).toBe(false);
  await expect(
    recipientRow(sender, name).getByText(
      `${name}'s link was opened, but the recipient declined. The link still works.`,
    ),
  ).toBeVisible();
  await expect(sender.getByRole("button", { name: `Copy link for ${name}` })).toBeVisible();

  await recipient.getByRole("button", { name: "Show it again" }).click();
  await expect(takeButton(recipient)).toBeVisible();
  await expect(opened).toBeVisible();
});

harness("a recipient gives up connecting after 30 seconds", async ({ actor, leaks, canary }) => {
  const demo: Demo = { open: async (name) => (await actor(name)).page };
  const sender = await openSender(demo, makeFile(leaks, canary, 10));
  const anna = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, anna);

  const recipient = await demo.open("recipient");
  // The sender's offer never lands, so the data channel never opens.
  await recipient.addInitScript(() => {
    RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => {});
  });
  await recipient.clock.install();
  await recipient.goto(link);
  await expect(recipient.getByRole("heading", { name: "Connecting to the sender…" })).toBeVisible();
  // The server tells the sender only after it sent `joined`, so the recipient's peer exists by now.
  await expect(
    recipientRow(sender, anna).getByText(`Connecting through ${anna}'s link…`),
  ).toBeVisible();

  await recipient.clock.fastForward(29_000);
  await expect(recipient.getByRole("heading", { name: "Connecting to the sender…" })).toBeVisible();
  await recipient.clock.fastForward(1_000);
  await expect(recipient.getByText("Couldn't connect to the sender's device")).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Try again" })).toBeVisible();
});

harness(
  "a recipient whose browser has no WebRTC is told so",
  async ({ actor, observed, leaks, canary }) => {
    const demo: Demo = { open: async (name) => (await actor(name)).page };
    const sender = await openSender(demo, makeFile(leaks, canary, 10));
    const anna = makeName(leaks, canary, "Anna");
    // With the safety number on, so a join from a browser that can't connect would use up one of the
    // link's 5 attempts at the check.
    const link = await addRecipient(leaks, sender, anna, true);
    const card = recipientRow(sender, anna);
    const cantConnect = "This browser can't connect to the sender";
    /** The messages a page sent the server, by type. */
    const sent = async (name: string) =>
      (await observed(name).records()).flatMap((r) =>
        r.type === "frame-sent" && !r.base64 ? [(JSON.parse(r.payload) as { t: string }).t] : [],
      );

    const recipient = await demo.open("recipient");
    await recipient.addInitScript(() => {
      delete (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
    });
    await recipient.goto(link);
    for (let reload = 0; ; reload++) {
      await expect(recipient.getByRole("heading", { name: cantConnect })).toBeVisible();
      await expect(recipient.getByRole("button", { name: "Try again" })).toHaveCount(0);
      if (reload === 5) {
        break;
      }
      await recipient.reload();
    }
    // The page saw it can't connect before it opened a socket, so the server never heard of it.
    expect(
      (await observed("recipient").records()).filter((r) => r.type === "websocket-open"),
    ).toEqual([]);

    // A browser whose certificate has no sha-256 fingerprint may reach the server, but never joins.
    const noFingerprint = await demo.open("no-fingerprint");
    await noFingerprint.addInitScript(() => {
      RTCCertificate.prototype.getFingerprints = () => [];
    });
    await noFingerprint.goto(link);
    await expect(noFingerprint.getByRole("heading", { name: cantConnect })).toBeVisible();
    await expect(noFingerprint.getByRole("button", { name: "Try again" })).toHaveCount(0);
    expect(await sent("no-fingerprint")).not.toContain("join");

    await expect(card.getByText(`Waiting for ${anna}'s link to be opened`)).toBeVisible();
    await expect(card.getByText(`${anna}'s link was opened but couldn't connect`)).toHaveCount(0);

    // No attempt at the check was used up, so a browser that can connect still gets the number.
    const working = await demo.open("working");
    await working.goto(link);
    await expect(working.getByRole("heading", { name: "Safety number" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(working.getByRole("heading", { name: "This link isn't active" })).toHaveCount(0);
  },
);

harness("a recipient who can't reach the server is told so", async ({ actor, leaks, canary }) => {
  const { page: recipient } = await actor("recipient");
  // Every socket closes before it opens, so the page keeps retrying and never reaches the server.
  await recipient.addInitScript(() => {
    const g = globalThis as { closes?: number };
    g.closes = 0;
    globalThis.WebSocket = class extends globalThis.WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener("close", () => {
          g.closes = (g.closes ?? 0) + 1;
        });
        this.close();
      }
    };
  });
  const secret = canaryKey(canary.fork("unreachable secret")).text;
  leaks.watchKey("unreachable link secret", secret);
  const linkId = canary.fork("unreachable link id").bytes(16).toString("base64url");
  await recipient.clock.install();
  await recipient.goto(`/r/${linkId}#${secret}`);
  await recipient.waitForFunction(() => ((globalThis as { closes?: number }).closes ?? 0) > 0);

  await recipient.clock.fastForward(30_000);
  await expect(recipient.getByRole("heading", { name: "Couldn't reach the server" })).toBeVisible();
  await expect(
    recipient.getByText(
      "The problem may be our server or your internet connection. Wait a moment and try again.",
    ),
  ).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Try again" })).toBeVisible();
  // The page never reached the server, so no trace names it.
  await expect(await openTraces(recipient)).not.toContainText(/\bServer,/);
});

harness(
  "a recipient whose socket drops before the channel opens joins again 4 times, then gives up",
  async ({ actor, leaks, canary }) => {
    const { page: recipient } = await actor("recipient");
    const secret = canaryKey(canary.fork("dropping secret")).text;
    leaks.watchKey("dropping link secret", secret);
    const linkId = canary.fork("dropping link id").bytes(16).toString("base64url");
    // No server behind the socket: each `join` loses its socket at once.
    const joins: string[] = [];
    await recipient.routeWebSocket("/signal", (ws) => {
      ws.onMessage((text) => {
        const message = JSON.parse(text.toString()) as Signal;
        if (message.t === "join") {
          joins.push(message.attempt ?? "");
          void ws.close({ code: 1006 });
        }
      });
    });
    await recipient.goto(`/r/${linkId}#${secret}`);
    await expect(
      recipient.getByRole("heading", { name: "Couldn't reach the server" }),
    ).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Try again" })).toBeVisible();
    // The first attempt and 4 more, each a new attempt on its own socket.
    expect(joins.length, "joins").toBe(5);
    expect(new Set(joins).size, "distinct attempts").toBe(5);
  },
);

test("a waiting recipient sees when the sender goes offline", async ({ demo, leaks, canary }) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));

  const recipient = await demo.open("recipient");
  await recipient.clock.install();
  await recipient.goto(link);
  await expect(takeButton(recipient)).toBeVisible();
  await sender.close();
  // It waits a while first: the sender may have lost only its own connection to the server.
  await expect(recipient.getByRole("heading", { name: "Connecting to the sender…" })).toBeVisible();
  await expect(takeButton(recipient)).toHaveCount(0);
  await recipient.clock.fastForward(15_000);
  await expect(recipient.getByText("The sender is no longer connected")).toBeVisible();
  await expect(await openTraces(recipient)).toContainText(
    /Server, Memory, lasted [^:]*: This page connected\./,
  );
});

test("a link opened while the sender's page is paused works on Try again once they are back", async ({
  demo,
  observed,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", async (page) => {
    await page.clock.install();
    await page.addInitScript(() => {
      const media = matchMedia.bind(globalThis);
      globalThis.matchMedia = (query) => media(query === "(pointer: coarse)" ? "all" : query);
      const Socket = WebSocket;
      globalThis.WebSocket = class extends Socket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          (globalThis as { socket?: WebSocket }).socket = this;
        }
      };
    });
  });
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const comeBack = sender.getByText("Come back here after sharing a link.");
  await expect(comeBack).toBeVisible();
  await expect(sender.getByText("Keep this page on screen", { exact: true })).toBeVisible();
  const hosts = async () => (await messages(observed, "sender", "host")).length;
  await expect.poll(hosts).toBeGreaterThan(0);

  // A paused page: its socket closes, and the timer that opens the next one doesn't run.
  await sender.clock.pauseAt((await sender.evaluate(() => Date.now())) + 1_000);
  await sender.evaluate(() => (globalThis as { socket?: WebSocket }).socket?.close(4000));
  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  const inactive = recipient.getByRole("heading", { name: "This link isn't active" });
  const tryAgain = recipient.getByRole("button", { name: "Try again" });
  await expect(inactive).toBeVisible();
  await expect(
    recipient.getByText(
      "Ask the sender to check that the link is still there and keep Fidant open on the screen, then try again. If the link is gone, ask for a new one.",
    ),
  ).toBeVisible();
  const refusals = async () =>
    (await messages(observed, "recipient", "refused", "frame-received")).length;
  await tryAgain.click();
  await expect.poll(refusals).toBe(2);
  await expect(inactive).toBeVisible();

  const before = await hosts();
  // The longest wait before the signaling client's first new socket (retryDelay).
  await sender.clock.runFor(2_000);
  await sender.clock.resume();
  await expect.poll(hosts).toBeGreaterThan(before);
  await tryAgain.click();
  expect(sha256Hex(await download(recipient, file))).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
  await expect(comeBack).toHaveCount(0);
});

// The server ends the sender's socket with a close frame, so it holds nothing for a takeover (0033)
// and tells the recipient at once that the sender is gone (0186).
test("a recipient whose sender's socket drops before Receive gets the next offer by itself, with a new safety number", async ({
  demo,
  observed,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  let drop = async () => {};
  const sender = await openSender(demo, file, "", async (page) => {
    await page.clock.install();
    await page.routeWebSocket("/signal", (ws) => {
      const server = ws.connectToServer();
      drop = async () => {
        await server.close({ code: 1000 });
        await ws.close({ code: 1006 });
      };
    });
  });
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name, true);
  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  const connecting = recipient.getByRole("heading", { name: "Connecting to the sender…" });

  const first = await recipientNumber(recipient);
  await drop();
  await expect(connecting).toBeVisible();
  await expect(async () => {
    await sender.clock.fastForward(1000);
    await expect(recipient.getByRole("heading", { name: "Safety number" })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  const second = await recipientNumber(recipient);
  expect(second === first, "the new connection has a number of its own").toBe(false);
  expect(await senderNumber(sender, name)).toBe(second);
  await recipient.getByRole("button", { name: "They said it matches" }).click();
  await checkDialog(sender, name).getByRole("button", { name: "It matches" }).click();
  expect(sha256Hex(await download(recipient, file))).toBe(sha256Hex(file.bytes));

  const joins = await messages(observed, "recipient", "join");
  expect(
    joins.map((message) => message.wait),
    "one new join, which waits for the sender",
  ).toEqual([undefined, true]);
});

test("a lost sender says whether the download can continue", async ({ demo, leaks, canary }) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const stall = (stalled: boolean) =>
    sender.evaluate((on) => {
      (globalThis as { stalled?: boolean }).stalled = on;
    }, stalled);
  const cut = () => sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());

  /** Opens a link for `first` and, if `download`, starts a download the stalled sender never feeds. */
  const join = async (first: string, download: boolean) => {
    const link = await addRecipient(leaks, sender, makeName(leaks, canary, first));
    await stall(false);
    const page = await demo.open(first.toLowerCase());
    await page.goto(link);
    await expect(takeButton(page)).toBeVisible();
    if (download) {
      await stall(true);
      await takeButton(page).click();
      await expect(page.getByRole("heading", { name: "Downloading…" })).toBeVisible();
    }
    return page;
  };

  // Before the download: nothing can have been received, file or secret: a sent bundle's offer
  // doesn't say which (0111).
  const anna = await join("Anna", false);
  await cut();
  await expect(anna.getByText("The connection to the sender was lost")).toBeVisible();
  await expect(anna.getByText("Nothing was received.")).toBeVisible();

  // Mid-download, the connection drops while the sender's page stays open.
  const erik = await join("Erik", true);
  await cut();
  await expect(erik.getByText("The connection to the sender was lost")).toBeVisible();
  await expect(
    erik.getByText(
      "Try again. If the link still works, the download can continue where it stopped.",
    ),
  ).toBeVisible();

  // Mid-download, the sender's page closes. Its pagehide closes the peers, so the drop arrives
  // at once instead of when ICE consent expires (about 15 s).
  const bo = await join("Bo", true);
  await sender.close();
  await expect(bo.getByText("The sender is no longer connected")).toBeVisible({ timeout: 3_000 });
  await expect(
    bo.getByText(
      "The download may be incomplete. Ask the sender to check that the link is still there",
    ),
  ).toBeVisible();
});

test("a recipient removed mid-download hears that the link may have ended, and Try again confirms it", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  await expect(takeButton(recipient)).toBeVisible();
  await sender.evaluate(() => {
    (globalThis as { stalled?: boolean }).stalled = true;
  });
  await takeButton(recipient).click();
  await expect(recipient.getByRole("heading", { name: "Downloading…" })).toBeVisible();

  await sender.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(
    recipient.getByRole("heading", { name: "The sender is no longer connected" }),
  ).toBeVisible();
  await expect(recipient.getByText("If the link is gone, ask for a new one.")).toBeVisible();

  await recipient.getByRole("button", { name: "Try again" }).click();
  await expect(recipient.getByRole("heading", { name: "This link isn't active" })).toBeVisible();
  await expect(
    recipient.getByText("Either it has ended, or the sender isn't connected right now."),
  ).toBeVisible();
  await expect(recipient.getByText("The link can't be used")).toBeVisible();
});

test("a recipient whose own network is down reads that, and goes on once it is back", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));
  const recipient = await demo.open("recipient");
  await recipient.goto(link);
  await expect(takeButton(recipient)).toBeVisible();

  await recipient.context().setOffline(true);
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  const offlineTitle = recipient.getByRole("heading", {
    name: "You're not connected to the internet",
  });
  const back = recipient.getByRole("heading", { name: "You're online again" });
  const alert = recipient.getByRole("alert");
  const said = recipient.getByRole("status").filter({ hasText: "online again" });
  await expect(offlineTitle).toBeVisible();
  await expect(alert).toContainText(
    "Nothing was received. Connect to the internet, then try again.",
  );

  await recipient.context().setOffline(false);
  await expect(back).toBeVisible();
  await expect(said).toHaveText("You're online again. Press Try again to go on.");
  await expect(alert).toHaveCount(0);
  // A network that comes and goes changes what is seen, and interrupts nobody again.
  await recipient.context().setOffline(true);
  await expect(offlineTitle).toBeVisible();
  await recipient.context().setOffline(false);
  await expect(back).toBeVisible();
  await expect(said).toHaveCount(0);
  await expect(alert).toHaveCount(0);

  await recipient.context().setOffline(true);
  await expect(offlineTitle).toBeVisible();
  await recipient.getByRole("button", { name: "Try again" }).click();
  const connecting = recipient.getByRole("heading", { name: "Connecting to the sender…" });
  const offline = recipient.getByText("You're not connected to the internet. Connect to go on.");
  await expect(offline).toBeVisible();
  await expect(connecting).toHaveAccessibleDescription(
    "You're not connected to the internet. Connect to go on.",
  );

  // Paused, so the page doesn't connect before its words are read.
  await recipient.clock.pauseAt((await recipient.evaluate(() => Date.now())) + 100);
  await recipient.context().setOffline(false);
  await expect(said).toHaveText("You're online again.");
  await expect(offline).toHaveCount(0);
  await recipient.clock.resume();
  await expect(takeButton(recipient)).toBeVisible({ timeout: 30_000 });
});

test("a picked file that is deleted leaves the send, or stops the links once there are some", async ({
  demo,
  leaks,
  canary,
}) => {
  // The browser types a file it opens by path from its extension, so one it doesn't know has none.
  const pick = (label: string) => ({
    ...leaks.watch(canaryFile(canary.fork(label), { size: 100_001, ext: "fidant" })),
    mime: "",
  });
  const a = pick("first file");
  const b = pick("second file");
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const secret = { name: TEXT_NAME, mime: TEXT_TYPE, bytes: Buffer.from(text) };
  const dir = await mkdtemp(join(tmpdir(), "fidant-picked-"));
  try {
    const [pathA, pathB] = [join(dir, a.name), join(dir, b.name)];
    await writeFile(pathA, a.bytes);
    await writeFile(pathB, b.bytes);
    const sender = await demo.open("sender");
    await sender.goto("/send");
    await appReady(sender);
    await sender.getByLabel("Add file").setInputFiles([pathA, pathB]);
    await focusSettled(sender);
    await continueToLinks(sender);
    const traces = await openTraces(sender);
    const listed = sender.locator("#files > li");
    const error = sender.locator("#file-error");
    await expect(listed).toHaveCount(2);
    await expect(traces).toContainText(await bundleHash([a, b]));

    // Deleted, not rewritten: Firefox reads a rewritten file's new bytes with no error. The secret
    // has the page hash every item again, so it reads the file that is gone.
    await rm(pathB);
    await sender.getByRole("button", { name: "Add secret" }).click();
    await sender.getByLabel("Your secret").fill(text);
    await expect(error).toHaveText(
      "This page can't read a file you chose, so it's no longer in the list. It may have been changed, moved or deleted. Choose it again.",
    );
    await expect(listed).toHaveCount(1);
    await expect(listed).toContainText(a.name);
    await expect(sender.getByLabel("Your secret")).toHaveValue(text);
    // The loss is in step 1, so focus stays where the person was typing.
    await expect(sender.getByLabel("Your secret")).toBeFocused();
    await expect(sender.getByRole("heading", { name: "Add recipients" })).toHaveCount(0);

    // What is left is still the send, until its file goes too.
    await expect(traces).toContainText(await bundleHash([a, secret]));
    await continueToLinks(sender);
    // A new send step drops the old message.
    await expect(error).toHaveCount(0);
    const anna = makeName(leaks, canary, "Anna");
    const annaLink = await addRecipient(leaks, sender, anna);
    const bo = makeName(leaks, canary, "Bo");
    const boLink = await addRecipient(leaks, sender, bo);
    await rm(pathA);

    // Nothing watches the disk, so Anna's page still gets the offer, and its transfer fails.
    const recipient = await demo.open("anna");
    await recipient.goto(annaLink);
    await takeButton(recipient).click();
    await expect(
      recipient.getByRole("heading", { name: "The connection to the sender was lost" }),
    ).toBeVisible();
    await expect(error).toHaveText(
      "This page can't read a file you chose, so links that haven't got it no longer work. It may have been changed, moved or deleted. Remove everyone, then choose what to send again.",
    );
    for (const name of [anna, bo]) {
      await expect(
        recipientRow(sender, name).getByText(
          "What you chose can't be sent any more, so this link no longer works.",
        ),
      ).toBeVisible();
    }
    await expect(listed).toHaveCount(0);
    await expect(sender.getByRole("button", { name: "Add recipient", exact: true })).toBeDisabled();

    // The page no longer hosts Bo's link, so the server knows no sender for it.
    const late = await demo.open("bo");
    await late.goto(boLink);
    await expect(late.getByRole("heading", { name: "This link isn't active" })).toBeVisible();

    // Starting again clears the message, so it isn't beside links that work.
    await expect(error).toBeVisible();
    for (const name of [anna, bo]) {
      await sender.getByRole("button", { name: `Remove ${name}` }).click();
    }
    await sender.getByRole("button", { name: "Add secret" }).click();
    await expect(error).toHaveCount(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

for (const step of [1, 2]) {
  test(`a picked file lost in step ${step} with no links puts focus on the file picker`, async ({
    demo,
    leaks,
    canary,
  }) => {
    const a = leaks.watch(canaryFile(canary.fork("lost file"), { size: 100_001 }));
    const dir = await mkdtemp(join(tmpdir(), "fidant-picked-"));
    try {
      const path = join(dir, a.name);
      await writeFile(path, a.bytes);
      const sender = await demo.open("sender");
      // Tall enough that Continue is on screen, so it takes focus.
      await sender.setViewportSize({ width: 1280, height: 1000 });
      // The checksum's first read waits for the test, so the file is gone before it runs.
      await sender.addInitScript(() => {
        const read = Blob.prototype.arrayBuffer;
        const { promise: held, resolve } = Promise.withResolvers<void>();
        (globalThis as unknown as { releaseReads: () => void }).releaseReads = resolve;
        Blob.prototype.arrayBuffer = async function (this: Blob) {
          await held;
          return read.call(this);
        };
      });
      await sender.goto("/send");
      await appReady(sender);
      await sender.getByLabel("Add file").setInputFiles(path);
      const chosen = sender.getByRole("status").filter({ hasText: "File chosen:" });
      if (step === 1) {
        // Picking moves focus to Continue, which the loss disables.
        await expect(sender.getByRole("button", { name: "Continue" })).toBeFocused();
        await expect(chosen).toHaveCount(1);
      } else {
        await sender.getByRole("button", { name: "Continue" }).click();
        await expect(sender.getByRole("textbox", { name: "Who is it for?" })).toBeFocused();
      }
      await rm(path);
      await sender.evaluate(() =>
        (globalThis as unknown as { releaseReads: () => void }).releaseReads(),
      );
      await expect(sender.locator("#file-error")).toHaveText(
        "This page can't read a file you chose, so it's no longer in the list. It may have been changed, moved or deleted. Choose it again.",
      );
      await expect(sender.getByRole("heading", { name: "Add recipients" })).toHaveCount(0);
      await expect(sender.getByLabel("Add file")).toBeFocused();
      await expect(chosen).toHaveCount(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

/**
 * Runs in the page through addInitScript, so it may use nothing from this module. The page's first
 * channel opens as usual, then reads "connecting" for good from the first message on, as when
 * Chromium applies a stale state after the open event: messages arrive, and send() throws.
 */
function stuckChannel() {
  let first: RTCDataChannel | undefined;
  let stale = false;
  const Native = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Native {
    constructor(config?: RTCConfiguration) {
      super(config);
      // Before the page's own listeners, so the stale state is there when they get the message.
      this.addEventListener("datachannel", ({ channel }) => {
        if (!first) {
          first = channel;
          channel.addEventListener("message", () => {
            stale = true;
          });
        }
      });
    }
  };
  const proto = RTCDataChannel.prototype;
  const state = Object.getOwnPropertyDescriptor(proto, "readyState") as PropertyDescriptor;
  Object.defineProperty(proto, "readyState", {
    ...state,
    get(this: RTCDataChannel) {
      const real = state.get?.call(this) as RTCDataChannelState;
      return stale && this === first && real === "open" ? "connecting" : real;
    },
  });
  const send = proto.send;
  proto.send = function (this: RTCDataChannel, ...args: unknown[]) {
    if (this.readyState === "connecting") {
      throw new DOMException("RTCDataChannel.readyState is not 'open'", "InvalidStateError");
    }
    Reflect.apply(send, this, args);
  } as RTCDataChannel["send"];
}

test("a channel stuck on connecting joins again, but not with the safety number", async ({
  demo,
  observed,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  const joins = async (actor: string) => (await messages(observed, actor, "join")).length;

  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const anna = await demo.open("anna");
  await anna.addInitScript(stuckChannel);
  await anna.goto(link);
  await expect(takeButton(anna)).toBeVisible({ timeout: 30_000 });
  const bytes = await download(anna, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
  // Chromium can leave a later channel on connecting by itself, which joins once more (0141).
  expect(await joins("anna")).toBeGreaterThanOrEqual(2);

  // A new connection would be another guess at the number, so only Try again makes one.
  const checked = await addRecipient(leaks, sender, makeName(leaks, canary, "Erik"), true);
  const erik = await demo.open("erik");
  await erik.addInitScript(stuckChannel);
  await erik.goto(checked);
  await expect(erik.getByText("The safety number wasn't confirmed")).toBeVisible();
  await expect(erik.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await joins("erik")).toBe(1);
});

for (const dialog of [false, true]) {
  test(`a transfer dropped halfway sends only the rest on Try again${dialog ? ", into the save dialog's file" : ""}`, async ({
    demo,
    leaks,
    canary,
  }) => {
    const CHUNK = 2;
    const CREDIT = 19;
    // With the header of the bundle it goes in (0111), exactly 128 CHUNKs of 48 KiB and no
    // padding. The header names the file's size, which has as many digits either way.
    const { name: fileName, mime } = canaryFile(canary.fork("file"), { size: 0 });
    const head = 4 + Buffer.byteLength(JSON.stringify([[fileName, mime, 6 * MiB]]));
    const file = makeFile(leaks, canary, 6 * MiB - head);
    const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const card = recipientRow(sender, name);

    const recipient = await demo.open("recipient");
    await recipient.addInitScript(breakableSender);
    if (dialog) {
      await recipient.context().addInitScript(fakeSavePicker);
    }
    let downloads = 0;
    recipient.on("download", () => downloads++);
    const set = (page: Page, values: Record<string, unknown>) =>
      page.evaluate((v) => {
        Object.assign(globalThis, v);
      }, values);
    const sent = (page: Page, kind: number) =>
      page.evaluate((k) => (globalThis as { sent?: Record<number, number> }).sent?.[k] ?? 0, kind);
    const download = takeButton(recipient);
    const downloading = recipient.getByRole("heading", { name: "Downloading…" });

    await recipient.goto(link);
    await set(sender, { stallAt: 64 });
    await set(recipient, { pick: "ok", saved: [] });
    await download.click();
    await expect(downloading).toBeVisible();
    // The recipient tops up its credit once it has written 64 CHUNKs, and the sender sends no more.
    await expect.poll(() => sent(recipient, CREDIT), { timeout: 30_000 }).toBe(2);
    expect(await sent(sender, CHUNK)).toBe(64);

    await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
    await expect(
      recipient.getByText(
        "Try again. If the link still works, the download can continue where it stopped.",
      ),
    ).toBeVisible();
    // Retrying before the sender sees the drop would find the link still busy.
    await expect(
      card.getByText(
        `The transfer through ${name}'s link was interrupted at the end. If it didn't arrive, the link can be opened again.`,
      ),
    ).toBeVisible();
    await set(sender, { stalled: false });
    // The resumed view shows before ACCEPT goes out, so holding it keeps that view up to check.
    await set(recipient, { held: true });
    const saving = dialog ? undefined : recipient.waitForEvent("download", { timeout: 60_000 });
    await recipient.getByRole("button", { name: "Try again" }).click();
    await expect(downloading).toBeVisible();
    await expect(download).toHaveCount(0);
    await expect
      .poll(() =>
        recipient
          .getByRole("progressbar")
          .evaluate((progress) => (progress as HTMLProgressElement).value),
      )
      .toBe(3 * MiB - head);
    await recipient.evaluate(() => (globalThis as { release?: () => void }).release?.());

    await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
      timeout: 60_000,
    });
    await expect(delivered(sender, name)).toBeAttached();
    // Sending the whole file again would make it 192.
    expect(await sent(sender, CHUNK)).toBe(128);
    if (saving) {
      const bytes = await readFile(await (await saving).path());
      expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    } else {
      expect(await recipient.evaluate(() => (globalThis as { saved?: string[] }).saved)).toEqual([
        "pick",
        ...Array<string>(128).fill("write"),
        "close",
      ]);
    }
    expect(downloads, "browser downloads").toBe(dialog ? 0 : 1);
  });
}

test("a file that is whole when the connection drops is kept, and the page says the sender wasn't told", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 300_001);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  const recipient = await demo.open("recipient");
  await recipient.context().addInitScript(fakeSavePicker);
  await recipient.goto(link);
  await recipient.evaluate(() => {
    const g = globalThis as { closing?: Promise<void>; finish?: () => void };
    g.closing = new Promise((resolve) => {
      g.finish = resolve;
    });
    Object.assign(g, { pick: "ok", saved: [] });
  });
  const calls = () => recipient.evaluate(() => (globalThis as { saved?: string[] }).saved);
  await takeButton(recipient).click();
  await expect.poll(calls).toContain("close");

  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect(
    recipientRow(sender, name).getByText(
      `The transfer through ${name}'s link was interrupted at the end.`,
    ),
  ).toBeVisible();
  await recipient.evaluate(() => (globalThis as { finish?: () => void }).finish?.());

  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible();
  await expect(recipient.getByRole("heading", { level: 1 })).toHaveAccessibleDescription(
    /^This arrived, but the connection was lost before we could tell the sender\./,
  );
  await expect(recipient.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect((await calls())?.at(-1), "neither aborted nor removed").toBe("close");
});

test("a send whose receipt was lost says that it may have arrived, through later tries until a receipt comes", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(loseReceipt));
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const card = recipientRow(sender, name);
  const now = card.getByText(
    `What you sent may have arrived, so ask ${name} before you send it again.`,
    { exact: true },
  );
  const earlier = card.getByText(
    `An earlier try may have arrived, so ask ${name} before you send it again.`,
    { exact: true },
  );

  const first = await demo.open("recipient-1");
  await first.goto(link);
  expect(sha256Hex(await download(first, file))).toBe(sha256Hex(file.bytes));
  await expect(now).toBeVisible();
  await expect(
    card.getByText(
      `The transfer through ${name}'s link was interrupted at the end. If it didn't arrive, the link can be opened again.`,
    ),
  ).toBeVisible();
  const counted = sender.getByText("0 of 1 delivered, 1 may have arrived", { exact: true });
  await expect(counted).toBeVisible();
  // The card says it aloud, so the bar's own status leaves it out.
  await expect(sender.getByRole("status").filter({ hasText: "delivered," })).toHaveCount(0);

  // Someone opens the link again and leaves.
  const second = await demo.open("recipient-2");
  await second.goto(link);
  await expect(takeButton(second)).toBeVisible();
  await expect(earlier).toBeVisible();
  await second.close();
  await expect(card.getByText(`Waiting for ${name}'s link to be opened again`)).toBeVisible();
  await expect(card).toContainText(/An earlier try may have arrived.*Waiting for/);

  const third = await demo.open("recipient-3");
  await third.goto(link);
  expect(sha256Hex(await download(third, file))).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
  await expect(card.getByText("may have arrived")).toHaveCount(0);
  await expect(sender.getByText("may have arrived")).toHaveCount(0);
});

test("a Try again refused as busy keeps the part, and the next one sends only the rest", async ({
  demo,
  leaks,
  canary,
}) => {
  const CHUNK = 2;
  const CREDIT = 19;
  // Sized as in the test above: exactly 128 CHUNKs of 48 KiB with the bundle's header.
  const { name: fileName, mime } = canaryFile(canary.fork("file"), { size: 0 });
  const head = 4 + Buffer.byteLength(JSON.stringify([[fileName, mime, 6 * MiB]]));
  const file = makeFile(leaks, canary, 6 * MiB - head);
  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  const recipient = await demo.open("recipient");
  await recipient.addInitScript(breakableSender);
  // The first new attempt's `join` is refused as busy, as when the sender hasn't seen the drop yet.
  // A repeated `join` of the first attempt passes.
  const attempts: string[] = [];
  await recipient.routeWebSocket("/signal", (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((text) => {
      const message = JSON.parse(text.toString()) as Signal;
      if (message.t === "join" && !attempts.includes(message.attempt ?? "")) {
        attempts.push(message.attempt ?? "");
        if (attempts.length === 2) {
          ws.send(JSON.stringify({ t: "refused", reason: "busy" }));
          return;
        }
      }
      server.send(text);
    });
    server.onMessage((text) => ws.send(text));
  });
  const set = (page: Page, values: Record<string, unknown>) =>
    page.evaluate((v) => {
      Object.assign(globalThis, v);
    }, values);
  const sent = (page: Page, kind: number) =>
    page.evaluate((k) => (globalThis as { sent?: Record<number, number> }).sent?.[k] ?? 0, kind);
  const tryAgain = recipient.getByRole("button", { name: "Try again" });

  await recipient.goto(link);
  await set(sender, { stallAt: 64 });
  const saving = recipient.waitForEvent("download", { timeout: 60_000 });
  await takeButton(recipient).click();
  await expect.poll(() => sent(recipient, CREDIT), { timeout: 30_000 }).toBe(2);
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect(
    recipient.getByText(
      "Try again. If the link still works, the download can continue where it stopped.",
    ),
  ).toBeVisible();

  await tryAgain.click();
  await expect(recipient.getByRole("heading", { name: "This link is busy" })).toBeVisible();
  await expect(
    recipient.getByText(
      "The sender may not have noticed that the connection dropped, or the link is open in another tab. Close any other tab with this link, wait a moment and try again. The download continues where it stopped if it can.",
    ),
  ).toBeVisible();
  expect(attempts.length, "attempts").toBe(2);

  await expect(
    recipientRow(sender, name).getByText(
      `The transfer through ${name}'s link was interrupted at the end. If it didn't arrive, the link can be opened again.`,
    ),
  ).toBeVisible();
  await set(sender, { stalled: false });
  await tryAgain.click();
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
    timeout: 60_000,
  });
  await expect(delivered(sender, name)).toBeAttached();
  // Sending the whole file again would make it 192.
  expect(await sent(sender, CHUNK)).toBe(128);
  const bytes = await readFile(await (await saving).path());
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
});

test("a download that stands still says so in place of the time left", async ({
  demo,
  leaks,
  canary,
}) => {
  const CHUNKS = 8;
  // Sized as in the tests above: exactly CHUNKS of 48 KiB with the bundle's header.
  const { name: fileName, mime } = canaryFile(canary.fork("file"), { size: 0 });
  const total = CHUNKS * 48 * 1024;
  const head = 4 + Buffer.byteLength(JSON.stringify([[fileName, mime, total]]));
  const file = makeFile(leaks, canary, total - head);
  /** Lets the sender's page send up to its `count`th CHUNK: 0 for no frame, -1 for every one. */
  const allow = (page: Page, count: number) =>
    page.evaluate((n) => {
      const g = globalThis as { holdAt?: number; held?: boolean; release?: () => void };
      g.holdAt = n;
      if (n === 0) {
        g.held = true;
      } else {
        g.release?.();
      }
    }, count);
  /** Opens the link on a clock that only the test moves. */
  const join = async (page: Page, link: string) => {
    await page.clock.install();
    await page.goto(link);
    await expect(takeButton(page)).toBeVisible();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  };
  const status = (page: Page) => page.getByRole("progressbar").locator("..").getByRole("status");

  const sender = await openSender(demo, file, "", (page) => page.addInitScript(breakableSender));
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const recipient = await demo.open("recipient");
  await recipient.context().addInitScript(fakeSavePicker);
  await recipient.context().addInitScript(() => {
    const g = globalThis as unknown as {
      showSaveFilePicker: (options: unknown) => Promise<unknown>;
      choose?: () => void;
    };
    const pick = g.showSaveFilePicker;
    g.showSaveFilePicker = async (options) => {
      await new Promise<void>((resolve) => {
        g.choose = resolve;
      });
      return pick(options);
    };
  });
  await join(recipient, link);
  const text = status(recipient);
  const left = recipient.getByText(/^About .+ left$/);
  const arrived = () =>
    recipient.getByRole("progressbar").evaluate((el) => (el as HTMLProgressElement).value);
  /** Lets one more CHUNK through and waits until the page shows it. */
  const piece = async (count: number) => {
    const before = await arrived();
    await allow(sender, count);
    await expect.poll(arrived).toBeGreaterThan(before);
  };

  // The first piece is in, but the recipient still chooses where to save it.
  await allow(sender, 1);
  await takeButton(recipient).click();
  await expect
    .poll(() => recipient.evaluate(() => typeof (globalThis as { choose?: unknown }).choose))
    .toBe("function");
  await recipient.clock.runFor(20_000);
  expect(await arrived()).toBe(0);
  await expect(text).toBeEmpty();
  await recipient.evaluate(() => (globalThis as { choose?: () => void }).choose?.());
  await expect.poll(arrived).toBeGreaterThan(0);

  await recipient.clock.runFor(3_000);
  await piece(2);
  await recipient.clock.runFor(3_000);
  await piece(3);
  await expect(left).toBeVisible();
  await recipient.clock.runFor(4_900);
  await expect(text).toBeEmpty();
  await expect(left).toBeVisible();
  await recipient.clock.runFor(200);
  await expect(text).toHaveText("Nothing new for a while. Still trying.");
  await expect(text).toHaveAttribute("aria-live", "polite");
  await expect(left).toHaveCount(0);

  // The next piece ends it, and a screen reader isn't told of the standstills after the first.
  await piece(4);
  await expect(text).toBeEmpty();
  await expect(left).toHaveCount(0);
  await recipient.clock.runFor(5_100);
  await expect(text).toHaveText("Nothing new for a while. Still trying.");
  await expect(text).toHaveAttribute("aria-live", "off");
  await choose(recipient, "Language", "Svenska");
  await expect(text).toHaveText("Inget nytt på ett tag. Vi försöker fortfarande.");

  // The last pieces come at one instant, and END is held up after them.
  await allow(sender, CHUNKS);
  await expect.poll(arrived).toBe(file.bytes.length);
  await recipient.clock.runFor(20_000);
  await expect(text).toBeEmpty();
  await allow(sender, -1);
  await expect(delivered(sender, name)).toBeAttached();

  // A secret's page knows that it is one only once its first piece is in.
  const secret = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", secret);
  const other = await demo.open("sender-b");
  await other.addInitScript(breakableSender);
  await other.goto("/send#secret");
  await other.getByLabel("Your secret").fill(secret);
  await continueToLinks(other);
  const bo = await demo.open("recipient-b");
  await join(bo, await addRecipient(leaks, other, makeName(leaks, canary, "Bo")));
  await allow(other, 0);
  await takeButton(bo).click();
  await expect(bo.getByRole("heading", { name: "Downloading…" })).toBeVisible();
  await bo.clock.runFor(20_000);
  await expect(status(bo)).toBeEmpty();
  await allow(other, -1);
  await expect(bo.getByText(secret)).toBeVisible();
});

/** Only Chromium's locks are counted: `granted` is how many a page holds. */
const isChromium = (page: Page) => page.context().browser()?.browserType().name() === "chromium";

async function countScreenLocks(page: Page): Promise<void> {
  if (!isChromium(page)) {
    return;
  }
  // Headless Chromium refuses without it.
  await page.context().grantPermissions(["screen-wake-lock"]);
  await page.addInitScript(() => {
    const g = globalThis as { granted?: number; everGranted?: boolean };
    let count = 0;
    g.granted = count;
    const request = WakeLock.prototype.request;
    WakeLock.prototype.request = async function (type) {
      const lock = await request.call(this, type);
      g.granted = ++count;
      g.everGranted = true;
      lock.addEventListener("release", () => {
        g.granted = --count;
      });
      return lock;
    };
  });
}

async function expectScreenLocks(page: Page, count: 0 | 1): Promise<void> {
  if (isChromium(page)) {
    await expect
      .poll(() => page.evaluate(() => (globalThis as { granted?: number }).granted))
      .toBe(count);
  }
}

test("a recipient who leaves mid-download shows the sender's card as interrupted", async ({
  demo,
  leaks,
  canary,
}) => {
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file, "", async (page) => {
    await page.addInitScript(breakableSender);
    await countScreenLocks(page);
  });
  const stall = (stalled: boolean) =>
    sender.evaluate((on) => {
      (globalThis as { stalled?: boolean }).stalled = on;
    }, stalled);
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const card = recipientRow(sender, name);

  const first = await demo.open("recipient-1");
  await countScreenLocks(first);
  await first.goto(link);
  await expect(takeButton(first)).toBeVisible();
  await expectScreenLocks(sender, 0);
  await expectScreenLocks(first, 0);
  if (isChromium(sender)) {
    // Safari gives the sender's page a lock later only if a tap got one before.
    expect(await sender.evaluate(() => (globalThis as { everGranted?: boolean }).everGranted)).toBe(
      true,
    );
  }
  await stall(true);
  await takeButton(first).click();
  await expect(first.getByRole("heading", { name: "Downloading…" })).toBeVisible();
  await expect(card.getByText(`Sending through ${name}'s link`)).toBeVisible();
  await expectScreenLocks(sender, 1);
  await expectScreenLocks(first, 1);

  // The receive page's pagehide closes its peer, so the sender notices at once instead of when
  // ICE consent expires (about 15 s).
  await first.close();
  await expect(
    card.getByText(
      `The transfer through ${name}'s link was interrupted at the end. If it didn't arrive, the link can be opened again.`,
    ),
  ).toBeVisible({ timeout: 3_000 });

  await stall(false);
  const second = await demo.open("recipient-2");
  await second.goto(link);
  const bytes = await download(second, file);
  expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
});

test("a recipient's save dialog can be cancelled, refused or fail without saving a partial file", async ({
  demo,
  leaks,
  canary,
}) => {
  // Three chunks, so a failure on the second write leaves a partial file to remove.
  const base = makeFile(leaks, canary, 100_001);
  const file = leaks.watch({ ...base, name: `${"long_name_".repeat(8)}${base.name}` });
  const sender = await openSender(demo, file);
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);
  const card = recipientRow(sender, name);

  const recipient = await demo.open("recipient");
  // Registered after the fixture's script, which deletes the browser's own picker. Chromium runs
  // init scripts in order; if it stopped, the page would save without the fake and no `pick` would
  // be logged below.
  await recipient.context().addInitScript(fakeSavePicker);
  let downloads = 0;
  recipient.on("download", () => downloads++);
  await recipient.goto(link);
  const button = takeButton(recipient);
  const tryAgain = recipient.getByRole("button", { name: "Try again" });
  const opened = card.getByText(`${name}'s link has been opened`);
  // The small file is in the browser's hands by then, so the sender can't tell. Only the first drop is known to be at the end.
  const interrupted = (atEnd: boolean) =>
    card.getByText(
      `The transfer through ${name}'s link was interrupted${atEnd ? " at the end" : ""}. If it didn't arrive, the link can be opened again.`,
    );
  /** Clicks Receive on the open offer with the dialog doing `mode`, after clearing the log. */
  const pick = async (mode: string) => {
    await expect(opened).toBeVisible();
    await recipient.evaluate((m) => {
      Object.assign(globalThis, { pick: m, saved: [] });
    }, mode);
    await button.click();
  };
  const saved = () => recipient.evaluate(() => (globalThis as { saved?: string[] }).saved);
  const problem = (title: string, body: string) =>
    Promise.all([
      expect(recipient.getByRole("heading", { level: 1, name: title })).toBeVisible(),
      expect(recipient.getByText(body)).toBeVisible(),
      expect(tryAgain).toBeVisible(),
    ]);

  // After Receive the transfer has begun (0111): a dialog cancelled, or refused as one whose
  // click came too long ago, waits for Save or Stop, and nothing is saved meanwhile.
  const save = recipient.getByRole("button", { name: `Save ${file.name}` });
  await pick("cancel");
  await expect(save).toBeEnabled();
  expect(await saved()).toEqual(["pick"]);
  await recipient.setViewportSize({ width: 320, height: 640 });
  const cut = await save.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(cut, "the long name past the button").toBeLessThanOrEqual(0);
  await recipient.evaluate(() => Object.assign(globalThis, { pick: "refuse" }));
  await save.click();
  await expect.poll(saved).toEqual(["pick", "pick"]);
  await expect(save).toBeEnabled();
  await expect(tryAgain).toHaveCount(0);

  // Stopped: the attempt ends as a failure, which the sender sees as an interrupted transfer.
  await recipient.getByRole("button", { name: "Stop", exact: true }).click();
  await problem(
    "You stopped the download",
    "Nothing was saved. The sender may not see that, so let them know.",
  );
  expect(await saved()).toEqual(["pick", "pick"]);
  // Retrying before the sender sees the drop would find the link still busy.
  await expect(interrupted(true)).toBeVisible();
  await tryAgain.click();

  // Out of space on the second write: the file is aborted and removed, never closed.
  await pick("fail");
  await problem("Couldn't save to your disk", "Check that there's enough space on your disk.");
  expect(await saved()).toEqual(["pick", "write", "write", "abort", "remove"]);
  // The sender had started sending, so the drop shows as interrupted.
  await expect(interrupted(false)).toBeVisible();
  await tryAgain.click();

  // Picked under another name, and written in full.
  const typed = `my ${file.name}`;
  await recipient.evaluate((name) => Object.assign(globalThis, { typed: name }), typed);
  await pick("ok");
  await expect(recipient.getByRole("heading", { name: "Download complete" })).toBeFocused({
    timeout: 60_000,
  });
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible();
  await expect(recipient.getByText("Saved where you chose, as")).toHaveText(
    `Saved where you chose, as ${typed}`,
  );
  expect(await saved()).toEqual(["pick", "write", "write", "write", "close"]);
  await expect(delivered(sender, name)).toBeAttached();
  expect(downloads, "browser downloads").toBe(0);
});

test("a recipient whose click lapsed before the save dialog saves from the Save button", async ({
  demo,
  leaks,
  canary,
}) => {
  // Three chunks of the item, each written as it arrives.
  const file = makeFile(leaks, canary, 100_001);
  const sender = await openSender(demo, file);
  const name = makeName(leaks, canary, "Anna");
  const link = await addRecipient(leaks, sender, name);

  const recipient = await demo.open("recipient");
  await recipient.context().addInitScript(fakeSavePicker);
  let downloads = 0;
  recipient.on("download", () => downloads++);
  await recipient.goto(link);
  await expect(takeButton(recipient)).toBeVisible();
  await recipient.evaluate(() => {
    Object.assign(globalThis, { pick: "lapse", saved: [], chunks: [] });
  });
  const saved = () => recipient.evaluate(() => (globalThis as { saved?: string[] }).saved);

  // The list of items arrives after Receive, and the dialog opened then finds the click's
  // activation gone (0111): the page asks for a click of its own and saves nothing meanwhile.
  await takeButton(recipient).click();
  const save = recipient.getByRole("button", { name: `Save ${file.name}` });
  await expect(save).toBeEnabled();
  await expect(recipient.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  expect(await saved()).toEqual(["pick"]);

  await save.click();
  await expect(recipient.getByRole("heading", { name: "Download complete" })).toBeFocused({
    timeout: 60_000,
  });
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible();
  await expect(recipient.getByText("It's saved where you chose.")).toBeVisible();
  expect(await saved()).toEqual(["pick", "pick", "write", "write", "write", "close"]);
  const written = await recipient.evaluate(async () => {
    const chunks = (globalThis as { chunks?: Uint8Array<ArrayBuffer>[] }).chunks ?? [];
    const digest = await crypto.subtle.digest("SHA-256", await new Blob(chunks).arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  });
  expect(written, "the file the dialog got").toBe(sha256Hex(file.bytes));
  await expect(delivered(sender, name)).toBeAttached();
  expect(downloads, "browser downloads").toBe(0);
});
