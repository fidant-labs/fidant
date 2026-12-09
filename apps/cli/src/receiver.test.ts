import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ClientMessage, IceServer } from "@fidant/protocol";
import { bundleOf } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import {
  createRequest,
  joinRequest,
  keyFingerprint,
  type Request,
  type RequestTarget,
} from "@fidant/transfer/request";
import { type FrameChannel, sendFile } from "@fidant/transfer/send-file";
import { type FakePeer, type Fakes, fakes, openInfo } from "@fidant/transfer/sender-fakes";
import { textFile } from "@fidant/transfer/text-secret";
import {
  REQUEST_FORM,
  type Receiver,
  type ReceiverEvent,
  type ReceiverOptions,
  receiveRequest,
} from "./receiver.ts";

const SERVERS: IceServer[] = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

type Harness = Fakes & {
  receiver: Receiver;
  request: Request;
  events: ReceiverEvent[];
};

let dir = "";
let harness: Harness | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-receiver-"));
});

afterEach(async () => {
  await harness?.receiver.stop();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function start(
  onEvent?: (event: ReceiverEvent) => void,
  confirm?: ReceiverOptions["confirm"],
): Promise<Harness> {
  const f = fakes();
  const request = await createRequest("https://fidant.test");
  const events: ReceiverEvent[] = [];
  const receiver = receiveRequest({
    ...f.seams,
    request,
    folder: dir,
    signalingUrl: "wss://fidant.test/signal",
    onEvent: (event) => {
      events.push(event);
      onEvent?.(event);
    },
    ...(confirm && { confirm }),
    delays: {
      busy: 1,
      starting: 1,
      hostGoneGrace: 1,
      linger: 1,
      closeWait: 1,
      repark: () => 1,
    },
  });
  harness = { ...f, receiver, request, events };
  f.open();
  return harness;
}

function joins(h: Harness): Extract<ClientMessage, { t: "join" }>[] {
  return h.sent.filter((m): m is Extract<ClientMessage, { t: "join" }> => m.t === "join");
}

function lastAttempt(h: Harness): string {
  const last = joins(h).at(-1);
  assert.ok(last, "a join went out");
  return last.attempt;
}

/** A sending job's side of the request, with its own key pair. */
function job(h: Harness): Promise<RequestTarget> {
  return joinRequest({
    origin: "https://fidant.test",
    linkId: h.request.linkId,
    publicKey: h.request.publicKey,
    url: h.request.url,
  });
}

/** A sender pairs with the parked join and sends `key` (a job's own by default) as its first relay. */
async function pair(
  h: Harness,
  options: { key?: string; turn?: boolean; expectPeer?: boolean; target?: RequestTarget } = {},
): Promise<{ peer: FakePeer | undefined; secret: string; attempt: string; target: RequestTarget }> {
  const target = options.target ?? (await job(h));
  const attempt = lastAttempt(h);
  const before = h.peers.length;
  const { linkId } = h.request;
  h.receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn: !!options.turn });
  h.receive({ t: "relay", link: linkId, data: options.key ?? target.jobKey });
  if (options.expectPeer === false) {
    return { peer: undefined, secret: target.link.secret, attempt, target };
  }
  await until(() => h.peers.length > before, "a peer");
  return { peer: h.peers.at(-1), secret: target.link.secret, attempt, target };
}

/** Two data channel ends wired to each other; closing either closes both. */
function channelPair() {
  const ends = [new EventTarget(), new EventTarget()] as const;
  let readyState: RTCDataChannelState = "open";
  const make = (self: EventTarget, other: EventTarget) =>
    Object.assign(self, {
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      get readyState() {
        return readyState;
      },
      send(data: Uint8Array) {
        const copy = data.slice();
        setTimeout(() => {
          if (readyState === "open") {
            other.dispatchEvent(new MessageEvent("message", { data: copy.buffer }));
          }
        });
      },
      close() {
        if (readyState === "open") {
          readyState = "closed";
          for (const end of ends) {
            end.dispatchEvent(new Event("close"));
          }
        }
      },
    });
  return { sender: make(ends[0], ends[1]), recipient: make(ends[1], ends[0]) };
}

/**
 * Opens the peer's channel and answers the request's form with `items` as a bundle, or with one
 * plain `File` as an older sender does, with the real sendFile.
 */
function send(
  paired: { peer: FakePeer | undefined; secret: string; attempt: string },
  items: File | File[],
  sha256?: Uint8Array,
  number = "",
) {
  const file = Array.isArray(items) ? bundleOf(items) : items;
  const channels = channelPair();
  const forms: Field[][] = [];
  /** Whether each FORM asked for the safety number. */
  const asks: boolean[] = [];
  paired.peer?.onOpen(channels.recipient as unknown as RTCDataChannel, {
    ...openInfo(),
    checkNumber: Promise.resolve(number),
  });
  const sending = file.arrayBuffer().then((bytes) =>
    sendFile({
      channel: channels.sender as unknown as FrameChannel,
      maxMessageSize: 65536,
      form: async (fields, _signal, _group, asked) => {
        forms.push(fields);
        asks.push(asked);
        return {
          file,
          from: "Anna",
          sha256: Promise.resolve(
            sha256 ?? createHash("sha256").update(Buffer.from(bytes)).digest(),
          ),
        };
      },
      secret: paired.secret,
      attempt: paired.attempt,
      signal: new AbortController().signal,
      onAccepted: () => {},
      onProgress: () => {},
    }),
  );
  // The sender closes the channel after DECLINE or RECEIPT.
  void sending.then(
    () => channels.sender.close(),
    () => {},
  );
  return { sending, channels, forms, asks };
}

test("parks a join with wait and says it waits", async () => {
  const h = await start();
  assert.deepEqual(joins(h), [
    { t: "join", link: h.request.linkId, attempt: lastAttempt(h), wait: true },
  ]);
  assert.deepEqual(h.events, [{ type: "waiting" }]);
});

test("saves a checked file, reports the sender's key and the offer, and closes the socket", async () => {
  const h = await start();
  const paired = await pair(h);
  const { sending, forms, asks } = send(paired, [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "report.txt") });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(forms, [REQUEST_FORM], "one FORM: a file field labelled File");
  assert.deepEqual(asks, [false], "no safety number without confirm");
  assert.equal(await readFile(join(dir, "report.txt"), "utf8"), "hello there");
  const key = h.events.find((e) => e.type === "sender-key");
  assert.equal(key?.type === "sender-key" && key.fingerprint.length, 22);
  assert.ok(
    h.events.some(
      (e) => e.type === "offer" && e.name === "report.txt" && e.size === 11 && e.from === "Anna",
    ),
  );
  assert.equal(paired.peer?.relayFromStart, false);
  assert.ok(h.closes() > 0);
  assert.equal(paired.peer?.closed, true);
});

test("a checksum that doesn't match ends as failed and removes the file", async () => {
  const h = await start();
  const paired = await pair(h);
  send(paired, [new File(["hello"], "report.txt")], new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.deepEqual(await readdir(dir), []);
});

test("a connection lost once the file was offered ends the run and removes the file", async () => {
  const h = await start();
  const paired = await pair(h);
  const { channels } = send(paired, [new File([new Uint8Array(1 << 20)], "big.bin")]);
  await until(() => h.events.some((e) => e.type === "offer"), "the offer");
  channels.sender.close();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
});

test("a connection lost before RECEIPT goes out removes the complete file", async () => {
  const h = await start();
  const paired = await pair(h);
  const { channels } = send(paired, [new File(["hello there"], "report.txt")]);
  const sendFrame = channels.recipient.send;
  // RECEIPT is the only frame sent once the file is complete: lose the channel just then.
  channels.recipient.send = (data: Uint8Array) => {
    if (existsSync(join(dir, "report.txt")) && statSync(join(dir, "report.txt")).size === 11) {
      channels.sender.close();
      throw new Error("channel closed");
    }
    sendFrame(data);
  };
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
});

test("a host-gone while the file's sink is made doesn't park the run again", async () => {
  let gone = false;
  // sender-key is said just before the sink is made. A microtask from it runs after the claim's
  // synchronous part and before the sink's file open resolves, so host-gone lands in that window.
  const h = await start((event) => {
    if (event.type === "sender-key") {
      queueMicrotask(() => {
        gone = !h.events.some((e) => e.type === "offer");
        h.receive({ t: "host-gone" });
      });
    }
  });
  const paired = await pair(h);
  const before = joins(h).length;
  const { sending } = send(paired, [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "report.txt") });
  await sending;
  assert.ok(gone, "host-gone arrived before the offer");
  assert.equal(joins(h).length, before, "no new join");
});

test("a reply that holds a shared secret fails as a mismatch and makes no file", async () => {
  const h = await start();
  const paired = await pair(h);
  const secret = textFile("the code is 1234");
  assert.ok(secret);
  const { channels } = send(paired, [secret]);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "mismatch" });
  // The sender sees the connection end.
  channels.sender.close();
  assert.equal(
    h.events.some((e) => e.type === "offer"),
    false,
  );
  assert.deepEqual(await readdir(dir), []);
});

test("a bundle of two items fails as invalid and makes no file", async () => {
  const h = await start();
  const paired = await pair(h);
  const { channels } = send(paired, [new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "invalid" });
  // The sender sees the connection end.
  channels.sender.close();
  assert.deepEqual(await readdir(dir), []);
});

test("a plain offer from an older sender ends as peer-outdated and makes no file", async () => {
  const h = await start();
  const paired = await pair(h);
  const { channels } = send(paired, new File(["hello there"], "report.txt"));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "peer-outdated" });
  // The sender sees the connection end.
  channels.sender.close();
  assert.equal(
    h.events.some((e) => e.type === "sender-key"),
    false,
    "no accept",
  );
  assert.deepEqual(await readdir(dir), []);
});

test("the file's bytes reach the disk before END", async () => {
  const h = await start();
  const paired = await pair(h);
  // More than the credit window, so a sender that gets no more CREDIT can't reach END.
  const size = 16 << 20;
  const { channels } = send(paired, [new File([new Uint8Array(size)], "big.bin")]);
  const path = join(dir, "big.bin");
  const sendFrame = channels.recipient.send;
  channels.recipient.send = (data: Uint8Array) => {
    if (!existsSync(path)) {
      sendFrame(data);
    }
  };
  await until(() => existsSync(path) && statSync(path).size > 0, "bytes on disk");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const written = statSync(path).size;
  assert.ok(written < size, `${written} of ${size} bytes, no END yet`);
  assert.ok(
    h.events.some((e) => e.type === "offer" && e.name === "big.bin" && e.size === size),
    "the offer names the manifest's item",
  );
  channels.sender.close();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
});

test("an offer with the safety number on ends the run", async () => {
  const h = await start();
  const paired = await pair(h);
  paired.peer?.onOpen(
    channelPair().recipient as unknown as RTCDataChannel,
    openInfo("direct", 65536, "123 456"),
  );
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "check" });
});

test("a bad key or the request's own makes no peer", async () => {
  for (const key of ["not-a-key", undefined]) {
    const h = await start();
    await pair(h, { key: key ?? h.request.publicKey, expectPeer: false });
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "bad-key" });
    assert.equal(h.peers.length, 0);
    assert.ok(h.closes() > 0);
  }
});

test("host-gone before the file parks again, and before the accept another sender's key is taken", async () => {
  const h = await start();
  const first = await pair(h);
  h.receive({ t: "host-gone" });
  await until(() => {
    h.open();
    return joins(h).length === 2;
  }, "a new join");
  assert.equal(first.peer?.closed, true);
  assert.notEqual(joins(h)[1]?.attempt, joins(h)[0]?.attempt, "a new attempt");
  // No pin before the accept (0107): the second sender pairs and its file is saved.
  const second = await pair(h);
  const { sending } = send(second, [new File(["from the second"], "second.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "second.txt") });
  await sending;
  assert.equal(h.peers.length, 2);
  // One fingerprint, at the accept, and it is the saved sender's: the first one never got that far.
  assert.deepEqual(
    h.events.filter((e) => e.type === "sender-key"),
    [{ type: "sender-key", fingerprint: await keyFingerprint(second.target.jobKey) }],
  );
  assert.notEqual(
    await keyFingerprint(first.target.jobKey),
    await keyFingerprint(second.target.jobKey),
  );
});

test("busy while parked joins again with the same attempt", async () => {
  const h = await start();
  h.receive({ t: "refused", reason: "busy" });
  await until(() => joins(h).length === 2, "the join again");
  assert.equal(joins(h)[1]?.attempt, joins(h)[0]?.attempt);
});

test("a socket that drops while parked parks again on a new attempt", async () => {
  const h = await start();
  h.drop();
  // The fake socket takes nothing until it opens again.
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.open();
  await until(() => joins(h).length === 2, "a new join");
  assert.notEqual(joins(h)[1]?.attempt, joins(h)[0]?.attempt);
});

test("an old server's bad-message to the waiting join ends the run", async () => {
  const h = await start();
  h.receive({ t: "error", code: "bad-message" });
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "old-server" });
});

test("joined with turn builds the peer with the relay from the start", async () => {
  const h = await start();
  const { peer } = await pair(h, { turn: true });
  assert.equal(peer?.relayFromStart, true);
});

test("the sender's turn refusal before the channel opens starts a new attempt with the same sender", async () => {
  const h = await start();
  const first = await pair(h);
  first.peer?.onSetupStalled?.();
  h.receive({ t: "turn-up", link: h.request.linkId, attempt: first.attempt });
  first.peer?.onSetupStalled?.();
  assert.ok(h.events.some((e) => e.type === "relay-wait"));
  h.receive({ t: "refused", reason: "turn" });
  await until(() => {
    h.open();
    return joins(h).length === 2;
  }, "a new join");
  // The same job, and so the same sender key, with the relay it allowed now.
  const second = await pair(h, { turn: true, target: first.target });
  assert.notEqual(second.attempt, first.attempt);
  assert.equal(first.peer?.closed, true);
  assert.equal(second.peer?.relayFromStart, true);
  assert.equal(h.events.filter((e) => e.type === "sender-key").length, 0, "no accept yet");
});

test("stop ends the run as stopped and joins no more", async () => {
  const h = await start();
  assert.deepEqual(await h.receiver.stop(), { type: "stopped" });
  h.receive({ t: "refused", reason: "busy" });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(joins(h).length, 1);
});

type Question = { number: string; signal: AbortSignal; answer: (matches: boolean) => void };

/** A run with `confirm`, whose questions the test answers. */
async function startAsking(): Promise<{ h: Harness; questions: Question[] }> {
  const questions: Question[] = [];
  const h = await start(
    undefined,
    (number, signal) =>
      new Promise((answer) => {
        questions.push({ number, signal, answer });
      }),
  );
  return { h, questions };
}

/** Sends `name` on the pairing and resolves once its offer went out and had time to be answered. */
async function offer(paired: Awaited<ReturnType<typeof pair>>, name: string, number: string) {
  const sent = send(paired, [new File(["hello there"], name)], undefined, number);
  const { sender, recipient } = sent.channels;
  const frames = { sender: 0, recipient: 0 };
  for (const [side, end] of Object.entries({ sender, recipient })) {
    const sendFrame = end.send;
    end.send = (data: Uint8Array) => {
      frames[side as keyof typeof frames]++;
      sendFrame(data);
    };
  }
  await until(() => frames.sender === 2, "INIT and META");
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { ...sent, frames };
}

/** The sender leaves and the request parks again. */
async function leave(h: Harness) {
  const before = joins(h).length;
  h.receive({ t: "host-gone" });
  await until(() => {
    h.open();
    return joins(h).length === before + 1;
  }, "a new join");
}

const said = (h: Harness, type: ReceiverEvent["type"]) => h.events.some((e) => e.type === type);

test("with confirm, an offer gets no ACCEPT and makes no file until the number matches", async () => {
  const { h, questions } = await startAsking();
  const { sending, asks, frames } = await offer(await pair(h), "report.txt", "482 913");
  assert.deepEqual(asks, [true], "FORM asks for the number");
  assert.deepEqual(
    questions.map((q) => q.number),
    ["482 913"],
  );
  assert.equal(frames.recipient, 1, "FORM only");
  assert.deepEqual(await readdir(dir), []);
  assert.deepEqual(h.events, [{ type: "waiting" }]);
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "report.txt") });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.equal(h.events.filter((e) => e.type === "sender-key").length, 1);
});

test("numbers that differ end the run, with no DECLINE, no file and no pending question", async () => {
  // After the offer.
  const { h, questions } = await startAsking();
  const { channels, frames } = await offer(await pair(h), "report.txt", "482 913");
  questions[0]?.answer(false);
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "differs" });
  assert.equal(questions[0]?.signal.aborted, true);
  assert.equal(frames.recipient, 1, "FORM only");
  assert.equal(said(h, "sender-key"), false);
  assert.deepEqual(await readdir(dir), []);
  channels.sender.close();

  // Before it: the question comes when the channel opens.
  const second = await startAsking();
  const { peer } = await pair(second.h);
  peer?.onOpen(channelPair().recipient as unknown as RTCDataChannel, openInfo());
  await until(() => second.questions.length === 1, "the question");
  second.questions[0]?.answer(false);
  assert.deepEqual(await second.h.receiver.done, { type: "error", problem: "differs" });
});

for (const late of [true, false]) {
  test(`a late ${late ? "match" : "differs"} for a sender that left changes nothing, and the next sender is asked about`, async () => {
    const { h, questions } = await startAsking();
    const first = await offer(await pair(h), "first.txt", "111 111");
    await leave(h);
    assert.equal(questions[0]?.signal.aborted, true, "the question ended with its connection");
    questions[0]?.answer(late);
    await new Promise((resolve) => setTimeout(resolve, 20));
    first.channels.sender.close();
    assert.equal(first.frames.recipient, 1, "FORM only");
    assert.equal(said(h, "sender-key"), false);
    assert.deepEqual(await readdir(dir), []);

    // Another key: it would end the run as `taken` had the late answer pinned the first.
    const second = await pair(h);
    const { sending, asks } = await offer(second, "second.txt", "222 222");
    assert.deepEqual(asks, [true], "every attempt's FORM asks");
    assert.equal(questions[1]?.number, "222 222");
    assert.equal(said(h, "sender-key"), false, "the new offer waits");
    questions[1]?.answer(true);
    assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "second.txt") });
    await sending;
    assert.deepEqual(
      h.events.filter((e) => e.type === "sender-key"),
      [{ type: "sender-key", fingerprint: await keyFingerprint(second.target.jobKey) }],
    );
  });
}

test("a late answer after the connection dropped changes nothing", async () => {
  for (const matches of [true, false]) {
    const { h, questions } = await startAsking();
    const { channels } = await offer(await pair(h), "report.txt", "482 913");
    channels.sender.close();
    await until(() => !!questions[0]?.signal.aborted, "the question's end");
    questions[0]?.answer(matches);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    assert.equal(said(h, "sender-key"), false);
    assert.deepEqual(await readdir(dir), []);
  }
});

test("a connection that ended before its number was known asks nothing", async () => {
  const { h, questions } = await startAsking();
  const { peer } = await pair(h);
  let know = (_number: string) => {};
  peer?.onOpen(channelPair().recipient as unknown as RTCDataChannel, {
    ...openInfo(),
    checkNumber: new Promise((resolve) => {
      know = resolve;
    }),
  });
  await leave(h);
  know("482 913");
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(questions.length, 0);
});

test("a match pins the sender's key: it isn't asked about again, and another key is taken", async () => {
  for (const same of [true, false]) {
    const { h, questions } = await startAsking();
    const first = await pair(h);
    first.peer?.onOpen(channelPair().recipient as unknown as RTCDataChannel, openInfo());
    await until(() => questions.length === 1, "the question");
    questions[0]?.answer(true);
    // The answer is in before the sender leaves.
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(said(h, "sender-key"), false, "no accept yet");
    await leave(h);
    if (same) {
      const { sending, asks } = send(await pair(h, { target: first.target }), [
        new File(["hello there"], "report.txt"),
      ]);
      assert.deepEqual(await h.receiver.done, { type: "saved", path: join(dir, "report.txt") });
      await sending;
      assert.deepEqual(asks, [true], "FORM still asks");
    } else {
      await pair(h, { expectPeer: false });
      assert.deepEqual(await h.receiver.done, { type: "error", problem: "taken" });
    }
    assert.equal(questions.length, 1);
  }
});

test("stop ends a question, and its late match changes nothing", async () => {
  const { h, questions } = await startAsking();
  const { channels } = await offer(await pair(h), "report.txt", "482 913");
  const stopped = h.receiver.stop();
  assert.equal(questions[0]?.signal.aborted, true, "at once");
  questions[0]?.answer(true);
  assert.deepEqual(await stopped, { type: "stopped" });
  assert.equal(said(h, "sender-key"), false);
  channels.sender.close();
});
