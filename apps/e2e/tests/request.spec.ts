import type { Page } from "@playwright/test";
import { expect, makeName, type Observed } from "../src/fixtures.ts";
import { type RequestJob, startRequestJob } from "../src/request-job.ts";
import { download, makeFile, sha256Hex, test } from "../src/transfer.ts";

// The Ask for a file page at /a (decisions 0063 and 0074) and a request job that answers it. No
// released command answers a request yet (FID-645), so the job is test code: a forked Node
// process on packages/transfer (src/request-job.ts) that sends its public key as its first relay
// on each pairing, derives the link secret and sends the file with a `from` name, through a
// recording proxy, so its frames are recorded, leak-checked and shape-checked like the command's.
//
// The job holds its key pair, so it reports the link secret and the ECDH shared bits over IPC,
// and each test watches both as class K (decision 0071, "Key capture"), with the file as a
// canary. The page's own secret is the same secret: both sides derive it. The public keys and the
// fingerprint are not secret (0071), so nothing watches them.

type Message = Record<string, unknown> & { t: string };

/** The page's signaling messages one way, parsed. */
async function pageFrames(
  observed: (name: string) => Observed,
  direction: "frame-sent" | "frame-received",
): Promise<Message[]> {
  return (await observed("recipient").records()).flatMap((record) =>
    record.type === direction && !record.base64 && record.url.endsWith("/signal")
      ? [JSON.parse(record.payload) as Message]
      : [],
  );
}

/** Whether every signaling socket the page opened has closed. */
async function socketsClosed(observed: (name: string) => Observed): Promise<boolean> {
  const records = await observed("recipient").records();
  const count = (type: string) =>
    records.filter((record) => record.type === type && record.url.endsWith("/signal")).length;
  return count("websocket-open") > 0 && count("websocket-close") === count("websocket-open");
}

/** Opens /a and returns the request link it shows, once it has made one. */
async function ask(page: Page): Promise<string> {
  await page.goto("/a");
  const shown = page.getByRole("status", { name: "Your request link" });
  await expect(shown).toHaveText(/^https:\/\/.+\/a\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87}$/);
  await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();
  return (await shown.textContent()) ?? "";
}

/** The fingerprint field and its result line. */
const fingerprint = (page: Page) => page.getByLabel("Key fingerprint (optional)");
const result = (page: Page, text: string) => page.getByText(text, { exact: false });
const NO_SENDER = "No sender yet.";
const MATCH = "It matches:";
const NO_MATCH = "It doesn't match";

/** A fingerprint of the right length that isn't `actual`. */
const wrong = (actual: string) => `${actual.slice(0, -1)}${actual.endsWith("A") ? "B" : "A"}`;

test.describe("asking for a file", () => {
  const jobs: RequestJob[] = [];
  test.afterEach(async () => {
    // A job still running after a failure leaves, so its socket closes before the proxy does.
    await Promise.all(jobs.splice(0).map((job) => job.leave()));
  });

  test("a request job sends a file to the Ask for a file page", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 300_001);
    const from = makeName(leaks, canary, "Build");
    const page = await demo.open("recipient");
    const link = await ask(page);
    // Before any sender, a typed fingerprint has nothing to compare with.
    await fingerprint(page).fill("A".repeat(22));
    await expect(result(page, NO_SENDER)).toBeVisible();

    const proxy = await recordingProxy("job", { sends: ["host", "relay"] });
    const job = startRequestJob(proxy.cert, {
      link,
      signal: `${proxy.origin.replace(/^https:/, "wss:")}/signal`,
      send: true,
      file: {
        name: file.name,
        type: file.mime,
        base64: Buffer.from(file.bytes).toString("base64"),
      },
      from,
    });
    jobs.push(job);
    const keys = await job.next("keys");
    leaks.watchKey("request secret", keys.secret);
    leaks.watchKey("request shared bits", new Uint8Array(Buffer.from(keys.shared, "base64url")));

    // The offer names the job's typed name, marked as not verified.
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await expect(page.getByText(file.name)).toBeVisible();
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();
    await expect(page.getByText("not verified", { exact: true })).toBeVisible();

    // A wrong fingerprint holds the file back; the job's own lets it through.
    await fingerprint(page).fill(wrong(keys.fingerprint));
    await expect(result(page, NO_MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeDisabled();
    await fingerprint(page).fill(keys.fingerprint);
    await expect(result(page, MATCH)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toBeEnabled();

    const bytes = await download(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    expect(await job.next("sent")).toEqual({ t: "sent", result: "receipt true" });
    await expect(page.getByText(`From ${from}`, { exact: true })).toBeVisible();

    // The request is used: the page closed its socket, and offers a new request instead.
    await expect(page.getByRole("button", { name: "Ask for another file" })).toBeVisible();
    await expect.poll(() => socketsClosed(observed)).toBe(true);
    await job.leave();
    expect(
      job.events.filter((event) => event.t === "joined"),
      "pairings",
    ).toHaveLength(1);
    expect(job.events.filter((event) => event.t === "failed")).toEqual([]);

    const sent = await pageFrames(observed, "frame-sent");
    const joins = sent.filter((message) => message.t === "join");
    expect(joins, "the page's joins").toHaveLength(1);
    expect(joins[0]?.wait, "the page's join waits for a sender").toBe(true);
    const received = await pageFrames(observed, "frame-received");
    expect(
      received.filter((message) => message.t === "refused"),
      "a waiting join is never refused",
    ).toEqual([]);
  });

  test("the page pairs only with the sender it first connected to, until told to wait for a new one", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 28);
    const from = makeName(leaks, canary, "Build");
    const page = await demo.open("recipient");
    const link = await ask(page);
    const proxy = await recordingProxy("job", { sends: ["host", "relay"] });
    const signal = `${proxy.origin.replace(/^https:/, "wss:")}/signal`;
    const start = (send: boolean) => {
      const job = startRequestJob(proxy.cert, {
        link,
        signal,
        send,
        file: {
          name: file.name,
          type: file.mime,
          base64: Buffer.from(file.bytes).toString("base64"),
        },
        from,
      });
      jobs.push(job);
      return job;
    };
    const watch = async (job: RequestJob, label: string) => {
      const keys = await job.next("keys");
      leaks.watchKey(`request secret ${label}`, keys.secret);
      leaks.watchKey(
        `request shared bits ${label}`,
        new Uint8Array(Buffer.from(keys.shared, "base64url")),
      );
      return keys;
    };

    // Job A sends its key and nothing more. Its fingerprint matching shows the page pinned it.
    const first = start(false);
    const a = await watch(first, "A");
    await fingerprint(page).fill(a.fingerprint);
    await expect(result(page, MATCH)).toBeVisible();
    await first.leave();
    // A left before the file: the page waits for its sender again.
    await expect(page.getByRole("heading", { name: "Waiting for the sender" })).toBeVisible();

    // Job B, with another key, is refused: the page leaves the pairing without answering.
    const second = start(true);
    const b = await watch(second, "B");
    expect(b.fingerprint).not.toBe(a.fingerprint);
    await expect(
      page.getByRole("heading", { name: "Another sender answered this request" }),
    ).toBeVisible();
    const refused = await second.next("left");
    expect(refused.relays, "relays from the page to the refused sender").toBe(0);

    // Waiting for a new sender clears the pin, and B gets through.
    await page.getByRole("button", { name: "Wait for a new sender" }).click();
    await expect(page.getByRole("heading", { name: "You've been sent a file" })).toBeVisible();
    await second.next("joined", (event) => event.attempt !== refused.attempt);
    // A's fingerprint, still in the field, is no match for B.
    await expect(result(page, NO_MATCH)).toBeVisible();
    await fingerprint(page).fill(b.fingerprint);
    await expect(result(page, MATCH)).toBeVisible();
    const bytes = await download(page, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    expect(await second.next("sent")).toEqual({ t: "sent", result: "receipt true" });
    await second.leave();
    expect(second.events.filter((event) => event.t === "failed")).toEqual([]);
  });
});
