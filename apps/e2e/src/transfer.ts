import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { maskAddress } from "@fidant/protocol";
import { bundleSource } from "@fidant/transfer/bundle";
import type { Download, Page } from "@playwright/test";
import {
  appReady,
  canaryFile,
  choose,
  chooseFile,
  continueToLinks,
  expect,
  test as harness,
  type Leaks,
  type Observed,
  openTraces,
  recipientRow,
} from "./fixtures.ts";
import { base32Token, type CanaryFile, type SeededRandom } from "./leaks/canary.ts";
import type { Allowed } from "./leaks/needles.ts";
import { leakFailed } from "./leaks/report.ts";
import { type Message, mailTo } from "./mail.ts";

export const MiB = 1024 * 1024;

/** Signaling must never carry these: SDP is encrypted before it is relayed. */
const sdpMarkers = ["v=0", "a=fingerprint", "a=ice-ufrag"];

export const sha256Hex = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

type HashItem = Pick<CanaryFile, "name" | "mime"> & ({ bytes: Uint8Array } | { path: string });

/**
 * The checksum both pages show for `files` sent to a link or answering a request: the SHA-256 of
 * the bundle they go in (0111, 0114), in order, as hex. A file on disk is read through a handle,
 * as Node's openAsBlob gives a file over 4 GiB its size modulo 2^32 (Node 26.10).
 */
export async function bundleHash(files: HashItem | HashItem[]): Promise<string> {
  const list = Array.isArray(files) ? files : [files];
  const handles = await Promise.all(
    list.map((file) => ("path" in file ? open(file.path) : undefined)),
  );
  try {
    const items = await Promise.all(
      list.map(async (file, i) => {
        const handle = handles[i];
        const size = handle
          ? (await handle.stat()).size
          : (file as { bytes: Uint8Array }).bytes.length;
        const read = async (start: number, end: number) => {
          if (!handle) {
            return new Uint8Array((file as { bytes: Uint8Array }).bytes.subarray(start, end))
              .buffer;
          }
          const out = new Uint8Array(end - start);
          for (let at = 0; at < out.length; ) {
            const { bytesRead } = await handle.read(out, at, out.length - at, start + at);
            if (bytesRead === 0) {
              throw new Error(`${file.name} ended at ${start + at} of ${size} bytes`);
            }
            at += bytesRead;
          }
          return out.buffer;
        };
        return {
          name: file.name,
          type: file.mime,
          size,
          slice: (start: number, end: number) => ({ arrayBuffer: () => read(start, end) }),
        };
      }),
    );
    const bundle = bundleSource(items);
    const hash = createHash("sha256");
    for (let at = 0; at < bundle.size; at += 8 * MiB) {
      const end = Math.min(bundle.size, at + 8 * MiB);
      hash.update(new Uint8Array(await bundle.slice(at, end).arrayBuffer()));
    }
    return hash.digest("hex");
  } finally {
    await Promise.all(handles.map((handle) => handle?.close()));
  }
}

/**
 * The offer's button that takes a file: Receive, since every transfer is a bundle (0114), whose
 * offer says what it is only after the click.
 */
export const takeButton = (page: Page) =>
  page.getByRole("button", { name: "Receive", exact: true });

/** The offer's button that shows a secret: Receive too, as for a file. */
export const showButton = takeButton;

/** The offer's heading for a file: a bundle's, which doesn't say what it holds (0114). */
export const FILE_OFFER = /^You've been sent something$/;

/** The offer's heading for a secret: the same bundle heading as for a file. */
export const SECRET_OFFER = FILE_OFFER;

export interface Demo {
  /** A recorded browser context named `name`, whose page saves files as Blob downloads. */
  open(name: string): Promise<Page>;
}

/** The `demo` fixture: a Demo whose pages' uncaught errors fail the test. */
interface RecordedDemo extends Demo {
  /**
   * Lets the page error that WebKit reports when the other side closed a data channel while
   * frames were still queued on it, for a test where the recipient closes on purpose mid-send.
   * See {@link closedSendError}.
   */
  allowClosedSend(): void;
}

/**
 * WebKit's send() queues a binary frame and returns; when the queue hands it on after the channel
 * closed underneath, WebKit logs this text as a console error instead of throwing, so no page code
 * can catch it. Playwright's WebKit driver reports every console error from JavaScript as a page
 * error (FID-509).
 */
const closedSendError = "Error sending binary data through RTCDataChannel.";

export const test = harness.extend<{ demo: RecordedDemo }>({
  demo: async ({ actor, observed, browserName }, use, testInfo) => {
    const names: string[] = [];
    let pageErrors: string[] = [];
    let closedSend = false;
    await use({
      allowClosedSend() {
        closedSend = true;
      },
      async open(name) {
        const { context, page } = await actor(name);
        names.push(name);
        await context.addInitScript(() => {
          // Force the recipient's Blob fallback so each file arrives as a download.
          const g = globalThis as { showSaveFilePicker?: unknown; showDirectoryPicker?: unknown };
          delete g.showSaveFilePicker;
          delete g.showDirectoryPicker;
        });
        page.on("pageerror", (error) => pageErrors.push(`${name}: ${error.message}`));
        return page;
      },
    });
    if (testInfo.status === "skipped") {
      return;
    }

    // Guards the SDP check and leak scan; waits, as a test with no transfer can outrun the frames.
    for (const [type, message] of [
      ["frame-sent", "captured sent frames"],
      ["frame-received", "captured received frames"],
    ] as const) {
      const seen = async () => {
        const all = await Promise.all(names.map((name) => observed(name).records()));
        return all.flat().some((record) => record.type === type);
      };
      await expect.poll(seen, message).toBe(true);
    }
    const frames: { type: string; text: string }[] = [];
    for (const name of names) {
      for (const record of await observed(name).records()) {
        if (record.type !== "frame-sent" && record.type !== "frame-received") {
          continue;
        }
        // Binary frames are recorded as base64.
        const text = record.base64
          ? Buffer.from(record.payload, "base64").toString()
          : record.payload;
        frames.push({ type: record.type, text });
      }
    }
    const sdp = frames.flatMap(({ type, text }) =>
      sdpMarkers.filter((marker) => text.includes(marker)).map((m) => `${m} in ${type}`),
    );
    expect(sdp, leakFailed("plaintext SDP over signaling")).toEqual([]);
    if (closedSend && browserName === "webkit") {
      pageErrors = pageErrors.filter((error) => !error.endsWith(`: ${closedSendError}`));
    }
    expect(pageErrors, "uncaught page errors").toEqual([]);
  },
});

/** A watched canary file of exactly `size` bytes. */
export function makeFile(leaks: Leaks, canary: SeededRandom, size: number): CanaryFile {
  return leaks.watch(canaryFile(canary.fork("file"), { size }));
}

/** Opens the sender page, runs `setup` on it before it loads, types the sender's name if given, chooses the file and continues to step 2. */
export async function openSender(
  demo: Demo,
  file: CanaryFile,
  from = "",
  setup?: (page: Page) => Promise<unknown>,
): Promise<Page> {
  const page = await demo.open("sender");
  await setup?.(page);
  await page.goto("/send");
  if (from) {
    await appReady(page);
    await page.getByLabel("Your name").fill(from);
  }
  await chooseFile(page, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(page);
  await page.getByRole("button", { name: /^Traces/ }).click();
  await expect(page.getByText(await bundleHash(file))).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  return page;
}

/** Adds a recipient on the sender page and returns their link, with its secret watched. Clicks the safety number button if `check`, else presses Enter, which must make a plain link. */
export async function addRecipient(
  leaks: Leaks,
  sender: Page,
  name: string,
  check = false,
): Promise<string> {
  const who = sender.getByLabel("Who is it for?");
  await who.fill(name);
  if (check) {
    await sender.getByRole("radio", { name: "Safety number" }).check();
    await sender
      .getByRole("button", { name: "Add recipient with safety number", exact: true })
      .click();
    // The choice stays for the next link; put it back for the helpers that press Enter.
    await sender.getByRole("radio", { name: "Link", exact: true }).check();
  } else {
    await who.press("Enter");
  }
  const link = (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
  const secret = new URL(link).hash.slice(1);
  expect(secret, `link secret for ${name}`).toMatch(/^[A-Za-z0-9_-]{43}$/);
  leaks.watchKey(`link secret for ${name}`, secret);
  return link;
}

/** `link` with one letter of its secret wrong, watched as a key too. */
export function mistyped(leaks: Leaks, link: string): string {
  const at = link.indexOf("#") + 10;
  const wrong = `${link.slice(0, at)}${link[at] === "A" ? "B" : "A"}${link.slice(at + 1)}`;
  leaks.watchKey("mistyped link secret", new URL(wrong).hash.slice(1));
  return wrong;
}

/** Opens a link as `actor`, checks the offer, downloads, and returns the bytes of the automatic download. */
export async function receive(
  demo: Demo,
  actor: string,
  link: string,
  file: CanaryFile,
  sizeText: string,
  from = "",
  sender?: Page,
) {
  const page = await demo.open(actor);
  await page.goto(link);
  await expect(page.getByRole("heading", { name: FILE_OFFER })).toBeFocused();
  // The sender's typed name is above the heading; without one, its line keeps its place, hidden.
  const fromLine = page.getByText(`From ${from || "Sender"}`, { exact: true });
  await (from ? expect(fromLine).toBeVisible() : expect(fromLine).toBeHidden());
  await expect(await openTraces(page)).toContainText(
    /Server, Memory, [^:]*: Paired this page with the sender's on link ID/,
  );
  if (sender) {
    await expect(await openTraces(sender)).toContainText(
      /Server, Memory, [^:]*: Paired a recipient's page with link ID/,
    );
  }
  const bytes = await download(page, file, sizeText);
  // The typed name stays at the top on every step, through done, marked as not verified.
  if (from) {
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    await expect(page.getByText("not verified", { exact: true })).toBeVisible();
  }
  const again = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("link", { name: "Save file" }).click();
  expect(downloadName(page, await again)).toBe(file.name);
  return { page, bytes };
}

/** The download's name; WebKit on macOS decomposes its accents, so only WebKit's is normalized. */
function downloadName(page: Page, saved: Download): string {
  const name = saved.suggestedFilename();
  return page.context().browser()?.browserType().name() === "webkit" ? name.normalize() : name;
}

/**
 * Takes the file on the offer screen (takeButton), waits for the verified file and returns its
 * bytes. Checks the file's card once it arrived, as a sent bundle's names the file only after
 * Receive: its name, and with `sizeText` its size and type.
 */
export async function download(page: Page, file: CanaryFile, sizeText?: string): Promise<Buffer> {
  const downloading = page.waitForEvent("download", { timeout: 60_000 });
  await takeButton(page).click();
  await expect(page.getByText("this is exactly the file that was sent")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText(file.name)).toBeVisible();
  if (sizeText) {
    await expect(page.getByText(sizeText, { exact: true })).toBeVisible();
    // The file's card names its type too.
    await expect(page.getByText(file.mime, { exact: true })).toBeVisible();
  }
  const saved = await downloading;
  expect(downloadName(page, saved)).toBe(file.name);
  await expect(page.getByRole("heading", { name: "Download complete" })).toBeFocused();
  return readFile(await saved.path());
}

/** Whether `page` asks before its tab closes. */
export const closing = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    dispatchEvent(event);
    return event.defaultPrevented;
  });

export const NUMBER = /^\d{3} \d{3}$/;

/** The sender's dialog that asks about the safety number for `name`. */
export const checkDialog = (sender: Page, name: string) =>
  sender.getByRole("dialog", { name: `Safety number for ${name}` });

/** On a card from when a safety number differed until one matches, and in the dialog that asks about the next one (decision 0242). */
export const MISMATCHED =
  "The safety number was marked as different. A digit may have been misheard, or someone may have been in between.";
/** In its place when the connection ended before the number was confirmed. */
export const CUT_OFF = "An earlier connection ended before the safety number was confirmed.";
export const MISMATCHED_BEFORE =
  "The number was marked as different before. Someone may be in between, so check every digit.";

/** The safety number in the sender's dialog for `name`, once it shows. */
export async function senderNumber(sender: Page, name: string): Promise<string> {
  const number = checkDialog(sender, name).getByText(NUMBER);
  await expect(number).toBeVisible({ timeout: 30_000 });
  return (await number.textContent()) ?? "";
}

/** The safety number on the recipient page, once it shows. */
export async function recipientNumber(page: Page): Promise<string> {
  await expect(page.getByRole("heading", { name: "Safety number" })).toBeVisible({
    timeout: 30_000,
  });
  const number = page.getByText(NUMBER);
  await expect(number).toBeVisible();
  return (await number.textContent()) ?? "";
}

/** A made-up address for `first`, unique to this run, at a reserved domain. */
export const addressFor = (canary: SeededRandom, first: string) =>
  `${first.toLowerCase()}-${base32Token(canary.fork(`address ${first}`), 8).toLowerCase()}@example.com`;

export interface Emailed {
  /** The link the server emailed: `/r/<linkId>#e.<mark>.<secret>`. */
  link: string;
  linkId: string;
  mark: string;
  secret: string;
  notice: Message;
}

/**
 * Adds `name` with the address `to` and waits for the notice. Watches the link's secret, the
 * server's value, the address and, if given, the sender's typed name `from` where decision 0012
 * lets them appear. `check` presses Enter, which must make a safety number link; false clicks the plain button.
 */
export async function addEmailed(
  leaks: Leaks,
  sender: Page,
  name: string,
  to: string,
  from = "",
  check = false,
): Promise<Emailed> {
  await sender.getByLabel("Who is it for?").fill(name);
  // Emailing is opt-in; the choice stays ticked for the next recipient.
  await sender.getByLabel("Email the link for me (less private)").check();
  // Ticking email preselects the safety number, so the Add button and Enter use it.
  await expect(
    sender
      .locator("form")
      .filter({ has: sender.getByLabel("Who is it for?") })
      .locator("button[type=submit]")
      .first(),
  ).toHaveText("Add recipient and email link with safety number");
  const address = sender.getByLabel("Their email address");
  await address.fill(to);
  if (check) {
    await address.press("Enter");
  } else {
    await sender.getByRole("radio", { name: "Link", exact: true }).check();
    await sender.getByRole("button", { name: "Add recipient and email link", exact: true }).click();
  }
  await expect(
    recipientRow(sender, name).getByText(`Email sent to ${maskAddress(to)}`),
  ).toBeVisible();
  await expect(sender.getByLabel("Email the link for me (less private)")).toBeChecked();
  const link = (await sender.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
  const url = new URL(link);
  const [, mark = "", secret = ""] = /^#e\.([\w-]{22})\.([\w-]{43})$/.exec(url.hash) ?? [];
  await expect.poll(async () => (await mailTo(to)).length).toBe(1);
  const [notice] = await mailTo(to);
  if (!notice) {
    throw new Error(`no notice to ${to}`);
  }
  expect(notice.Text).toContain(link);
  const linkId = url.pathname.slice("/r/".length);
  const mail: Allowed["mail"] = { to, notice: notice.ID };
  leaks.watchKey(`link secret for ${name}`, secret, "K", {
    link: linkId,
    frames: ["sent email"],
    mail,
  });
  leaks.watchKey(`value for ${name}`, mark, "K", {
    link: linkId,
    frames: ["received email", "sent gate", "sent send-code", "sent code"],
    mail,
  });
  leaks.watchText(`address for ${name}`, to, {
    link: linkId,
    frames: ["sent email"],
    mail: { to },
  });
  if (from) {
    leaks.watchText(`typed name ${from}`, from, { link: linkId, frames: ["sent email"], mail });
  }
  return { link, linkId, mark, secret, notice };
}

/** Asks for a code on the recipient page and returns it from the one code mail to `to`. */
export async function requestCode(page: Page, to: string): Promise<string> {
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByText("Code sent. Check your email.")).toBeVisible();
  const codeMail = async () =>
    (await mailTo(to)).filter((mail) => mail.Subject === "Your Fidant code");
  await expect.poll(async () => (await codeMail()).length).toBe(1);
  const code = /Your code: (\d{6})/.exec((await codeMail())[0]?.Text ?? "")?.[1];
  if (!code) {
    throw new Error("no code in the code mail");
  }
  return code;
}

export async function enterCode(page: Page, code: string): Promise<void> {
  await page.getByLabel("Code from the email").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
}

/** Watches the token the recipient page keeps for the link, which only its frames may carry. */
export async function watchToken(leaks: Leaks, page: Page, emailed: Emailed, name: string) {
  const token = await page.evaluate((id) => sessionStorage.getItem(`token:${id}`), emailed.linkId);
  expect(token).toMatch(/^[\w-]{22}$/);
  leaks.watchKey(`token for ${name}`, token ?? "", "K", {
    link: emailed.linkId,
    frames: ["received token", "sent join"],
  });
  return token ?? "";
}

/** The one card's height at each width, in English and Swedish. Leaves the page in English, 1280 px wide. */
export async function cardHeights(sender: Page): Promise<Record<string, number>> {
  const card = sender.locator("#recipients li").filter({ has: sender.locator("[data-status]") });
  const heights: Record<string, number> = {};
  for (const [menu, language, lang] of [
    ["Language", "Svenska", "sv"],
    ["Språk", "English", "en"],
  ] as const) {
    await choose(sender, menu, language);
    // The menu closes before the language's text has loaded.
    await expect(sender.locator("html")).toHaveAttribute("lang", lang);
    for (const width of [320, 360, 768, 1280]) {
      await sender.setViewportSize({ width, height: 800 });
      const height = await card.evaluate((el) => el.getBoundingClientRect().height);
      // Rounded: Firefox's last decimals depend on where the card is on the page.
      heights[`${language}, ${width} px`] = Number(height.toFixed(2));
    }
  }
  return heights;
}

/** Parsed `t` messages of type `type` that `actor` sent (or received) on /signal. */
export async function messages(
  observed: (name: string) => Observed,
  actor: string,
  type: string,
  direction: "frame-sent" | "frame-received" = "frame-sent",
): Promise<Record<string, unknown>[]> {
  return (await observed(actor).records()).flatMap((record) => {
    if (record.type !== direction || record.base64) {
      return [];
    }
    const message = JSON.parse(record.payload) as Record<string, unknown>;
    return message.t === type ? [message] : [];
  });
}
