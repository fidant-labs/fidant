import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  CHECKSUM_MISMATCH,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import { outcomeOf, type SendOptions, type SendOutcome, send } from "./send.ts";
import { acceptingChannel, type Fakes, fakes, openInfo, silentChannel } from "./sender-fakes.ts";

const WAIT_MS = 60_000;

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-send-"));
  await writeFile(join(dir, "file.txt"), "hello");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Run = {
  f: Fakes;
  outcome: Promise<SendOutcome>;
  links: string[];
  /** The link's ID, once send() has printed the link. */
  linkId: string;
};

/** Starts send() on the fakes and resolves once it has handed out the link. */
async function run(options: Partial<SendOptions> = {}): Promise<Run> {
  const f = fakes();
  const links: string[] = [];
  let linked: () => void = () => {};
  const shown = new Promise<void>((resolve) => {
    linked = resolve;
  });
  const outcome = send({
    ...(options.text === undefined && { path: join(dir, "file.txt") }),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    waitMs: WAIT_MS,
    log() {},
    onLink(url) {
      links.push(url);
      linked();
    },
    // Longer than any tick here, so a joined attempt stays connecting.
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    ...options,
  } as SendOptions);
  await shown;
  f.open();
  const host = f.sent.findLast((m) => m.t === "host");
  const linkId = host?.t === "host" ? (host.links[0] ?? "") : "";
  assert.ok(linkId, "the link is hosted");
  return { f, outcome, links, linkId };
}

/** The outcome if send() has resolved by now, or "pending": a test fails instead of hanging. */
async function settledYet(outcome: Promise<SendOutcome>): Promise<SendOutcome | "pending"> {
  const pending = new Promise<"pending">((resolve) => setImmediate(() => resolve("pending")));
  return Promise.race([outcome, pending]);
}

test("outcomeOf maps each ending, and nothing while the transfer can change", () => {
  const as = (status: Recipient["status"], error?: string) =>
    ({ status, ...(error && { error }) }) as Recipient;
  assert.equal(outcomeOf(as("delivered")), "delivered");
  assert.equal(outcomeOf(as("declined")), "declined");
  assert.equal(outcomeOf(as("failed", CHECKSUM_MISMATCH)), "mismatch");
  assert.equal(outcomeOf(as("failed", TOO_SMALL_FOR_TEXT)), "unsendable");
  assert.equal(outcomeOf(as("failed", SENDER_OUTDATED)), "outdated");
  assert.equal(outcomeOf(as("failed", RECIPIENT_OUTDATED)), "peer-outdated");
  assert.equal(outcomeOf(as("failed", "some other error")), "failed");
  for (const status of ["waiting", "connecting", "offered", "receiving"] as const) {
    assert.equal(outcomeOf(as(status)), undefined, status);
  }
});

test("hands out the link once, on the origin with its secret in the fragment", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run();
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await settledYet(r.outcome), "timeout");
  assert.equal(r.links.length, 1);
  const url = new URL(r.links[0] as string);
  assert.equal(url.origin, "https://fidant.test");
  assert.ok(url.hash.length > 1);
});

test("times out when nobody joins within the wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run();
  t.mock.timers.tick(WAIT_MS - 1);
  assert.equal(await settledYet(r.outcome), "pending");
  t.mock.timers.tick(1);
  assert.equal(await settledYet(r.outcome), "timeout");
});

test("a joined recipient is not cut off by the wait, and an ended attempt ends the send", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run();
  const peer = await r.f.join(r.linkId, "a1");
  t.mock.timers.tick(WAIT_MS * 2);
  assert.equal(await settledYet(r.outcome), "pending");
  // A plain drop sends the recipient back to waiting; an outdated page ends the link.
  peer.onClose?.("peer-outdated", "", undefined);
  assert.equal(await settledYet(r.outcome), "peer-outdated");
});

/** An attempt ID as the server makes them: 22 base64url characters. */
const ATTEMPT = "A".repeat(22);

test("an offer the recipient hasn't taken times out a full wait after it opens", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run();
  const peer = await r.f.join(r.linkId, ATTEMPT);
  t.mock.timers.tick(WAIT_MS * 2);
  peer.onOpen?.(silentChannel(), openInfo());
  t.mock.timers.tick(WAIT_MS - 1);
  assert.equal(await settledYet(r.outcome), "pending");
  t.mock.timers.tick(1);
  assert.equal(await settledYet(r.outcome), "timeout");
});

test("an offer that drops back to waiting starts a full new wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run();
  const peer = await r.f.join(r.linkId, ATTEMPT);
  peer.onOpen?.(silentChannel(), openInfo());
  t.mock.timers.tick(WAIT_MS - 1);
  peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS - 1);
  assert.equal(await settledYet(r.outcome), "pending");
  t.mock.timers.tick(1);
  assert.equal(await settledYet(r.outcome), "timeout");
});

test("a recipient who is receiving is never cut off by the wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let receiving: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    receiving = resolve;
  });
  const abort = new AbortController();
  const r = await run({
    signal: abort.signal,
    log(line) {
      if (line.startsWith("Connected")) {
        receiving();
      }
    },
  });
  const peer = await r.f.join(r.linkId, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT), openInfo());
  await started;
  t.mock.timers.tick(WAIT_MS * 3);
  assert.equal(await settledYet(r.outcome), "pending");
  abort.abort();
  assert.equal(await settledYet(r.outcome), "failed");
});

test("the progress handed on never goes back when a drop starts a new attempt", async () => {
  const progress: number[] = [];
  let sentAll: () => void = () => {};
  const all = new Promise<void>((resolve) => {
    sentAll = resolve;
  });
  const abort = new AbortController();
  // Resolves when the second attempt reports "Connected… Sending…", after its ACCEPT.
  let connected = 0;
  let secondSending: () => void = () => {};
  const secondReceiving = new Promise<void>((resolve) => {
    secondSending = resolve;
  });
  const r = await run({
    signal: abort.signal,
    log(line) {
      if (line.startsWith("Connected") && ++connected === 2) {
        secondSending();
      }
    },
    onProgress(sent) {
      progress.push(sent);
      if (sent === 5) {
        sentAll();
      }
    },
  });
  try {
    const peer = await r.f.join(r.linkId, ATTEMPT);
    const secret = new URL(r.links[0] as string).hash.slice(1);
    // Grants the one CHUNK and never answers END, so the attempt stays receiving at 5 bytes.
    peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 1), openInfo());
    await all;
    // The drop puts the recipient back at 0; its new attempt starts again from ACCEPT's offset.
    peer.onClose?.("channel-closed");
    const attempt = `${"B".repeat(21)}A`;
    const second = await r.f.join(r.linkId, attempt);
    second.onOpen?.(acceptingChannel(secret, attempt), openInfo());
    // The new attempt is receiving from ACCEPT's offset 0: no report of it may lower the progress.
    await secondReceiving;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(progress, [0, 5]);
  } finally {
    abort.abort();
  }
  assert.equal(await r.outcome, "failed");
});

test("an abort ends the send as failed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ signal: abort.signal });
  abort.abort();
  assert.equal(await settledYet(r.outcome), "failed");
});

test("an abort before the sender has started ends the send as failed, with no link", async () => {
  const f = fakes();
  const abort = new AbortController();
  abort.abort();
  const links: string[] = [];
  const outcome = await send({
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    log() {},
    onLink(url) {
      links.push(url);
    },
    signal: abort.signal,
    sender: f.seams,
  });
  assert.equal(outcome, "failed");
  assert.deepEqual(links, [], "no link handed out");
  assert.equal(f.closes(), 1, "the socket is closed");
});

test("send returns only once the signaling socket has closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ signal: abort.signal });
  const release = r.f.holdClose();
  abort.abort();
  assert.equal(await settledYet(r.outcome), "pending", "waits for the socket's close");
  assert.equal(r.f.closes(), 1, "the socket is closing");
  release();
  assert.equal(await r.outcome, "failed");
});

test("a secret text on a connection too small for it ends unsendable, nothing sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ text: "hunter2" });
  const peer = await r.f.join(r.linkId, ATTEMPT);
  const sent: unknown[] = [];
  const channel = Object.assign(silentChannel(), {
    send(data: unknown) {
      sent.push(data);
    },
  });
  peer.onOpen?.(channel, openInfo("direct", 16384));
  assert.equal(await r.outcome, "unsendable");
  assert.deepEqual(sent, [], "not even INIT");
});

test("a secret text the recipient declines ends declined", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ text: "hunter2" });
  const peer = await r.f.join(r.linkId, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 0, "decline"), openInfo());
  assert.equal(await r.outcome, "declined");
});
