import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ServerMessage } from "@fidant/protocol";
import { BUNDLE_NAME, BUNDLE_TYPE, MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { encodeFields, type Field } from "@fidant/transfer/form";
import {
  decodeInit,
  decodeMeta,
  FORM_PADDED_BYTES,
  FRAME_OVERHEAD_BYTES,
  FrameReader,
  padJson,
  ReceiveVerifier,
  SenderKind,
} from "@fidant/transfer/frames";
import { deriveFileKey } from "@fidant/transfer/keys";
import { createRequest, joinRequest, parseRequestLink } from "@fidant/transfer/request";
import {
  acceptingChannel,
  type Fakes,
  fakes,
  hasTurn,
  openInfo,
  silentChannel,
} from "@fidant/transfer/sender-fakes";
import {
  CHECK_DIFFERS,
  FILE_LOST,
  hostedLinks,
  INTERRUPTED,
  type Recipient,
  type SenderState,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import type { SignalingClient } from "@fidant/transfer/signaling-client";
import { MAX_TEXT_BYTES, TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import { releaseRelay } from "./relay-release.ts";
import {
  allDelivered,
  CLOSE_WAIT_MS,
  createSender,
  FORM_CHANGED,
  formProblem,
  type Sender,
  type SenderOptions,
} from "./sender.ts";

/** `logs`: every status line the sender logged. */
type Harness = Fakes & { sender: Sender; logs: string[] };

let dir = "";
let harness: Harness | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-sender-"));
  await writeFile(join(dir, "file.txt"), "hello");
});

afterEach(async () => {
  harness?.sender.close();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function start(
  relay: boolean,
  setupTimeoutMs?: number,
  rehostAfterMs?: number,
  from?: string,
  asks?: boolean,
  closeWaitMs?: number,
  onRefused?: () => void,
): Promise<Harness> {
  const f = fakes();
  const logs: string[] = [];
  const sender = await createSender({
    ...f.seams,
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    relay,
    log: (line) => logs.push(line),
    ...(setupTimeoutMs !== undefined && { setupTimeoutMs }),
    ...(rehostAfterMs !== undefined && { rehostAfterMs }),
    ...(from !== undefined && { from }),
    ...(asks !== undefined && { asks }),
    ...(closeWaitMs !== undefined && { closeWaitMs }),
    ...(onRefused && { onRefused }),
  });
  harness = { ...f, sender, logs };
  return harness;
}

test("hosts with turn false and no turnLinks without a grant", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = h.sent.filter((m) => m.t === "host");
  assert.deepEqual(hosts, [
    { t: "host", links: [], turn: false },
    { t: "host", links: [linkId], turn: false },
  ]);
});

test("the first attempt's connection has no TURN server, even with the relay allowed", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  assert.equal(hasTurn(peer.iceServers), false);
  assert.equal(h.configs.length, 1);
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

test("with the relay allowed, a stall grants the link and the next join connects with TURN", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  assert.equal(first.closed, true, "the stalled connection is closed");
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: "a1", reason: "turn" },
  ]);

  const second = await h.join(linkId, "a2");
  assert.equal(hasTurn(second.iceServers), true);
  assert.equal(h.configs.length, 2);
  assert.equal(hasTurn(h.configs[1]?.iceServers), true, "TURN from the start");
});

test("with the relay refused, a stall reports nothing and the deadline reports the path failed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  // No ask, which the CLI can't answer: the attempt runs on, marked stalled, and the
  // path stays unreported, because the direct route can still open before the deadline.
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(first.closed, false);
  const stalled = h.sender.state().recipients[0];
  assert.equal(stalled?.status, "connecting");
  assert.equal(stalled?.stalled, true);
  assert.equal(stalled?.ask, undefined);

  t.mock.timers.tick(49);
  assert.deepEqual(h.sent.slice(before), [], "nothing before the deadline");
  t.mock.timers.tick(1);
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "refuse", link: linkId, attempt: "a1", reason: "drop" },
  ]);
  assert.equal(first.closed, true);
  const ended = h.sender.state().recipients[0];
  assert.equal(ended?.status, "waiting");
  assert.equal(ended?.noRelay, true);
  assert.equal(
    h.sent.some((m) => m.t === "host" && m.turnLinks !== undefined),
    false,
  );
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

const ATTEMPT = "AAAAAAAAAAAAAAAAAAAAAA";

test("with the relay refused, a direct route that opens after the stall reports its real path", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  h.receive({ t: "turn-up", link: linkId, attempt: ATTEMPT });
  const before = h.sent.length;
  first.onSetupStalled?.();
  // An open channel that never answers: the transfer stays in flight past the deadline.
  first.onOpen?.(silentChannel(), openInfo("direct"));
  t.mock.timers.tick(100);
  // Lets the path promise report.
  await new Promise((resolve) => setImmediate(resolve));
  const after = h.sent.slice(before);
  assert.deepEqual(
    after.filter((m) => m.t === "path"),
    [{ t: "path", link: linkId, path: "direct" }],
  );
  assert.equal(
    after.some((m) => m.t === "refuse"),
    false,
  );
});

const ATTEMPT_2 = "BBBBBBBBBBBBBBBBBBBBBA";

/**
 * Resolves once the recipient's status is `status`; a test fails instead of hanging. It waits
 * for a length of time, not a number of event-loop turns: the file read and WebCrypto run off
 * the main thread, and on a busy runner they can outlast any fixed count of turns (FID-599).
 */
async function statusOf(h: Harness, status: Recipient["status"]): Promise<void> {
  const deadline = performance.now() + 5000;
  while (h.sender.state().recipients[0]?.status !== status) {
    if (performance.now() > deadline) {
      assert.fail(`never ${status}`);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("statusOf waits for a status that comes later than any fixed count of event-loop turns", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const first = await h.join(linkId, ATTEMPT);
  // A slow runner, as in FID-599: the channel opens only after 500 ms of real time, long after
  // 1,000 idle event-loop turns (about 50 ms) have run out.
  setTimeout(() => first.onOpen?.(acceptingChannel(secret, ATTEMPT), openInfo("direct")), 500);
  await statusOf(h, "receiving");
});

test("a join again once the file is on its way asks for a new attempt, which gets a new connection", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const first = await h.join(linkId, ATTEMPT);
  first.onOpen?.(acceptingChannel(secret, ATTEMPT), openInfo("direct"));
  await statusOf(h, "receiving");

  // The recipient's page lost the connection and joins again with the same attempt.
  const before = h.sent.length;
  h.receive({ t: "joined", link: linkId, attempt: ATTEMPT, iceServers: [], turn: false });
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "turn" }],
  );
  assert.equal(first.closed, true, "the old connection is closed");
  assert.equal(first.rejoins, 0, "no ICE restart is tried");
  const waiting = h.sender.state().recipients[0];
  assert.equal(waiting?.status, "waiting");
  assert.equal(waiting?.error, INTERRUPTED);

  // Its page joins again as a new attempt: a new peer and connection, which continue from ACCEPT.
  const second = await h.join(linkId, ATTEMPT_2);
  assert.notEqual(second, first);
  assert.equal(second.attempt, ATTEMPT_2);
  assert.equal(h.peers.length, 2);
  assert.equal(h.configs.length, 2);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
  second.onOpen?.(acceptingChannel(secret, ATTEMPT_2), openInfo("direct"));
  await statusOf(h, "receiving");
});

test("a bad ACCEPT offset ends the attempt as a drop, not a new attempt", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const first = await h.join(linkId, ATTEMPT);
  const before = h.sent.length;
  // An offset that is not a chunk boundary of the file: sendFile rejects with the channel open.
  first.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 1), openInfo("direct"));
  await statusOf(h, "waiting");
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "drop" }],
  );
  assert.equal(first.closed, true);
});

test("a channel that closes mid-transfer asks for a new attempt", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const first = await h.join(linkId, ATTEMPT);
  const channel = acceptingChannel(secret, ATTEMPT);
  first.onOpen?.(channel, openInfo("direct"));
  await statusOf(h, "receiving");
  const before = h.sent.length;
  Object.assign(channel, { readyState: "closed" });
  channel.dispatchEvent(new Event("close"));
  await statusOf(h, "waiting");
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "turn" }],
  );
});

const FILE_LOST_LINE =
  "A file changed or went away, so it can't be sent any more. Links that haven't got it no longer work; run the CLI again.";

test("a file that changes after the links are out stops hosting them, with one line", async () => {
  const h = await start(false);
  h.open();
  const anna = h.sender.add("Anna");
  const bo = h.sender.add("Bo");
  assert.ok(anna && bo);
  // Lets the checksum finish first, so the failed read is a chunk's.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await appendFile(join(dir, "file.txt"), " world");
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(anna, ATTEMPT);
  // One credit, so the sender reads a chunk.
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 1), openInfo("direct"));
  const deadline = performance.now() + 5000;
  while (!h.sender.state().recipients.every((r) => r.locked)) {
    assert.ok(performance.now() < deadline, "never locked");
    await new Promise((resolve) => setImmediate(resolve));
  }
  for (const r of h.sender.state().recipients) {
    assert.equal(r.status, "failed");
    assert.equal(r.error, FILE_LOST);
  }
  const host = h.sent.findLast((m) => m.t === "host");
  assert.deepEqual(host?.t === "host" && host.links, []);
  assert.deepEqual(
    h.logs.filter((line) => line === FILE_LOST_LINE),
    [FILE_LOST_LINE],
  );
  assert.equal(h.sender.add("Cy"), undefined, "nobody can be added");
});

test("close aborts the checksum without calling the file lost", async () => {
  const h = await start(false);
  h.open();
  assert.ok(h.sender.add("Anna"));
  await h.sender.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!h.logs.includes(FILE_LOST_LINE));
  assert.ok(!h.sender.state().fileLost);
});

test("a join again while connecting changes nothing and tries no ICE restart", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  const before = h.sent.length;
  h.receive({ t: "joined", link: linkId, attempt: ATTEMPT, iceServers: [], turn: false });
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(first.closed, false);
  assert.equal(first.rejoins, 0);
  assert.equal(h.peers.length, 1);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
});

test("the CLI's own connection failing after the channel opened asks for a new attempt", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  first.onOpen?.(silentChannel(), openInfo("direct"));
  assert.equal(h.sender.state().recipients[0]?.status, "offered");
  const before = h.sent.length;
  first.onClose?.("connection-failed");
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "turn" }],
  );
  assert.equal(first.closed, true);
  assert.equal(first.rejoins, 0);
  assert.equal(h.sender.state().recipients[0]?.status, "waiting");
  const second = await h.join(linkId, ATTEMPT_2);
  assert.equal(second.attempt, ATTEMPT_2);
});

test("the CLI's own connection failing before the channel opened ends the attempt as a drop", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  const before = h.sent.length;
  first.onClose?.("connection-failed");
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "drop" }],
  );
});

test("a stall without a relay up sends nothing and only marks the recipient", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.stalled, true);
});

const NAMES_RELAY =
  " No direct route was found. To allow our relay, run this again with --relay and send them the new link. The transfer can then go through our server, still encrypted.";

test("a link that finds no direct route names --relay, whether the deadline or the connection ends it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  await stall(h, linkId, "a1");
  t.mock.timers.tick(50);
  assert.deepEqual(h.logs, [`Anna: the connection did not open in time.${NAMES_RELAY}`]);
  const { peer } = await stall(h, linkId, "a2");
  peer.onClose?.("connection-failed");
  assert.equal(h.logs[1], `Anna: the connection closed (connection-failed).${NAMES_RELAY}`);
});

test("a submission that finds no direct route names --relay, and a new request link if it needs one", async () => {
  const h = await start(false);
  h.open();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const target = await joinRequest(request);
  const linkId = h.sender.add("", target);
  assert.ok(linkId);
  const { peer } = await stall(h, linkId, "a1");
  peer.onClose?.("connection-failed");
  assert.deepEqual(h.logs, [
    "The recipient: the connection closed (connection-failed). No direct route was found. To allow our relay, run this again with --relay. What you send can then go through our server, still encrypted. If the requester's side has stopped waiting, ask them for a new request link first.",
  ]);
});

test("--relay isn't named when a stalled link connected after all, or ended for another reason", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const { peer } = await stall(h, linkId, "a1");
  peer.onOpen?.(silentChannel(), openInfo("direct"));
  peer.onClose?.("connection-failed");
  const { peer: other } = await stall(h, linkId, "a2");
  other.onClose?.("bad-signal");
  assert.deepEqual(h.logs, [
    "Anna: the connection closed (connection-failed).",
    "Anna: the connection closed (bad-signal).",
  ]);
});

const NOT_IN_TIME = "Anna: the connection did not open in time.";
for (const [why, relay, relayUp, stalls, asks, logs] of [
  ["no relay is up", false, false, true, false, [NOT_IN_TIME]],
  ["--relay was given", true, true, true, false, []],
  ["the recipient never answered", false, true, false, false, [NOT_IN_TIME]],
  ["the menu can ask", false, true, true, true, []],
] as const) {
  test(`--relay isn't named when ${why}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const h = await start(relay, 50, undefined, undefined, asks);
    h.open();
    const linkId = h.sender.add("Anna");
    assert.ok(linkId);
    const peer = await h.join(linkId, "a1");
    if (relayUp) {
      h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
    }
    if (stalls) {
      peer.onSetupStalled?.();
    }
    t.mock.timers.tick(50);
    assert.deepEqual(h.logs, logs);
  });
}

test("a stall of a replaced connection is ignored", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, "a2");
  h.receive({ t: "turn-up", link: linkId, attempt: "a2" });
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
});

test("a bad-message after a host with turnLinks drops the grants", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  first.onSetupStalled?.();
  // The first refusal is put down to `owner`, which an older server doesn't know either (0215).
  for (let refusals = 0; refusals < 2; refusals++) {
    h.receive({ t: "error", code: "bad-message" } as ServerMessage);
    h.open();
  }
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
});

test("removing an active recipient closes its connection once and drops its link", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  h.sender.remove(linkId);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });
  assert.equal(h.sender.state().recipients.length, 0);
});

test("an outdated recipient's joiner is refused with drop at its join deadline while its link stays hosted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  const before = h.sent.length;
  peer.onClose?.("peer-outdated");
  assert.deepEqual(h.sent.slice(before), [], "no refusal before the deadline");
  t.mock.timers.tick(50);
  assert.deepEqual(h.sent.slice(before), [
    { t: "refuse", link: linkId, attempt: "a1", reason: "drop" },
  ]);
});

test("allDelivered needs a recipient, and every one delivered", () => {
  const as = (...statuses: Recipient["status"][]): SenderState => ({
    recipients: statuses.map((status) => ({ status }) as Recipient),
  });
  assert.equal(allDelivered(as()), false);
  assert.equal(allDelivered(as("delivered", "failed")), false);
  assert.equal(allDelivered(as("delivered", "receiving")), false);
  assert.equal(allDelivered(as("delivered", "delivered")), true);
});

test("connects to the signaling address with the relays it was given, and builds links on the origin", async () => {
  let given: unknown;
  const relayUrls = ["turn:sto.relay.fidant.test:3478?transport=udp"];
  const client = {
    send: () => true,
    subscribe: () => () => {},
    onOpen: () => () => {},
    onClose: () => () => {},
    async close() {},
  } as unknown as SignalingClient;
  const sender = await createSender({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://sto.signal.fidant.test/signal",
    relayUrls,
    log() {},
    connect(options) {
      given = options;
      return client;
    },
  });
  try {
    sender.add("Anna");
    assert.deepEqual(given, { url: "wss://sto.signal.fidant.test/signal", relayUrls });
    assert.match(sender.state().recipients[0]?.url ?? "", /^https:\/\/fidant\.test\/r\//);
  } finally {
    sender.close();
  }
});

test("META carries the bundle's name and type, and the sender's name", async () => {
  const h = await start(false, undefined, undefined, "Anna");
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const frames: Uint8Array[] = [];
  let gotTwo: () => void = () => {};
  const two = new Promise<void>((resolve) => {
    gotTwo = resolve;
  });
  // Takes INIT and META and never answers, so nothing else is sent.
  const channel = Object.assign(new EventTarget(), {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send(data: Uint8Array) {
      frames.push(data.slice());
      if (frames.length === 2) {
        gotTwo();
      }
    },
    close() {},
  });
  peer.onOpen?.(channel as unknown as RTCDataChannel, openInfo("direct"));
  await two;
  const [init, meta] = frames as [Uint8Array, Uint8Array];
  const key = await deriveFileKey(secret, decodeInit(init), ATTEMPT);
  const frame = await new FrameReader(key, "s").decrypt(meta);
  assert.equal(frame.kind, SenderKind.META);
  const decoded = decodeMeta(frame.body);
  assert.equal(decoded.name, BUNDLE_NAME);
  assert.equal(decoded.type, BUNDLE_TYPE);
  assert.equal(decoded.from, "Anna");
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("already-hosted hosts again after the delay, while the server keeps answering it", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = () => h.sent.filter((m) => m.t === "host").length;
  const before = hosts();
  h.receive({ t: "error", code: "already-hosted" });
  assert.equal(hosts(), before, "nothing is sent at once");
  await wait(60);
  assert.equal(hosts(), before + 1);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
  h.receive({ t: "error", code: "already-hosted" });
  await wait(60);
  assert.equal(hosts(), before + 2);
  // Taken: no answer, so no further host.
  await wait(60);
  assert.equal(hosts(), before + 2);
});

const LINK_BUSY =
  "The server holds at least one of your links for another connection: the one this CLI lost, or someone else who has the link. If it doesn't pass within about a minute, stop the CLI and send again with a new link.";
const REQUEST_BUSY =
  "The server holds this request for another connection: the one this CLI lost, or another sender. If it's the one this CLI lost, that should pass by itself within about a minute: keep the CLI running.";
const REQUEST_TAKEN =
  "The server holds this request for another connection, most likely another sender. Waiting in case it lets it go…";

test("already-hosted is said once per lost connection, and in the same words for as long as it lasts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const h = await start(false);
  h.open();
  h.sender.add("Anna");
  h.drop();
  h.open();
  h.logs.length = 0;
  for (let s = 0; s <= 120; s += 5) {
    h.receive({ t: "error", code: "already-hosted" });
    t.mock.timers.tick(5000);
  }
  assert.deepEqual(h.logs, [LINK_BUSY]);
});

test("a refused request counts as another sender's unless a socket that held it was just lost", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let taken = 0;
  const h = await start(
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => taken++,
  );
  h.open();
  h.sender.add("Anna");
  const refuse = (times: number) => {
    for (let i = 0; i < times; i++) {
      h.receive({ t: "error", code: "already-hosted" });
      t.mock.timers.tick(5000);
    }
  };
  const reconnect = () => {
    h.drop();
    h.open();
    h.logs.length = 0;
  };
  reconnect();
  refuse(9);
  assert.deepEqual(h.logs, [REQUEST_BUSY]);
  // The host at 45 s was taken, and 3 s later its socket is lost too.
  t.mock.timers.tick(3000);
  reconnect();
  refuse(13);
  assert.deepEqual(h.logs, [REQUEST_BUSY]);
  assert.equal(taken, 0);
  // This socket was refused each time, so losing it explains nothing.
  h.receive({ t: "error", code: "already-hosted" });
  reconnect();
  t.mock.timers.tick(6000);
  refuse(2);
  assert.deepEqual(h.logs, [REQUEST_TAKEN]);
  assert.equal(taken, 2);
});

test("close clears a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  const before = h.sent.length;
  h.sender.close();
  await wait(60);
  assert.equal(h.sent.length, before);
});

test("close waits at most CLOSE_WAIT_MS for a socket that never closes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false);
  h.open();
  h.holdClose();
  let settled = false;
  const closing = h.sender.close().then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(CLOSE_WAIT_MS - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "still waiting for the socket");
  t.mock.timers.tick(1);
  await closing;
  assert.equal(h.closes(), 1);
});

test("close settles as soon as the socket closed, leaves no timer, and a second call waits on the same close", async () => {
  const h = await start(false, undefined, undefined, undefined, undefined, 60_000);
  h.open();
  const release = h.holdClose();
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
  const before = timers();
  let settled = false;
  const closing = h.sender.close().then(() => {
    settled = true;
  });
  assert.equal(h.sender.close(), h.sender.close(), "the same promise");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "waits for the socket");
  release();
  await closing;
  assert.equal(timers(), before, "the cap's timer is cleared");
  assert.equal(h.closes(), 1, "the socket is closed once");
});

test("close waits for a relay to answer the release of its address", async () => {
  const h = await start(false, undefined, undefined, undefined, undefined, 60_000);
  h.open();
  const relay = createSocket("udp4");
  relay.bind(0, "127.0.0.1");
  await once(relay, "listening");
  relay.unref();
  const asked = once(relay, "message");
  releaseRelay(0, ["127.0.0.1"], [{ urls: `turn:127.0.0.1:${relay.address().port}` }]);
  let settled = false;
  const closing = h.sender.close().then(() => {
    settled = true;
  });
  const [request, from] = await asked;
  assert.equal(settled, false, "waits for the relay");
  relay.send(request, from.port, from.address);
  await closing;
  relay.close();
});

test("a new socket's host replaces a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  h.open();
  const before = h.sent.length;
  await wait(60);
  assert.equal(h.sent.length, before);
});

test("a dropped socket sends a connecting recipient back to waiting and closes its peer", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, ATTEMPT);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
  const before = h.sent.length;
  h.drop();
  assert.equal(h.sender.state().recipients[0]?.status, "waiting");
  assert.equal(peer.closed, true);
  assert.equal(h.sent.length, before, "nothing reaches a closed socket");
});

test("a dropped socket leaves a recipient whose channel opened as it is", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, ATTEMPT);
  peer.onOpen?.(silentChannel(), openInfo("direct"));
  await statusOf(h, "offered");
  h.drop();
  assert.equal(h.sender.state().recipients[0]?.status, "offered");
  assert.equal(peer.closed, false, "the data channel needs no server");
});

test("a new socket after a drop hosts the links again", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  h.drop();
  const before = h.sent.length;
  h.open();
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [linkId], turn: false }]);
});

test("the lost and reconnected lines are logged once per outage", async () => {
  const h = await start(false);
  h.open();
  h.sender.add("Anna");
  const lost = "Lost the server. Reconnecting…";
  const back = "Reconnected to the server.";
  // Each failed reconnect attempt closes again.
  h.drop();
  h.drop(1001);
  h.drop();
  assert.deepEqual(h.logs, [lost]);
  h.open();
  assert.deepEqual(h.logs, [lost, back]);
  h.drop();
  h.open();
  assert.deepEqual(h.logs, [lost, back, lost, back]);
});

test("a first connection that hangs is logged after 10 s, and so is the one that opens", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false);
  t.mock.timers.tick(9999);
  assert.deepEqual(h.logs, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.logs, ["Lost the server. Reconnecting…"]);
  h.open();
  assert.deepEqual(h.logs, ["Lost the server. Reconnecting…", "Reconnected to the server."]);
});

test("a sender closed before its first connection opened logs nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false);
  void h.sender.close();
  t.mock.timers.tick(10_000);
  assert.deepEqual(h.logs, []);
});

// Decision 0033: resume tokens. Made-up values; the fakes parse nothing.
const TOKEN = "TTTTTTTTTTTTTTTTTTTTTA";
const TOKEN_2 = "TTTTTTTTTTTTTTTTTTTTTB";

/** Adds `name`, joins `attempt`, opens its channel unless `open` is false, and arms it with `token`. */
async function armed(h: Harness, name: string, attempt: string, token: string, open = true) {
  const linkId = h.sender.add(name);
  assert.ok(linkId);
  const peer = await h.join(linkId, attempt);
  if (open) {
    peer.onOpen?.(silentChannel(), openInfo("direct"));
    await statusOf(h, "offered");
  }
  h.receive({ t: "resume", link: linkId, attempt, token });
  return { linkId, peer };
}

/** What the sender sent from `before` on, without the `path` reports of its opened channels. */
const since = (h: Harness, before: number) => h.sent.slice(before).filter((m) => m.t !== "path");

test("a new socket takes an armed attempt back with its token before it hosts", async () => {
  const h = await start(false);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN);
  h.drop();
  const before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before), [
    { t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN },
  ]);
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  assert.deepEqual(since(h, before + 1), [{ t: "host", links: [linkId], turn: false }]);
  assert.equal(h.sender.state().recipients[0]?.status, "offered");
  assert.equal(peer.closed, false);
  // Never logged or printed.
  assert.equal(
    h.logs.some((line) => line.includes(TOKEN) || line.includes(TOKEN_2)),
    false,
  );
});

test("a token for another attempt is ignored, and a later one replaces the last", async () => {
  const h = await start(false);
  h.open();
  const { linkId } = await armed(h, "Anna", ATTEMPT, TOKEN);
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT_2, token: TOKEN_2 });
  h.drop();
  let before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before)[0], {
    t: "resume",
    link: linkId,
    attempt: ATTEMPT,
    token: TOKEN,
  });
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  h.drop();
  before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before), [
    { t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 },
  ]);
});

test("a dropped socket keeps an armed connecting recipient and its peer", async () => {
  const h = await start(false);
  h.open();
  const { peer } = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
  h.drop();
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
  assert.equal(h.sender.state().recipients[0]?.attempt, ATTEMPT);
  assert.equal(peer.closed, false);
});

test("two armed links each send one resume, and only the last answer hosts", async () => {
  const h = await start(false);
  h.open();
  const anna = await armed(h, "Anna", ATTEMPT, TOKEN);
  const bo = h.sender.add("Bo");
  assert.ok(bo);
  const boPeer = await h.join(bo, ATTEMPT_2);
  boPeer.onOpen?.(silentChannel(), openInfo("direct"));
  h.receive({ t: "resume", link: bo, attempt: ATTEMPT_2, token: TOKEN_2 });
  h.drop();
  const before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before), [
    { t: "resume", link: anna.linkId, attempt: ATTEMPT, token: TOKEN },
    { t: "resume", link: bo, attempt: ATTEMPT_2, token: TOKEN_2 },
  ]);
  h.receive({ t: "resume", link: bo, attempt: ATTEMPT_2, token: "TTTTTTTTTTTTTTTTTTTTTC" });
  assert.equal(since(h, before).length, 2, "one answer is still missing");
  h.receive({ t: "resume", link: anna.linkId, attempt: ATTEMPT, token: "TTTTTTTTTTTTTTTTTTTTTD" });
  assert.deepEqual(since(h, before).slice(2), [
    { t: "host", links: [anna.linkId, bo], turn: false },
  ]);
});

test("a refused resume ends the attempt, hosts the link and sends no token again", async () => {
  const h = await start(false);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  h.drop();
  h.open();
  const before = h.sent.length;
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT });
  assert.equal(h.sender.state().recipients[0]?.status, "waiting");
  assert.equal(peer.closed, true);
  assert.deepEqual(since(h, before), [{ t: "host", links: [linkId], turn: false }]);
  h.drop();
  const after = h.sent.length;
  h.open();
  assert.deepEqual(since(h, after), [{ t: "host", links: [linkId], turn: false }]);
});

test("a socket that closes before the answer refuses the resume, then loses the server", async () => {
  const h = await start(false);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  h.drop();
  h.open();
  h.drop();
  assert.equal(h.sender.state().recipients[0]?.status, "waiting");
  assert.equal(peer.closed, true);
  // The token is spent, and nothing waits for an answer: the next socket hosts at once.
  const before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before), [{ t: "host", links: [linkId], turn: false }]);
});

test("while answers are pending, nothing hosts: a change, a disconnect or already-hosted", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN);
  h.drop();
  h.open();
  const before = h.sent.length;
  const bo = h.sender.add("Bo");
  assert.ok(bo);
  peer.onDisconnected?.();
  h.receive({ t: "error", code: "already-hosted" });
  await wait(60);
  assert.deepEqual(h.sent.slice(before), []);
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [linkId, bo], turn: false }]);
  await wait(60);
  assert.equal(h.sent.length, before + 1, "the host replaced the pending re-host");
});

test("a turn refusal while answers are pending goes right after the host that grants it", async () => {
  const h = await start(true);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  h.drop();
  h.open();
  h.receive({ t: "turn-up", link: linkId, attempt: ATTEMPT });
  const before = h.sent.length;
  peer.onSetupStalled?.();
  assert.deepEqual(since(h, before), [], "held until the answer");
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  assert.deepEqual(since(h, before), [
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: ATTEMPT, reason: "turn" },
  ]);
});

test("a held turn refusal goes nowhere once its link is gone or the socket closed", async () => {
  const h = await start(true);
  h.open();
  const anna = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  h.drop();
  h.open();
  h.receive({ t: "turn-up", link: anna.linkId, attempt: ATTEMPT });
  anna.peer.onSetupStalled?.();
  h.sender.remove(anna.linkId);
  const before = h.sent.length;
  h.receive({ t: "resume", link: anna.linkId, attempt: ATTEMPT, token: TOKEN_2 });
  assert.deepEqual(since(h, before), [{ t: "host", links: [], turn: false }]);

  const bo = await armed(h, "Bo", ATTEMPT_2, TOKEN, false);
  h.drop();
  h.open();
  h.receive({ t: "turn-up", link: bo.linkId, attempt: ATTEMPT_2 });
  bo.peer.onSetupStalled?.();
  h.drop();
  const after = h.sent.length;
  h.open();
  assert.equal(
    h.sent.slice(after).some((m) => m.t === "refuse"),
    false,
  );
});

test("a new connection on the link drops the last attempt's token, and close drops them all", async () => {
  const h = await start(false);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN, false);
  // Its connection fails before the channel opens, and so does the next attempt's. The first
  // attempt's ID is no longer the one that just ended, so a join with it starts a connection.
  peer.onClose?.("connection-failed", undefined, undefined);
  const second = await h.join(linkId, ATTEMPT_2);
  second.onClose?.("connection-failed", undefined, undefined);
  await h.join(linkId, ATTEMPT);
  assert.equal(h.sender.state().recipients[0]?.attempt, ATTEMPT);
  h.drop();
  let before = h.sent.length;
  h.open();
  assert.deepEqual(since(h, before), [{ t: "host", links: [linkId], turn: false }]);

  // The drop sent that attempt back to waiting; the next one is armed when close drops its token.
  const third = "CCCCCCCCCCCCCCCCCCCCCA";
  await h.join(linkId, third);
  h.receive({ t: "resume", link: linkId, attempt: third, token: TOKEN_2 });
  h.sender.close();
  before = h.sent.length;
  h.open();
  assert.equal(
    h.sent.slice(before).some((m) => m.t === "resume"),
    false,
  );
});

test("close while a resume waits for its answer: nothing the server sends after close is answered", async () => {
  const h = await start(false);
  h.open();
  const { linkId } = await armed(h, "Anna", ATTEMPT, TOKEN);
  h.drop();
  h.open();
  assert.equal(h.sent.at(-1)?.t, "resume");
  await h.sender.close();
  assert.equal(h.closes(), 1);
  const before = h.sent.length;
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  // Without the guard, the sender would refuse this join as busy.
  h.receive({ t: "joined", link: linkId, attempt: ATTEMPT_2, iceServers: [], turn: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.sent.slice(before), []);
});

test("after a takeover, a join again on the same attempt refuses it with turn and the next is a new peer", async () => {
  const h = await start(false);
  h.open();
  const { linkId, peer } = await armed(h, "Anna", ATTEMPT, TOKEN);
  h.drop();
  h.open();
  h.receive({ t: "resume", link: linkId, attempt: ATTEMPT, token: TOKEN_2 });
  const before = h.sent.length;
  h.receive({ t: "joined", link: linkId, attempt: ATTEMPT, iceServers: [], turn: false });
  assert.deepEqual(since(h, before), [
    { t: "refuse", link: linkId, attempt: ATTEMPT, reason: "turn" },
  ]);
  assert.equal(peer.closed, true);
  assert.equal(peer.rejoins, 0, "no ICE restart is tried");
  const next = await h.join(linkId, ATTEMPT_2);
  assert.notEqual(next, peer);
  assert.equal(next.attempt, ATTEMPT_2);
});

test("only the link's current connection hosts again when it disconnects", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  first.onClose?.("connection-failed", undefined, undefined);
  const second = await h.join(linkId, ATTEMPT_2);
  const before = h.sent.length;
  first.onDisconnected?.();
  assert.deepEqual(h.sent.slice(before), []);
  second.onDisconnected?.();
  assert.deepEqual(h.sent.slice(before), [{ t: "host", links: [linkId], turn: false }]);
});

/** A sender of a secret text instead of the file. */
async function startText(text: string, from?: string): Promise<Harness> {
  const f = fakes();
  const sender = await createSender({
    ...f.seams,
    texts: [text],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    log() {},
    ...(from !== undefined && { from }),
  });
  harness = { ...f, sender, logs: [] };
  return harness;
}

/** A channel that records every frame it is sent and never answers. */
function recordingChannel(): { channel: RTCDataChannel; frames: Uint8Array[]; two: Promise<void> } {
  const frames: Uint8Array[] = [];
  let gotTwo: () => void = () => {};
  const two = new Promise<void>((resolve) => {
    gotTwo = resolve;
  });
  const channel = Object.assign(new EventTarget(), {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send(data: Uint8Array) {
      frames.push(data.slice());
      if (frames.length === 2) {
        gotTwo();
      }
    },
    close() {},
  }) as unknown as RTCDataChannel;
  return { channel, frames, two };
}

/** Opens a channel to Anna's link with this max message size; returns the link and its frames. */
async function openText(h: Harness, maxMessageSize: number) {
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const recorded = recordingChannel();
  const before = h.sent.length;
  peer.onOpen?.(recorded.channel, openInfo("direct", maxMessageSize));
  return { linkId, secret, peer, before, ...recorded };
}

test("a secret text goes as the page's: a bundle of secret.txt, its type and UTF-8 size, in a chunk that holds any text", async () => {
  const text = "line one\r\nrad två 🔑\n";
  const h = await startText(text, "Anna");
  assert.deepEqual(h.sender.file, { name: TEXT_NAME, size: new TextEncoder().encode(text).length });
  const { secret, frames, two } = await openText(h, 65536);
  await two;
  const [init, meta] = frames as [Uint8Array, Uint8Array];
  const key = await deriveFileKey(secret, decodeInit(init), ATTEMPT);
  const frame = await new FrameReader(key, "s").decrypt(meta);
  assert.equal(frame.kind, SenderKind.META);
  const decoded = decodeMeta(frame.body);
  assert.equal(decoded.name, BUNDLE_NAME);
  assert.equal(decoded.type, BUNDLE_TYPE);
  const size = new TextEncoder().encode(text).length;
  const manifest = JSON.stringify([[TEXT_NAME, TEXT_TYPE, size]]);
  assert.equal(decoded.size, 4 + new TextEncoder().encode(manifest).length + size);
  assert.equal(decoded.from, "Anna");
  assert.ok(decoded.chunkSize >= MAX_TEXT_BYTES, "the whole text goes in one chunk");
});

test("a connection too small for a text in one chunk sends nothing and refuses the attempt", async () => {
  const h = await startText("hunter2");
  const { linkId, peer, before, frames } = await openText(h, 16384);
  // Lets anything sendFile would have sent go out.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(frames, [], "not even INIT");
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [{ t: "refuse", link: linkId, attempt: ATTEMPT, reason: "drop" }],
  );
  assert.equal(peer.closed, true);
  const recipient = h.sender.state().recipients[0];
  assert.equal(recipient?.status, "failed");
  assert.equal(recipient?.error, TOO_SMALL_FOR_TEXT);
  assert.deepEqual(hostedLinks(h.sender.state()), [linkId], "the link stays hosted");
});

test("a text too big for the connection reports the path before it refuses, so a close after it keeps the path", async () => {
  const h = await startText("hunter2");
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, ATTEMPT);
  let resolvePath: (path: string) => void = () => {};
  const info = {
    maxMessageSize: 16384,
    path: new Promise<string>((resolve) => {
      resolvePath = resolve;
    }),
  } as unknown as ReturnType<typeof openInfo>;
  const before = h.sent.length;
  peer.onOpen?.(recordingChannel().channel, info);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [],
    "nothing is refused while the path is unread",
  );
  resolvePath("direct");
  await new Promise((resolve) => setImmediate(resolve));
  const types = h.sent.slice(before).map((m) => m.t);
  assert.ok(types.includes("path"));
  assert.ok(types.indexOf("path") < types.indexOf("refuse"), "path goes before refuse");
});

test("a late path read of an ended attempt does not refuse the recipient's new attempt", async () => {
  const h = await startText("hunter2");
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  let resolvePath: (path: string) => void = () => {};
  const info = {
    maxMessageSize: 16384,
    path: new Promise<string>((resolve) => {
      resolvePath = resolve;
    }),
  } as unknown as ReturnType<typeof openInfo>;
  first.onOpen?.(recordingChannel().channel, info);
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, ATTEMPT_2);
  const before = h.sent.length;
  resolvePath("direct");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    h.sent.slice(before).filter((m) => m.t === "refuse"),
    [],
  );
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
  assert.equal(h.sender.state().recipients[0]?.error, undefined);
});

test("a text is judged by the longest one: it goes at exactly MAX_TEXT_BYTES of room, not one byte less", async () => {
  const fits = await startText("x");
  const sent = await openText(fits, MAX_TEXT_BYTES + FRAME_OVERHEAD_BYTES);
  await sent.two;
  assert.equal(sent.frames.length, 2, "INIT and META went");
  assert.equal(fits.sender.state().recipients[0]?.status, "offered");
  fits.sender.close();

  const short = await startText("x");
  const refused = await openText(short, MAX_TEXT_BYTES + FRAME_OVERHEAD_BYTES - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(refused.frames, []);
  assert.equal(short.sender.state().recipients[0]?.error, TOO_SMALL_FOR_TEXT);
});

test("a file still goes on a connection too small for a text", async () => {
  const h = await start(false);
  const { frames, two } = await openText(h, 16384);
  await two;
  assert.equal(frames.length, 2);
  assert.notEqual(h.sender.state().recipients[0]?.status, "failed");
});

/** A sender as the menu runs it, with the relay refused: it asks, and `allow` answers. */
const asking = (setupTimeoutMs?: number) =>
  start(false, setupTimeoutMs, undefined, undefined, true);

/** Joins a link, says a relay is up and stalls the attempt, as the server and the peer would. */
async function stall(h: Harness, linkId: string, attempt: string) {
  const peer = await h.join(linkId, attempt);
  h.receive({ t: "turn-up", link: linkId, attempt });
  const before = h.sent.length;
  peer.onSetupStalled?.();
  return { peer, after: () => h.sent.slice(before) };
}

test("asked, a stall with a relay up reports the path failed, closes and refuses nothing, even at the setup timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await asking(50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const { peer, after } = await stall(h, linkId, "a1");

  assert.deepEqual(after(), [{ t: "path", link: linkId, path: "failed" }]);
  assert.equal(peer.closed, true);
  const asked = h.sender.state().recipients[0];
  assert.equal(asked?.status, "waiting");
  assert.equal(asked?.ask, "a1");
  t.mock.timers.tick(100);
  assert.deepEqual(after(), [{ t: "path", link: linkId, path: "failed" }], "no timeout refusal");
  assert.equal(h.sender.state().recipients[0]?.ask, "a1");
});

test("allow grants the asking link, refuses the attempt with turn, and the next join has TURN", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const { after } = await stall(h, linkId, "a1");
  h.sender.allow(linkId);

  assert.deepEqual(after(), [
    { t: "path", link: linkId, path: "failed" },
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: "a1", reason: "turn" },
  ]);
  assert.equal(h.sender.state().recipients[0]?.ask, undefined);
  const second = await h.join(linkId, "a2");
  assert.equal(hasTurn(second.iceServers), true);
  assert.equal(hasTurn(h.configs.at(-1)?.iceServers), true, "TURN from the start");
});

test("allow grants only its own link", async () => {
  const h = await asking();
  h.open();
  const anna = h.sender.add("Anna");
  const bo = h.sender.add("Bo");
  assert.ok(anna && bo);
  await stall(h, anna, "a1");
  await stall(h, bo, "b1");
  const before = h.sent.length;
  h.sender.allow(bo);
  assert.deepEqual(h.sent.slice(before), [
    { t: "host", links: [anna, bo], turn: false, turnLinks: [bo] },
    { t: "refuse", link: bo, attempt: "b1", reason: "turn" },
  ]);
  assert.equal(h.sender.state().recipients[0]?.ask, "a1", "Anna still asks");
});

test("allow on a link that doesn't ask sends nothing", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  await h.join(linkId, "a1");
  const before = h.sent.length;
  h.sender.allow(linkId);
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.relay, undefined);
});

test("a recipient that leaves takes the ask away, and allow then sends nothing", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  await stall(h, linkId, "a1");
  h.receive({ t: "left", link: linkId });
  assert.equal(h.sender.state().recipients[0]?.ask, undefined);
  const before = h.sent.length;
  h.sender.allow(linkId);
  assert.deepEqual(h.sent.slice(before), []);
});

test("a bad-message after a grant the sender allowed drops it", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  await stall(h, linkId, "a1");
  h.sender.allow(linkId);
  for (let refusals = 0; refusals < 2; refusals++) {
    h.receive({ t: "error", code: "bad-message" } as ServerMessage);
    h.open();
  }
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
});

test("asked, a stall without a relay up sends nothing and only marks the recipient", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  const stalled = h.sender.state().recipients[0];
  assert.equal(stalled?.status, "connecting");
  assert.equal(stalled?.stalled, true);
  assert.equal(stalled?.ask, undefined);
});

test("a late close of the stalled connection keeps the ask", async () => {
  const h = await asking();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const { peer, after } = await stall(h, linkId, "a1");
  peer.onClose?.("connection-failed");
  assert.deepEqual(after(), [{ t: "path", link: linkId, path: "failed" }]);
  const recipient = h.sender.state().recipients[0];
  assert.equal(recipient?.status, "waiting");
  assert.equal(recipient?.ask, "a1");
});

/** A sender with the safety number on, whose numbers land in `numbers`. */
async function startChecked(): Promise<Harness & { numbers: [string, string][] }> {
  const f = fakes();
  const logs: string[] = [];
  const numbers: [string, string][] = [];
  const sender = await createSender({
    ...f.seams,
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    check: true,
    onCheckNumber: (linkId, number) => numbers.push([linkId, number]),
    log: (line) => logs.push(line),
  });
  harness = { ...f, sender, logs };
  return { ...harness, numbers };
}

/** Counts the frames the sender sends on `channel`. */
function counted(channel: RTCDataChannel): { channel: RTCDataChannel; sent: () => number } {
  let sent = 0;
  const send = channel.send.bind(channel);
  channel.send = (data: never) => {
    sent++;
    send(data);
  };
  return { channel, sent: () => sent };
}

test("with check, the number goes to onCheckNumber, never to log, and nothing is offered before both confirm", async () => {
  const h = await startChecked();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const recipient = h.sender.state().recipients[0];
  assert.equal(recipient?.check, true, "every link of the run has the safety number on");
  const peer = await h.join(linkId, ATTEMPT);
  assert.equal(peer.check, true);
  // The recipient confirms at once; the sender hasn't yet.
  const { channel, sent } = counted(
    acceptingChannel(recipient?.secret ?? "", ATTEMPT, 0, 0, "accept", true),
  );
  peer.onOpen?.(channel, openInfo("direct", 65536, "482 913"));
  await statusOf(h, "checking");
  const deadline = performance.now() + 5000;
  while (h.numbers.length === 0 && performance.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(h.numbers, [[linkId, "482 913"]]);
  await wait(50);
  assert.equal(h.sender.state().recipients[0]?.status, "checking");
  assert.equal(sent(), 1, "only INIT before the sender confirms");

  h.sender.confirm(linkId, true, "482 913");
  await statusOf(h, "receiving");
  assert.ok(sent() > 2, "CHECK and META after both confirmed");
  assert.equal(
    h.logs.some((line) => line.includes("482") || line.includes("913")),
    false,
    "the number is never logged",
  );
});

test("with check, the sender saying the numbers differ sends the link back to waiting", async () => {
  const h = await startChecked();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT), openInfo("direct", 65536, "482 913"));
  await statusOf(h, "checking");
  h.sender.confirm(linkId, false, "482 913");
  // The recipient's page closes the channel on CHECK 0, which spares the linger.
  await wait(10);
  peer.onClose?.("channel-closed");
  await statusOf(h, "waiting");
  assert.equal(h.sender.state().recipients[0]?.error, CHECK_DIFFERS);
});

/** A form of these kinds, each field under a label of its own. */
const formOf = (...kinds: Field["kind"][]): Field[] =>
  kinds.map((kind, i) =>
    kind === "choice"
      ? { kind, label: `Label ${i}`, multi: false, options: ["S"] }
      : { kind, label: `Label ${i}` },
  );

test("formProblem takes a form whose files and texts are as many as the run's", () => {
  for (const [fields, files, texts] of [
    [formOf("file"), 1, 0],
    [formOf("text"), 0, 1],
    [formOf("file", "file"), 2, 0],
    [formOf("text", "file", "file"), 2, 1],
    [formOf("text"), 0, Number.POSITIVE_INFINITY],
    [formOf("text", "file", "text"), 1, Number.POSITIVE_INFINITY],
  ] satisfies [Field[], number, number][]) {
    assert.equal(formProblem(fields, files, texts), undefined);
  }
});

test("formProblem says what a form asks for and the command that fits, by kind and count only", () => {
  const browser = ", or open the request link in a browser.";
  for (const [fields, files, texts, said] of [
    [formOf("text"), 1, 0, "a text. Run fidant submit with --secret"],
    [formOf("file"), 0, 1, "a file. Run fidant submit with the file"],
    [formOf("file"), 1, 1, "a file. Run fidant submit with the file"],
    [formOf("file"), 2, 0, "a file. Run fidant submit with the file"],
    [formOf("file"), 0, Number.POSITIVE_INFINITY, "a file. Run fidant submit with the file"],
    [
      formOf("file", "text"),
      1,
      0,
      "a file and a text. Run fidant submit with the file and --secret",
    ],
    [
      formOf("file", "file"),
      1,
      0,
      "2 files. Run fidant submit with the 2 files in the order it asks for them",
    ],
    [formOf("text", "text"), 0, 1, "2 texts. Run fidant submit on a terminal with --secret"],
    [
      formOf("text", "file", "text", "file", "text"),
      2,
      1,
      "2 files and 3 texts. Run fidant submit on a terminal with the 2 files in the order it asks for them and --secret",
    ],
  ] satisfies [Field[], number, number, string][]) {
    assert.equal(formProblem(fields, files, texts), `This request asks for ${said}${browser}`);
  }
});

test("formProblem refuses a form of more fields than the CLI fills, by count only", () => {
  const rest = "more than the 10 this CLI can fill, so open the request link in a browser.";
  assert.equal(
    formProblem(
      formOf(...Array.from({ length: 11 }, () => "text" as const)),
      0,
      Number.POSITIVE_INFINITY,
    ),
    `This request asks for 11 fields, ${rest}`,
  );
  assert.equal(
    formProblem(formOf("choice", ...Array.from({ length: 10 }, () => "file" as const)), 10, 0),
    `This request asks for 11 fields, ${rest}`,
  );
  const ten = formOf(...Array.from({ length: 10 }, () => "file" as const));
  assert.equal(formProblem(ten, 10, 0), undefined);
});

/** A choice field of these options, under a label that no message may hold. */
const choiceOf = (options: string[], multi = false): Field => ({
  kind: "choice",
  label: "Secret label",
  multi,
  options,
});

test("formProblem takes one fitting pick per choice, or any number when the CLI can ask", () => {
  const soup = choiceOf(["Soup", "Salad"]);
  const days = choiceOf(["Mon", "Tue", "Wed"], true);
  const typed = Number.POSITIVE_INFINITY;
  for (const [fields, files, texts, picks] of [
    [[soup], 0, 0, ["Salad"]],
    [[soup, days], 0, 0, ["Soup", "Wed\nMon"]],
    [[...formOf("file"), soup, ...formOf("text")], 1, 1, ["Soup"]],
    [[soup, days], 0, 0, "asked"],
    [[soup, ...formOf("text", "text")], 0, typed, "asked"],
    [[soup, ...formOf("text", "text")], 0, typed, ["Soup"]],
    [formOf("file"), 1, 0, "asked"],
  ] satisfies [Field[], number, number, string[] | "asked"][]) {
    assert.equal(formProblem(fields, files, texts, false, 0, picks), undefined);
  }
});

test("formProblem says what a form with choices asks for and a command that fits all of it", () => {
  const one = '--pick "<option>"';
  const each = `one ${one} for each list in the order it asks for them`;
  const typed = Number.POSITIVE_INFINITY;
  for (const [fields, files, texts, picks, said] of [
    // Nobody to ask.
    [formOf("choice"), 0, 0, [], `a pick from a list. Run fidant submit with ${one}`],
    [formOf("choice"), 0, 1, [], `a pick from a list. Run fidant submit with ${one}`],
    [
      formOf("choice", "choice"),
      0,
      0,
      ["S"],
      `2 picks from a list. Run fidant submit with ${each}`,
    ],
    [
      formOf("choice", "file", "text", "choice"),
      1,
      1,
      [],
      `a file, a text and 2 picks from a list. Run fidant submit with the file, --secret and ${each}`,
    ],
    // A pipe fills one text, so the rest takes a terminal, where --pick works too.
    [
      formOf("text", "text", "choice"),
      0,
      1,
      ["S"],
      `2 texts and a pick from a list. Run fidant submit on a terminal with --secret and ${one}`,
    ],
    // Too many, and picks for a form with no choice.
    [formOf("choice"), 0, 0, ["S", "S"], `a pick from a list. Run fidant submit with ${one}`],
    [formOf("file"), 1, 0, ["S"], "a file. Run fidant submit with the file"],
    // The counts first: a pick that doesn't fit its own field may be in another's place.
    [
      formOf("choice", "file"),
      0,
      0,
      ["no"],
      `a file and a pick from a list. Run fidant submit with the file and ${one}`,
    ],
    // The CLI can ask: no --pick, which would stay in the shell's history.
    [
      formOf("choice"),
      1,
      0,
      "asked",
      "a pick from a list. Run fidant submit on a terminal with only the request link",
    ],
    [
      formOf("choice", "text"),
      0,
      0,
      "asked",
      "a text and a pick from a list. Run fidant submit on a terminal with --secret",
    ],
    [
      formOf("choice", "file"),
      0,
      typed,
      "asked",
      "a file and a pick from a list. Run fidant submit on a terminal with the file",
    ],
    [formOf("file"), 0, 0, "asked", "a file. Run fidant submit with the file"],
  ] satisfies [Field[], number, number, string[] | "asked", string][]) {
    assert.equal(
      formProblem(fields, files, texts, false, 0, picks),
      `This request asks for ${said}, or open the request link in a browser.`,
    );
  }
});

test("formProblem says by position which picks don't fit, and nothing of them", () => {
  const rest = "Correct that and run fidant submit again, or open the request link in a browser.";
  const soup = choiceOf(["Soup", "Salad"]);
  const days = choiceOf(["Mon", "Tue"], true);
  for (const [picks, said] of [
    [["soup", "Mon"], "The first --pick isn't the exact text of an option there. "],
    [["Mon", "Mon"], "The first --pick isn't the exact text of an option there. "],
    [["Soup", "Mon\nMon"], "The second --pick has the same option twice. "],
    [
      ["Soup\nSalad", ""],
      "The first --pick has several lines, but only one option can be picked there. The second --pick is empty or has an empty line. ",
    ],
  ] satisfies [string[], string][]) {
    assert.equal(formProblem([soup, days], 0, 0, false, 0, picks), `${said}${rest}`);
  }
  const last = formProblem(Array(10).fill(soup), 0, 0, false, 0, [...Array(9).fill("Soup"), "x"]);
  assert.match(last ?? "", /^The tenth --pick /);
});

test("formProblem gives a group's file cap before a command that the cap would refuse", () => {
  const over = MAX_GROUP_FILES_BYTES + 1;
  const fields = formOf("file", "choice");
  assert.match(formProblem(fields, 1, 0, true, over, []) ?? "", /takes up to 32 MiB/);
  assert.match(formProblem(fields, 1, 0, true, over, ["no"]) ?? "", /takes up to 32 MiB/);
  assert.match(formProblem(fields, 2, 0, true, over, []) ?? "", /Run fidant submit with the file/);
});

test("formProblem refuses files over a group request's cap, and a one-person request takes them", () => {
  const files = formOf("file", "file");
  assert.equal(formProblem(files, 2, 0, true, MAX_GROUP_FILES_BYTES), undefined);
  assert.match(
    formProblem(files, 2, 0, true, MAX_GROUP_FILES_BYTES + 1) ?? "",
    /group request takes up to 32 MiB.*one person/,
  );
  assert.equal(formProblem(files, 2, 0, false, MAX_GROUP_FILES_BYTES + 1), undefined);
});

/** acceptingChannel that also keeps every frame the sender sends it. */
function keeping(secret: string, form?: Uint8Array<ArrayBuffer>, attempt = ATTEMPT) {
  const channel = acceptingChannel(secret, attempt, 128, 0, "accept", undefined, form);
  const frames: Uint8Array[] = [];
  const send = channel.send.bind(channel) as (data: Uint8Array) => void;
  Object.assign(channel, {
    send(data: Uint8Array) {
      frames.push(data.slice());
      send(data);
    },
  });
  return { channel, frames };
}

/** What the sender sent through `frames`, read as a recipient would, once END went out. */
async function sentThrough(secret: string, frames: Uint8Array[], attempt = ATTEMPT) {
  const deadline = performance.now() + 5000;
  for (;;) {
    assert.ok(performance.now() < deadline, "END never went out");
    const [init, ...rest] = frames;
    if (init && rest.length > 0) {
      const reader = new FrameReader(await deriveFileKey(secret, decodeInit(init), attempt), "s");
      const decrypted = [];
      for (const frame of rest) {
        decrypted.push(await reader.decrypt(frame));
      }
      if (decrypted.at(-1)?.kind === SenderKind.END) {
        const meta = decodeMeta((decrypted[0] as { body: Uint8Array }).body);
        const verifier = new ReceiveVerifier();
        verifier.meta(meta);
        const parts = decrypted
          .filter((frame) => frame.kind === SenderKind.CHUNK)
          .map((frame) => verifier.chunk(frame.body).slice());
        verifier.end((decrypted.at(-1) as { body: Uint8Array }).body);
        return {
          meta,
          chunks: parts.length,
          bytes: new Uint8Array(await new Blob(parts).arrayBuffer()),
        };
      }
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A bundle's manifest and the bytes of its items, back to back. */
function onlyItem(bytes: Uint8Array) {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  return { manifest, item: bytes.subarray(4 + length) };
}

test("a file goes to a link as a one-item bundle that holds exactly the file", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const { channel, frames } = keeping(secret);
  peer.onOpen?.(channel, openInfo("direct"));
  const { meta, bytes } = await sentThrough(secret, frames);
  assert.equal(meta.name, BUNDLE_NAME);
  assert.equal(meta.type, BUNDLE_TYPE);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [["file.txt", "text/plain", 5]]);
  assert.equal(new TextDecoder().decode(item), "hello");
});

test("a secret goes to a link as a one-item bundle in one chunk that holds any text", async () => {
  const text = "€".repeat(10_000);
  const h = await startText(text);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const { channel, frames } = keeping(secret);
  peer.onOpen?.(channel, openInfo("direct", 65536));
  const { meta, bytes, chunks } = await sentThrough(secret, frames);
  assert.equal(meta.name, BUNDLE_NAME);
  assert.equal(meta.type, BUNDLE_TYPE);
  assert.ok(meta.chunkSize >= MAX_TEXT_BYTES, "a chunk holds the longest text");
  assert.equal(chunks, 1, "the whole bundle goes in one chunk");
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [[TEXT_NAME, TEXT_TYPE, item.length]]);
  assert.equal(new TextDecoder().decode(item), text);
});

/** Answers a request for `fields` from `h` and returns what the sender sent, once END went out. */
async function answer(h: Harness, fields: Field[]) {
  h.open();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const target = await joinRequest(request);
  const linkId = h.sender.add("Anna", target);
  assert.ok(linkId);
  const peer = await h.join(linkId, ATTEMPT);
  const { channel, frames } = keeping(target.link.secret, encodeFields(fields));
  peer.onOpen?.(channel, openInfo("direct", 65536));
  return sentThrough(target.link.secret, frames);
}

test("an answer to a one-field request goes as a one-item bundle, as a send does", async () => {
  const { meta, bytes } = await answer(await start(false), formOf("file"));
  assert.equal(meta.name, BUNDLE_NAME);
  assert.equal(meta.type, BUNDLE_TYPE);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [["file.txt", "text/plain", 5]]);
  assert.equal(new TextDecoder().decode(item), "hello");
});

test("a secret answering a request goes as a one-item bundle in one chunk that holds any text", async () => {
  const text = "€".repeat(10_000);
  const { meta, bytes, chunks } = await answer(await startText(text), formOf("text"));
  assert.equal(meta.name, BUNDLE_NAME);
  assert.equal(meta.type, BUNDLE_TYPE);
  assert.ok(meta.chunkSize >= MAX_TEXT_BYTES, "a chunk holds the longest text");
  assert.equal(chunks, 1, "the whole bundle goes in one chunk");
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [[TEXT_NAME, TEXT_TYPE, item.length]]);
  assert.equal(new TextDecoder().decode(item), text);
});

/** A sender of b.csv, file.txt and a secret text. */
async function startSeveral(): Promise<Harness> {
  await writeFile(join(dir, "b.csv"), "a,b\n");
  const f = fakes();
  const sender = await createSender({
    ...f.seams,
    paths: [join(dir, "b.csv"), join(dir, "file.txt")],
    texts: ["hunter2"],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    log() {},
  });
  harness = { ...f, sender, logs: [] };
  return harness;
}

test("several files and a secret go to a link as one bundle: the files in order, the secret last", async () => {
  const h = await startSeveral();
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const { channel, frames } = keeping(secret);
  peer.onOpen?.(channel, openInfo("direct"));
  const { meta, bytes } = await sentThrough(secret, frames);
  assert.equal(meta.name, BUNDLE_NAME);
  assert.deepEqual(h.sender.file, { name: BUNDLE_NAME, size: bytes.length });
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [
    ["b.csv", "text/csv", 4],
    ["file.txt", "text/plain", 5],
    [TEXT_NAME, TEXT_TYPE, 7],
  ]);
  assert.equal(new TextDecoder().decode(item), "a,b\nhellohunter2");
});

test("several secrets go to a link in their order, with no rule of one chunk", async () => {
  const f = fakes();
  const sender = await createSender({
    ...f.seams,
    texts: ["hunter2", "swordfish"],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    log() {},
  });
  const h: Harness = { ...f, sender, logs: [] };
  harness = h;
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const secret = h.sender.state().recipients[0]?.secret ?? "";
  const peer = await h.join(linkId, ATTEMPT);
  const { channel, frames } = keeping(secret);
  // Too small for the longest secret in one chunk, which only a lone secret needs.
  peer.onOpen?.(channel, openInfo("direct", MAX_TEXT_BYTES));
  const { bytes } = await sentThrough(secret, frames);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [
    [TEXT_NAME, TEXT_TYPE, 7],
    [TEXT_NAME, TEXT_TYPE, 9],
  ]);
  assert.equal(new TextDecoder().decode(item), "hunter2swordfish");
});

test("an answer to a request goes in the form's order, whatever the order of the arguments", async () => {
  const h = await startSeveral();
  const { meta, bytes } = await answer(h, formOf("file", "text", "file"));
  assert.equal(meta.name, BUNDLE_NAME);
  assert.equal(h.sender.file.size, bytes.length);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [
    ["b.csv", "text/csv", 4],
    [TEXT_NAME, TEXT_TYPE, 7],
    ["file.txt", "text/plain", 5],
  ]);
  assert.equal(new TextDecoder().decode(item), "a,b\nhunter2hello");
});

/**
 * A sender of file.txt that asks for its picks, and its texts unless `typed` is false, hosting a
 * request's link, with what it asked for.
 */
async function startAsking({
  typed = true,
  ...options
}: Pick<SenderOptions, "paths" | "picks"> & { typed?: boolean } = {}) {
  const f = fakes();
  const asked: { label: string; signal: AbortSignal; give(text: string): void }[] = [];
  const ask = (label: string, signal: AbortSignal) =>
    new Promise<string>((give) => {
      asked.push({ label, signal, give });
    });
  const logs: string[] = [];
  const problems: string[] = [];
  const sender = await createSender({
    ...f.seams,
    paths: [join(dir, "file.txt")],
    ...options,
    ...(typed && { askText: ask }),
    askPick: (field, signal) => ask(field.label, signal),
    onFormProblem: (linkId) => problems.push(linkId),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    log: (line) => logs.push(line),
  });
  harness = { ...f, sender, logs };
  f.open();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const target = await joinRequest(request);
  const linkId = sender.add("", target);
  assert.ok(linkId);
  /** Opens an attempt whose page sends `fields`, and returns the frames the sender sends it. */
  const open = async (fields: Field[], group = false, attempt = ATTEMPT, room = 65536) => {
    const peer = await f.join(linkId, attempt);
    const { channel, frames } = keeping(target.link.secret, encodeFields(fields, group), attempt);
    peer.onOpen?.(channel, openInfo("direct", room));
    return { peer, frames };
  };
  /** The links of each `host` sent so far. */
  const hosts = () => f.sent.flatMap((m) => (m.t === "host" ? [m.links] : []));
  return { f, sender, asked, logs, problems, linkId, secret: target.link.secret, open, hosts };
}

async function until(reached: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!reached()) {
    assert.ok(performance.now() < deadline, "never reached");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("typed texts are asked for one at a time in the form's order, and sent in it after the last", async () => {
  const run = await startAsking();
  const { frames } = await run.open(formOf("text", "file", "text"));
  await until(() => run.asked.length > 0);
  await wait(10);
  assert.deepEqual(
    run.asked.map((a) => a.label),
    ["Label 0"],
  );
  run.asked[0]?.give("one");
  await until(() => run.asked.length > 1);
  assert.equal(run.asked[1]?.label, "Label 2");
  assert.equal(frames.length, 1, "only INIT before the last answer");
  assert.deepEqual(run.hosts().at(-1), [run.linkId], "a one-person link stays hosted");
  run.asked[1]?.give("three");
  const { bytes } = await sentThrough(run.secret, frames);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [
    [TEXT_NAME, TEXT_TYPE, 3],
    ["file.txt", "text/plain", 5],
    [TEXT_NAME, TEXT_TYPE, 5],
  ]);
  assert.equal(new TextDecoder().decode(item), "onehellothree");
});

test("a group's link is let go while a text is typed, then hosted again and sent without asking twice", async () => {
  const run = await startAsking();
  const fields = formOf("text", "file");
  const before = run.hosts().length;
  const first = await run.open(fields, true);
  await until(() => run.asked.length > 0);
  assert.deepEqual(run.hosts().slice(before), [[]], "let go once the form came");
  assert.equal(first.peer.closed, true);
  run.asked[0]?.give("typed");
  await until(() => run.hosts().length > before + 1);
  assert.deepEqual(run.hosts().slice(before), [[], [run.linkId]]);
  const { frames } = await run.open(fields, true);
  const { bytes } = await sentThrough(run.secret, frames);
  assert.equal(new TextDecoder().decode(onlyItem(bytes).item), "typedhello");
  assert.equal(run.asked.length, 1);
  assert.equal(first.frames.length, 1, "the first connection got only INIT");
  assert.deepEqual(run.hosts().slice(before), [[], [run.linkId]], "not let go again");
});

test("a text that comes once the sender closes hosts nothing and asks for nothing more", async () => {
  const run = await startAsking();
  await run.open(formOf("text", "file", "text"), true);
  await until(() => run.asked.length > 0);
  const before = run.hosts().length;
  void run.sender.close();
  assert.equal(run.asked[0]?.signal.aborted, true);
  run.asked[0]?.give("typed");
  await wait(10);
  assert.equal(run.asked.length, 1);
  assert.equal(run.hosts().length, before);
});

test("a form of more fields than the CLI fills asks for nothing and shows no label", async () => {
  const labels: string[] = [];
  const f = fakes();
  const asked: string[] = [];
  const logs: string[] = [];
  const problems: string[] = [];
  const sender = await createSender({
    ...f.seams,
    askText: (label) => {
      asked.push(label);
      return new Promise(() => {});
    },
    onLabel: (label) => labels.push(label),
    onFormProblem: (linkId) => problems.push(linkId),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    log: (line) => logs.push(line),
  });
  harness = { ...f, sender, logs };
  f.open();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const target = await joinRequest(request);
  const linkId = sender.add("", target);
  assert.ok(linkId);
  const peer = await f.join(linkId, ATTEMPT);
  // encodeFields refuses it, as a newer page's form would be (decodeFields takes it).
  const form = padJson(
    { group: false, fields: Array.from({ length: 11 }, (_, i) => ["text", `Label ${i}`]) },
    FORM_PADDED_BYTES,
  );
  assert.ok(form);
  const { channel } = keeping(target.link.secret, form);
  peer.onOpen?.(channel, openInfo("direct", 65536));
  await until(() => problems.length > 0);
  assert.deepEqual(asked, []);
  assert.deepEqual(labels, []);
  assert.match(logs.join("\n"), /asks for 11 fields/);
  assert.ok(!logs.join("\n").includes("Label"));
});

test("a later attempt whose form is the same fields as a group's, or the reverse, sends nothing", async () => {
  const run = await startAsking();
  const fields = formOf("text", "file");
  const before = run.hosts().length;
  await run.open(fields, true);
  await until(() => run.asked.length > 0);
  run.asked[0]?.give("typed");
  await until(() => run.hosts().length > before + 1);
  const { frames } = await run.open(fields, false);
  await until(() => run.logs.includes(FORM_CHANGED));
  await wait(10);
  assert.equal(frames.length, 1, "only INIT");
});

test("given picks go in the form's order, several in one field in its options' order", async () => {
  const run = await startAsking({ typed: false, picks: ["Salad", "Wed\nMon"] });
  const { frames } = await run.open([
    choiceOf(["Soup", "Salad"]),
    ...formOf("file"),
    choiceOf(["Mon", "Tue", "Wed"], true),
  ]);
  const { bytes } = await sentThrough(run.secret, frames);
  const { manifest, item } = onlyItem(bytes);
  assert.deepEqual(manifest, [
    [TEXT_NAME, TEXT_TYPE, 5],
    ["file.txt", "text/plain", 5],
    [TEXT_NAME, TEXT_TYPE, 7],
  ]);
  assert.equal(new TextDecoder().decode(item), "SaladhelloMon\nWed");
  assert.deepEqual(run.asked, [], "given picks are never asked for");
});

test("picks are asked for in the form's order with the texts, and nothing is sent before the last", async () => {
  const run = await startAsking();
  const { frames } = await run.open([
    ...formOf("text"),
    choiceOf(["Soup", "Salad"]),
    ...formOf("file"),
  ]);
  await until(() => run.asked.length > 0);
  assert.equal(run.asked[0]?.label, "Label 0");
  run.asked[0]?.give("typed");
  await until(() => run.asked.length > 1);
  assert.equal(run.asked[1]?.label, "Secret label");
  assert.equal(frames.length, 1, "only INIT before the last answer");
  run.asked[1]?.give("Salad");
  const { bytes } = await sentThrough(run.secret, frames);
  assert.equal(new TextDecoder().decode(onlyItem(bytes).item), "typedSaladhello");
  assert.doesNotMatch(run.logs.join("\n"), /label|Soup|Salad/i);
});

test("picks that don't fit are refused before anything is asked or sent, with no label, option or pick", async () => {
  for (const picks of [["Salad", "Soup"], ["Other"], ["Soup\nSalad"]]) {
    const run = await startAsking({ picks });
    const { frames } = await run.open([
      ...formOf("text"),
      choiceOf(["Soup", "Salad"]),
      ...formOf("file"),
    ]);
    await until(() => run.problems.length > 0);
    await wait(10);
    assert.deepEqual(run.problems, [run.linkId]);
    assert.deepEqual(run.asked, []);
    assert.equal(frames.length, 1, "only INIT");
    assert.match(run.logs.join("\n"), /--pick/);
    assert.doesNotMatch(run.logs.join("\n"), /label|Soup|Salad|Other/i);
    run.sender.close();
  }
});

test("a lone pick goes in one chunk, and no frame's size tells a short option from a long one", async () => {
  const options = ["A", "€".repeat(60)];
  const sizes: number[][] = [];
  for (const pick of options) {
    const run = await startAsking({ typed: false, paths: [], picks: [pick] });
    const { frames } = await run.open([choiceOf(options)]);
    const { chunks, bytes } = await sentThrough(run.secret, frames);
    assert.equal(chunks, 1);
    assert.equal(new TextDecoder().decode(onlyItem(bytes).item), pick);
    sizes.push(frames.map((frame) => frame.length));
    run.sender.close();
  }
  assert.deepEqual(sizes[0], sizes[1]);
  assert.ok(Math.max(...(sizes[0] ?? [])) >= MAX_TEXT_BYTES, "the CHUNK holds the longest text");
});

test("a lone pick on a connection too small for the longest text isn't sent, however short it is", async () => {
  const run = await startAsking({ typed: false, paths: [], picks: ["Soup"] });
  const { frames } = await run.open([choiceOf(["Soup", "Salad"])], false, ATTEMPT, 16384);
  await until(() => run.sender.state().recipients[0]?.status === "failed");
  assert.equal(run.sender.state().recipients[0]?.error, TOO_SMALL_FOR_TEXT);
  assert.equal(frames.length, 1, "only INIT");
});

test("a dropped connection keeps a pick, and a form whose options changed sends nothing", async () => {
  const run = await startAsking({ typed: false, paths: [] });
  const first = await run.open([choiceOf(["Soup", "Salad"])]);
  await until(() => run.asked.length > 0);
  first.peer.onClose?.("channel-closed");
  run.asked[0]?.give("Salad");
  const { frames } = await run.open([choiceOf(["Soup", "Salad"])], false, ATTEMPT_2);
  const { bytes } = await sentThrough(run.secret, frames, ATTEMPT_2);
  assert.equal(new TextDecoder().decode(onlyItem(bytes).item), "Salad");
  assert.equal(run.asked.length, 1, "asked once");
  run.f.peers.at(-1)?.onClose?.("channel-closed");
  const changed = await run.open([choiceOf(["Salad", "Soup"])], false, `${"C".repeat(21)}A`);
  await until(() => run.logs.includes(FORM_CHANGED));
  await wait(10);
  assert.equal(changed.frames.length, 1, "only INIT");
});

test("a group's link is let go while a pick is asked for, and hosted again after", async () => {
  const run = await startAsking({ typed: false, paths: [] });
  const before = run.hosts().length;
  await run.open([choiceOf(["Soup", "Salad"])], true);
  await until(() => run.asked.length > 0);
  assert.deepEqual(run.hosts().slice(before), [[]], "let go once the form came");
  run.asked[0]?.give("Soup");
  await until(() => run.hosts().length > before + 1);
  const { frames } = await run.open([choiceOf(["Soup", "Salad"])], true);
  const { bytes } = await sentThrough(run.secret, frames);
  assert.equal(new TextDecoder().decode(onlyItem(bytes).item), "Soup");
  assert.deepEqual(run.hosts().slice(before), [[], [run.linkId]]);
});

test("a group's link is kept when nothing is asked for: files only, or picks given", async () => {
  for (const { picks, fields } of [
    { picks: [], fields: formOf("file") },
    { picks: ["Soup"], fields: [...formOf("file"), choiceOf(["Soup"])] },
  ]) {
    const run = await startAsking({ typed: false, picks });
    const before = run.hosts().length;
    const { frames } = await run.open(fields, true);
    await sentThrough(run.secret, frames);
    assert.deepEqual(run.hosts().slice(before), []);
    assert.deepEqual(run.asked, []);
    run.sender.close();
  }
});
