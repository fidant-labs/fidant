import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, fstatSync, statSync } from "node:fs";
import { mkdtemp, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, type TestContext, test } from "node:test";
import type { ClientMessage, IceServer, RefusedReason } from "@fidant/protocol";
import { bundleOf, maxGroupBundleBytes, maxTextBundleBytes } from "@fidant/transfer/bundle";
import { type Field, formFits } from "@fidant/transfer/form";
import { isFrom, MAX_CHUNK_BYTES, MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { createLink, type Link } from "@fidant/transfer/link";
import {
  createRequest,
  joinRequest,
  keyFingerprint,
  type Request,
  type RequestTarget,
} from "@fidant/transfer/request";
import { type FrameChannel, sendFile } from "@fidant/transfer/send-file";
import {
  channelPair,
  type FakePeer,
  type Fakes,
  fakes,
  openInfo,
} from "@fidant/transfer/sender-fakes";
import { MAX_TEXT_BYTES, TEXT_TYPE, textFile } from "@fidant/transfer/text-secret";
import {
  type LinkOptions,
  REQUEST_FORM,
  type Receiver,
  type ReceiverEnd,
  type ReceiverEvent,
  type ReceiverOptions,
  receiveLink,
  receiveRequest,
  SECRET_FORM,
} from "./receiver.ts";

const SERVERS: IceServer[] = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

type Run = Fakes & { receiver: Receiver; events: ReceiverEvent[] };
type Harness = Run & { request: Request };

/** Every wait shortened. save-file.test.ts covers the real mark; here it would start a program for every file. */
const DELAYS = {
  busy: 1,
  starting: 1,
  hostGoneGrace: 1,
  senderBack: 50,
  linger: 1,
  closeWait: 1,
  repark: () => 1,
};
const mark = async () => {};

let dir = "";
let harness: Run | undefined;
/** Closes each sender's channel that send() opened. */
const closers: (() => void)[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-receiver-"));
});

afterEach(async () => {
  await harness?.receiver.stop();
  harness = undefined;
  // A sender under way holds an interval, which would keep the process of a failed test alive.
  for (const close of closers.splice(0)) {
    close();
  }
  await rm(dir, { recursive: true, force: true });
});

/** Taken before any test mocks setTimeout, so `until` waits in real time under `t.mock.timers`. */
const realSetTimeout = setTimeout;

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => realSetTimeout(resolve, 2));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function start(
  onEvent?: (event: ReceiverEvent) => void,
  options: Pick<
    ReceiverOptions,
    | "confirm"
    | "ask"
    | "group"
    | "listed"
    | "maxSize"
    | "delays"
    | "fields"
    | "from"
    | "mark"
    | "limit"
    | "showSecret"
  > & {
    /** The test's folder by default; null holds the answer in memory. */
    folder?: string | null;
    /** Another run's request, as a group's receivers share one. */
    request?: Harness["request"];
  } = {},
): Promise<Harness> {
  const f = fakes();
  const request = options.request ?? (await createRequest("https://fidant.test"));
  const events: ReceiverEvent[] = [];
  const receiver = receiveRequest({
    ...f.seams,
    request,
    folder: options.folder === null ? undefined : (options.folder ?? dir),
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    onEvent: (event) => {
      events.push(event);
      onEvent?.(event);
    },
    ...(options.fields && { fields: options.fields }),
    ...(options.from && { from: options.from }),
    ...(options.confirm && { confirm: options.confirm }),
    ...(options.ask && { ask: options.ask }),
    mark: options.mark ?? mark,
    delays: { ...DELAYS, ...options.delays },
    ...(options.group && { group: true }),
    ...(options.listed && { listed: options.listed }),
    ...(options.showSecret && { showSecret: true }),
    ...(options.maxSize !== undefined && { maxSize: options.maxSize }),
    ...(options.limit && { limit: options.limit }),
  });
  const h = { ...f, receiver, request, events };
  harness = h;
  f.open();
  return h;
}

function joins(h: Run): Extract<ClientMessage, { t: "join" }>[] {
  return h.sent.filter((m): m is Extract<ClientMessage, { t: "join" }> => m.t === "join");
}

function lastAttempt(h: Run): string {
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

/** What a sender needs of a pairing. On a send link it waits for no form. */
type Pairing = {
  peer: FakePeer | undefined;
  secret: string;
  attempt: string;
  onLink?: true;
  /** The sender turned the safety number on (0017), and this is its own answer to it. */
  senderSays?: Promise<boolean>;
};

/**
 * Opens the peer's channel and answers the request's form with `items` as a bundle, or with one
 * plain `File` as an older sender does, with the real sendFile. On a send link it offers them at once.
 */
function send(paired: Pairing, items: File | File[], sha256?: Uint8Array, number = "") {
  const file = Array.isArray(items) ? bundleOf(items) : items;
  const channels = channelPair();
  const { sender } = channels;
  const close = sender.close;
  closers.push(() => close.call(sender));
  const forms: Field[][] = [];
  /** Whether each FORM asked for the safety number. */
  const asks: boolean[] = [];
  /** The requester's name in each FORM. */
  const names: string[] = [];
  paired.peer?.onOpen(channels.recipient as unknown as RTCDataChannel, {
    ...openInfo(),
    check: !!paired.senderSays,
    checkNumber: Promise.resolve(number),
  });
  const groups: boolean[] = [];
  const sending = file.arrayBuffer().then((bytes) => {
    const payload = {
      file,
      from: "Anna",
      sha256: Promise.resolve(sha256 ?? createHash("sha256").update(Buffer.from(bytes)).digest()),
    };
    return sendFile({
      channel: channels.sender as unknown as FrameChannel,
      maxMessageSize: 65536,
      ...(paired.onLink
        ? payload
        : {
            form: async (
              fields: Field[],
              _signal: AbortSignal,
              group: boolean,
              asked: boolean,
              requester: string,
            ) => {
              forms.push(fields);
              groups.push(group);
              asks.push(asked);
              names.push(requester);
              return payload;
            },
          }),
      ...(paired.senderSays && { confirm: paired.senderSays }),
      secret: paired.secret,
      attempt: paired.attempt,
      signal: new AbortController().signal,
      onAccepted: () => {},
      onProgress: () => {},
    });
  });
  // The sender closes the channel after DECLINE or RECEIPT.
  void sending.then(
    () => channels.sender.close(),
    () => {},
  );
  return { sending, channels, forms, groups, asks, names };
}

test("parks a join with wait and says it waits", async () => {
  const h = await start();
  assert.deepEqual(joins(h), [
    { t: "join", link: h.request.linkId, attempt: lastAttempt(h), wait: true },
  ]);
  assert.deepEqual(told(h), [{ type: "waiting" }]);
});

test("saves a checked file, reports the sender's key and the offer, and closes the socket", async () => {
  const h = await start();
  const paired = await pair(h);
  const { sending, forms, groups, asks, names } = send(paired, [
    new File(["hello there"], "report.txt"),
  ]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(forms, [REQUEST_FORM], "one FORM: a file field labelled File");
  assert.deepEqual(asks, [false], "no safety number without confirm");
  assert.deepEqual(groups, [false]);
  assert.deepEqual(names, [""], "no name without from");
  assert.equal(await readFile(join(dir, "report.txt"), "utf8"), "hello there");
  const key = h.events.find((e) => e.type === "sender-key");
  assert.equal(key?.type === "sender-key" && key.fingerprint.length, 22);
  assert.ok(
    h.events.some(
      (e) =>
        e.type === "offer" &&
        e.files[0]?.name === "report.txt" &&
        e.size === 11 &&
        e.from === "Anna",
    ),
  );
  assert.equal(paired.peer?.relayFromStart, false);
  assert.ok(h.closes() > 0);
  assert.equal(paired.peer?.closed, true);
});

test("FORM carries the requester's name, also beside the safety number", async () => {
  const h = await start(undefined, { from: "Bo Ek", confirm: async () => true });
  const { sending, asks, names } = send(
    await pair(h),
    [new File(["hello there"], "report.txt")],
    undefined,
    "123456",
  );
  assert.equal((await h.receiver.done).type, "saved");
  await sending;
  assert.deepEqual(asks, [true]);
  assert.deepEqual(names, ["Bo Ek"]);
});

test("the fixed forms fit beside any valid name", () => {
  // JSON writes a lone surrogate as 6 bytes, the most any character of a name takes.
  const from = "\ud800".repeat(MAX_FROM_LENGTH);
  assert.ok(isFrom(from));
  for (const form of [REQUEST_FORM, SECRET_FORM]) {
    assert.ok(formFits(form, from));
  }
});

test("a checksum that doesn't match ends as failed and removes the file", async () => {
  const h = await start();
  const paired = await pair(h);
  send(paired, [new File(["hello"], "report.txt")], new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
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
      paired.peer?.onClose("connection-failed");
      channels.sender.close();
      throw new Error("channel closed");
    }
    sendFrame(data);
  };
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
  // Nothing is left to continue after END (0133 point 5).
  assert.equal(said(h, "dropped"), false);
  await joinsNoMore(h, 1);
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
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  await sending;
  assert.ok(gone, "host-gone arrived before the offer");
  assert.equal(joins(h).length, before, "no new join");
});

test("a file whose mark fails is saved, and its offer says so", async () => {
  const h = await start(undefined, {
    mark: async () => {
      throw new Error("no marks here");
    },
  });
  const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  await sending;
  assert.deepEqual(
    h.events.filter((e) => e.type === "offer"),
    [
      {
        type: "offer",
        files: [{ name: "report.txt", size: 11 }],
        size: 11,
        from: "Anna",
        unmarked: true,
      },
    ],
  );
});

for (const how of ["stop", "a connection lost in a group"] as const) {
  test(`${how} while the mark is being set removes the file`, async () => {
    const marking = Promise.withResolvers<void>();
    const h = await start(undefined, { mark: () => marking.promise, group: how !== "stop" });
    const { channels } = send(await pair(h), [new File(["hello there"], "report.txt")]);
    await until(() => existsSync(join(dir, "report.txt")), "the file");
    let over = false;
    void h.receiver.done.then(() => {
      over = true;
    });
    if (how === "stop") {
      void h.receiver.stop();
    }
    channels.sender.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(over, false, "the run waits for the mark, so it can remove the file");
    // Ctrl-C reaches xattr too, so the mark fails.
    marking.reject(new Error("killed"));
    assert.deepEqual(
      await h.receiver.done,
      how === "stop" ? { type: "stopped" } : { type: "error", problem: "lost" },
    );
    assert.deepEqual(await readdir(dir), []);
    if (how === "stop") {
      assert.ok(!h.events.some((e) => e.type === "offer"));
    }
  });
}

test("a connection lost while the mark is being set continues the file once it is", async () => {
  const marking = Promise.withResolvers<void>();
  const h = await start(undefined, { mark: () => marking.promise });
  const first = await pair(h);
  const { channels } = send(first, [big()]);
  await until(() => existsSync(bigPath()), "the file");
  channels.sender.close();
  marking.resolve();
  await rejoins(h, 1);
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(times(h, "offer"), 1);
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

test("a bundle of two items fails as a mismatch and makes no file", async () => {
  const h = await start();
  const paired = await pair(h);
  const { channels } = send(paired, [new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "mismatch" });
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
    h.events.some((e) => e.type === "offer" && e.files[0]?.name === "big.bin" && e.size === size),
    "the offer names the manifest's item",
  );
  await h.receiver.stop();
  channels.sender.close();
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
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "second.txt")] });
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
  assert.deepEqual(
    h.events.slice(0, 6).map((event) => event.type),
    [
      "server-connecting",
      "server-back",
      "waiting",
      "server-lost",
      "server-connecting",
      "server-back",
    ],
  );
});

test("a socket that drops during the transfer says nothing of the server", async () => {
  const { h, ended } = await deliver({
    group: false,
    onEvent: (event) => event.type === "offer" && harness?.drop(),
  });
  await until(ended, "the end");
  assert.equal((await h.receiver.done).type, "saved");
  assert.equal(said(h, "server-lost"), false);
});

test("the open channel and the run's end each say that the run needs the server no more", async () => {
  let atOffer = false;
  const { ended } = await deliver({
    group: false,
    onEvent: (event) => {
      if (event.type === "offer") {
        atOffer = !!harness && said(harness, "server-done");
      }
    },
  });
  await until(ended, "the end");
  assert.ok(atOffer);
  const stopped = await start();
  await stopped.receiver.stop();
  assert.equal(stopped.events.at(-1)?.type, "server-done");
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
  // A peer that closes while we ask is kept: no new join and no end until the refusal.
  peerCloses(h);
  await joinsNoMore(h, 1);
  assert.equal(first.peer?.closed, false);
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

const hostGone = (h: Run) => h.receive({ t: "host-gone" });
const peerCloses = (h: Run) => h.peers.at(-1)?.onClose("connection-failed");

type Question = { number: string; signal: AbortSignal; answer: (matches: boolean) => void };

/** A run with `confirm`, whose questions the test answers. */
async function startAsking(maxSize?: number): Promise<{ h: Harness; questions: Question[] }> {
  const questions: Question[] = [];
  const h = await start(undefined, {
    confirm: (number, signal) =>
      new Promise((answer) => {
        questions.push({ number, signal, answer });
      }),
    ...(maxSize !== undefined && { maxSize }),
  });
  return { h, questions };
}

/** Sends `name` on the pairing and resolves once its offer went out and had time to be answered. */
async function offer(
  paired: Awaited<ReturnType<typeof pair>>,
  name: string,
  number: string,
  content: BlobPart = "hello there",
) {
  const sent = send(paired, [new File([content], name)], undefined, number);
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

/** The sender leaves, or with `how` its connection ends another way, and the request parks again. */
async function leave<H extends Run>(h: H, how: (h: H) => void = hostGone) {
  const before = joins(h).length;
  how(h);
  await until(() => {
    h.open();
    return joins(h).length === before + 1;
  }, "a new join");
}

/** Every event but those about the server, which each open of the fake socket gives. */
const told = (h: Run) => h.events.filter((e) => !e.type.startsWith("server-"));
const said = (h: Run, type: ReceiverEvent["type"]) => h.events.some((e) => e.type === type);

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
  assert.deepEqual(told(h), [{ type: "waiting" }, { type: "paired" }]);
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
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

for (const [late, what, how] of [
  [true, "left", hostGone],
  [false, "left", hostGone],
  [true, "dropped", peerCloses],
  [false, "dropped", peerCloses],
] as const) {
  test(`a late ${late ? "match" : "differs"} for a sender that ${what} changes nothing, and the next sender is asked about`, async () => {
    const { h, questions } = await startAsking();
    const first = await offer(await pair(h), "first.txt", "111 111");
    await leave(h, how);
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
    assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "second.txt")] });
    await sending;
    assert.deepEqual(
      h.events.filter((e) => e.type === "sender-key"),
      [{ type: "sender-key", fingerprint: await keyFingerprint(second.target.jobKey) }],
    );
  });
}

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
  for (const [same, how] of [
    [true, hostGone],
    [false, hostGone],
    [true, peerCloses],
    [false, peerCloses],
  ] as const) {
    const { h, questions } = await startAsking();
    const first = await pair(h);
    first.peer?.onOpen(channelPair().recipient as unknown as RTCDataChannel, openInfo());
    await until(() => questions.length === 1, "the question");
    questions[0]?.answer(true);
    // The answer is in before the sender leaves.
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(said(h, "sender-key"), false, "no accept yet");
    await leave(h, how);
    if (same) {
      const { sending, asks } = send(await pair(h, { target: first.target }), [
        new File(["hello there"], "report.txt"),
      ]);
      assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
      await sending;
      assert.deepEqual(asks, [true], "FORM still asks");
      await rm(join(dir, "report.txt"));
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

type Offered = Parameters<NonNullable<ReceiverOptions["ask"]>>[0];
type SaveQuestion = { offer: Offered; signal: AbortSignal; answer: (save: boolean) => void };

/** A run with `ask`, whose questions the test answers. */
async function startHolding(
  options: Pick<ReceiverOptions, "confirm" | "delays" | "maxSize" | "limit"> = {},
): Promise<{ h: Harness; questions: SaveQuestion[] }> {
  const questions: SaveQuestion[] = [];
  const h = await start(undefined, {
    ...options,
    ask: (offer, signal) =>
      new Promise((answer) => {
        questions.push({ offer, signal, answer });
      }),
  });
  return { h, questions };
}

/** The offer reached `ask`, which on a loaded machine can take longer than `offer` waits. */
const asked = (questions: SaveQuestion[], count: number) =>
  until(() => questions.length === count, "the question about the file");

test("with ask, an offer gets no ACCEPT, pins nobody and makes no file until the answer is yes", async () => {
  const { h, questions } = await startHolding();
  const paired = await pair(h);
  const { sending, asks, frames } = await offer(paired, "report.txt", "");
  assert.deepEqual(asks, [false], "FORM asks for no number");
  await asked(questions, 1);
  assert.deepEqual(
    questions.map((q) => q.offer),
    [
      {
        fingerprint: await keyFingerprint(paired.target.jobKey),
        size: bundleOf([new File(["hello there"], "report.txt")]).size,
        from: "Anna",
      },
    ],
  );
  assert.equal(frames.recipient, 1, "FORM only");
  assert.deepEqual(await readdir(dir), []);
  assert.deepEqual(told(h), [{ type: "waiting" }, { type: "paired" }]);
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.equal(h.events.filter((e) => e.type === "sender-key").length, 1);
});

test("a no to the file sends DECLINE and ends the run as declined, with no file", async () => {
  const { h, questions } = await startHolding();
  const { sending, frames } = await offer(await pair(h), "report.txt", "");
  await asked(questions, 1);
  questions[0]?.answer(false);
  assert.deepEqual(await h.receiver.done, { type: "declined" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(frames.recipient, 2, "FORM and DECLINE");
  assert.equal(said(h, "sender-key"), false);
  assert.deepEqual(await readdir(dir), []);
  assert.equal(joins(h).length, 1);
});

test("a no ends the run as declined even when the sender leaves before DECLINE is out", async () => {
  const { h, questions } = await startHolding();
  const { channels } = await offer(await pair(h), "report.txt", "");
  await asked(questions, 1);
  questions[0]?.answer(false);
  // Enough microtasks for the answer to count, while DECLINE's encryption needs a later task.
  for (let i = 0; i < 10; i++) {
    await null;
  }
  h.receive({ t: "host-gone" });
  let end: ReceiverEnd | undefined;
  void h.receiver.done.then((result) => {
    end = result;
  });
  await until(() => end !== undefined, "the end");
  assert.deepEqual(end, { type: "declined" });
  channels.sender.close();
});

test("a question the terminal ends with a no as the sender leaves declines nothing", async () => {
  const signals: AbortSignal[] = [];
  const h = await start(undefined, {
    ask: (_offer, signal) =>
      new Promise((answer) => {
        signals.push(signal);
        signal.addEventListener("abort", () => answer(false));
      }),
  });
  const first = await offer(await pair(h), "first.txt", "");
  await until(() => signals.length === 1, "the question about the file");
  await leave(h);
  first.channels.sender.close();
  await offer(await pair(h), "second.txt", "");
  await until(() => signals.length === 2, "the question about the next file");
});

for (const late of [true, false]) {
  test(`a late ${late ? "yes" : "no"} for a sender that left changes nothing, and the next offer has its own question`, async () => {
    const { h, questions } = await startHolding();
    const first = await offer(await pair(h), "first.txt", "");
    await asked(questions, 1);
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
    const { sending } = await offer(second, "second.txt", "");
    await asked(questions, 2);
    assert.equal(said(h, "sender-key"), false, "the new offer waits");
    questions[1]?.answer(true);
    assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "second.txt")] });
    await sending;
  });

  test(`a late ${late ? "yes" : "no"} after the connection dropped or the run stopped changes nothing`, async () => {
    for (const stops of [false, true]) {
      const { h, questions } = await startHolding();
      const { channels, frames } = await offer(await pair(h), "report.txt", "");
      await asked(questions, 1);
      const { done } = h.receiver;
      if (stops) {
        void h.receiver.stop();
        assert.equal(questions[0]?.signal.aborted, true, "at once");
      } else {
        channels.sender.close();
        await until(() => !!questions[0]?.signal.aborted, "the question's end");
      }
      questions[0]?.answer(late);
      if (!stops) {
        // The run waits for a sender again (0133 point 8).
        await rejoins(h, 1);
        void h.receiver.stop();
      }
      assert.deepEqual(await done, { type: "stopped" });
      assert.equal(frames.recipient, 1, "FORM only");
      assert.equal(said(h, "sender-key"), false);
      assert.deepEqual(await readdir(dir), []);
      channels.sender.close();
    }
  });
}

test("with confirm and ask, the file is asked about only after the number matched", async () => {
  for (const save of [true, false]) {
    let match = (_matches: boolean) => {};
    const { h, questions } = await startHolding({
      confirm: () =>
        new Promise((answer) => {
          match = answer;
        }),
    });
    const { sending, frames } = await offer(await pair(h), "report.txt", "482 913");
    assert.equal(questions.length, 0, "the number first");
    match(true);
    await asked(questions, 1);
    assert.equal(frames.recipient, 1, "FORM only");
    assert.deepEqual(await readdir(dir), []);
    questions[0]?.answer(save);
    assert.deepEqual(
      await h.receiver.done,
      save ? { type: "saved", paths: [join(dir, "report.txt")] } : { type: "declined" },
    );
    await sending;
    await rm(join(dir, "report.txt"), { force: true });
  }
});

test("numbers that differ, or a sender that leaves before its number is answered, ask nothing about the file", async () => {
  for (const leaves of [true, false]) {
    let match = (_matches: boolean) => {};
    const { h, questions } = await startHolding({
      confirm: () =>
        new Promise((answer) => {
          match = answer;
        }),
    });
    const { channels } = await offer(await pair(h), "report.txt", "482 913");
    if (leaves) {
      await leave(h);
    }
    match(leaves);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(questions.length, 0);
    await h.receiver.stop();
    channels.sender.close();
  }
});

test("a sender whose number matched and who connects again is asked only about its file", async () => {
  let numbers = 0;
  const { h, questions } = await startHolding({
    confirm: async () => {
      numbers++;
      return true;
    },
  });
  const first = await pair(h);
  const { channels } = await offer(first, "report.txt", "482 913");
  await asked(questions, 1);
  await leave(h);
  channels.sender.close();
  const { sending } = await offer(await pair(h, { target: first.target }), "report.txt", "111 111");
  await asked(questions, 2);
  assert.equal(numbers, 1);
  questions[1]?.answer(true);
  assert.equal((await h.receiver.done).type, "saved");
  await sending;
});

/** The sender allows our relay, so the receiver joins again on a new attempt with the freed sender. */
async function refuseWithTurn(h: Harness): Promise<void> {
  const before = joins(h).length;
  h.receive({ t: "refused", reason: "turn" });
  await until(() => {
    h.open();
    return joins(h).length === before + 1;
  }, "the join after the turn refusal");
}

/** Waits past every shortened delay, with the socket open, and checks that no further `join` went out. */
async function joinsNoMore(h: Run, count: number): Promise<void> {
  await new Promise((resolve) => realSetTimeout(resolve, 20));
  h.open();
  assert.equal(joins(h).length, count, "no new join");
}

const isPaired = (event: ReceiverEvent) => event.type === "paired";

test("a group's join and FORM say it is a group's, and paired comes with the sender's key", async () => {
  const h = await start(undefined, { group: true });
  const attempt = lastAttempt(h);
  const { linkId } = h.request;
  assert.deepEqual(joins(h), [{ t: "join", link: linkId, attempt, wait: true, group: true }]);
  h.receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn: false });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(h.events.some(isPaired), false, "joined alone is no pairing");
  const target = await job(h);
  h.receive({ t: "relay", link: linkId, data: target.jobKey });
  await until(() => h.events.some(isPaired), "paired");
  assert.equal(h.peers.length, 1);
  const { sending, forms, groups } = send(
    { peer: h.peers[0], secret: target.link.secret, attempt },
    [new File(["hello there"], "report.txt")],
  );
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  await sending;
  assert.deepEqual(forms, [REQUEST_FORM]);
  assert.deepEqual(groups, [true]);
});

test("a group's bad key ends the run unpaired", async () => {
  const h = await start(undefined, { group: true });
  await pair(h, { key: "not-a-key", expectPeer: false });
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "bad-key" });
  assert.equal(h.events.some(isPaired), false);
});

test("a group's run that isn't paired yet parks again after a dropped socket and after busy", async () => {
  const h = await start(undefined, { group: true });
  h.receive({ t: "refused", reason: "busy" });
  await until(() => joins(h).length === 2, "the join again");
  h.drop();
  await new Promise((resolve) => setTimeout(resolve, 10));
  h.open();
  await until(() => joins(h).length === 3, "a new join");
  assert.ok(joins(h).every((message) => message.group && message.wait));
});

for (const [what, leave] of [
  ["host-gone", (h: Harness) => h.receive({ t: "host-gone" })],
  [
    "host-gone after its peer dropped",
    (h: Harness) => {
      h.peers.at(-1)?.onClose("connection-failed");
      h.receive({ t: "host-gone" });
    },
  ],
  ["a dropped socket", (h: Harness) => h.drop()],
  ["a refusal", (h: Harness) => h.receive({ t: "refused", reason: "drop" })],
  [
    "a drop of its open connection",
    (h: Harness) => {
      openOnly({ peer: h.peers.at(-1) });
      peerCloses(h);
    },
  ],
] as const) {
  test(`${what} ends a group's run once it is paired, with no new join`, async () => {
    const h = await start(undefined, { group: true });
    await pair(h);
    leave(h);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    await joinsNoMore(h, 1);
  });
}

test("a group's run joins again after the sender's turn refusal, and saves its file", async () => {
  const h = await start(undefined, { group: true });
  const first = await pair(h);
  await refuseWithTurn(h);
  assert.deepEqual(joins(h)[1], {
    t: "join",
    link: h.request.linkId,
    attempt: lastAttempt(h),
    wait: true,
    group: true,
  });
  const second = await pair(h, { turn: true, target: first.target });
  assert.equal(second.peer?.relayFromStart, true);
  const { sending } = send(second, [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  await sending;
});

for (const [what, refuse] of [
  ["busy", (h: Harness) => h.receive({ t: "refused", reason: "busy" })],
  ["used", (h: Harness) => h.receive({ t: "refused", reason: "used" })],
  ["starting", (h: Harness) => h.receive({ t: "refused", reason: "starting" })],
  ["a dropped socket", (h: Harness) => h.drop()],
] as const) {
  test(`${what} after the turn refusal's join ends a group's run instead of parking it again`, async () => {
    const h = await start(undefined, { group: true });
    await pair(h);
    await refuseWithTurn(h);
    refuse(h);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    await joinsNoMore(h, 2);
  });
}

test("a group's join after a turn refusal that nobody answers ends instead of staying parked", async (t) => {
  const connect = 60_000;
  const h = await start(undefined, { group: true, delays: { connect } });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await pair(h);
  await refuseWithTurn(h);
  t.mock.timers.tick(connect);
  t.mock.timers.tick(DELAYS.busy);
  t.mock.timers.reset();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  await joinsNoMore(h, 2);
});

/** Delivers one file to a run whose hold lasts 5 s, longer than any wait here, and returns once its sender has closed the channel. */
async function deliver(options: {
  group: boolean;
  delays?: ReceiverOptions["delays"];
  onEvent?: (event: ReceiverEvent) => void;
}): Promise<{ h: Harness; ended: () => boolean }> {
  const { onEvent, group, delays } = options;
  const h = await start(onEvent, { group, delays: { linger: 5000, ...delays } });
  let ended = false;
  void h.receiver.done.then(() => {
    ended = true;
  });
  const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await sending, { type: "receipt", match: true });
  return { h, ended: () => ended };
}

for (const [what, letGo] of [
  ["host-gone", hostGone],
  ["a dropped socket", (h: Harness) => h.drop()],
] as const) {
  test(`a group's run that saved its file says so at once and keeps its socket until ${what}`, async () => {
    const { h, ended } = await deliver({ group: true });
    const saved = { type: "saved", paths: [join(dir, "report.txt")] } as const;
    await until(() => h.events.some((e) => e.type === "saved"), "saved");
    assert.deepEqual(told(h).at(-1), saved);
    await until(() => h.peers[0]?.closed === true, "the peer's close, which waits for no hold");
    assert.equal(h.closes(), 0);
    assert.equal(ended(), false);
    // A stop during the hold cuts neither the file nor the hold.
    void h.receiver.stop();
    assert.equal(h.closes(), 0);
    letGo(h);
    await until(ended, "the end");
    assert.deepEqual(await h.receiver.done, saved);
    assert.equal(h.closes(), 1);
    await joinsNoMore(h, 1);
    assert.equal(await readFile(join(dir, "report.txt"), "utf8"), "hello there");
  });
}

test("a group's run lets a held socket go after the linger", async () => {
  const { h, ended } = await deliver({ group: true, delays: { linger: 50 } });
  assert.equal(h.closes(), 0);
  await until(ended, "the end");
  assert.equal(h.closes(), 1);
});

for (const [what, group, leave] of [
  ["a group's run whose sender's host-gone came first", true, hostGone],
  ["a group's run whose socket dropped during the transfer", true, (h: Run) => h.drop()],
  ["a one-person run", false, () => {}],
] as const) {
  test(`${what} holds no socket after its file`, async () => {
    const { h, ended } = await deliver({
      group,
      onEvent: (event) => {
        if (event.type === "offer" && harness) {
          leave(harness);
        }
      },
    });
    await until(ended, "the end");
    assert.equal((await h.receiver.done).type, "saved");
  });
}

test("a group's run whose checksum doesn't match holds no socket", async () => {
  const h = await start(undefined, { group: true, delays: { linger: 5000 } });
  send(await pair(h), [new File(["hello"], "report.txt")], new Uint8Array(32));
  let ended = false;
  void h.receiver.done.then(() => {
    ended = true;
  });
  await until(() => ended, "the end");
  assert.equal(
    h.events.some((e) => e.type === "saved"),
    false,
  );
});

test("a group's sender that makes no offer in time is cut, and its socket closes at once", async () => {
  const h = await start(undefined, { group: true, delays: { offer: 50, linger: 5000 } });
  const { peer } = await pair(h);
  // The wait for the sender to allow our relay has no deadline of its own.
  h.receive({ t: "turn-up", link: h.request.linkId, attempt: lastAttempt(h) });
  peer?.onSetupStalled?.();
  // until gives up well before the 5 s that a held socket would take.
  let end: ReceiverEnd | undefined;
  void h.receiver.done.then((result) => {
    end = result;
  });
  await until(() => end !== undefined, "the end");
  assert.deepEqual(end, { type: "failed", reason: "too-slow" });
  assert.equal(h.closes(), 1);
  await joinsNoMore(h, 1);
});

test("a group's held dead peer still ends as too-slow", async () => {
  const h = await start(undefined, { group: true, delays: { offer: 50, linger: 5000 } });
  const { peer } = await pair(h);
  h.receive({ t: "turn-up", link: h.request.linkId, attempt: lastAttempt(h) });
  peer?.onSetupStalled?.();
  peerCloses(h);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-slow" });
});

test("a held dead peer after a drop that was accepted still ends as lost", async () => {
  const h = await start(undefined, { delays: { giveUp: 1000 } });
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  const { peer } = await pair(h, { target: first.target });
  h.receive({ t: "turn-up", link: h.request.linkId, attempt: lastAttempt(h) });
  peer?.onSetupStalled?.();
  peerCloses(h);
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
});

test("a group's key after a turn refusal starts the offer limit again", async () => {
  const h = await start(undefined, { group: true, delays: { offer: 500 } });
  const { target } = await pair(h);
  await refuseWithTurn(h);
  await pair(h, { turn: true, target });
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-slow" });
  await joinsNoMore(h, 2);
});

test("a group's offer limit never cuts a file that was accepted in time", async () => {
  const { limit, fire } = limits();
  // A wait of its own, so only the offer limit runs out, not the group's stall limit.
  const offer = 4_321;
  const h = await start(
    (event) => {
      if (event.type === "offer") {
        fire(offer);
      }
    },
    { group: true, delays: { offer }, limit },
  );
  const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  assert.deepEqual(await readdir(dir), ["report.txt"]);
  await sending;
});

test("a one-person run has no limit on the wait for an offer", async () => {
  const h = await start(undefined, { delays: { offer: 1 } });
  const paired = await pair(h);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const { sending } = send(paired, [new File(["hello there"], "report.txt")]);
  assert.equal((await h.receiver.done).type, "saved");
  await sending;
});

test("a group's sender that stalls after the accept gets DECLINE, and its socket waits for host-gone", async (t) => {
  const { limit, fire } = limits();
  const h = await start(undefined, { group: true, delays: { linger: 5000 }, limit });
  const paired = await pair(h);
  const { sending, channels } = send(paired, [new File([new Uint8Array(3_000_000)], "big.bin")]);
  const sendFrame = channels.sender.send.bind(channels.sender);
  // The buffer stops draining after INIT, META and two chunks, so part of the file has arrived.
  let frames = 0;
  t.mock.method(channels.sender, "send", (data: Uint8Array) => {
    frames++;
    sendFrame(data);
  });
  Object.defineProperty(channels.sender, "bufferedAmount", { get: () => (frames < 4 ? 0 : 1e9) });
  await until(() => h.events.some((e) => e.type === "progress" && e.bytes > 0), "part of the file");
  assert.deepEqual(await readdir(dir), ["big.bin"]);
  fire();
  assert.deepEqual(await sending, { type: "declined" });
  await until(() => h.peers[0]?.closed === true, "the peer's close");
  assert.equal(h.closes(), 0, "the socket is held");
  hostGone(h);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-slow" });
  assert.equal(h.closes(), 1);
  assert.deepEqual(await readdir(dir), []);
});

test("a group's offer over the cap is declined before the accept and makes no file", async () => {
  const cap = maxGroupBundleBytes(REQUEST_FORM);
  // The manifest's length varies with the size's digits, which both sizes share.
  const header = bundleOf([new File([new Uint8Array(cap - 100)], "big.bin")]).size - (cap - 100);
  const item = (size: number) => new File([new Uint8Array(size - header)], "big.bin");

  const over = await start(undefined, { group: true });
  const { sending } = send(await pair(over), [item(cap + 1)]);
  assert.deepEqual(await over.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(said(over, "sender-key") || said(over, "offer"), false, "no accept");
  assert.deepEqual(await readdir(dir), []);

  // At the cap, and over it without a group, the offer is taken.
  for (const [group, size] of [
    [true, cap],
    [false, cap + 1],
  ] as const) {
    const h = await start(undefined, { group });
    const { channels } = send(await pair(h), [item(size)]);
    await until(() => h.events.some((e) => e.type === "offer"), "the offer");
    channels.sender.close();
    await h.receiver.stop();
  }
});

test("a run saves a file of exactly maxSize", async () => {
  const h = await start(undefined, { maxSize: 11 });
  const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
  assert.deepEqual(await sending, { type: "receipt", match: true });
});

test("a run never makes a file one byte over maxSize", { timeout: 10_000 }, async () => {
  let made = 0;
  const h = await start(undefined, {
    maxSize: 10,
    mark: async () => {
      made++;
    },
  });
  const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(made, 0, "no file, not one that was removed");
  assert.equal(said(h, "offer"), false);
  assert.deepEqual(await readdir(dir), []);
});

test("a run declines an offer over maxSize and the largest header", async () => {
  const cap = 1000 + maxTextBundleBytes(0);
  const header = bundleOf([new File([new Uint8Array(cap - 100)], "big.bin")]).size - (cap - 100);
  const item = (size: number) => new File([new Uint8Array(size - header)], "big.bin");

  const over = await start(undefined, { maxSize: 1000 });
  const { sending } = send(await pair(over), [item(cap + 1)]);
  assert.deepEqual(await over.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(said(over, "sender-key") || said(over, "offer"), false, "no accept");

  // Up to there, only the manifest tells the file's size.
  const at = await start(undefined, { maxSize: 1000 });
  const { channels } = send(await pair(at), [item(cap)]);
  assert.deepEqual(await at.receiver.done, { type: "failed", reason: "too-big" });
  channels.sender.close();
  assert.equal(said(at, "sender-key"), true, "accepted");
  assert.deepEqual(await readdir(dir), []);
});

for (const size of [1001, 1_000_000]) {
  test(`a group's files of ${size} bytes over maxSize get DECLINE after the accept, and the socket waits for host-gone`, {
    timeout: 10_000,
  }, async () => {
    const h = await start(undefined, { group: true, maxSize: 1000, delays: { linger: 5000 } });
    const { sending, channels } = send(await pair(h), [
      new File([new Uint8Array(size)], "big.bin"),
    ]);
    const { close } = channels.sender;
    channels.sender.close = () => {};
    assert.deepEqual(await sending, { type: "declined" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(h.peers[0]?.closed, false, "the connection stays up, so DECLINE arrives");
    close.call(channels.sender);
    assert.equal(said(h, "sender-key"), true, "accepted first, so that the sender lets go");
    assert.equal(said(h, "offer"), false);
    await until(() => h.peers[0]?.closed === true, "the peer's close");
    assert.equal(h.closes(), 0, "the socket is held");
    hostGone(h);
    assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
    assert.equal(h.closes(), 1);
    assert.deepEqual(await readdir(dir), []);
  });
}

test("a group's offer over what the link takes is declined, and its socket closes at once", {
  timeout: 10_000,
}, async () => {
  const h = await start(undefined, { group: true, maxSize: 1000, delays: { linger: 5000 } });
  const size = maxGroupBundleBytes(REQUEST_FORM);
  const { sending } = send(await pair(h), [new File([new Uint8Array(size)], "big.bin")]);
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(said(h, "sender-key"), false, "never accepted");
  // until gives up well before the 5 s that a held socket would take.
  let ended = false;
  void h.receiver.done.then(() => {
    ended = true;
  });
  await until(() => ended, "the end");
  assert.equal(h.closes(), 1);
});

for (const group of [false, true]) {
  test(`an offer over the limit ends the run as too-big when the connection is lost before DECLINE${group ? ", in a group" : ""}`, async () => {
    const h = await start(undefined, group ? { group } : { maxSize: 10 });
    const size = group ? maxGroupBundleBytes(REQUEST_FORM) : 20_000;
    const { channels } = send(await pair(h), [new File([new Uint8Array(size)], "big.bin")]);
    const sendFrame = channels.recipient.send;
    let frames = 0;
    channels.recipient.send = (data: Uint8Array) => {
      // FORM, then DECLINE.
      if (++frames === 2) {
        channels.sender.close();
        throw new Error("closed");
      }
      sendFrame(data);
    };
    assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
    assert.equal(frames, 2);
  });
}

test("with confirm, the number is answered before an offer over maxSize is declined", async () => {
  const { h, questions } = await startAsking(10);
  const { sending, frames } = await offer(
    await pair(h),
    "report.txt",
    "482 913",
    new Uint8Array(20_000),
  );
  assert.equal(questions.length, 1);
  assert.equal(frames.recipient, 1, "FORM only, no DECLINE yet");
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(said(h, "sender-key"), false);
  assert.deepEqual(await readdir(dir), []);
});

test("with ask, an offer that is clearly over maxSize is declined without a question", async () => {
  const { h, questions } = await startHolding({ maxSize: 10 });
  const big = new File([new Uint8Array(20_000)], "big.bin");
  const { sending } = send(await pair(h), [big]);
  // A question would hold the run here until the test times out.
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(questions.length, 0);
});

test("with ask, a file that only the manifest shows to be over maxSize ends the run after a yes", async () => {
  const { h, questions } = await startHolding({ maxSize: 10 });
  const { channels } = send(await pair(h), [new File(["hello there"], "report.txt")]);
  await asked(questions, 1);
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
  channels.sender.close();
  assert.deepEqual(await readdir(dir), []);
});

for (const group of [false, true]) {
  test(`a name with no free number left ends as name${group ? " in a group" : ""}`, async () => {
    for (let n = 0; n < 100; n++) {
      await writeFile(join(dir, n === 0 ? "cv.pdf" : `cv (${n}).pdf`), "taken");
    }
    const h = await start(undefined, { group });
    const { channels } = send(await pair(h), [new File(["hello"], "cv.pdf")]);
    const end = await h.receiver.done;
    channels.sender.close();
    assert.deepEqual(end, { type: "error", problem: "name" });
    assert.equal((await readdir(dir)).length, 100);
  });
}

// The file system's own answers: a path it can't take as a name, and a folder that is gone.
for (const [folder, problem] of [
  ["x".repeat(300), "name"],
  ["gone", "save"],
] as const) {
  test(`a file that can't be made ends as ${problem} for ${problem === "name" ? "ENAMETOOLONG" : "ENOENT"}`, async () => {
    const h = await start(undefined, { folder: join(dir, folder) });
    const { channels } = send(await pair(h), [new File(["hello"], "cv.pdf")]);
    const end = await h.receiver.done;
    channels.sender.close();
    const { cause, ...rest } = end as { cause?: { code?: string } };
    assert.deepEqual(rest, { type: "error", problem });
    assert.equal(cause?.code, problem === "save" ? "ENOENT" : undefined);
  });
}

/** A form of two file fields (0134). */
const TWO_FILES: Field[] = [
  { kind: "file", label: "Signed contract" },
  { kind: "file", label: "ID" },
];

test("a form of two fields saves both files, in the form's order, also with the same name", async () => {
  const h = await start(undefined, { fields: TWO_FILES });
  const { sending, forms } = send(await pair(h), [
    new File(["the contract"], "a.pdf"),
    new File(["the ID"], "a.pdf"),
  ]);
  const paths = [join(dir, "a.pdf"), join(dir, "a (1).pdf")];
  assert.deepEqual(await h.receiver.done, { type: "saved", paths });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(forms, [TWO_FILES]);
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path, "utf8"))), [
    "the contract",
    "the ID",
  ]);
  assert.deepEqual(
    h.events.filter((e) => e.type === "offer"),
    [
      {
        type: "offer",
        files: [
          { name: "a.pdf", size: 12 },
          { name: "a.pdf", size: 6 },
        ],
        size: 18,
        from: "Anna",
      },
    ],
  );
  assert.deepEqual(h.events.filter((e) => e.type === "progress").at(-1), {
    type: "progress",
    bytes: 18,
  });
});

test("maxSize holds for an answer's files together, and no file is made over it", async () => {
  const items = () => [new File(["the contract"], "a.pdf"), new File(["the ID"], "id.pdf")];
  const over = await start(undefined, { fields: TWO_FILES, maxSize: 17 });
  const { channels } = send(await pair(over), items());
  assert.deepEqual(await over.receiver.done, { type: "failed", reason: "too-big" });
  channels.sender.close();
  assert.equal(said(over, "offer"), false);
  assert.deepEqual(await readdir(dir), []);

  const at = await start(undefined, { fields: TWO_FILES, maxSize: 18 });
  const { sending } = send(await pair(at), items());
  const paths = [join(dir, "a.pdf"), join(dir, "id.pdf")];
  assert.deepEqual(await at.receiver.done, { type: "saved", paths });
  await sending;
});

test("one failed mark among several files is said in the offer, and all are saved", async () => {
  let marks = 0;
  const h = await start(undefined, {
    fields: TWO_FILES,
    mark: async () => {
      if (++marks === 2) {
        throw new Error("no marks here");
      }
    },
  });
  const { sending } = send(await pair(h), [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")]);
  const paths = [join(dir, "a.pdf"), join(dir, "b.pdf")];
  assert.deepEqual(await h.receiver.done, { type: "saved", paths });
  await sending;
  assert.equal(marks, 2);
  assert.ok(h.events.some((e) => e.type === "offer" && e.unmarked));
});

test("a stop while the first of several files is being marked makes no other", async () => {
  const marking = Promise.withResolvers<void>();
  let marks = 0;
  const h = await start(undefined, {
    fields: TWO_FILES,
    mark: () => {
      marks++;
      return marking.promise;
    },
  });
  const { channels } = send(await pair(h), [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")]);
  await until(() => marks === 1, "the first mark");
  const stopped = h.receiver.stop();
  channels.sender.close();
  marking.resolve();
  assert.deepEqual(await stopped, { type: "stopped" });
  assert.equal(marks, 1);
  assert.deepEqual(await readdir(dir), []);
});

const secretItem = textFile("the code is 1234") as File;

test("a saved secret is marked too", async () => {
  const h = await start(undefined, {
    fields: SECRET_FORM,
    mark: async () => {
      throw new Error("no marks here");
    },
  });
  const { sending } = send(await pair(h), [secretItem]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "secret.txt")] });
  await sending;
  assert.ok(h.events.some((e) => e.type === "offer" && e.unmarked));
});

for (const [what, items] of [
  ["one file", [new File(["a"], "a.txt")]],
  ["one text", [secretItem]],
  ["a file and a text", [new File(["a"], "a.txt"), secretItem]],
  ["two texts", [secretItem, secretItem]],
  ["three files", ["a", "b", "c"].map((name) => new File([name], name))],
] as const) {
  test(`${what} for a form of two files ends as a mismatch before any file is made`, async () => {
    // A try to make a file in a folder that doesn't exist would end as `save`.
    const h = await start(undefined, { fields: TWO_FILES, folder: join(dir, "gone") });
    const { channels } = send(await pair(h), [...items]);
    const end = await h.receiver.done;
    channels.sender.close();
    assert.deepEqual(end, { type: "failed", reason: "mismatch" });
    assert.equal(
      h.events.some((e) => e.type === "offer"),
      false,
    );
  });
}

test("a second file that can't be made removes the first", async () => {
  for (let n = 0; n < 100; n++) {
    await writeFile(join(dir, n === 0 ? "cv.pdf" : `cv (${n}).pdf`), "taken");
  }
  const h = await start(undefined, { fields: TWO_FILES });
  const { channels } = send(await pair(h), [
    new File(["first"], "a.pdf"),
    new File(["second"], "cv.pdf"),
  ]);
  const end = await h.receiver.done;
  channels.sender.close();
  assert.deepEqual(end, { type: "error", problem: "name" });
  assert.equal((await readdir(dir)).length, 100);
});

test("a second file that can't be closed removes the first, which was", async (t) => {
  const h = await start(undefined, { fields: TWO_FILES });
  const probe = await open(dir);
  const handles = Object.getPrototypeOf(probe) as typeof probe;
  await probe.close();
  const { write } = handles;
  const second = join(dir, "b.pdf");
  let failed = false;
  // `close` is each handle's own, so it is replaced on the second file's, at its first write.
  t.mock.method(handles, "write", function (this: typeof probe, ...args: Parameters<typeof write>) {
    if (existsSync(second) && statSync(second).ino === fstatSync(this.fd).ino) {
      const close = this.close;
      this.close = async () => {
        await close();
        if (!failed) {
          failed = true;
          assert.equal(statSync(join(dir, "a.pdf")).size, 5, "the first is complete");
          throw new Error("EIO");
        }
      };
    }
    return write.apply(this, args);
  });
  const { channels } = send(await pair(h), [
    new File(["first"], "a.pdf"),
    new File(["second"], "b.pdf"),
  ]);
  const end = await h.receiver.done;
  channels.sender.close();
  assert.ok(failed);
  assert.deepEqual(end, { type: "error", problem: "save", cause: new Error("EIO") });
  assert.deepEqual(await readdir(dir), []);
});

test("a checksum that doesn't match removes every file", async () => {
  const h = await start(undefined, { fields: TWO_FILES });
  const files = ["a.pdf", "b.pdf"].map((name) => new File([name], name));
  send(await pair(h), files, new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.deepEqual(await readdir(dir), []);
});

for (const [what, cut, end] of [
  [
    "a lost connection",
    (_h: Harness, close: () => void) => close(),
    { type: "error", problem: "lost" },
  ],
  ["a stop", (h: Harness) => void h.receiver.stop(), { type: "stopped" }],
] as const) {
  for (const group of [false, true]) {
    test(`${what} during the second file removes both${group ? ", and no other submission's" : ""}`, async () => {
      await writeFile(join(dir, "a.pdf"), "another submission's");
      // Without `group` the CLI waits for a lost sender first (0133).
      const h = await start(undefined, { fields: TWO_FILES, group, delays: { giveUp: 1 } });
      const { channels } = send(await pair(h), [
        new File(["first"], "a.pdf"),
        // More than the credit window, so a sender that gets no more CREDIT can't reach END.
        new File([new Uint8Array(16 << 20)], "b.pdf"),
      ]);
      const [first, second] = [join(dir, "a (1).pdf"), join(dir, "b.pdf")];
      const sendFrame = channels.recipient.send;
      channels.recipient.send = (data: Uint8Array) => {
        if (!existsSync(second)) {
          sendFrame(data);
        }
      };
      await until(() => existsSync(second) && statSync(second).size > 0, "the second file");
      assert.equal(await readFile(first, "utf8"), "first");
      cut(h, () => channels.sender.close());
      assert.deepEqual(await h.receiver.done, end);
      channels.sender.close();
      assert.equal(said(h, "dropped"), end.type === "error" && !group);
      assert.deepEqual(await readdir(dir), ["a.pdf"]);
      assert.equal(await readFile(join(dir, "a.pdf"), "utf8"), "another submission's");
    });
  }
}

test("a group's cap is that of its own form", async () => {
  const cap = maxGroupBundleBytes(TWO_FILES);
  const half = new Uint8Array(1 << 24);
  const header = bundleOf([new File([half], "a"), new File([half], "b")]).size - 2 * half.length;
  for (const over of [0, 1]) {
    const h = await start(undefined, { fields: TWO_FILES, group: true });
    const { channels } = send(await pair(h), [
      new File([half], "a"),
      new File([new Uint8Array(cap - header - half.length + over)], "b"),
    ]);
    if (over) {
      assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
    } else {
      await until(() => h.events.some((e) => e.type === "offer"), "the offer");
      channels.sender.close();
      await h.receiver.done;
    }
  }
});

// A drop before the accept (0133 point 8).

/** Opens the pairing's channel; its sender offers nothing. */
function openOnly({ peer }: Pick<Paired, "peer">) {
  const channels = channelPair();
  peer?.onOpen(channels.recipient as unknown as RTCDataChannel, openInfo());
  return { channels };
}
type Opened = ReturnType<typeof openOnly>;

const DROPS = [
  ["its channel closes", (_h: Run, { channels }: Opened) => channels.sender.close()],
  ["its peer closes", peerCloses],
  ["the sender refuses with turn", (h: Run) => refusal(h, "turn")],
  ["the sender refuses with drop", (h: Run) => refusal(h, "drop")],
  [
    "its peer closes and the sender leaves",
    (h: Run, { channels }: Opened) => {
      peerCloses(h);
      hostGone(h);
      channels.sender.close();
    },
  ],
  [
    "its peer closes after the socket dropped",
    (h: Run) => {
      h.drop();
      peerCloses(h);
    },
  ],
] as const;

for (const [what, lose] of DROPS) {
  test(`a connection that opened waits again before the accept when ${what}`, async () => {
    const h = await start();
    const first = await pair(h);
    lose(h, openOnly(first));
    await rejoins(h, 1);
    const [a, b] = joins(h);
    assert.deepEqual(b, { ...a, attempt: b?.attempt }, "the same join, with wait");
    assert.notEqual(b?.attempt, a?.attempt, "a new attempt");
    assert.equal(first.peer?.closed, true);
    // Nothing is pinned yet: another sender's key is taken.
    const { sending } = send(await pair(h), [new File(["hello there"], "report.txt")]);
    assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
    await sending;
    assert.equal(said(h, "dropped"), false, "no file was under way");
  });
}

test("only 4 drops in a row before the accept wait again, whatever ends the connection", async () => {
  const h = await start();
  for (const [i, [, lose]] of DROPS.slice(0, 4).entries()) {
    const opened = openOnly(await pair(h));
    await leave(h, () => lose(h, opened));
    assert.equal(joins(h).length, 2 + 2 * i);
    // A sender that leaves doesn't count, and doesn't start the count over.
    openOnly(await pair(h));
    await leave(h);
  }
  const before = joins(h).length;
  openOnly(await pair(h));
  peerCloses(h);
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  await joinsNoMore(h, before);
});

for (const group of [false, true]) {
  test(`a drop before the accept holds the socket until the server says the sender left${group ? ", in a group too" : ", and doesn't count then"}`, async () => {
    // A submit page closes its connection before it lets go of the link: a socket that closes in
    // between has the server pair the sender that leaves with the next join.
    const h = await start(undefined, { group, delays: { hostGoneGrace: 5000 } });
    for (let visit = 0; visit < (group ? 1 : 6); visit++) {
      const { channels } = openOnly(await pair(h));
      const closes = h.closes();
      const before = joins(h).length;
      channels.sender.close();
      peerCloses(h);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(h.closes(), closes, "the socket is held");
      assert.equal(joins(h).length, before);
      if (group) {
        hostGone(h);
        assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
      } else {
        await leave(h);
      }
    }
  });
}

test("a channel that stayed open starts the count of drops over", async () => {
  const h = await start(undefined, { delays: { steady: 5 } });
  for (let drop = 0; drop < 6; drop++) {
    openOnly(await pair(h));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await leave(h, peerCloses);
  }
});

test("before the accept, busy from the sender is retried only after a drop", async (t) => {
  const joinedThenBusy = (h: Harness) => {
    const { linkId } = h.request;
    const attempt = lastAttempt(h);
    h.receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn: false });
    refusal(h, "busy");
  };
  const connect = 60_000;
  const h = await start(undefined, { delays: { connect } });
  openOnly(await pair(h));
  await leave(h, peerCloses);
  const attempt = lastAttempt(h);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const before of [2, 3]) {
    joinedThenBusy(h);
    t.mock.timers.tick(DELAYS.busy);
    await rejoins(h, before);
    assert.equal(lastAttempt(h), attempt, "the same attempt");
  }
  // The connect timeout of the refused pairing must not end the wait.
  t.mock.timers.tick(connect);
  t.mock.timers.tick(DELAYS.busy);
  t.mock.timers.reset();
  assert.equal(joins(h).length, 4);
  send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });

  const fresh = await start();
  joinedThenBusy(fresh);
  assert.deepEqual(await fresh.receiver.done, { type: "error", problem: "server" });
});

for (const [what, lose] of [
  ["its peer closes", peerCloses],
  ["the sender refuses with drop", (h: Harness) => refusal(h, "drop")],
] as const) {
  test(`a connection that never opened ends the run before the accept when ${what}, and after a drop counts as another`, async () => {
    const fresh = await start();
    await pair(fresh);
    lose(fresh);
    assert.deepEqual(await fresh.receiver.done, { type: "error", problem: "lost" });
    await joinsNoMore(fresh, 1);

    const h = await start();
    openOnly(await pair(h));
    await leave(h, peerCloses);
    for (let drop = 2; drop <= 4; drop++) {
      await pair(h);
      await leave(h, lose);
    }
    await pair(h);
    lose(h);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    await joinsNoMore(h, 5);
  });
}

test("after a drop, a sender the server still lists but that sends no key is waited for again", async (t) => {
  const connect = 60_000;
  const h = await start(undefined, { delays: { connect } });
  openOnly(await pair(h));
  await leave(h, peerCloses);
  // The server hasn't noticed yet that the sender's network is gone.
  await leave(h, () => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { linkId } = h.request;
    const attempt = lastAttempt(h);
    h.receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn: false });
    t.mock.timers.tick(connect);
    t.mock.timers.tick(DELAYS.busy);
    t.mock.timers.reset();
  });
  send(await pair(h), [new File(["hello there"], "report.txt")]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "report.txt")] });
});

// Continuing a dropped file (0133). The file is four chunks and a bit, and random, so that a chunk
// sent twice or left out fails its checksum.
const BIG = randomBytes(4 * MAX_CHUNK_BYTES + 1000);
const big = () => new File([BIG], "big.bin");
const bigPath = () => join(dir, "big.bin");
/** How many CHUNKs BIG's bundle takes: none is padding only. */
const BIG_CHUNKS = 5;

type Paired = Awaited<ReturnType<typeof pair>>;

/** Sends `items`, BIG last, but loses every frame after INIT, any CHECK, META and `chunks` CHUNKs, and returns once those are in. */
async function sendPart(h: Run, paired: Pairing, chunks: number, items = [big()]) {
  const size = () => (existsSync(bigPath()) ? statSync(bigPath()).size : 0);
  const before = size();
  const sent = send(paired, items);
  const sendFrame = sent.channels.sender.send;
  const through = (paired.senderSays ? 3 : 2) + chunks;
  let frames = 0;
  sent.channels.sender.send = (data: Uint8Array) => {
    if (++frames <= through) {
      sendFrame(data);
    }
  };
  await until(() => frames > through, "the frames that get through");
  await until(
    () => chunks === 0 || size() > before + (chunks - 1) * MAX_CHUNK_BYTES,
    "part of the file",
  );
  // The last write ends.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(said(h, paired.onLink ? "accepted" : "sender-key"), "accepted");
  return sent;
}

/** Waits for the `join` after `before` of them, and checks that only one goes out. */
async function rejoins(h: Run, before: number) {
  await until(() => {
    h.open();
    return joins(h).length > before;
  }, "a new join");
  await joinsNoMore(h, before + 1);
}

/** Sends `items` whole and returns how many frames it took. */
function sendRest(paired: Pairing, items = [big()]) {
  const sent = send(paired, items);
  const sendFrame = sent.channels.sender.send;
  const count = { frames: 0 };
  sent.channels.sender.send = (data: Uint8Array) => {
    count.frames++;
    sendFrame(data);
  };
  return { ...sent, count };
}

const times = (h: Run, type: ReceiverEvent["type"]) =>
  h.events.filter((e) => e.type === type).length;

/** The run saved BIG, and only it, under its own name. */
async function savedBig(h: Run) {
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [bigPath()] });
  assert.deepEqual(await readdir(dir), ["big.bin"]);
  assert.ok(BIG.equals(await readFile(bigPath())), "the same bytes");
}

/** The receiver's limits, which run out only when the test fires them. */
function limits() {
  const running = new Map<() => void, number>();
  return {
    limit: (ms: number, fire: () => void) => {
      const armed = () => fire();
      running.set(armed, ms);
      return () => {
        running.delete(armed);
      };
    },
    /** Runs out every limit still running, or only those of `ms`. */
    fire: (ms?: number) => {
      for (const [run, wait] of [...running]) {
        if (ms === undefined || wait === ms) {
          running.delete(run);
          run();
        }
      }
    },
    running: () => running.size,
  };
}

type Sent = Awaited<ReturnType<typeof sendPart>>;

const refusal = (h: Run, reason: RefusedReason) => h.receive({ t: "refused", reason });

for (const [what, lose] of [
  ["its channel closes", (_h: Harness, { channels }: Sent) => channels.sender.close()],
  ["its peer closes", (h: Harness) => h.peers[0]?.onClose("connection-failed")],
  ["the sender refuses with turn", (h: Harness) => refusal(h, "turn")],
  [
    "the sender refuses with turn and the connection closes",
    (h: Harness, { channels }: Sent) => {
      refusal(h, "turn");
      h.peers[0]?.onClose("connection-failed");
      channels.sender.close();
    },
  ],
  [
    "the connection closes and the sender leaves and refuses with turn",
    (h: Harness, { channels }: Sent) => {
      channels.sender.close();
      h.peers[0]?.onClose("connection-failed");
      hostGone(h);
      refusal(h, "turn");
    },
  ],
  ["the sender refuses with drop", (h: Harness) => refusal(h, "drop")],
  [
    "the connection closes after the socket dropped",
    (h: Harness, { channels }: Sent) => {
      h.drop();
      channels.sender.close();
    },
  ],
  [
    "the socket drops after the connection closed",
    (h: Harness, { channels }: Sent) => {
      h.peers[0]?.onClose("connection-failed");
      h.drop();
      channels.sender.close();
    },
  ],
] as const) {
  test(`a file under way continues on a new attempt when ${what}`, async () => {
    const h = await start();
    const first = await pair(h);
    const part = await sendPart(h, first, 2);
    lose(h, part);
    await rejoins(h, 1);
    const [a, b] = joins(h);
    assert.deepEqual(b, { ...a, attempt: b?.attempt }, "the same join, with wait");
    assert.notEqual(b?.attempt, a?.attempt, "a new attempt");
    assert.equal(h.peers[0]?.closed, true);

    const second = await pair(h, { target: first.target });
    const { sending, count, channels } = sendRest(second);
    // The sender's socket may go while the connection is open.
    hostGone(h);
    // The old attempt's late events mean nothing to the new one.
    h.peers[0]?.onClose("connection-failed");
    part.channels.sender.close();
    await savedBig(h);
    assert.deepEqual(await sending, { type: "receipt", match: true });
    channels.sender.close();
    assert.equal(count.frames, 2 + (BIG_CHUNKS - 2) + 1, "INIT, META, the rest and END");
    assert.deepEqual(
      ["dropped", "resumed", "offer", "sender-key"].map((type) =>
        times(h, type as ReceiverEvent["type"]),
      ),
      [1, 1, 1, 1],
    );
    const progress = h.events.flatMap((e) => (e.type === "progress" ? [e.bytes] : []));
    assert.deepEqual(
      progress,
      progress.toSorted((x, y) => x - y),
      "progress never goes back",
    );
    assert.equal(joins(h).length, 2);
  });
}

test("a drop after the accept and before the manifest continues too", async () => {
  const h = await start();
  const first = await pair(h);
  const { channels } = await sendPart(h, first, 0);
  assert.equal(said(h, "offer"), false, "no manifest");
  channels.sender.close();
  await rejoins(h, 1);
  const { count } = sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(count.frames, 2 + BIG_CHUNKS + 1);
  assert.equal(times(h, "sender-key"), 1);
  assert.equal(times(h, "offer"), 1);
});

test("a drop before END, with every byte in, continues, and END stops the limit", async () => {
  const { limit, fire } = limits();
  const h = await start(
    (event) => {
      if (event.type === "resumed") {
        // The limit stopped, so running it out now ends nothing.
        fire();
      }
    },
    { limit },
  );
  const first = await pair(h);
  const { channels } = await sendPart(h, first, BIG_CHUNKS);
  channels.sender.close();
  await rejoins(h, 1);
  const { count } = sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(count.frames, 3, "INIT, META and END");
  assert.equal(times(h, "resumed"), 1);
});

test("a second drop after a file continued continues it again", async () => {
  const h = await start();
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  const second = await pair(h, { target: first.target });
  (await sendPart(h, second, 1)).channels.sender.close();
  await rejoins(h, 2);
  const { count } = sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(count.frames, 2 + (BIG_CHUNKS - 3) + 1);
  assert.equal(times(h, "dropped"), 2);
  assert.equal(times(h, "resumed"), 2);
  assert.equal(times(h, "offer"), 1);
});

test("busy from a sender that still holds the old connection sends the same join again", async () => {
  const h = await start();
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  const { linkId } = h.request;
  const attempt = lastAttempt(h);
  for (const before of [2, 3]) {
    h.receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn: false });
    refusal(h, "busy");
    await rejoins(h, before);
    assert.equal(lastAttempt(h), attempt, "the same attempt");
  }
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(h.closes(), 2, "one socket per attempt");
});

test("a new attempt that doesn't connect is followed by another", async (t) => {
  const connect = 60_000;
  const h = await start(undefined, { delays: { connect } });
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  const failures: (() => void)[] = [
    () => h.peers.at(-1)?.onClose("connection-failed"),
    () => refusal(h, "drop"),
    () => refusal(h, "turn"),
    () => hostGone(h),
    () => h.drop(),
  ];
  for (const [i, fail] of failures.entries()) {
    await pair(h, { target: first.target });
    fail();
    await until(() => {
      h.open();
      return joins(h).length === i + 3;
    }, `the join after failure ${i}`);
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await pair(h, { target: first.target });
  // Nothing: the connect timeout, then the busy pause before the next attempt.
  await leave(h, () => {
    t.mock.timers.tick(connect);
    t.mock.timers.tick(DELAYS.busy);
    t.mock.timers.reset();
  });
  assert.equal(new Set(joins(h).map((j) => j.attempt)).size, joins(h).length, "new attempts");
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(times(h, "dropped"), 1, "one drop");
  assert.equal(times(h, "resumed"), 1);
});

test("an attempt that never opened is followed after a pause, one that opened at once", async () => {
  const h = await start(undefined, { delays: { busy: 200 } });
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await until(() => {
    h.open();
    return joins(h).length === 2;
  }, "a new join");
  await pair(h, { target: first.target });
  h.peers.at(-1)?.onClose("connection-failed");
  // A real wait, shorter than the pause: the third join must not come before it.
  await new Promise((resolve) => setTimeout(resolve, 100));
  h.open();
  assert.equal(joins(h).length, 2, "not before the pause");
  await until(() => {
    h.open();
    return joins(h).length === 3;
  }, "the next join");
});

test("a drop that nobody comes back from ends as lost after the limit and removes the file", async () => {
  const h = await start(undefined, { delays: { giveUp: 100 } });
  (await sendPart(h, await pair(h), 2)).channels.sender.close();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
  assert.equal(times(h, "dropped"), 1);
  await joinsNoMore(h, joins(h).length);
});

test("only new bytes stop the limit, and the next drop starts a full one", async () => {
  const { limit, fire } = limits();
  const h = await start(undefined, { limit });
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);

  // Opened, offered and accepted again, but no CHUNK came: the first limit goes on.
  (await sendPart(h, await pair(h, { target: first.target }), 0)).channels.sender.close();
  await rejoins(h, 2);
  assert.equal(times(h, "dropped"), 1);
  assert.equal(times(h, "resumed"), 0);

  // A CHUNK stops it, so running it out now ends nothing.
  const third = await sendPart(h, await pair(h, { target: first.target }), 1);
  fire();
  third.channels.sender.close();
  await rejoins(h, 3);
  assert.equal(times(h, "resumed"), 1);
  assert.equal(times(h, "dropped"), 2);

  // The new drop started a full limit, which ends the run.
  fire();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
  await joinsNoMore(h, 4);
});

for (const [what, wait] of [
  ["as the connection drops", async () => {}],
  ["while the new join waits", (h: Harness) => rejoins(h, 1)],
  [
    "between two attempts",
    async (h: Harness, paired: Paired) => {
      await rejoins(h, 1);
      await pair(h, { target: paired.target });
      h.peers.at(-1)?.onClose("connection-failed");
    },
  ],
] as const) {
  test(`stop ${what} removes the file and joins no more`, async () => {
    const { limit, running } = limits();
    const h = await start(undefined, { delays: { busy: 10 }, limit });
    const paired = await pair(h);
    const { channels } = await sendPart(h, paired, 2);
    h.peers[0]?.onClose("connection-failed");
    await wait(h, paired);
    const before = joins(h).length;
    assert.deepEqual(await h.receiver.stop(), { type: "stopped" });
    assert.deepEqual(await readdir(dir), []);
    assert.equal(running(), 0, "nothing keeps the CLI running");
    channels.sender.close();
    await joinsNoMore(h, before);
  });
}

test("another sender's key after a drop ends as taken and removes the file", async () => {
  const h = await start();
  (await sendPart(h, await pair(h), 2)).channels.sender.close();
  await rejoins(h, 1);
  await pair(h, { expectPeer: false });
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "taken" });
  assert.deepEqual(await readdir(dir), []);
  await joinsNoMore(h, 2);
});

for (const reason of ["used", "unknown"] as const) {
  test(`${reason} after a drop ends as lost and removes the file`, async () => {
    const h = await start();
    (await sendPart(h, await pair(h), 2)).channels.sender.close();
    await rejoins(h, 1);
    refusal(h, reason);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    assert.deepEqual(await readdir(dir), []);
    await joinsNoMore(h, 2);
  });
}

test("with confirm, a file that continues asks about no number", async () => {
  const { h, questions } = await startAsking();
  const first = await pair(h);
  const sending = sendPart(h, first, 2);
  await until(() => questions.length === 1, "the question");
  questions[0]?.answer(true);
  (await sending).channels.sender.close();
  await rejoins(h, 1);
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(questions.length, 1);
});

test("another offer after a drop removes the part and leaves only the new file", async () => {
  const h = await start();
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  const other = randomBytes(2 * MAX_CHUNK_BYTES);
  const { count } = sendRest(await pair(h, { target: first.target }), [
    new File([other], "big.bin"),
  ]);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [bigPath()] });
  assert.deepEqual(await readdir(dir), ["big.bin"]);
  assert.ok(other.equals(await readFile(bigPath())), "the new file from the start");
  assert.equal(count.frames, 2 + 3 + 1);
  assert.equal(times(h, "offer"), 2);
  assert.equal(times(h, "sender-key"), 1, "the same sender");
  assert.equal(times(h, "resumed"), 0);
});

for (const asks of [false, true]) {
  test(`an offer over maxSize after a drop ends the run as too-big and removes the part${asks ? ", with no second question" : ""}`, async () => {
    const maxSize = BIG.length;
    const { h, questions } = asks
      ? await startHolding({ maxSize })
      : { h: await start(undefined, { maxSize }), questions: [] };
    const first = await pair(h);
    const sending = sendPart(h, first, 2);
    if (asks) {
      await asked(questions, 1);
      questions[0]?.answer(true);
    }
    (await sending).channels.sender.close();
    await rejoins(h, 1);
    const over = new File([new Uint8Array(maxSize + maxTextBundleBytes(0))], "over.bin");
    const { sending: second } = sendRest(await pair(h, { target: first.target }), [over]);
    assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
    assert.deepEqual(await second, { type: "declined" });
    assert.equal(questions.length, asks ? 1 : 0);
    assert.equal(times(h, "sender-key"), 1);
    assert.deepEqual(await readdir(dir), []);
  });
}

test("a file that the manifest shows to be over maxSize only after a drop ends as too-big", async () => {
  const h = await start(undefined, { maxSize: BIG.length - 1 });
  const first = await pair(h);
  (await sendPart(h, first, 0)).channels.sender.close();
  await rejoins(h, 1);
  const { channels } = sendRest(await pair(h, { target: first.target }));
  const end = await h.receiver.done;
  channels.sender.close();
  assert.deepEqual(end, { type: "failed", reason: "too-big" });
  assert.deepEqual(await readdir(dir), []);
});

test("a file within maxSize continues after a drop", async () => {
  const h = await start(undefined, { maxSize: BIG.length });
  const first = await pair(h);
  (await sendPart(h, first, 2)).channels.sender.close();
  await rejoins(h, 1);
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(times(h, "resumed"), 1);
});

/** An answer to TWO_FILES whose second file is BIG: its first CHUNK ends inside that one. */
const twoItems = () => [new File(["the contract"], "a.pdf"), big()];

test("an answer of two files continues after a drop during the second", async () => {
  const h = await start(undefined, { fields: TWO_FILES });
  const first = await pair(h);
  (await sendPart(h, first, 2, twoItems())).channels.sender.close();
  await rejoins(h, 1);
  const { sending, count } = sendRest(await pair(h, { target: first.target }), twoItems());
  const paths = [join(dir, "a.pdf"), bigPath()];
  assert.deepEqual(await h.receiver.done, { type: "saved", paths });
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual((await readdir(dir)).sort(), ["a.pdf", "big.bin"]);
  assert.equal(await readFile(join(dir, "a.pdf"), "utf8"), "the contract");
  assert.ok(BIG.equals(await readFile(bigPath())), "the same bytes");
  assert.equal(count.frames, 2 + (BIG_CHUNKS - 2) + 1, "only the rest is sent");
  assert.deepEqual(
    [times(h, "dropped"), times(h, "resumed"), times(h, "offer"), times(h, "sender-key")],
    [1, 1, 1, 1],
  );
});

test("another offer of two files after a drop removes both old ones and saves only the new", async () => {
  const h = await start(undefined, { fields: TWO_FILES });
  const first = await pair(h);
  (await sendPart(h, first, 2, twoItems())).channels.sender.close();
  await rejoins(h, 1);
  assert.deepEqual((await readdir(dir)).sort(), ["a.pdf", "big.bin"], "kept until the new offer");
  sendRest(await pair(h, { target: first.target }), [
    new File(["another contract"], "a.pdf"),
    new File(["the ID"], "id.pdf"),
  ]);
  // Had the old a.pdf still been there, the new one would be "a (1).pdf".
  const paths = [join(dir, "a.pdf"), join(dir, "id.pdf")];
  assert.deepEqual(await h.receiver.done, { type: "saved", paths });
  assert.deepEqual((await readdir(dir)).sort(), ["a.pdf", "id.pdf"]);
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path, "utf8"))), [
    "another contract",
    "the ID",
  ]);
  assert.deepEqual([times(h, "offer"), times(h, "resumed")], [2, 0]);
});

test("with ask, a file that continues is not asked about again", async () => {
  const { h, questions } = await startHolding();
  const first = await pair(h);
  const sending = sendPart(h, first, 2);
  await asked(questions, 1);
  questions[0]?.answer(true);
  (await sending).channels.sender.close();
  await rejoins(h, 1);
  sendRest(await pair(h, { target: first.target }));
  await savedBig(h);
  assert.equal(questions.length, 1);
});

test("with ask, another offer after a drop is asked about, with no limit on the answer but --wait", async () => {
  const { limit, fire } = limits();
  const { h, questions } = await startHolding({ limit });
  const first = await pair(h);
  const sending = sendPart(h, first, 2);
  await asked(questions, 1);
  questions[0]?.answer(true);
  (await sending).channels.sender.close();
  await rejoins(h, 1);
  const other = () => [new File(["another"], "other.txt")];
  const second = sendRest(await pair(h, { target: first.target }), other());
  await asked(questions, 2);
  // The 2 minutes stopped, so running them out now ends nothing.
  fire();
  assert.equal(times(h, "sender-key"), 1, "nothing accepted yet");

  // A drop during the question waits again, as before the first accept.
  second.channels.sender.close();
  await rejoins(h, 2);
  assert.equal(questions[1]?.signal.aborted, true);
  assert.equal(times(h, "dropped"), 1);
  sendRest(await pair(h, { target: first.target }), other());
  await asked(questions, 3);
  // Nothing was accepted again, so no new 2 minutes started.
  fire();
  questions[2]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "saved", paths: [join(dir, "other.txt")] });
  assert.deepEqual(await readdir(dir), ["other.txt"]);
  assert.equal(times(h, "sender-key"), 2, "the accept, which stops --wait, is said again");
});

test("a group's file isn't continued: a drop ends the submission and removes the file", async () => {
  const h = await start(undefined, { group: true });
  (await sendPart(h, await pair(h), 2)).channels.sender.close();
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
  assert.equal(said(h, "dropped"), false);
  await joinsNoMore(h, 1);
});

/** A text item as a sender may write it, under any name. */
const text = (content: string | Uint8Array<ArrayBuffer>, name = "secret.txt") =>
  new File([content], name, { type: TEXT_TYPE });

test("a secret is asked for in a text field and saved as it came, 0600 under our own name", async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0x1b, 0xff]);
  for (const [name, saved] of [
    ["../.ssh/authorized_keys", "secret.txt"],
    ["other.txt", "secret (1).txt"],
  ] as const) {
    const h = await start(undefined, { fields: SECRET_FORM });
    const { sending, forms } = send(await pair(h), [text(bytes, name)]);
    const path = join(dir, saved);
    assert.deepEqual(await h.receiver.done, { type: "saved", paths: [path] });
    assert.deepEqual(await sending, { type: "receipt", match: true });
    assert.deepEqual(forms, [[{ kind: "text", label: "Secret" }]]);
    assert.deepEqual(new Uint8Array(await readFile(path)), bytes);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(
      h.events.some((e) => e.type === "progress"),
      false,
      "its progress would tell its length",
    );
  }
  assert.deepEqual((await readdir(dir)).sort(), ["secret (1).txt", "secret.txt"]);
});

test("without a folder a secret stays in memory until its checksum matched, and no file is made", async (t) => {
  t.mock.method(process, "cwd", () => dir);
  for (const content of ["hunter2\n", ""]) {
    const h = await start(undefined, { fields: SECRET_FORM, folder: null });
    const { sending } = send(await pair(h), [text(content)]);
    const end = await h.receiver.done;
    assert.ok(end.type === "saved" && "secrets" in end);
    assert.equal(new TextDecoder().decode(end.secrets[0]), content);
    assert.deepEqual(await sending, { type: "receipt", match: true });
  }
  const h = await start(undefined, { fields: SECRET_FORM, folder: null });
  const { sending } = send(await pair(h), [text("hunter2")], new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.deepEqual(await sending, { type: "receipt", match: false });
  assert.equal(
    h.events.some((e) => e.type === "saved"),
    false,
  );
  assert.deepEqual(await readdir(dir), []);
});

test("a saved secret whose checksum doesn't match is removed", async () => {
  const h = await start(undefined, { fields: SECRET_FORM });
  send(await pair(h), [text("hunter2")], new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.deepEqual(await readdir(dir), []);
});

test("a file sent to a form that asks for a secret fails as a mismatch and makes no file", async () => {
  for (const folder of [dir, null]) {
    const h = await start(undefined, { fields: SECRET_FORM, folder });
    const { channels } = send(await pair(h), [new File(["hello"], "secret.txt")]);
    assert.deepEqual(await h.receiver.done, { type: "failed", reason: "mismatch" });
    channels.sender.close();
    assert.equal(
      h.events.some((e) => e.type === "offer"),
      false,
    );
    assert.deepEqual(await readdir(dir), []);
  }
});

test("a group's offer over the text form's cap is declined", async () => {
  const cap = 49_156;
  assert.equal(maxGroupBundleBytes(SECRET_FORM), cap);
  for (const [size, reason] of [
    [cap + 1, "too-big"],
    // Taken, and then refused for its manifest, which holds a file where the text goes.
    [cap, "mismatch"],
  ] as const) {
    const h = await start(undefined, { group: true, fields: SECRET_FORM });
    const header = bundleOf([new File([new Uint8Array(size - 100)], "a")]).size - (size - 100);
    const { channels } = send(await pair(h), [new File([new Uint8Array(size - header)], "a")]);
    assert.deepEqual(await h.receiver.done, { type: "failed", reason });
    channels.sender.close();
  }
});

for (const group of [false, true]) {
  const problem = group ? "save" : "name";
  test(`no free secret.txt ends as ${problem}${group ? " in a group, where every later one would fail too" : ""}`, async () => {
    for (let n = 0; n < 100; n++) {
      await writeFile(join(dir, n === 0 ? "secret.txt" : `secret (${n}).txt`), "taken");
    }
    const h = await start(undefined, { group, fields: SECRET_FORM });
    const { channels } = send(await pair(h), [text("hunter2")]);
    assert.deepEqual(await h.receiver.done, {
      type: "error",
      problem,
      ...(group && { cause: new Error("no free file name after (99)") }),
    });
    channels.sender.close();
    assert.equal((await readdir(dir)).length, 100);
  });
}

for (const got of ["nothing", "every byte"] as const) {
  test(`a secret continues after a drop with ${got} of it in, from memory and in its file`, async () => {
    for (const folder of [null, dir]) {
      const h = await start(undefined, { fields: SECRET_FORM, folder });
      const first = await pair(h);
      const { channels } = send(first, [text("hunter2\n")]);
      const sendFrame = channels.sender.send;
      const through = got === "nothing" ? 2 : 3;
      let frames = 0;
      channels.sender.send = (data: Uint8Array) => {
        if (++frames <= through) {
          sendFrame(data);
        }
      };
      await until(() => frames > through, "the frames that get through");
      await until(() => said(h, got === "nothing" ? "sender-key" : "offer"), "what they bring");
      // The last write ends.
      await new Promise((resolve) => setTimeout(resolve, 20));
      channels.sender.close();
      await rejoins(h, 1);
      const { count } = sendRest(await pair(h, { target: first.target }), [text("hunter2\n")]);
      const end = await h.receiver.done;
      assert.equal(count.frames, got === "nothing" ? 4 : 3, "INIT, META, what is left and END");
      assert.ok(end.type === "saved");
      const bytes = "secrets" in end ? end.secrets[0] : await readFile(end.paths[0] ?? "");
      assert.equal(new TextDecoder().decode(bytes), "hunter2\n");
      assert.deepEqual(await readdir(dir), folder === null ? [] : ["secret.txt"]);
      assert.equal(said(h, "progress"), false, "its progress would tell its length");
    }
  });
}

// A form of files, texts and choices (0232).

const MIXED: Field[] = [
  { kind: "text", label: "../IBAN" },
  { kind: "file", label: "ID" },
  { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
  { kind: "choice", label: "Days", multi: true, options: ["Mon", "Tue", "Wed"] },
];
/** An answer to MIXED, its texts under a name the CLI must not use. */
const mixed = (size = "M", days = "Mon\nWed") => [
  text("SE1", "evil.txt"),
  new File(["the ID"], "id.pdf"),
  text(size, "evil.txt"),
  text(days, "evil.txt"),
];

for (const showSecret of [false, true]) {
  test(`a mixed form's texts and picks are ${showSecret ? "handed over" : "saved under their labels"}, and no event tells of them`, async () => {
    const h = await start(undefined, { fields: MIXED, showSecret });
    const { sending, forms } = send(await pair(h), mixed());
    const file = join(dir, "id.pdf");
    const end = await h.receiver.done;
    assert.deepEqual(await sending, { type: "receipt", match: true });
    assert.deepEqual(forms, [MIXED]);
    if (showSecret) {
      assert.ok(end.type === "saved" && "secrets" in end && "paths" in end);
      assert.deepEqual(end.paths, [file]);
      assert.deepEqual(
        end.secrets.map((secret) => new TextDecoder().decode(secret)),
        ["SE1", "M", "Mon\nWed"],
      );
      assert.deepEqual(await readdir(dir), ["id.pdf"]);
    } else {
      const paths = [join(dir, "_._IBAN.txt"), file, join(dir, "Size.txt"), join(dir, "Days.txt")];
      assert.deepEqual(end, { type: "saved", paths });
      assert.deepEqual(await Promise.all(paths.map((path) => readFile(path, "utf8"))), [
        "SE1",
        "the ID",
        "M",
        "Mon\nWed",
      ]);
      assert.ok(paths.every((path) => (statSync(path).mode & 0o777) === 0o600));
    }
    assert.deepEqual(
      h.events.filter((e) => e.type === "offer"),
      [{ type: "offer", files: [{ name: "id.pdf", size: 6 }], size: 6, from: "Anna" }],
    );
    assert.ok(h.events.every((e) => e.type !== "progress" || e.bytes <= 6));
  });
}

for (const [what, items] of [
  ["a pick that isn't an option", mixed("XXL")],
  ["two picks where one is asked for", mixed("S\nM")],
  ["no pick", mixed("")],
  ["a pick that isn't an option in the last field", mixed("M", "Mon\nSun")],
  ["a file where a pick goes", [...mixed().slice(0, 3), new File(["Mon"], "Mon")]],
] as const) {
  for (const group of [false, true]) {
    test(`${what} ${group ? "in a group " : ""}ends as a mismatch, keeps nothing and gets no receipt`, async () => {
      for (const showSecret of [false, true]) {
        const h = await start(undefined, { fields: MIXED, showSecret, group });
        const { channels, sending } = send(await pair(h), [...items]);
        const outcome = sending.then(
          (end) => end.type,
          () => "ended",
        );
        assert.deepEqual(await h.receiver.done, { type: "failed", reason: "mismatch" });
        channels.sender.close();
        assert.notEqual(await outcome, "receipt");
        assert.deepEqual(await readdir(dir), []);
      }
    });
  }
}

for (const showSecret of [false, true]) {
  test(`a mixed form whose picks were ${showSecret ? "held" : "saved"} and checked before a drop continues after it`, async () => {
    const h = await start(undefined, { fields: MIXED, showSecret });
    const first = await pair(h);
    const { channels } = send(first, mixed());
    const sendFrame = channels.sender.send;
    let frames = 0;
    // INIT, META and the only CHUNK get through, but not END.
    channels.sender.send = (data: Uint8Array) => {
      if (++frames <= 3) {
        sendFrame(data);
      }
    };
    await until(() => frames > 3 && said(h, "offer"), "every item");
    // The last write ends.
    await new Promise((resolve) => setTimeout(resolve, 20));
    channels.sender.close();
    await rejoins(h, 1);
    const { count } = sendRest(await pair(h, { target: first.target }), mixed());
    const end = await h.receiver.done;
    assert.equal(count.frames, 3, "INIT, META and END");
    assert.ok(end.type === "saved" && "paths" in end);
    assert.equal(end.paths.length, showSecret ? 1 : 4);
    assert.equal("secrets" in end ? end.secrets.length : 0, showSecret ? 3 : 0);
    assert.equal((await readdir(dir)).length, showSecret ? 1 : 4);
  });
}

test("another answer to a mixed form after a drop removes a checked pick's file too", {
  timeout: 10_000,
}, async () => {
  const h = await start(undefined, { fields: MIXED });
  const first = await pair(h);
  const { channels } = send(first, mixed());
  const sendFrame = channels.sender.send;
  let frames = 0;
  // INIT, META and the only CHUNK get through, but not END.
  channels.sender.send = (data: Uint8Array) => {
    if (++frames <= 3) {
      sendFrame(data);
    }
  };
  await until(() => frames > 3 && said(h, "offer"), "every item");
  // The last write ends.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await readdir(dir)).length, 4, "the first answer's files");
  channels.sender.close();
  await rejoins(h, 1);
  sendRest(await pair(h, { target: first.target }), mixed("S", "Tue"));
  assert.equal((await h.receiver.done).type, "saved");
  assert.equal((await readdir(dir)).length, 4, "only the new answer's files");
  assert.equal(await readFile(join(dir, "Size.txt"), "utf8"), "S");
  assert.equal(await readFile(join(dir, "Days.txt"), "utf8"), "Tue");
});

for (const showSecret of [false, true]) {
  test(`a mixed answer whose sender sends it again is delivered and ${showSecret ? "shown" : "saved"} once`, {
    timeout: 10_000,
  }, async () => {
    const shared = { fields: MIXED, showSecret, group: true, listed: new Map<string, string>() };
    const first = await start(undefined, shared);
    const paired = await pair(first);
    const once = send(paired, mixed());
    assert.deepEqual(await once.sending, { type: "receipt", match: true });
    once.channels.sender.close();
    assert.equal((await first.receiver.done).type, "saved");
    const files = (await readdir(dir)).sort();
    assert.equal(files.length, showSecret ? 1 : 4);
    for (const [items, type] of [
      [mixed(), "repeated"],
      [mixed("S"), "saved"],
    ] as const) {
      const h = await start(undefined, { ...shared, request: first.request });
      const { sending, channels } = send(await pair(h, { target: paired.target }), items);
      assert.deepEqual(await sending, { type: "receipt", match: true });
      channels.sender.close();
      const end = await h.receiver.done;
      assert.equal(end.type, type, "only a changed pick makes it another answer");
      if (type === "repeated") {
        assert.deepEqual(end, { type }, "nothing to print");
        assert.deepEqual((await readdir(dir)).sort(), files);
      }
    }
    assert.equal((await readdir(dir)).length, 2 * files.length);
  });
}

test("a mixed form's checksum that doesn't match removes the files, a checked pick's too", async () => {
  const h = await start(undefined, { fields: MIXED });
  send(await pair(h), mixed(), new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.deepEqual(await readdir(dir), []);
});

test("a mixed form's texts never count against maxSize, whatever their length", async () => {
  const long = "x".repeat(MAX_TEXT_BYTES);
  for (const [maxSize, end, group] of [
    [6, "saved", false],
    [5, "failed", false],
    [6, "saved", true],
    [5, "failed", true],
  ] as const) {
    const h = await start(undefined, { fields: MIXED, maxSize, group });
    const { channels } = send(await pair(h), [text(long), ...mixed().slice(1)]);
    const done = await h.receiver.done;
    assert.equal(done.type, end);
    channels.sender.close();
  }
  assert.equal((await readdir(dir)).length, 8, "only the runs within the limit");
});

test("a group's text with no free name left ends as save, since every later one would fail too", async () => {
  for (let n = 0; n < 100; n++) {
    await writeFile(join(dir, n === 0 ? "Size.txt" : `Size (${n}).txt`), "taken");
  }
  const h = await start(undefined, { group: true, fields: MIXED });
  const { channels } = send(await pair(h), mixed());
  assert.deepEqual(await h.receiver.done, {
    type: "error",
    problem: "save",
    cause: new Error("no free file name after (99)"),
  });
  channels.sender.close();
  assert.equal((await readdir(dir)).length, 100);
});

// A send link (0146).

/** Stands for a sealed offer with the safety number on, which the peer answers at once. */
const NUMBER_ON = "offer with the number on";

type LinkHarness = Run & {
  link: Link;
  /** What the peer got of the sender's signals, all attempts together. */
  relays: string[];
};

async function startLink(
  options: Partial<Pick<LinkOptions, "ask" | "confirm" | "delays" | "maxSize" | "showSecret">> = {},
): Promise<LinkHarness> {
  const f = fakes();
  const link = createLink("https://fidant.test");
  const events: ReceiverEvent[] = [];
  const relays: string[] = [];
  const receiver = receiveLink({
    ...f.seams,
    createPeer: (given) => {
      const peer = f.seams.createPeer(given);
      return Object.assign(peer, {
        handleRelay: async (data: string) => {
          relays.push(data);
          if (data === NUMBER_ON) {
            Object.assign(peer, { answered: true, check: true });
          }
        },
      });
    },
    link,
    folder: dir,
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    onEvent: (event) => events.push(event),
    mark,
    ...options,
    delays: { ...DELAYS, ...options.delays },
  });
  const h = { ...f, receiver, link, events, relays };
  harness = h;
  f.open();
  return h;
}

/** The server pairs the last join with the link's sender. */
function joinedLink(h: LinkHarness, turn = false) {
  const { linkId } = h.link;
  h.receive({ t: "joined", link: linkId, attempt: lastAttempt(h), iceServers: SERVERS, turn });
}

async function pairLink(h: LinkHarness, turn = false): Promise<Pairing> {
  const before = h.peers.length;
  joinedLink(h, turn);
  await until(() => h.peers.length > before, "a peer");
  const { secret } = h.link;
  return { peer: h.peers.at(-1), secret, attempt: lastAttempt(h), onLink: true };
}

/** Checks that each join so far is a plain one, or one with `wait`, as `waits` says. */
function joinsAre(h: LinkHarness, waits: boolean[]) {
  assert.deepEqual(
    joins(h),
    waits.map((wait, i) => ({
      t: "join",
      link: h.link.linkId,
      attempt: joins(h)[i]?.attempt,
      ...(wait && { wait }),
    })),
  );
}

const report = () => new File(["hello there"], "report.txt");
const savedReport = () => ({ type: "saved", paths: [join(dir, "report.txt")] });

test("a send link's file is saved after a plain join, with no sender's key", async () => {
  const h = await startLink();
  joinsAre(h, [false]);
  joinedLink(h);
  // The sender's first signal can come before the link's key is derived.
  h.receive({ t: "relay", link: h.link.linkId, data: "first" });
  assert.equal(h.peers.length, 0);
  await until(() => h.relays.length > 0, "the signal");
  h.receive({ t: "relay", link: h.link.linkId, data: "second" });
  await until(() => h.relays.length > 1, "the next one");
  assert.deepEqual(h.relays, ["first", "second"]);
  const { peers, link } = h;
  // A form would fail the sender, which waits for none.
  const { sending } = send(
    { peer: peers[0], secret: link.secret, attempt: lastAttempt(h), onLink: true },
    [report()],
  );
  assert.deepEqual(await h.receiver.done, savedReport());
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.equal(await readFile(join(dir, "report.txt"), "utf8"), "hello there");
  assert.deepEqual(told(h), [
    { type: "waiting" },
    { type: "paired" },
    { type: "accepted" },
    { type: "offer", files: [{ name: "report.txt", size: 11 }], size: 11, from: "Anna" },
    { type: "progress", bytes: 11 },
    { type: "progress", bytes: 11 },
    savedReport(),
  ]);
  assert.equal(peers[0]?.closed, true);
  assert.ok(h.closes() > 0);
  assert.doesNotMatch(JSON.stringify(h.sent), new RegExp(link.secret));
});

test("a send link's 10 files are saved in the sender's order", async () => {
  const h = await startLink();
  const items = Array.from({ length: 10 }, (_, i) => new File([`file ${i}`], "a.txt"));
  send(await pairLink(h), items);
  const paths = items.map((_, i) => join(dir, i === 0 ? "a.txt" : `a (${i}).txt`));
  assert.deepEqual(await h.receiver.done, { type: "saved", paths });
  for (const [i, path] of paths.entries()) {
    assert.equal(await readFile(path, "utf8"), `file ${i}`);
  }
});

for (const showSecret of [true, false]) {
  test(`a send link's secret among files is ${showSecret ? "handed over" : "saved"}, and no event tells its name or size`, async () => {
    const h = await startLink({ showSecret });
    const items = [
      new File(["first"], "a.txt"),
      text("hunter2", "sender's name.txt"),
      new File(["the second"], "b.txt"),
    ];
    send(await pairLink(h), items);
    const [a, b] = [join(dir, "a.txt"), join(dir, "b.txt")];
    const end = await h.receiver.done;
    if (showSecret) {
      assert.deepEqual(end, { type: "saved", paths: [a, b], secrets: [Buffer.from("hunter2")] });
      assert.deepEqual((await readdir(dir)).sort(), ["a.txt", "b.txt"]);
    } else {
      const secret = join(dir, "secret.txt");
      assert.deepEqual(end, { type: "saved", paths: [a, secret, b] });
      assert.equal(await readFile(secret, "utf8"), "hunter2");
      assert.equal(statSync(secret).mode & 0o777, 0o600);
    }
    assert.equal(await readFile(b, "utf8"), "the second");
    assert.deepEqual(
      h.events.filter((e) => e.type === "offer"),
      [
        {
          type: "offer",
          files: [
            { name: "a.txt", size: 5 },
            { name: "b.txt", size: 10 },
          ],
          size: 15,
          from: "Anna",
        },
      ],
    );
    assert.deepEqual(
      h.events.flatMap((e) => (e.type === "progress" ? [e.bytes] : [])),
      [15, 15],
    );
  });

  test(`a send link's lone secret is ${showSecret ? "handed over" : "saved"} with no file, size or progress told`, async () => {
    const h = await startLink({ showSecret });
    send(await pairLink(h), [text("hunter2", "sender's name.txt")]);
    assert.deepEqual(
      await h.receiver.done,
      showSecret
        ? { type: "saved", secrets: [Buffer.from("hunter2")] }
        : { type: "saved", paths: [join(dir, "secret.txt")] },
    );
    assert.deepEqual(await readdir(dir), showSecret ? [] : ["secret.txt"]);
    assert.deepEqual(
      h.events.filter((e) => e.type === "offer" || e.type === "progress"),
      [{ type: "offer", files: [], size: 0, from: "Anna" }],
    );
  });
}

test("a send link's several secrets are handed over in order, or saved numbered", async () => {
  const items = () => [text("hunter2"), new File(["a file"], "a.txt"), text("swordfish")];
  const shown = await startLink({ showSecret: true });
  send(await pairLink(shown), items());
  const file = join(dir, "a.txt");
  assert.deepEqual(await shown.receiver.done, {
    type: "saved",
    paths: [file],
    secrets: [Buffer.from("hunter2"), Buffer.from("swordfish")],
  });
  await rm(file);
  const saved = await startLink({ showSecret: false });
  send(await pairLink(saved), items());
  const [one, two] = [join(dir, "secret-1.txt"), join(dir, "secret-2.txt")];
  assert.deepEqual(await saved.receiver.done, { type: "saved", paths: [one, file, two] });
  assert.equal(await readFile(one, "utf8"), "hunter2");
  assert.equal(await readFile(two, "utf8"), "swordfish");
  assert.deepEqual(
    saved.events.flatMap((e) => (e.type === "progress" ? [e.bytes] : [])),
    [6, 6],
  );
});

test("numbered secrets never replace a file, or one sent under the same name", async () => {
  const taken = join(dir, "secret-1.txt");
  await writeFile(taken, "mine");
  const saved = await startLink({ showSecret: false });
  send(await pairLink(saved), [
    new File(["a file"], "secret-2.txt"),
    text("hunter2"),
    text("swordfish"),
  ]);
  const [file, one, two] = ["secret-2.txt", "secret-1 (1).txt", "secret-2 (1).txt"].map((name) =>
    join(dir, name),
  );
  assert.deepEqual(await saved.receiver.done, { type: "saved", paths: [file, one, two] });
  assert.equal(await readFile(taken, "utf8"), "mine");
  assert.equal(await readFile(file ?? "", "utf8"), "a file");
  assert.equal(await readFile(one ?? "", "utf8"), "hunter2");
  assert.equal(await readFile(two ?? "", "utf8"), "swordfish");
});

test("maxSize holds for a send link's files together, and none is made over it", async () => {
  const items = () => [new File(["hello "], "a.txt"), new File(["there"], "b.txt")];
  const over = await startLink({ maxSize: 10 });
  const { sending } = send(await pairLink(over), items());
  assert.deepEqual(await over.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(said(over, "offer"), false);
  assert.deepEqual(await readdir(dir), []);

  const at = await startLink({ maxSize: 11 });
  send(await pairLink(at), items());
  const paths = [join(dir, "a.txt"), join(dir, "b.txt")];
  assert.deepEqual(await at.receiver.done, { type: "saved", paths });
});

test("a send link's secrets never count against maxSize, whatever their length", async () => {
  for (const { files, count } of [
    { files: [], count: 10 },
    { files: [new File(["files"], "a.txt")], count: 9 },
  ]) {
    const secrets = Array.from({ length: count }, () => text("x".repeat(MAX_TEXT_BYTES)));
    const h = await startLink({ maxSize: 5, showSecret: true });
    send(await pairLink(h), [...files, ...secrets]);
    const end = await h.receiver.done;
    assert.ok(end.type === "saved" && "secrets" in end);
    assert.equal(end.secrets.length, count);
  }
  assert.deepEqual(await readdir(dir), ["a.txt"]);
});

test("a send link's offer that is clearly over maxSize is declined without a question", async () => {
  let asked = 0;
  const h = await startLink({
    maxSize: 1000,
    ask: async () => {
      asked++;
      return true;
    },
  });
  const file = new File([new Uint8Array(1001 + maxTextBundleBytes(10))], "big.bin");
  const { sending } = send(await pairLink(h), [file]);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "too-big" });
  assert.deepEqual(await sending, { type: "declined" });
  assert.equal(asked, 0);
  assert.equal(said(h, "accepted"), false);
  assert.deepEqual(await readdir(dir), []);
});

test("progress while a file arrives leaves out the secret before it", async () => {
  const h = await startLink();
  const { channels } = await sendPart(h, await pairLink(h), 1, [text("x".repeat(5000)), big()]);
  const progress = h.events.flatMap((e) => (e.type === "progress" ? [e.bytes] : []));
  assert.deepEqual(progress, [statSync(bigPath()).size]);
  await h.receiver.stop();
  channels.sender.close();
  assert.deepEqual(await readdir(dir), []);
});

test("a send link's checksum that doesn't match removes the files and hands over no secret", async () => {
  const h = await startLink({ showSecret: true });
  send(await pairLink(h), [report(), text("hunter2")], new Uint8Array(32));
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "checksum" });
  assert.equal(said(h, "saved"), false);
  assert.deepEqual(await readdir(dir), []);
});

for (const problem of ["unknown", "used", "busy"] as const) {
  test(`${problem} for a send link ends the run at once, from the server or the sender`, async () => {
    for (const joined of [false, true]) {
      const h = await startLink();
      if (joined) {
        await pairLink(h);
      }
      refusal(h, problem);
      assert.deepEqual(await h.receiver.done, { type: "error", problem });
      await joinsNoMore(h, 1);
    }
  });
}

test("a refusal after the sender's first signal is a lost connection, not a link in use, used or unknown", async () => {
  const signal = (h: LinkHarness) => h.receive({ t: "relay", link: h.link.linkId, data: "signal" });
  for (const reason of ["busy", "used", "unknown", "starting"] as const) {
    const h = await startLink();
    await pairLink(h);
    signal(h);
    refusal(h, reason);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "connect" }, reason);
    await joinsNoMore(h, 1);
  }
  // After a drop it counts as another one, where a `busy` before the signal would not.
  const h = await startLink();
  openOnly(await pairLink(h));
  await leave(h, peerCloses);
  for (let drop = 1; drop < 4; drop++) {
    await pairLink(h);
    signal(h);
    await leave(h, () => refusal(h, "busy"));
  }
  await pairLink(h);
  signal(h);
  refusal(h, "busy");
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  await joinsNoMore(h, 5);
});

test("starting sends a send link's same plain join again", async () => {
  const h = await startLink();
  refusal(h, "starting");
  await rejoins(h, 1);
  joinsAre(h, [false, false]);
  assert.equal(joins(h)[1]?.attempt, joins(h)[0]?.attempt);
});

test("a socket that drops before a send link's join is answered joins again", async () => {
  const h = await startLink();
  await leave(h, () => h.drop());
  joinsAre(h, [false, false]);
  send(await pairLink(h), [report()]);
  assert.deepEqual(await h.receiver.done, savedReport());
});

test("a server's error to a send link's join ends as server, not as a server too old for requests", async () => {
  const h = await startLink();
  h.receive({ t: "error", code: "bad-message" });
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "server" });
});

for (const [what, leaves] of [
  ["before the connection opened", hostGone],
  [
    "once it had opened",
    (h: LinkHarness) => {
      openOnly({ peer: h.peers.at(-1) });
      hostGone(h);
    },
  ],
  [
    "and its connection closed first",
    (h: LinkHarness) => {
      openOnly({ peer: h.peers.at(-1) });
      peerCloses(h);
      hostGone(h);
    },
  ],
] as const) {
  test(`a send link's sender that left before the accept ends the run as left unless it comes back, ${what}`, async () => {
    const h = await startLink();
    await pairLink(h);
    await leave(h, leaves);
    joinsAre(h, [false, true]);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "left" });
    await joinsNoMore(h, 2);

    const back = await startLink({ delays: { senderBack: 60_000 } });
    await pairLink(back);
    await leave(back, leaves);
    send(await pairLink(back), [report()]);
    assert.deepEqual(await back.receiver.done, savedReport());
  });
}

for (const [what, fail] of [
  ["its peer closed", peerCloses],
  ["the sender refused with drop", (h: Run) => refusal(h, "drop")],
  ["nothing came in time", () => {}],
] as const) {
  test(`a send link's connection that never opened ends as connect when ${what}`, async (t) => {
    const connect = 60_000;
    const h = await startLink({ delays: { connect } });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await pairLink(h);
    fail(h);
    if (what === "nothing came in time") {
      t.mock.timers.tick(connect);
    }
    t.mock.timers.tick(DELAYS.busy);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "connect" });
    t.mock.timers.reset();
    await joinsNoMore(h, 1);
  });
}

for (const [what, lose] of DROPS.filter(([name]) => !name.includes("leaves"))) {
  test(`a send link's connection that opened is tried again with a plain join before the accept when ${what}`, async () => {
    const h = await startLink();
    const first = await pairLink(h);
    lose(h, openOnly(first));
    await rejoins(h, 1);
    assert.equal(first.peer?.closed, true);
    // The server still holds the old connection, and then the sender does.
    refusal(h, "busy");
    await rejoins(h, 2);
    joinedLink(h);
    refusal(h, "busy");
    await rejoins(h, 3);
    await pairLink(h);
    refusal(h, "busy");
    await rejoins(h, 4);
    joinsAre(h, [false, false, false, false, false]);
    send(await pairLink(h), [report()]);
    assert.deepEqual(await h.receiver.done, savedReport());
    assert.equal(said(h, "dropped"), false, "no file was under way");
  });
}

test("a send link's connection is tried again at most 4 times in a row before the accept", async () => {
  const h = await startLink();
  for (let drop = 0; drop < 4; drop++) {
    openOnly(await pairLink(h));
    await leave(h, peerCloses);
  }
  openOnly(await pairLink(h));
  peerCloses(h);
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
  await joinsNoMore(h, 5);
});

test("unknown after a send link's connection dropped ends as unknown before the accept and as lost after it", async () => {
  const before = await startLink();
  openOnly(await pairLink(before));
  await leave(before, peerCloses);
  refusal(before, "unknown");
  assert.deepEqual(await before.receiver.done, { type: "error", problem: "unknown" });

  const after = await startLink();
  (await sendPart(after, await pairLink(after), 2)).channels.sender.close();
  await rejoins(after, 1);
  refusal(after, "unknown");
  assert.deepEqual(await after.receiver.done, { type: "error", problem: "lost" });
  assert.deepEqual(await readdir(dir), []);
});

test("a send link's files under way continue after a drop, with a join that waits for the sender", async () => {
  const h = await startLink({ showSecret: true });
  const items = () => [text("hunter2"), big()];
  const { channels } = await sendPart(h, await pairLink(h), 2, items());
  channels.sender.close();
  await rejoins(h, 1);
  // The sender still holds the old connection, then leaves the next one before it opens.
  joinedLink(h);
  refusal(h, "busy");
  await rejoins(h, 2);
  await pairLink(h);
  await leave(h);
  joinsAre(h, [false, true, true, true]);
  const { count } = sendRest(await pairLink(h), items());
  assert.deepEqual(await h.receiver.done, {
    type: "saved",
    paths: [bigPath()],
    secrets: [Buffer.from("hunter2")],
  });
  assert.ok(BIG.equals(await readFile(bigPath())), "the same bytes");
  assert.equal(count.frames, 2 + (BIG_CHUNKS - 2) + 1, "INIT, META, the rest and END");
  assert.deepEqual(
    [times(h, "accepted"), times(h, "dropped"), times(h, "resumed"), times(h, "offer")],
    [1, 1, 1, 1],
  );
});

test("a send link's sender that allows our relay is joined again at once, at most 4 times", async () => {
  const h = await startLink();
  const { peer, attempt } = await pairLink(h);
  assert.equal(peer?.relayFromStart, false);
  h.receive({ t: "turn-up", link: h.link.linkId, attempt });
  peer?.onSetupStalled?.();
  assert.ok(said(h, "relay-wait"));
  for (let grant = 0; grant < 4; grant++) {
    await leave(h, () => refusal(h, "turn"));
    assert.equal((await pairLink(h, true)).peer?.relayFromStart, true);
  }
  joinsAre(h, [false, false, false, false, false]);
  refusal(h, "turn");
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "connect" });
  await joinsNoMore(h, 5);
});

test("a send link that asks for the sender's relay keeps a peer that closes until the turn refusal", async () => {
  const h = await startLink();
  const { peer, attempt } = await pairLink(h);
  h.receive({ t: "turn-up", link: h.link.linkId, attempt });
  peer?.onSetupStalled?.();
  assert.ok(said(h, "relay-wait"));
  peer?.onClose("connection-failed");
  await joinsNoMore(h, 1);
  joinsAre(h, [false]);
  assert.equal(peer?.closed, false);
  await leave(h, () => refusal(h, "turn"));
  assert.equal((await pairLink(h, true)).peer?.relayFromStart, true);
  joinsAre(h, [false, false]);
});

/** A send link's run whose wait for the relay starts under mocked timers. */
async function waitsForRelay(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await startLink();
  const { peer, attempt } = await pairLink(h);
  h.receive({ t: "turn-up", link: h.link.linkId, attempt });
  // A stall comes after the peer's answer.
  h.receive({ t: "relay", link: h.link.linkId, data: NUMBER_ON });
  peer?.onSetupStalled?.();
  return { h, peer };
}

test("a wait for the relay is said to be long once, a minute after it started, and nothing is sent", async (t) => {
  const { h, peer } = await waitsForRelay(t);
  const sent = h.sent.length;
  const said: number[] = [];
  for (const ms of [30_000, 29_999, 1, 600_000]) {
    t.mock.timers.tick(ms);
    peer?.onSetupStalled?.();
    said.push(times(h, "relay-wait-long"));
  }
  // Before a failed assert, or the stop after the test would wait for a mocked timer.
  t.mock.timers.reset();
  assert.deepEqual(said, [0, 0, 1, 1]);
  assert.equal(h.sent.length, sent);
});

for (const [how, end] of [
  ["the sender allows it", (h) => refusal(h, "turn")],
  ["the sender leaves", (h) => hostGone(h)],
  ["the socket drops", (h) => h.drop()],
  ["the run is stopped", (h) => void h.receiver.stop()],
  [
    "the channel opens after all",
    (h) =>
      h.peers
        .at(-1)
        ?.onOpen(channelPair().recipient as unknown as RTCDataChannel, openInfo("direct", 65536)),
  ],
] satisfies [string, (h: LinkHarness) => void][]) {
  test(`a wait for the relay is never said to be long once ${how}`, async (t) => {
    const { h } = await waitsForRelay(t);
    t.mock.timers.tick(59_999);
    end(h);
    t.mock.timers.tick(1);
    t.mock.timers.reset();
    assert.deepEqual([times(h, "relay-wait"), times(h, "relay-wait-long")], [1, 0]);
  });
}

test("a request's wait for the relay is never said to be long once its sender allows it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start();
  const { peer, attempt } = await pair(h);
  h.receive({ t: "turn-up", link: h.request.linkId, attempt });
  peer?.onSetupStalled?.();
  t.mock.timers.tick(59_999);
  refusal(h, "turn");
  t.mock.timers.tick(1);
  t.mock.timers.reset();
  assert.deepEqual([times(h, "relay-wait"), times(h, "relay-wait-long")], [1, 0]);
});

test("a send link whose channel opened late and then closed isn't held", async () => {
  const h = await startLink();
  const { peer, attempt } = await pairLink(h);
  h.receive({ t: "turn-up", link: h.link.linkId, attempt });
  peer?.onSetupStalled?.();
  peer?.onOpen(channelPair().recipient as unknown as RTCDataChannel, openInfo("direct", 65536));
  await leave(h, () => peer?.onClose("connection-failed"));
});

test("a send link with the safety number on ends as check when nobody can answer, and nothing is accepted", async () => {
  const h = await startLink();
  const { peer } = await pairLink(h);
  peer?.onOpen(
    channelPair().recipient as unknown as RTCDataChannel,
    openInfo("direct", 65536, "123 456"),
  );
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "check" });
  assert.equal(said(h, "accepted"), false);
  await joinsNoMore(h, 1);
});

/** A send link's run with `confirm`, whose questions the test answers. */
async function startChecked(options: Parameters<typeof startLink>[0] = {}) {
  const questions: Question[] = [];
  const h = await startLink({
    ...options,
    confirm: (number, signal) =>
      new Promise((answer) => {
        questions.push({ number, signal, answer });
      }),
  });
  return { h, questions };
}

/** Pairs with a sender that has the number on, and whose offer of a connection was answered. */
async function pairChecked(h: LinkHarness) {
  const paired = await pairLink(h);
  const before = h.relays.length;
  h.receive({ t: "relay", link: h.link.linkId, data: NUMBER_ON });
  await until(() => h.relays.length > before, "the answer");
  const { promise, resolve } = Promise.withResolvers<boolean>();
  return { paired: { ...paired, senderSays: promise }, senderSays: resolve };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

for (const first of ["recipient", "sender"] as const) {
  test(`a send link's offer is told only once both sides confirmed the number, the ${first} first`, async () => {
    const files: SaveQuestion[] = [];
    const { h, questions } = await startChecked({
      ask: (offer, signal) =>
        new Promise((answer) => {
          files.push({ offer, signal, answer });
        }),
    });
    const { paired, senderSays } = await pairChecked(h);
    const { sending } = send(paired, [report()], undefined, "482 913");
    await until(() => questions.length === 1, "the question");
    assert.equal(questions[0]?.number, "482 913");
    const says = { recipient: () => questions[0]?.answer(true), sender: () => senderSays(true) };
    says[first]();
    await pause();
    assert.equal(files.length, 0);
    assert.deepEqual(told(h), [{ type: "waiting" }, { type: "paired" }]);
    says[first === "sender" ? "recipient" : "sender"]();
    await asked(files, 1);
    assert.equal(said(h, "accepted"), false);
    assert.deepEqual(await readdir(dir), []);
    files[0]?.answer(true);
    assert.deepEqual(await h.receiver.done, savedReport());
    assert.deepEqual(await sending, { type: "receipt", match: true });
    assert.equal(questions.length, 1);
    assert.doesNotMatch(JSON.stringify([h.sent, h.events]), /482 913/);
  });
}

for (const by of ["recipient", "sender"] as const) {
  test(`numbers that differ for the ${by} end a send link's run, and both sides know why`, async () => {
    const { h, questions } = await startChecked();
    const { paired, senderSays } = await pairChecked(h);
    const { sending, channels } = send(paired, [report()]);
    await until(() => questions.length === 1, "the question");
    if (by === "recipient") {
      questions[0]?.answer(false);
    } else {
      senderSays(false);
    }
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "differs" });
    // The sender sees the connection end.
    channels.sender.close();
    assert.deepEqual(await sending, { type: "check-differs", by });
    assert.equal(questions[0]?.signal.aborted, true);
    // Too late.
    questions[0]?.answer(true);
    await joinsNoMore(h, 1);
    assert.deepEqual(told(h), [{ type: "waiting" }, { type: "paired" }]);
    assert.deepEqual(await readdir(dir), []);
  });
}

for (const [what, lose] of [
  ["the sender's refusal", (h: Run) => refusal(h, "drop")],
  ["the sender leaving", hostGone],
] as const) {
  test(`a send link's recipient whose numbers differ is told so, also when ${what} comes first`, async () => {
    const { h, questions } = await startChecked();
    const { paired } = await pairChecked(h);
    const { sending, channels } = send(paired, [report()]);
    // The sender's close, which would end the run by itself, comes last.
    const close = channels.sender.close;
    channels.sender.close = () => {};
    await until(() => questions.length === 1, "the question");
    questions[0]?.answer(false);
    assert.deepEqual(await sending, { type: "check-differs", by: "recipient" });
    lose(h);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "differs" });
    close.call(channels.sender);
    await joinsNoMore(h, 1);
  });
}

test("a send link whose number was on takes nothing from a later connection without one", async () => {
  // Without `ask`, as fidant receive -y, an offer is taken unasked.
  const { h, questions } = await startChecked();
  const { paired } = await pairChecked(h);
  send(paired, [report()]).sending.catch(() => {});
  await until(() => questions.length === 1, "the question");
  questions[0]?.answer(true);
  await leave(h);
  send(await pairLink(h), [report()]).sending.catch(() => {});
  assert.deepEqual(await h.receiver.done, { type: "error", problem: "no-number" });
  await joinsNoMore(h, 2);
  assert.deepEqual(await readdir(dir), []);
});

test("a send link with the safety number off asks about none", async () => {
  const { h, questions } = await startChecked();
  send(await pairLink(h), [report()], undefined, "482 913");
  assert.deepEqual(await h.receiver.done, savedReport());
  assert.equal(questions.length, 0);
});

test("a sender that offers its files without answering the number is not taken", async () => {
  const { h, questions } = await startChecked();
  const { paired } = await pairChecked(h);
  const { peer, secret, attempt } = paired;
  assert.ok(peer);
  // Someone in the middle turned the number on in the offer.
  const flipped: FakePeer = {
    ...peer,
    onOpen: (channel, info) => peer.onOpen(channel, { ...info, check: true }),
  };
  const { channels } = send({ peer: flipped, secret, attempt, onLink: true }, [report()]);
  await until(() => questions.length === 1, "the question");
  questions[0]?.answer(true);
  assert.deepEqual(await h.receiver.done, { type: "failed", reason: "invalid" });
  channels.sender.close();
  assert.equal(said(h, "accepted"), false);
  assert.deepEqual(await readdir(dir), []);
});

for (const [what, lose] of DROPS) {
  for (const when of ["before the answer", "once both confirmed", "after the accept"] as const) {
    test(`with the safety number on, a send link's run ends when ${what} ${when}`, async () => {
      const files: SaveQuestion[] = [];
      const { h, questions } = await startChecked({
        ask: (offer, signal) =>
          new Promise((answer) => {
            files.push({ offer, signal, answer });
            if (when === "after the accept") {
              answer(true);
            }
          }),
      });
      const { paired, senderSays } = await pairChecked(h);
      const both = until(() => questions.length === 1, "the question").then(() => {
        if (when !== "before the answer") {
          questions[0]?.answer(true);
          senderSays(true);
        }
      });
      const sent =
        when === "after the accept" ? await sendPart(h, paired, 2) : send(paired, [report()]);
      await both;
      if (when === "once both confirmed") {
        await asked(files, 1);
      }
      lose(h, sent);
      const left = when !== "after the accept" && what.includes("leaves");
      const lost = when === "before the answer" ? "unconfirmed" : "lost";
      assert.deepEqual(await h.receiver.done, { type: "error", problem: left ? "left" : lost });
      // Too late.
      questions[0]?.answer(true);
      files[0]?.answer(true);
      sent.channels.sender.close();
      await joinsNoMore(h, 1);
      assert.equal(questions.length, 1);
      assert.equal(said(h, "dropped"), false, "nothing is continued");
      assert.deepEqual(await readdir(dir), []);
    });
  }
}

for (const [what, lose] of [
  ["its peer closes", peerCloses],
  ["its socket drops", (h: Run) => h.drop()],
  ["nothing comes in time", () => {}],
  ...(["drop", "busy", "starting", "unknown"] as const).map(
    (reason) => [`it is refused with ${reason}`, (h: Run) => refusal(h, reason)] as const,
  ),
] as const) {
  test(`with the safety number on, a connection we answered is not followed by another when ${what}`, async (t) => {
    const connect = 60_000;
    const { h, questions } = await startChecked({ delays: { connect } });
    // A drop with the number off lets the run try again, and so would this loss.
    openOnly(await pairLink(h));
    await leave(h, peerCloses);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await pairChecked(h);
    lose(h);
    if (what === "nothing comes in time") {
      t.mock.timers.tick(connect);
    }
    t.mock.timers.tick(DELAYS.busy);
    assert.deepEqual(await h.receiver.done, { type: "error", problem: "lost" });
    t.mock.timers.reset();
    await joinsNoMore(h, 2);
    assert.equal(questions.length, 0);
  });
}

test("with the safety number on, a sender that allows our relay is joined again at most 4 times, each with its own number", async () => {
  const run = await startChecked();
  for (let grant = 0; grant < 4; grant++) {
    await pairChecked(run.h);
    await leave(run.h, () => refusal(run.h, "turn"));
  }
  await pairChecked(run.h);
  refusal(run.h, "turn");
  assert.deepEqual(await run.h.receiver.done, { type: "error", problem: "connect" });
  await joinsNoMore(run.h, 5);

  const { h, questions } = await startChecked();
  await pairChecked(h);
  await leave(h, () => refusal(h, "turn"));
  const { paired, senderSays } = await pairChecked(h);
  send(paired, [report()], undefined, "482 913");
  await until(() => questions.length === 1, "the question");
  assert.equal(questions[0]?.number, "482 913");
  questions[0]?.answer(true);
  senderSays(true);
  assert.deepEqual(await h.receiver.done, savedReport());
});

for (const save of [true, false]) {
  test(`a send link's offer waits for the answer, and a ${save ? "yes saves" : "no declines"} it`, async () => {
    const questions: SaveQuestion[] = [];
    const h = await startLink({
      ask: (offer, signal) =>
        new Promise((answer) => {
          questions.push({ offer, signal, answer });
        }),
    });
    const { sending } = send(await pairLink(h), [report()]);
    await asked(questions, 1);
    const size = bundleOf([report()]).size;
    assert.deepEqual(questions[0]?.offer, { fingerprint: "", size, from: "Anna" });
    assert.equal(said(h, "accepted"), false);
    assert.deepEqual(await readdir(dir), []);
    questions[0]?.answer(save);
    assert.deepEqual(await h.receiver.done, save ? savedReport() : { type: "declined" });
    assert.deepEqual(await sending, save ? { type: "receipt", match: true } : { type: "declined" });
    assert.equal(said(h, "accepted"), save);
  });
}
