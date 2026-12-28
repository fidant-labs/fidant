import assert from "node:assert/strict";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { MAX_LINKS } from "@fidant/protocol";
import { encodeFields, type Field } from "@fidant/transfer/form";
import { createRequest, joinRequest, parseRequestLink } from "@fidant/transfer/request";
import {
  acceptingChannel,
  type Fakes,
  fakes,
  openInfo,
  silentChannel,
} from "@fidant/transfer/sender-fakes";
import {
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  LINK_CLOSED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import {
  type AddRecipient,
  outcomeOf,
  type SendOptions,
  type SendOutcome,
  type SendResult,
  send,
} from "./send.ts";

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
  /** What onReady handed out, once it has been called. */
  add: AddRecipient | undefined;
};

/** Starts send() on the fakes and resolves once it has handed out every link. */
async function run(options: Partial<SendOptions> = {}): Promise<Run> {
  const f = fakes();
  const links: string[] = [];
  const named: string[] = [];
  const count = Math.max(options.names?.length ?? 0, 1);
  let add: AddRecipient | undefined;
  let linked: () => void = () => {};
  const shown = new Promise<void>((resolve) => {
    linked = resolve;
  });
  const results = send({
    ...(options.texts === undefined && { paths: [join(dir, "file.txt")] }),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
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
    onReady(given) {
      add = given;
      options.onReady?.(given);
    },
  } as SendOptions);
  await shown;
  f.open();
  const linkIds = hosted(f);
  const linkId = linkIds[0] ?? "";
  assert.ok(linkId, "the link is hosted");
  const outcome = results.then((r) => r[0]?.outcome ?? "failed");
  return { f, outcome, results, links, named, linkId, linkIds, add };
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
  assert.equal(outcomeOf(as("failed", TOO_SLOW)), "too-slow");
  assert.equal(outcomeOf(as("failed", LINK_CLOSED)), "closed");
  assert.equal(outcomeOf({ ...as("failed", CHECK_LIMIT), jobKey: "key" }), "used-up");
  assert.equal(outcomeOf(as("failed", CHECK_LIMIT)), "failed");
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

test("a wait that runs out after a drop before the end of the file is a timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const receiving = Promise.withResolvers<void>();
  const r = await run({
    log(line) {
      if (line.startsWith("Connected")) {
        receiving.resolve();
      }
    },
  });
  const peer = await r.f.join(r.linkId, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  // No credit, so the drop comes before the first CHUNK.
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT), openInfo());
  await receiving.promise;
  peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await settledYet(r.outcome), "timeout");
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
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    names: ["Anna", "Bo"],
    log() {},
    onLink(_name, url) {
      links.push(url);
    },
    signal: abort.signal,
    sender: f.seams,
  });
  assert.deepEqual(results, [
    { name: "Anna", outcome: "failed", straight: false },
    { name: "Bo", outcome: "failed", straight: false },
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
  const r = await run({ texts: ["hunter2"] });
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
  const r = await run({ texts: ["hunter2"] });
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
    { name: "Anna", outcome: "timeout", straight: false },
    { name: "Build box", outcome: "timeout", straight: false },
  ]);
});

/** Joins `linkId` and has its recipient start receiving: the download stays under way. */
async function receiving(r: Run, linkId: string, index: number, attempt: string): Promise<void> {
  const peer = await r.f.join(linkId, attempt);
  const secret = new URL(r.links[index] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, attempt), openInfo("stun"));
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
    { name: "Anna", outcome: "declined", straight: false },
    { name: "Bo", outcome: "failed", straight: false },
  ]);
});

test("a file that changes after the links are out ends the run with every link failed", async () => {
  const r = await run({ names: ["Anna", "Bo"] });
  // Lets the checksum finish first, so the failed read is a chunk's.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await appendFile(join(dir, "file.txt"), " world");
  // One credit, so the sender reads a chunk.
  const peer = await r.f.join(r.linkIds[0] as string, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 1), openInfo());
  assert.deepEqual(await r.results, [
    { name: "Anna", outcome: "failed", straight: false },
    { name: "Bo", outcome: "failed", straight: false },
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
    { name: "Anna", outcome: "timeout", straight: false },
    { name: "Bo", outcome: "timeout", straight: false },
  ]);
});

test("an abort fails every recipient that has not ended", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ names: ["Anna", "Bo", "Cy"], signal: abort.signal });
  abort.abort();
  assert.deepEqual(
    (await settledYet(r.results)) as SendResult[],
    ["Anna", "Bo", "Cy"].map((name) => ({ name, outcome: "failed", straight: false })),
  );
});

/** The `add` that onReady handed out: fails the test when there is none. */
function adder(r: Run): AddRecipient {
  assert.ok(r.add, "onReady handed out add");
  return r.add;
}

test("onReady is called once, after every link is out", async () => {
  const f = fakes();
  const abort = new AbortController();
  const seen: number[] = [];
  let links = 0;
  const results = send({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    names: ["Anna", "Bo"],
    log() {},
    onLink() {
      links++;
    },
    onReady() {
      seen.push(links);
      abort.abort();
    },
    signal: abort.signal,
    sender: f.seams,
  });
  assert.equal((await results).length, 2);
  assert.deepEqual(seen, [2], "once, with both links out");
});

test("an onReady that throws still stops the timers and closes the sender, and send rejects with its error", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fakes();
  const ended: string[] = [];
  await assert.rejects(
    send({
      paths: [join(dir, "file.txt")],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      names: ["Anna"],
      waitMs: WAIT_MS,
      log() {},
      onLink() {},
      onEnd(name) {
        ended.push(name);
      },
      onReady() {
        throw new Error("no raw mode");
      },
      sender: f.seams,
    }),
    /no raw mode/,
  );
  assert.equal(f.closes(), 1, "the sender is closed");
  t.mock.timers.tick(WAIT_MS * 2);
  assert.deepEqual(ended, [], "the wait timers are stopped");
});

test("an added recipient gets its link, its own wait from when it is added, and is waited for", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ends: string[] = [];
  const r = await run({
    names: ["Anna"],
    onEnd(name, outcome) {
      ends.push(`${name} ${outcome}`);
    },
  });
  t.mock.timers.tick(WAIT_MS / 2);
  // A space can't occur in the base64url IDs on the wire, so the check below can't match one by chance.
  assert.equal(adder(r)("Bo Ek"), "added");
  assert.deepEqual(r.named, ["Anna", "Bo Ek"]);
  assert.notEqual(r.links[0], r.links[1]);
  const [anna, bo] = hosted(r.f) as [string, string];
  assert.equal(anna, r.linkId);
  assert.ok(bo, "Bo's link is hosted");
  assert.ok(!JSON.stringify(r.f.sent).includes("Bo Ek"), "no name reaches the server");
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await settledYet(r.results), "pending", "Anna timed out, Bo Ek has not");
  assert.deepEqual(ends, ["Anna timeout"]);
  assert.deepEqual(hosted(r.f), [bo], "Anna's link is removed");
  t.mock.timers.tick(WAIT_MS / 2 - 1);
  assert.equal(await settledYet(r.results), "pending");
  t.mock.timers.tick(1);
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "timeout", straight: false },
    { name: "Bo Ek", outcome: "timeout", straight: false },
  ]);
  assert.deepEqual(ends, ["Anna timeout", "Bo Ek timeout"]);
});

test("an added recipient who declines ends alone and its link is removed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ names: ["Anna"], signal: abort.signal });
  assert.equal(adder(r)("Bo"), "added");
  const bo = hosted(r.f)[1] as string;
  const peer = await r.f.join(bo, ATTEMPT);
  const secret = new URL(r.links[1] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 0, "decline"), openInfo());
  while (hosted(r.f).includes(bo)) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(hosted(r.f), [r.linkId]);
  assert.equal(await settledYet(r.results), "pending", "Anna goes on");
  abort.abort();
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "failed", straight: false },
    { name: "Bo", outcome: "declined", straight: false },
  ]);
});

test("a recipient can be added after another has ended, and keeps the run going", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ names: ["Anna", "Cy"] });
  const peer = await r.f.join(r.linkId, ATTEMPT);
  const secret = new URL(r.links[0] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 0, "decline"), openInfo());
  while (hosted(r.f).includes(r.linkId)) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(adder(r)("Bo"), "added");
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await settledYet(r.results), "pending", "Cy timed out, Bo has not");
  t.mock.timers.tick(WAIT_MS / 2);
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "declined", straight: false },
    { name: "Cy", outcome: "timeout", straight: false },
    { name: "Bo", outcome: "timeout", straight: false },
  ]);
});

test("add answers ended once every recipient has ended, and adds nobody", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = await run({ names: ["Anna"] });
  const add = adder(r);
  t.mock.timers.tick(WAIT_MS);
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "timeout", straight: false },
  ]);
  const hosts = r.f.sent.filter((m) => m.t === "host").length;
  assert.equal(add("Bo"), "ended");
  assert.deepEqual(r.named, ["Anna"], "no link handed out");
  assert.equal(r.f.sent.filter((m) => m.t === "host").length, hosts, "nothing hosted");
});

test("add answers ended once the run is aborted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const r = await run({ names: ["Anna"], signal: abort.signal });
  abort.abort();
  assert.equal(adder(r)("Bo"), "ended");
  assert.deepEqual(await settledYet(r.results), [
    { name: "Anna", outcome: "failed", straight: false },
  ]);
  assert.deepEqual(r.named, ["Anna"]);
});

test("add answers full when the sender can add no more links, and tracks nobody", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const names = Array.from({ length: MAX_LINKS }, (_, i) => `R${i}`);
  const r = await run({ names, signal: abort.signal });
  assert.equal(adder(r)("Bo"), "full");
  assert.equal(r.links.length, MAX_LINKS, "no link handed out");
  abort.abort();
  const results = (await settledYet(r.results)) as SendResult[];
  assert.deepEqual(
    results,
    names.map((name) => ({ name, outcome: "failed", straight: false })),
  );
});

test("onReady is not called when the run is aborted before the links go out", async () => {
  const f = fakes();
  const abort = new AbortController();
  abort.abort();
  let ready = 0;
  await send({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    names: ["Anna"],
    log() {},
    onLink() {},
    onReady() {
      ready++;
    },
    signal: abort.signal,
    sender: f.seams,
  });
  assert.equal(ready, 0);
});

const CHOICE: Field = { kind: "choice", label: "Lunch", multi: false, options: ["Soup", "Salad"] };
const FILE: Field = { kind: "file", label: "Contract" };

/** Runs send() to a request whose page asks for `fields`, and opens its connection. */
async function submit(fields: Field[], options: Partial<SendOptions>, credit = 128) {
  const f = fakes();
  const abort = new AbortController();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const target = await joinRequest(request);
  const progress: [number, number][] = [];
  const hosting = Promise.withResolvers<void>();
  const results = send({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    names: [],
    target,
    log() {},
    onReady: () => hosting.resolve(),
    onProgress: (_name, sent, size) => progress.push([sent, size]),
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    signal: abort.signal,
    ...options,
  });
  await hosting.promise;
  f.open();
  const peer = await f.join(hosted(f)[0] ?? "", ATTEMPT);
  const channel = acceptingChannel(
    target.link.secret,
    ATTEMPT,
    credit,
    0,
    "accept",
    undefined,
    encodeFields(fields),
  );
  const sentAll = Promise.withResolvers<void>();
  const sendFrame = channel.send.bind(channel) as (data: Uint8Array) => void;
  let frames = 0;
  Object.assign(channel, {
    send(data: Uint8Array) {
      sendFrame(data);
      frames += 1;
      // INIT, META, the one CHUNK and END.
      if (frames === 4) {
        sentAll.resolve();
      }
    },
  });
  peer.onOpen?.(channel, openInfo("direct", 65536));
  return { abort, f, peer, progress, results, sentAll };
}

test("a wait that runs out on a taken link says that the file may have arrived only when all of it went out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [credit, outcome] of [
    [0, "taken"],
    [1, "interrupted"],
  ] as const) {
    const receiving = Promise.withResolvers<void>();
    const run = await submit(
      [FILE],
      {
        log(line) {
          if (line.startsWith("Connected")) {
            receiving.resolve();
          }
        },
      },
      credit,
    );
    await (credit ? run.sentAll : receiving).promise;
    await new Promise((resolve) => setImmediate(resolve));
    run.peer.onClose?.("channel-closed");
    // A later attempt that never connects doesn't make it certain that nothing arrived.
    const second = await run.f.join(hosted(run.f)[0] ?? "", `${"B".repeat(21)}A`);
    second.onClose?.("connection-failed");
    t.mock.timers.tick(WAIT_MS - 1000);
    run.f.receive({ t: "error", code: "already-hosted" });
    t.mock.timers.tick(1000);
    assert.deepEqual(await settledYet(run.results), [
      { name: "", outcome, straight: false, ...(credit && { earlier: true }) },
    ]);
  }
});

test("progress shows for a form of files only although a pick could be asked for, and never with a pick", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const askPick = async () => "Soup";
  for (const [fields, options, shown] of [
    [[FILE], { askPick }, true],
    [[FILE, CHOICE], { askPick }, false],
    [[CHOICE], { askPick, paths: [] }, false],
    [[FILE, CHOICE], { picks: ["Soup"] }, false],
  ] satisfies [Field[], Partial<SendOptions>, boolean][]) {
    const { abort, progress, results, sentAll } = await submit(fields, options);
    await sentAll.promise;
    // sendFile reports what has gone out at an interval.
    t.mock.timers.tick(1000);
    abort.abort();
    await results;
    assert.deepEqual(progress, shown ? [[5, 5]] : []);
  }
});

test("the wait stops while a pick is asked for and starts over once it is answered", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<string>();
  const { peer, results } = await submit([CHOICE], {
    paths: [],
    askPick: () => {
      asked.resolve();
      return answer.promise;
    },
  });
  await asked.promise;
  t.mock.timers.tick(WAIT_MS * 2);
  assert.equal(await settledYet(results), "pending");
  // The page goes away, which alone would start a window.
  peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS * 2);
  assert.equal(await settledYet(results), "pending");
  answer.resolve("Soup");
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(WAIT_MS - 1);
  assert.equal(await settledYet(results), "pending");
  t.mock.timers.tick(1);
  assert.deepEqual(await settledYet(results), [{ name: "", outcome: "timeout", straight: false }]);
});
