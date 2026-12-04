import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  acceptingChannel,
  type Fakes,
  fakes,
  openInfo,
  silentChannel,
} from "@fidant/transfer/sender-fakes";
import {
  CHECKSUM_MISMATCH,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import { outcomeOf, type SendOptions, type SendOutcome, type SendResult, send } from "./send.ts";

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
  /** The first recipient's outcome. */
  outcome: Promise<SendOutcome>;
  results: Promise<SendResult[]>;
  links: string[];
  /** The name each link was handed out with, in order. */
  named: string[];
  /** The first link's ID, once send() has printed the links. */
  linkId: string;
  /** Every link's ID, in the order they were added. */
  linkIds: string[];
};

/** Starts send() on the fakes and resolves once it has handed out every link. */
async function run(options: Partial<SendOptions> = {}): Promise<Run> {
  const f = fakes();
  const links: string[] = [];
  const named: string[] = [];
  const count = Math.max(options.names?.length ?? 0, 1);
  let linked: () => void = () => {};
  const shown = new Promise<void>((resolve) => {
    linked = resolve;
  });
  const results = send({
    ...(options.text === undefined && { path: join(dir, "file.txt") }),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    waitMs: WAIT_MS,
    names: [],
    log() {},
    onLink(name, url) {
      named.push(name);
      links.push(url);
      if (links.length === count) {
        linked();
      }
    },
    // Longer than any tick here, so a joined attempt stays connecting.
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    ...options,
  } as SendOptions);
  await shown;
  f.open();
  const linkIds = hosted(f);
  const linkId = linkIds[0] ?? "";
  assert.ok(linkId, "the link is hosted");
  const outcome = results.then((r) => r[0]?.outcome ?? "failed");
  return { f, outcome, results, links, named, linkId, linkIds };
}

/** The link IDs of the last `host` the sender sent. */
function hosted(f: Fakes): string[] {
  const host = f.sent.findLast((m) => m.t === "host");
  return host?.t === "host" ? host.links : [];
}

/** The value if `promise` has resolved by now, or "pending": a test fails instead of hanging. */
async function settledYet<T>(promise: Promise<T>): Promise<T | "pending"> {
  const pending = new Promise<"pending">((resolve) => setImmediate(() => resolve("pending")));
  return Promise.race([promise, pending]);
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
    onProgress(_name, sent) {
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

test("an abort before the sender has started ends every recipient as failed, with no link", async () => {
  const f = fakes();
  const abort = new AbortController();
  abort.abort();
  const links: string[] = [];
  const results = await send({
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    names: ["Anna", "Bo"],
    log() {},
    onLink(_name, url) {
      links.push(url);
    },
    signal: abort.signal,
    sender: f.seams,
  });
  assert.deepEqual(results, [
    { name: "Anna", outcome: "failed" },
    { name: "Bo", outcome: "failed" },
  ]);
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

test("one link per name, handed out in order before anyone joins, and no name sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ names: ["Anna", "Build box"] });
  assert.deepEqual(r.named, ["Anna", "Build box"]);
  assert.equal(r.links.length, 2);
  assert.notEqual(r.links[0], r.links[1]);
  assert.equal(r.linkIds.length, 2, "both links are hosted");
  const wire = JSON.stringify(r.f.sent);
  assert.ok(!wire.includes("Anna") && !wire.includes("Build box"), "no name reaches the server");
  t.mock.timers.tick(WAIT_MS);
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "timeout" },
    { name: "Build box", outcome: "timeout" },
  ]);
});

/** Joins `linkId` and has its recipient start receiving: the download stays under way. */
async function receiving(r: Run, linkId: string, index: number, attempt: string): Promise<void> {
  const peer = await r.f.join(linkId, attempt);
  const secret = new URL(r.links[index] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, attempt), openInfo());
}

test("a recipient who declines ends alone, and its link leaves the next host", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  let started: () => void = () => {};
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const lines: string[] = [];
  const r = await run({
    names: ["Anna", "Bo"],
    signal: abort.signal,
    log(line) {
      lines.push(line);
      if (line === "Bo: connected (direct). Sending…") {
        started();
      }
    },
  });
  const [anna, bo] = r.linkIds as [string, string];
  await receiving(r, bo, 1, `${"B".repeat(21)}A`);
  await sending;
  const peer = await r.f.join(anna, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 0, "decline"), openInfo());
  // The decline ends Anna; the removal runs right after the sender's dispatch.
  while (hosted(r.f).includes(anna)) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(hosted(r.f), [bo], "only the declined link is removed");
  t.mock.timers.tick(WAIT_MS * 3);
  assert.equal(await settledYet(r.results), "pending", "Bo's download is not cut off");
  assert.ok(lines.includes("Anna: opened the link. Connecting…"));
  abort.abort();
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "declined" },
    { name: "Bo", outcome: "failed" },
  ]);
});

test("each recipient times out on its own, and the run ends only after the last", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ names: ["Anna", "Bo"] });
  const [anna, bo] = r.linkIds as [string, string];
  // Anna opens the link half way through the wait, which starts her window over.
  t.mock.timers.tick(WAIT_MS / 2);
  const peer = await r.f.join(anna, ATTEMPT);
  peer.onOpen?.(silentChannel(), openInfo());
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await settledYet(r.results), "pending", "Bo timed out, Anna has not");
  assert.deepEqual(hosted(r.f), [anna], "Bo's link is removed");
  assert.ok(!hosted(r.f).includes(bo));
  t.mock.timers.tick(WAIT_MS / 2);
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "timeout" },
    { name: "Bo", outcome: "timeout" },
  ]);
});

test("an abort fails every recipient that has not ended", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ names: ["Anna", "Bo", "Cy"], signal: abort.signal });
  abort.abort();
  assert.deepEqual(
    (await settledYet(r.results)) as SendResult[],
    ["Anna", "Bo", "Cy"].map((name) => ({ name, outcome: "failed" })),
  );
});
