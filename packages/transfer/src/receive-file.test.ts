import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { encodeBase64url } from "./base64url.ts";
import { BUNDLE_NAME, BUNDLE_TYPE, bundleOf } from "./bundle.ts";
import { BundleSink } from "./bundle-sink.ts";
import type { Field } from "./form.ts";
import {
  encodeEnd,
  encodeInit,
  encodeMeta,
  FRAME_OVERHEAD_BYTES,
  FRAME_VERSION,
  FrameReader,
  FrameWriter,
  HEADER_BYTES,
  MAX_CHUNK_BYTES,
  MIN_CHUNK_BYTES,
  paddedLength,
  RecipientKind,
  SenderKind,
} from "./frames.ts";
import { createTransferId, deriveFileKey } from "./keys.ts";
import { createLink } from "./link.ts";
import {
  CREDIT_WINDOW_CHUNKS,
  type FileOffer,
  GROUP_STALL_BYTES,
  GROUP_STALL_MS,
  ReceiveError,
  type ReceiveFailure,
  type ReceiveFileOptions,
  type Resumable,
  receiveFile,
  type Sink,
} from "./receive-file.ts";
import { type FileSource, type FrameChannel, type SendResult, sendFile } from "./send-file.ts";
import { TEXT_NAME, TEXT_TYPE } from "./text-secret.ts";

/** The real clock, so that frames still travel and waits still end in a test that mocks setTimeout. */
const realTimeout = setTimeout;

type Transit = {
  /** Called for each sender → recipient frame. Return undefined to drop it, several to deliver them in order. */
  toRecipient?(
    frame: Uint8Array<ArrayBuffer>,
    pair: Pair,
  ): Uint8Array<ArrayBuffer> | Uint8Array<ArrayBuffer>[] | undefined;
  /** Called after each recipient → sender frame is delivered. */
  afterToSender?(frame: Uint8Array<ArrayBuffer>, pair: Pair): void;
};

type Pair = {
  sender: FrameChannel;
  recipient: FrameChannel;
  close(): void;
  /** The recipient's end reads "connecting" after open, as Chromium's can (FID-385). */
  flap(): void;
  /** Ends the flap with a second open event on the recipient's end. */
  reopen(): void;
};

/**
 * Two fake data channel ends wired to each other. Messages are copied and
 * delivered asynchronously, like a real channel; closing either end closes both.
 */
function channelPair(transit: Transit = {}): Pair {
  const ends = [new EventTarget(), new EventTarget()] as const;
  let readyState: RTCDataChannelState = "open";
  let flapping = false;

  const deliver = (to: EventTarget, data: Uint8Array<ArrayBuffer>) => {
    realTimeout(() => {
      if (readyState === "open") {
        to.dispatchEvent(new MessageEvent("message", { data: data.buffer }));
      }
    });
  };

  const make = (self: EventTarget, other: EventTarget, toRecipient: boolean): FrameChannel => ({
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    get readyState() {
      return !toRecipient && flapping && readyState === "open" ? "connecting" : readyState;
    },
    send(data) {
      if (readyState !== "open") {
        throw new Error("channel is closed");
      }
      if (!toRecipient && flapping) {
        throw new DOMException("RTCDataChannel.readyState is not 'open'", "InvalidStateError");
      }
      const copy = data.slice();
      if (toRecipient) {
        const out = transit.toRecipient ? transit.toRecipient(copy, pair) : copy;
        for (const frame of out === undefined ? [] : [out].flat()) {
          deliver(other, frame);
        }
      } else {
        deliver(other, copy);
        realTimeout(() => transit.afterToSender?.(copy, pair));
      }
    },
    addEventListener: self.addEventListener.bind(self) as FrameChannel["addEventListener"],
    removeEventListener: self.removeEventListener.bind(self) as FrameChannel["removeEventListener"],
  });

  const pair: Pair = {
    sender: make(ends[0], ends[1], true),
    recipient: make(ends[1], ends[0], false),
    close() {
      if (readyState !== "open") {
        return;
      }
      readyState = "closed";
      for (const end of ends) {
        end.dispatchEvent(new Event("close"));
      }
    },
    flap() {
      flapping = true;
    },
    reopen() {
      flapping = false;
      ends[1].dispatchEvent(new Event("open"));
    },
  };
  return pair;
}

/** A fresh attempt ID, as the receive page makes one per join. */
function newAttempt(): string {
  return encodeBase64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** A sink that holds the file in memory, as the page's BlobSink does. */
class MemorySink implements Sink {
  private parts: Uint8Array<ArrayBuffer>[] = [];

  async write(chunk: Uint8Array): Promise<void> {
    this.parts.push(chunk.slice());
  }
  async close(): Promise<Blob> {
    return new Blob(this.parts);
  }
  async abort(): Promise<void> {
    this.parts = [];
  }
}

/** A sink that records what happened to it. */
class RecordingSink extends MemorySink {
  aborts = 0;
  closed = false;
  writes = 0;
  onWrite: (() => void) | undefined;

  override async write(chunk: Uint8Array): Promise<void> {
    this.writes++;
    await super.write(chunk);
    this.onWrite?.();
  }
  override async close(): Promise<Blob> {
    this.closed = true;
    return super.close();
  }
  override async abort(): Promise<void> {
    this.aborts++;
    await super.abort();
  }
  get aborted(): boolean {
    return this.aborts > 0;
  }
}

function sha256(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

type RunOptions = {
  bytes: Uint8Array;
  /** Sent instead of a File made from `bytes`; `bytes` is then unused but for the checksum default. */
  file?: FileSource;
  maxMessageSize?: number;
  pair?: Pair;
  recipientSecret?: string;
  sink?: Sink;
  onOffer?: ReceiveFileOptions["onOffer"];
  signal?: AbortSignal;
  /** The checksum the sender puts in END. Defaults to the real one. */
  senderSha256?: Uint8Array;
  /** Each side's own check verdict; without one, that side runs without the check. */
  senderConfirm?: Promise<boolean>;
  recipientConfirm?: Promise<boolean>;
  /** The sender's name. Defaults to "Anna". */
  from?: string;
  resumable?: Resumable;
  onVerified?(): void;
  onResume?: ReceiveFileOptions["onResume"];
  /** A request's form: the recipient sends it, and the sender waits for it (0107). */
  fields?: Field[];
  group?: boolean;
  number?: boolean;
  /** The requester's name in FORM; `from` is the sender's. */
  requester?: string;
  check?: ReceiveFileOptions["check"];
};

/** Matches a ReceiveError with this reason. */
const failedWith = (reason: ReceiveFailure) => (error: unknown) =>
  error instanceof ReceiveError && error.reason === reason;

/** Runs the real sendFile against receiveFile over a channel pair. */
function run(options: RunOptions) {
  const { secret } = createLink("https://localhost");
  const attempt = newAttempt();
  const pair = options.pair ?? channelPair();
  const sink = options.sink ?? new RecordingSink();
  const offers: FileOffer[] = [];
  const progress: number[] = [];
  const maxMessageSize = options.maxMessageSize ?? 65536;
  // receiveFile passes a bundle's bytes through as they are, so the test's bytes go under a
  // bundle's name and type; the tests of BundleSink send a real manifest.
  const file =
    options.file ??
    new File([options.bytes as Uint8Array<ArrayBuffer>], BUNDLE_NAME, { type: BUNDLE_TYPE });
  const forms: Field[][] = [];
  const groups: boolean[] = [];
  const numbers: boolean[] = [];
  const requesters: string[] = [];
  const payload = {
    file,
    from: options.from ?? "Anna",
    sha256: Promise.resolve(options.senderSha256 ?? sha256(options.bytes)),
  };
  const sending: Promise<SendResult> = sendFile({
    channel: pair.sender,
    maxMessageSize,
    ...(options.fields
      ? {
          form: async (
            fields: Field[],
            _signal: AbortSignal,
            group: boolean,
            number: boolean,
            from: string,
          ) => {
            forms.push(fields);
            groups.push(group);
            numbers.push(number);
            requesters.push(from);
            return payload;
          },
        }
      : payload),
    secret,
    attempt,
    signal: new AbortController().signal,
    ...(options.senderConfirm ? { confirm: options.senderConfirm } : {}),
    onAccepted: () => {},
    onProgress: () => {},
  });
  sending.catch(() => {});
  const receiving = receiveFile({
    channel: pair.recipient,
    maxMessageSize,
    secret: options.recipientSecret ?? secret,
    attempt,
    signal: options.signal ?? new AbortController().signal,
    ...(options.recipientConfirm ? { confirm: options.recipientConfirm } : {}),
    ...(options.resumable ? { resumable: options.resumable } : {}),
    ...(options.onResume ? { onResume: options.onResume } : {}),
    ...(options.onVerified ? { onVerified: options.onVerified } : {}),
    ...(options.fields ? { fields: options.fields } : {}),
    ...(options.group !== undefined ? { group: options.group } : {}),
    ...(options.number !== undefined ? { number: options.number } : {}),
    ...(options.requester !== undefined ? { from: options.requester } : {}),
    ...(options.check ? { check: options.check } : {}),
    onOffer:
      options.onOffer ??
      (async (offer) => {
        offers.push(offer);
        return sink;
      }),
    onProgress: (n) => progress.push(n),
  });
  return { pair, sending, receiving, offers, progress, sink, forms, groups, numbers, requesters };
}

/** Runs a transfer that loses its channel during the sink's third write, and returns what the recipient kept. */
async function dropped(sink: RecordingSink, options: RunOptions): Promise<Resumable> {
  const pair = channelPair();
  sink.onWrite = () => {
    if (sink.writes === 3) {
      pair.close();
    }
  };
  const r = run({ ...options, pair, sink });
  const error = await r.receiving.then(
    () => undefined,
    (e: unknown) => e,
  );
  sink.onWrite = undefined;
  await assert.rejects(r.sending);
  assert.ok(error instanceof ReceiveError && error.resumable, `nothing kept: ${error}`);
  return error.resumable;
}

/** The error a promise rejects with, or "resolved". */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => error,
  );

test("receives a file, verifies it and sends a matching receipt", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const r = run({ bytes });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  if (result.type !== "received") {
    return;
  }
  assert.deepEqual(result.sha256, sha256(bytes));
  assert.ok(result.blob);
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), bytes);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.deepEqual(r.offers, [
    { name: BUNDLE_NAME, size: bytes.length, type: BUNDLE_TYPE, from: "Anna" },
  ]);
  assert.equal(r.progress.at(-1), bytes.length);
});

test("waits out a channel that reads connecting after open, then answers", async () => {
  const bytes = new Uint8Array(randomBytes(100_001));
  const pair = channelPair();
  const sink = new RecordingSink();
  const r = run({
    bytes,
    pair,
    sink,
    onOffer: async () => {
      pair.flap();
      setTimeout(() => pair.reopen(), 20);
      return sink;
    },
  });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("a channel that closes while it reads connecting fails the transfer", async () => {
  const pair = channelPair();
  const r = run({
    bytes: new Uint8Array(1000),
    pair,
    onOffer: async () => {
      pair.flap();
      setTimeout(() => pair.close(), 20);
      return new RecordingSink();
    },
  });
  await assert.rejects(r.receiving, ReceiveError);
  await assert.rejects(r.sending);
});

test("a channel that stays connecting counts as a lost connection and keeps the part", async (t) => {
  const pair = channelPair();
  const sink = new RecordingSink();
  // whenOpen listens for "open" right after it sets its timer, so tick only once it has.
  let waiting = () => {};
  const listening = new Promise<void>((resolve) => {
    waiting = resolve;
  });
  const listen = pair.recipient.addEventListener;
  pair.recipient.addEventListener = ((...args: Parameters<FrameChannel["addEventListener"]>) => {
    if (args[0] === "open") {
      waiting();
    }
    listen(...args);
  }) as FrameChannel["addEventListener"];
  const r = run({
    bytes: new Uint8Array(randomBytes(100_001)),
    pair,
    sink,
    onOffer: async () => {
      pair.flap();
      t.mock.timers.enable({ apis: ["setTimeout"] });
      return sink;
    },
  });
  await listening;
  t.mock.timers.tick(5000);
  const error = await r.receiving.then(
    () => undefined,
    (e: unknown) => e,
  );
  t.mock.timers.reset();
  pair.close();
  assert.ok(error instanceof ReceiveError);
  assert.equal(error.reason, "connection");
  assert.ok(error.resumable, "the part is kept for Try again");
  await error.resumable.sink.abort();
});

test("receives an empty file", async () => {
  const r = run({ bytes: new Uint8Array() });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  if (result.type === "received") {
    assert.equal(result.blob?.size, 0);
  }
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("declines an offer", async () => {
  const sink = new RecordingSink();
  const r = run({ bytes: new Uint8Array(1000), onOffer: async () => undefined, sink });
  assert.deepEqual(await r.receiving, { type: "declined" });
  assert.deepEqual(await r.sending, { type: "declined" });
  assert.equal(sink.writes, 0);
});

test("refuses a plain offer as peer-outdated, with no answer and nothing written", async () => {
  const sink = new RecordingSink();
  const answers: number[] = [];
  const pair = channelPair({ afterToSender: (frame) => answers.push(frame[1] as number) });
  const r = run({
    bytes: new Uint8Array(1000),
    file: new File([new Uint8Array(1000)], "report.bin", { type: "application/octet-stream" }),
    pair,
    sink,
  });
  await assert.rejects(r.receiving, failedWith("peer-outdated"));
  pair.close();
  await assert.rejects(r.sending);
  assert.deepEqual(r.offers, []);
  assert.equal(sink.writes, 0);
  assert.deepEqual(answers, [], "neither ACCEPT nor DECLINE");
});

test("succeeds when the sender closes the channel after the receipt", async () => {
  const pair = channelPair({
    afterToSender: (frame, p) => {
      if (frame[1] === RecipientKind.RECEIPT) {
        p.close();
      }
    },
  });
  const r = run({ bytes: new Uint8Array(randomBytes(100_000)), pair });
  const result = await r.receiving;
  assert.equal(result.type, "received");
});

function confirmation() {
  let resolve: (matches: boolean) => void = () => {};
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => realTimeout(resolve, 20));

/** Waits, for up to 5 s, until `done()` holds, then a little longer for anything that should not follow. */
async function until(done: () => boolean) {
  for (let i = 0; i < 250 && !done(); i++) {
    await settle();
  }
  await settle();
}

/** A channel pair that records the kind of every frame, and closes like a page does after a "differs". */
function watchedPair() {
  const kinds: number[] = [];
  const pair = channelPair({
    toRecipient(frame) {
      kinds.push(frame[1] as number);
      return frame;
    },
  });
  return { pair, kinds };
}

test("no offer before both checks", async () => {
  const bytes = new Uint8Array(randomBytes(1000));
  const own = confirmation();
  const { pair, kinds } = watchedPair();
  const r = run({
    bytes,
    pair,
    senderConfirm: Promise.resolve(true),
    recipientConfirm: own.promise,
  });
  await until(() => kinds.length >= 2);
  assert.deepEqual(r.offers, []);
  assert.deepEqual(kinds, [SenderKind.INIT, SenderKind.CHECK]);
  own.resolve(true);
  const result = await r.receiving;
  assert.equal(result.type, "received");
  assert.equal(r.offers.length, 1);
  assert.deepEqual(kinds.slice(0, 3), [SenderKind.INIT, SenderKind.CHECK, SenderKind.META]);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("own differs: CHECK(0) goes out and both sides stop", async () => {
  const sink = new RecordingSink();
  const { pair, kinds } = watchedPair();
  const r = run({
    bytes: new Uint8Array(1000),
    pair,
    sink,
    senderConfirm: new Promise<boolean>(() => {}),
    recipientConfirm: Promise.resolve(false),
  });
  const sent = await r.sending;
  pair.close();
  assert.deepEqual(sent, { type: "check-differs", by: "recipient" });
  assert.deepEqual(await r.receiving, { type: "check-differs", by: "recipient" });
  assert.deepEqual(r.offers, []);
  assert.deepEqual(kinds, [SenderKind.INIT]);
  assert.equal(sink.writes, 0);
});

test("the sender differs: the recipient stops before its own click", async () => {
  const { pair, kinds } = watchedPair();
  const r = run({
    bytes: new Uint8Array(1000),
    pair,
    senderConfirm: Promise.resolve(false),
    recipientConfirm: new Promise<boolean>(() => {}),
  });
  const received = await r.receiving;
  pair.close();
  assert.deepEqual(received, { type: "check-differs", by: "sender" });
  assert.deepEqual(await r.sending, { type: "check-differs", by: "sender" });
  assert.deepEqual(r.offers, []);
  assert.deepEqual(kinds, [SenderKind.INIT, SenderKind.CHECK]);
});

test("a request sends its form after the check, and the sender's META follows", async () => {
  const fields: Field[] = [{ kind: "file", label: "Signed contract" }];
  const { pair, kinds } = watchedPair();
  const r = run({
    bytes: new Uint8Array(randomBytes(1000)),
    pair,
    fields,
    senderConfirm: Promise.resolve(true),
    recipientConfirm: Promise.resolve(true),
  });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.deepEqual(r.forms, [fields]);
  assert.deepEqual(r.groups, [false], "a request is one-to-one unless it says otherwise");
  assert.deepEqual(kinds.slice(0, 3), [SenderKind.INIT, SenderKind.CHECK, SenderKind.META]);
});

test("a group request's FORM tells the sender it is a group's", async () => {
  const fields: Field[] = [{ kind: "text", label: "Lunch" }];
  const r = run({ bytes: new Uint8Array(randomBytes(100)), fields, group: true });
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(r.forms, [fields]);
  assert.deepEqual(r.groups, [true]);
  assert.deepEqual(r.numbers, [false], "no number unless the requester compares it");
});

test("a request's FORM tells the sender when the requester compares the safety number", async () => {
  const fields: Field[] = [{ kind: "file", label: "Signed contract" }];
  const r = run({ bytes: new Uint8Array(randomBytes(100)), fields, number: true });
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(r.numbers, [true]);
});

test("a request's FORM tells the sender the requester's name, if there is one", async () => {
  const fields: Field[] = [{ kind: "file", label: "Signed contract" }];
  for (const requester of ["Kim", undefined]) {
    const r = run({
      bytes: new Uint8Array(randomBytes(100)),
      fields,
      ...(requester && { requester }),
    });
    assert.equal((await r.receiving).type, "received");
    assert.deepEqual(r.requesters, [requester ?? ""]);
    assert.equal(r.offers[0]?.from, "Anna", "the sender's own name stays in META");
  }
});

test("a flipped flag: a recipient without the check refuses a CHECK", async () => {
  const r = run({ bytes: new Uint8Array(1000), senderConfirm: Promise.resolve(true) });
  await assert.rejects(r.receiving, failedWith("invalid"));
  assert.deepEqual(r.offers, []);
  r.pair.close();
  await assert.rejects(r.sending);
});

test("a flipped flag: a recipient with the check refuses META before CHECK", async () => {
  const r = run({ bytes: new Uint8Array(1000), recipientConfirm: new Promise<boolean>(() => {}) });
  await assert.rejects(r.receiving, failedWith("invalid"));
  assert.deepEqual(r.offers, []);
  r.pair.close();
  await assert.rejects(r.sending);
});

test("rejects a link with the wrong secret before offering anything", async () => {
  const sink = new RecordingSink();
  const r = run({
    bytes: new Uint8Array(1000),
    recipientSecret: createLink("https://localhost").secret,
    sink,
  });
  await assert.rejects(r.receiving);
  assert.equal(r.offers.length, 0);
  r.pair.close();
  await assert.rejects(r.sending);
});

test("an INIT of another frame version says which page must reload, and offers nothing", async () => {
  for (const [version, reason] of [
    [FRAME_VERSION - 1, "peer-outdated"],
    [FRAME_VERSION + 1, "outdated"],
  ] as const) {
    const pair = channelPair({
      toRecipient(frame) {
        if (frame[1] === SenderKind.INIT) {
          frame[0] = version;
        }
        return frame;
      },
    });
    const r = run({ bytes: new Uint8Array(1000), pair });
    await assert.rejects(r.receiving, failedWith(reason));
    assert.deepEqual(r.offers, []);
    pair.close();
    await assert.rejects(r.sending);
  }
});

test("a checksum mismatch discards the file and tells the sender", async () => {
  const sink = new RecordingSink();
  const bytes = new Uint8Array(randomBytes(100_000));
  const wrong = sha256(bytes);
  wrong[0] = (wrong[0] as number) ^ 1;
  const r = run({ bytes, sink, senderSha256: wrong });
  await assert.rejects(r.receiving, failedWith("checksum"));
  assert.equal(sink.aborted, true);
  assert.equal(sink.closed, false);
  assert.deepEqual(await r.sending, { type: "receipt", match: false });
});

test("a checksum mismatch stays one when the channel closes before its receipt", async () => {
  const pair = channelPair();
  const sink = new (class extends RecordingSink {
    override async abort(): Promise<void> {
      pair.close();
      await super.abort();
    }
  })();
  const bytes = new Uint8Array(randomBytes(100_000));
  const wrong = sha256(bytes);
  wrong[0] = (wrong[0] as number) ^ 1;
  const r = run({ bytes, sink, pair, senderSha256: wrong });
  await assert.rejects(r.receiving, failedWith("checksum"));
  assert.equal(sink.aborted, true);
  await assert.rejects(r.sending);
});

test("a file that check passes is received with a receipt", async () => {
  const bytes = new Uint8Array(randomBytes(1000));
  const checked: Uint8Array[] = [];
  const r = run({
    bytes,
    check: async (blob) => {
      checked.push(new Uint8Array(await blob.arrayBuffer()));
      return true;
    },
  });
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(checked, [bytes]);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("a file that check refuses ends as a mismatch, with no receipt", async () => {
  const bytes = new Uint8Array(randomBytes(1000));
  const r = run({ bytes, check: async () => false });
  await assert.rejects(r.receiving, failedWith("mismatch"));
  // The sender is still waiting for a RECEIPT when the requester's page closes the channel.
  r.pair.close();
  await assert.rejects(r.sending);
});

test("failures say whether the sender, the connection or the sink failed", async () => {
  // A frame that does not decrypt: the sender sent invalid data.
  let chunks = 0;
  const tampered = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.CHUNK && ++chunks === 2) {
        frame[HEADER_BYTES] = (frame[HEADER_BYTES] as number) ^ 1;
      }
      return frame;
    },
  });
  const invalid = run({ bytes: new Uint8Array(randomBytes(200_000)), pair: tampered });
  await assert.rejects(invalid.receiving, failedWith("invalid"));
  tampered.close();
  await assert.rejects(invalid.sending);

  // The channel closing first: the connection was lost.
  const closing = channelPair();
  const closed = run({
    bytes: new Uint8Array(1000),
    pair: closing,
    onOffer: async () => {
      closing.close();
      return new RecordingSink();
    },
  });
  await assert.rejects(closed.receiving, failedWith("connection"));

  // The sink failing: the file could not be saved.
  const broken = new RecordingSink();
  broken.write = () => Promise.reject(new Error("disk full"));
  const unsaved = run({ bytes: new Uint8Array(randomBytes(100_000)), sink: broken });
  await assert.rejects(
    unsaved.receiving,
    (error: unknown) => failedWith("save")(error) && /disk full/.test(String(error)),
  );
  assert.equal(broken.aborted, true);
  unsaved.pair.close();
  await assert.rejects(unsaved.sending);
});

test("a BundleSink's invalid bundle fails as invalid, not as a save failure", async () => {
  /** A one-item bundle of "abc" whose manifest says `size`. */
  const bundle = (size: number) => {
    const json = new TextEncoder().encode(JSON.stringify([["a.pdf", "application/pdf", size]]));
    const bytes = new Uint8Array([
      0,
      0,
      0,
      json.length,
      ...json,
      ...new TextEncoder().encode("abc"),
    ]);
    const file = new File([bytes], BUNDLE_NAME, { type: BUNDLE_TYPE });
    return { bytes, file };
  };
  const item = new RecordingSink();
  let opened = 0;
  const sinkOf = (size: number) =>
    new BundleSink({
      size,
      maxItems: 1,
      open: async () => {
        opened++;
        return [item];
      },
    });

  const good = bundle(3);
  const ok = run({ ...good, sink: sinkOf(good.bytes.length) });
  const result = await ok.receiving;
  assert.equal(result.type === "received" && (await result.blob?.text()), "abc");
  assert.deepEqual(await ok.sending, { type: "receipt", match: true });
  assert.equal(item.closed, true);

  opened = 0;
  const bad = bundle(2);
  const r = run({ ...bad, sink: sinkOf(bad.bytes.length) });
  await assert.rejects(r.receiving, failedWith("invalid"));
  assert.equal(opened, 0);
  r.pair.close();
  await assert.rejects(r.sending, "no RECEIPT");
});

/** A channel pair, and `heard`, which closes it and resolves with the kinds of the frames the recipient sent on it. */
function heardPair(t: TestContext) {
  const kinds: (number | undefined)[] = [];
  const pair = channelPair({ afterToSender: (frame) => kinds.push(frame[1]) });
  // A failed assertion would otherwise leave the sender waiting and the run going.
  t.after(() => pair.close());
  const heard = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    pair.close();
    return kinds;
  };
  return { pair, heard };
}

test("a connection lost while the sink closes says what arrived, with nothing to resume", async () => {
  const bytes = new Uint8Array(randomBytes(1000));
  const pair = channelPair();
  const order: string[] = [];
  const sink = new RecordingSink();
  const close = sink.close.bind(sink);
  sink.close = async () => {
    order.push("close");
    pair.close();
    return close();
  };
  const r = run({ bytes, sink, pair, onVerified: () => order.push("verified") });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  const { arrived, resumable } = error as ReceiveError;
  assert.deepEqual(arrived?.sha256, sha256(bytes));
  assert.deepEqual(await arrived?.blob?.bytes(), bytes);
  assert.equal(resumable, undefined);
  assert.equal(sink.aborted, false);
  assert.deepEqual(order, ["verified", "close"]);
  await assert.rejects(r.sending);
});

test("a file that can't be closed is discarded and gets no receipt", async (t) => {
  const sink = new RecordingSink();
  sink.close = () => Promise.reject(new Error("disk full"));
  const { pair, heard } = heardPair(t);
  const r = run({ bytes: new Uint8Array(randomBytes(1000)), sink, pair });
  await assert.rejects(r.receiving, failedWith("save"));
  assert.equal(sink.aborted, true);
  assert.deepEqual(await heard(), [RecipientKind.ACCEPT, RecipientKind.CREDIT]);
});

test("an answer whose pick its form doesn't offer gets no receipt, and its file is discarded", async (t) => {
  const fields: Field[] = [
    { kind: "file", label: "Photo" },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
  ];
  const answer = async (pick: string) => {
    const file = bundleOf([
      new File(["abc"], "a.jpg", { type: "image/jpeg" }),
      new File([pick], TEXT_NAME, { type: TEXT_TYPE }),
    ]);
    const items = [new RecordingSink(), new RecordingSink()];
    const sink = new BundleSink({ size: file.size, fields, open: async () => items });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { pair, heard } = heardPair(t);
    return { photo: items[0], heard, r: run({ bytes, file, sink, pair }) };
  };
  const good = await answer("M");
  assert.equal((await good.r.receiving).type, "received");
  assert.deepEqual(await good.r.sending, { type: "receipt", match: true });
  assert.equal(good.photo?.closed, true);

  const bad = await answer("X");
  await assert.rejects(bad.r.receiving, failedWith("mismatch"));
  assert.deepEqual([bad.photo?.closed, bad.photo?.aborted], [false, true]);
  assert.deepEqual(await bad.heard(), [RecipientKind.ACCEPT, RecipientKind.CREDIT]);
});

/** An answer to a form of a file, a choice and two more files, and a BundleSink that takes it. */
async function largeAnswer() {
  const fields: Field[] = [
    { kind: "file", label: "Photo" },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
    { kind: "file", label: "Front" },
    { kind: "file", label: "Back" },
  ];
  const parts = [1, 2, 3].map(() => new Uint8Array(randomBytes(200_000)));
  const [photo, front, back] = parts.map((part, i) => new File([part], `${i}.bin`)) as [
    File,
    File,
    File,
  ];
  const file = bundleOf([photo, new File(["M"], TEXT_NAME, { type: TEXT_TYPE }), front, back]);
  const items = fields.map(() => new RecordingSink()) as [
    RecordingSink,
    RecordingSink,
    RecordingSink,
    RecordingSink,
  ];
  const opened: number[] = [];
  const sink = new BundleSink({
    size: file.size,
    fields,
    open: async (entries) => {
      opened.push(entries.length);
      return items;
    },
  });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { sent: { bytes, file, sink }, items, opened, parts };
}

test("a connection lost in a file after a checked choice keeps every file open, and the next attempt finishes them", async (t) => {
  const { sent, items, opened, parts } = await largeAnswer();
  const pair = channelPair();
  t.after(() => pair.close());
  const front = items[2];
  front.onWrite = () => {
    if (front.writes === 2) {
      pair.close();
    }
  };
  const lost = await run({ ...sent, pair }).receiving.catch((error: unknown) => error);
  assert.ok(lost instanceof ReceiveError && lost.resumable, String(lost));
  assert.deepEqual(
    items.map((item) => [item.closed, item.aborted]),
    [
      [false, false],
      [true, false],
      [false, false],
      [false, false],
    ],
  );
  const again = run({ ...sent, resumable: lost.resumable });
  t.after(() => again.pair.close());
  assert.equal((await again.receiving).type, "received");
  assert.deepEqual(opened, [4], "the files are made once");
  const [photo, , ...sides] = await Promise.all(
    sent.sink.blobs.map(async (blob) => new Uint8Array(await (blob as Blob).arrayBuffer())),
  );
  assert.deepEqual([photo, ...sides], parts);
});

test("a disk that fills in the last file discards every file, and no receipt goes out", async (t) => {
  const { sent, items } = await largeAnswer();
  items[3].write = () => Promise.reject(new DOMException("No space.", "QuotaExceededError"));
  const { pair, heard } = heardPair(t);
  await assert.rejects(run({ ...sent, pair }).receiving, failedWith("save"));
  assert.deepEqual(
    items.map((item) => item.aborted),
    [true, true, true, true],
  );
  assert.equal((await heard()).includes(RecipientKind.RECEIPT), false);
});

test("a lost connection keeps the sink, the checksum so far and the position", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const pair = channelPair();
  sink.onWrite = () => {
    if (sink.writes === 3) {
      pair.close();
    }
  };
  const r = run({ bytes, pair, sink });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error) && /closed/.test(String(error)), String(error));
  const kept = (error as ReceiveError).resumable;
  assert.ok(kept);
  assert.equal(kept.sink, sink);
  assert.equal(kept.verifier.offset, 3 * MAX_CHUNK_BYTES);
  assert.equal(kept.verifier.canContinue, true);
  assert.deepEqual(kept.meta, {
    name: BUNDLE_NAME,
    size: bytes.length,
    type: BUNDLE_TYPE,
    chunkSize: MAX_CHUNK_BYTES,
    from: "Anna",
  });
  assert.equal(sink.aborts, 0);
  assert.equal(sink.closed, false);
  assert.equal(sink.writes, 3);
});

test("a new attempt of the same file continues without an offer and gets only the rest", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const { pair, kinds } = watchedPair();
  const resumed: [FileOffer, number][] = [];
  const r = run({
    bytes,
    pair,
    resumable: kept,
    onResume: (offer, held) => resumed.push([offer, held]),
  });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  if (result.type !== "received") {
    return;
  }
  assert.deepEqual(result.sha256, sha256(bytes));
  assert.deepEqual(new Uint8Array(await (result.blob as Blob).arrayBuffer()), bytes);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.deepEqual(r.offers, []);
  const offer = { name: BUNDLE_NAME, size: bytes.length, type: BUNDLE_TYPE };
  assert.deepEqual(resumed, [[{ ...offer, from: "Anna" }, 3 * MAX_CHUNK_BYTES]]);
  const chunks = paddedLength(bytes.length) / MAX_CHUNK_BYTES;
  assert.equal(kinds.filter((kind) => kind === SenderKind.CHUNK).length, chunks - 3);
  assert.equal(sink.aborts, 0);
  assert.equal(sink.closed, true);
  assert.equal(r.progress.at(-1), bytes.length);
});

test("a sender whose file changed before resuming ends in a checksum mismatch", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const changed = bytes.slice();
  changed[0] = (changed[0] as number) ^ 1;
  const r = run({ bytes: changed, resumable: kept });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("checksum")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.deepEqual(await r.sending, { type: "receipt", match: false });
  assert.equal(sink.aborts, 1);
  assert.equal(sink.closed, false);
});

test("a META that differs in any field discards the kept part and offers the file from zero", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  // A bundle's name and type never change, so only these can.
  const changes: [string, Partial<RunOptions>][] = [
    ["size", { bytes: bytes.subarray(1) }],
    ["chunkSize", { maxMessageSize: 32_768 }],
    ["from", { from: "Bo" }],
  ];
  for (const [field, change] of changes) {
    const sink = new RecordingSink();
    const kept = await dropped(sink, { bytes });
    const { pair, kinds } = watchedPair();
    const resumed: number[] = [];
    const r = run({
      bytes,
      ...change,
      pair,
      resumable: kept,
      onResume: (_, held) => resumed.push(held),
    });
    const result = await r.receiving;
    assert.equal(result.type, "received", field);
    assert.deepEqual(await r.sending, { type: "receipt", match: true }, field);
    assert.equal(sink.aborts, 1, field);
    assert.equal(r.offers.length, 1, field);
    assert.deepEqual(resumed, [], field);
    const meta = r.offers[0] as FileOffer;
    const chunkSize = Math.min(
      MAX_CHUNK_BYTES,
      (change.maxMessageSize ?? 65_536) - FRAME_OVERHEAD_BYTES,
    );
    assert.equal(
      kinds.filter((kind) => kind === SenderKind.CHUNK).length,
      paddedLength(meta.size, chunkSize) / chunkSize,
      field,
    );
  }
});

test("a tampered frame on a resumed attempt discards the kept part", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  let chunks = 0;
  const pair = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.CHUNK && ++chunks === 2) {
        frame[HEADER_BYTES] = (frame[HEADER_BYTES] as number) ^ 1;
      }
      return frame;
    },
  });
  const r = run({ bytes, pair, resumable: kept });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("invalid")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.equal(sink.aborts, 1);
  assert.equal(sink.writes, 4);
  pair.close();
  await assert.rejects(r.sending);
});

test("a write still pending when the connection drops keeps nothing if it then fails", async () => {
  const sink = new RecordingSink();
  const pair = channelPair();
  const write = sink.write.bind(sink);
  sink.write = async (chunk) => {
    await write(chunk);
    if (sink.writes === 2) {
      pair.close();
      throw new Error("disk full");
    }
  };
  const r = run({ bytes: new Uint8Array(randomBytes(300_000)), pair, sink });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.equal(sink.aborts, 1);
});

test("a part is never kept once END arrived, even if the connection drops while it is saved", async () => {
  const sink = new RecordingSink();
  const pair = channelPair();
  sink.close = async () => {
    pair.close();
    throw new Error("disk full");
  };
  const r = run({ bytes: new Uint8Array(randomBytes(100_000)), pair, sink });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.equal((error as ReceiveError).arrived, undefined, "a file that isn't saved didn't arrive");
  assert.equal(sink.aborts, 1);
});

test("with the safety number on, a resumed attempt writes nothing before the recipient confirms", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const own = confirmation();
  const { pair, kinds } = watchedPair();
  const resumed: number[] = [];
  const r = run({
    bytes,
    pair,
    resumable: kept,
    onResume: (_, held) => resumed.push(held),
    senderConfirm: Promise.resolve(true),
    recipientConfirm: own.promise,
  });
  await until(() => kinds.length >= 2);
  assert.deepEqual(kinds, [SenderKind.INIT, SenderKind.CHECK]);
  assert.equal(sink.writes, 3);
  assert.deepEqual(resumed, []);
  own.resolve(true);
  const result = await r.receiving;
  assert.equal(result.type, "received");
  assert.deepEqual(resumed, [3 * MAX_CHUNK_BYTES]);
  assert.ok(sink.writes > 3);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("a kept part is discarded when the safety number differs or INIT is of another version", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const differs = new RecordingSink();
  const checked = run({
    bytes,
    resumable: await dropped(differs, { bytes }),
    senderConfirm: Promise.resolve(false),
    recipientConfirm: new Promise<boolean>(() => {}),
  });
  assert.deepEqual(await checked.receiving, { type: "check-differs", by: "sender" });
  checked.pair.close();
  await checked.sending;
  assert.equal(differs.aborts, 1);

  const outdated = new RecordingSink();
  const pair = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.INIT) {
        frame[0] = FRAME_VERSION - 1;
      }
      return frame;
    },
  });
  const old = run({ bytes, pair, resumable: await dropped(outdated, { bytes }) });
  await assert.rejects(old.receiving, failedWith("peer-outdated"));
  assert.equal(outdated.aborts, 1);
  pair.close();
  await assert.rejects(old.sending);
});

test("an abort while the kept part resumes hands it back instead of discarding it", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const controller = new AbortController();
  const r = run({
    bytes,
    resumable: kept,
    signal: controller.signal,
    onResume: () => controller.abort(new Error("stopped")),
  });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error) && /stopped/.test(String(error)), String(error));
  assert.equal((error as ReceiveError).resumable?.sink, sink);
  await settle();
  assert.equal(sink.aborts, 0);
  r.pair.close();
  await assert.rejects(r.sending);
});

test("a connection lost before META hands the kept part back untouched", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const pair = channelPair({
    toRecipient(frame, p) {
      if (frame[1] !== SenderKind.META) {
        return frame;
      }
      setTimeout(() => p.close(), 10);
      return undefined;
    },
  });
  const r = run({ bytes, pair, resumable: kept });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  assert.equal((error as ReceiveError).resumable?.sink, sink);
  assert.equal((error as ReceiveError).resumable?.verifier.offset, 3 * MAX_CHUNK_BYTES);
  assert.equal(sink.aborts, 0);
  await assert.rejects(r.sending);
});

test("a kept part is discarded when the channel closes while the recipient's differs goes out", async () => {
  const bytes = new Uint8Array(randomBytes(300_000));
  const sink = new RecordingSink();
  const kept = await dropped(sink, { bytes });
  const pair = channelPair();
  const send = pair.recipient.send.bind(pair.recipient);
  pair.recipient.send = (data) => {
    if (data[1] === RecipientKind.CHECK) {
      pair.close();
    }
    send(data);
  };
  const r = run({
    bytes,
    pair,
    resumable: kept,
    senderConfirm: new Promise<boolean>(() => {}),
    recipientConfirm: Promise.resolve(false),
  });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.equal(sink.aborts, 1);
  await assert.rejects(r.sending);
});

test("aborts the sink when a chunk is tampered with", async () => {
  const sink = new RecordingSink();
  let chunks = 0;
  const pair = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.CHUNK && ++chunks === 3) {
        frame[HEADER_BYTES + 5] = (frame[HEADER_BYTES + 5] as number) ^ 1;
      }
      return frame;
    },
  });
  const r = run({ bytes: new Uint8Array(randomBytes(300_000)), pair, sink });
  await assert.rejects(r.receiving);
  assert.equal(sink.aborted, true);
  assert.equal(sink.writes, 2);
  pair.close();
  await assert.rejects(r.sending);
});

test("treats a missing END as truncation, and the next attempt gets only END", async () => {
  const bytes = new Uint8Array(randomBytes(100_000));
  // Every chunk carries file bytes, so the sink sees one write per chunk taken in.
  assert.equal(
    Math.ceil(bytes.length / MAX_CHUNK_BYTES),
    paddedLength(bytes.length) / MAX_CHUNK_BYTES,
  );
  const sink = new RecordingSink();
  let chunks = 0;
  let endDropped = false;
  // Close once END is dropped and every chunk before it has reached the sink, not on a timer.
  const closeWhenAllTakenIn = () => {
    if (endDropped && sink.writes === chunks) {
      pair.close();
    }
  };
  sink.onWrite = closeWhenAllTakenIn;
  const pair = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.CHUNK) {
        chunks++;
      }
      if (frame[1] !== SenderKind.END) {
        return frame;
      }
      endDropped = true;
      closeWhenAllTakenIn();
      return undefined;
    },
  });
  const r = run({ bytes, pair, sink });
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error) && /closed/.test(String(error)), String(error));
  assert.equal(sink.closed, false);
  await assert.rejects(r.sending);
  const kept = (error as ReceiveError).resumable;
  assert.equal(kept?.verifier.offset, paddedLength(bytes.length));

  const { pair: next, kinds } = watchedPair();
  const again = run({ bytes, pair: next, ...(kept ? { resumable: kept } : {}) });
  const result = await again.receiving;
  assert.equal(result.type, "received");
  if (result.type === "received") {
    assert.deepEqual(new Uint8Array(await (result.blob as Blob).arrayBuffer()), bytes);
  }
  assert.deepEqual(kinds, [SenderKind.INIT, SenderKind.META, SenderKind.END]);
  assert.equal(sink.aborts, 0);
});

async function failsOnSequence(toRecipient: NonNullable<Transit["toRecipient"]>): Promise<void> {
  const sink = new RecordingSink();
  const pair = channelPair({ toRecipient });
  const r = run({ bytes: new Uint8Array(randomBytes(300_000)), pair, sink });
  await assert.rejects(
    r.receiving,
    (error) => failedWith("invalid")(error) && /seq/.test(String(error)),
  );
  assert.equal(sink.aborted, true);
  pair.close();
  await assert.rejects(r.sending);
}

test("treats a dropped chunk as a failure", async () => {
  let chunks = 0;
  await failsOnSequence((frame) =>
    frame[1] === SenderKind.CHUNK && ++chunks === 2 ? undefined : frame,
  );
});

test("treats a dropped last chunk as invalid", async () => {
  let held: Uint8Array<ArrayBuffer> | undefined;
  await failsOnSequence((frame) => {
    if (frame[1] !== SenderKind.CHUNK) {
      return frame;
    }
    const before = held;
    held = frame;
    return before;
  });
});

test("treats a reordered chunk as invalid", async () => {
  let chunks = 0;
  let held: Uint8Array<ArrayBuffer> | undefined;
  await failsOnSequence((frame) => {
    if (frame[1] !== SenderKind.CHUNK) {
      return frame;
    }
    if (++chunks === 2) {
      held = frame;
      return undefined;
    }
    return chunks === 3 && held ? [frame, held] : frame;
  });
});

test("treats a repeated chunk as invalid", async () => {
  let chunks = 0;
  await failsOnSequence((frame) =>
    frame[1] === SenderKind.CHUNK && ++chunks === 2 ? [frame, frame.slice()] : frame,
  );
});

test("rejects when aborted during the offer and discards a late sink", async () => {
  const controller = new AbortController();
  const late = new RecordingSink();
  let decide: ((sink: Sink) => void) | undefined;
  let offered: () => void = () => {};
  const shown = new Promise<void>((resolve) => {
    offered = resolve;
  });
  const r = run({
    bytes: new Uint8Array(1000),
    signal: controller.signal,
    onOffer: () =>
      new Promise((resolve) => {
        decide = resolve;
        offered();
      }),
  });
  await shown;
  controller.abort(new Error("stopped"));
  await assert.rejects(r.receiving, /stopped/);
  decide?.(late);
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(late.aborted, true);
  r.pair.close();
  await assert.rejects(r.sending);
});

for (const early of ["CHUNK", "END"] as const) {
  test(`fails when the sender sends ${early} before the recipient answers`, async () => {
    const { secret } = createLink("https://localhost");
    const attempt = newAttempt();
    const pair = channelPair();
    const sent: number[] = [];
    pair.sender.addEventListener("message", (event) => {
      sent.push(new Uint8Array((event as MessageEvent).data)[1] as number);
    });
    let offered = false;
    let decide: ((sink: Sink | undefined) => void) | undefined;
    const receiving = receiveFile({
      channel: pair.recipient,
      maxMessageSize: 65536,
      secret,
      attempt,
      signal: new AbortController().signal,
      onOffer: () => {
        offered = true;
        return new Promise((resolve) => {
          decide = resolve;
        });
      },
      onProgress: () => {},
    });

    // A sender that does not wait for ACCEPT.
    const transferId = createTransferId();
    const writer = new FrameWriter(await deriveFileKey(secret, transferId, attempt), "s");
    const meta = {
      name: BUNDLE_NAME,
      size: 1,
      type: BUNDLE_TYPE,
      chunkSize: MAX_CHUNK_BYTES,
      from: "",
    };
    pair.sender.send(encodeInit(transferId));
    pair.sender.send(await writer.encrypt(SenderKind.META, encodeMeta(meta)));
    pair.sender.send(
      early === "CHUNK"
        ? await writer.encrypt(SenderKind.CHUNK, new Uint8Array(MAX_CHUNK_BYTES))
        : await writer.encrypt(SenderKind.END, encodeEnd(sha256(new Uint8Array(1)), 1)),
    );

    await assert.rejects(receiving, /before the recipient answered/);
    assert.equal(offered, true);
    // Accepting afterwards changes nothing: no answer is sent and the sink is discarded.
    const late = new RecordingSink();
    decide?.(late);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(sent, []);
    assert.equal(late.aborted, true);
    assert.equal(late.writes, 0);
  });
}

test("aborts when the sender ignores the credit window", async () => {
  const { secret } = createLink("https://localhost");
  const attempt = newAttempt();
  const pair = channelPair();
  let accepted: (() => void) | undefined;
  const acceptance = new Promise<void>((resolve) => {
    accepted = resolve;
  });
  pair.sender.addEventListener("message", (event) => {
    if (new Uint8Array((event as MessageEvent).data)[1] === RecipientKind.ACCEPT) {
      accepted?.();
    }
  });
  const sink = new RecordingSink();
  sink.write = () => new Promise(() => {});
  const receiving = receiveFile({
    channel: pair.recipient,
    maxMessageSize: 65536,
    secret,
    attempt,
    signal: new AbortController().signal,
    onOffer: async () => sink,
    onProgress: () => {},
  });
  receiving.catch(() => {});

  // A sender that sends far more CHUNKs than it was granted.
  const transferId = createTransferId();
  const writer = new FrameWriter(await deriveFileKey(secret, transferId, attempt), "s");
  const count = CREDIT_WINDOW_CHUNKS * 4;
  const meta = {
    name: BUNDLE_NAME,
    size: count * MIN_CHUNK_BYTES,
    type: BUNDLE_TYPE,
    chunkSize: MIN_CHUNK_BYTES,
    from: "",
  };
  pair.sender.send(encodeInit(transferId));
  pair.sender.send(await writer.encrypt(SenderKind.META, encodeMeta(meta)));
  await acceptance;
  for (let i = 0; i < count; i++) {
    pair.sender.send(await writer.encrypt(SenderKind.CHUNK, new Uint8Array(MIN_CHUNK_BYTES)));
  }

  await assert.rejects(
    receiving,
    (error: unknown) =>
      failedWith("invalid")(error) && /exceeded the frame window/.test(String(error)),
  );
  assert.equal(sink.aborted, true);
  pair.close();
});

/**
 * Counts CHUNK frames the sender has put on the channel against chunks the
 * sink has finished writing; `peak` is the most that were ever in between.
 */
function inFlight() {
  const count = { sent: 0, written: 0, peak: 0 };
  const pair = channelPair({
    toRecipient(frame) {
      if (frame[1] === SenderKind.CHUNK) {
        count.sent++;
        count.peak = Math.max(count.peak, count.sent - count.written);
      }
      return frame;
    },
  });
  return { pair, count };
}

test("a replayed INIT does not make the recipient use one key and nonce twice (FID-231)", async () => {
  const { secret } = createLink("https://localhost");
  const transferId = createTransferId();
  const recorded = newAttempt();
  const key = await deriveFileKey(secret, transferId, recorded);
  const init = encodeInit(transferId);
  const meta = await new FrameWriter(key, "s").encrypt(
    SenderKind.META,
    encodeMeta({
      name: BUNDLE_NAME,
      size: 5,
      type: BUNDLE_TYPE,
      chunkSize: MAX_CHUNK_BYTES,
      from: "",
    }),
  );
  /** Plays the recorded INIT and META to a recipient attempt; returns its first frame, if any. */
  const firstReply = async (accept: boolean, attempt: string) => {
    let got: (frame: Uint8Array<ArrayBuffer>) => void = () => {};
    const first = new Promise<Uint8Array<ArrayBuffer>>((done) => {
      got = done;
    });
    const pair = channelPair({ afterToSender: (frame) => got(frame) });
    const abort = new AbortController();
    const receiving = receiveFile({
      channel: pair.recipient,
      maxMessageSize: 65536,
      secret,
      attempt,
      signal: abort.signal,
      onOffer: async () => (accept ? new MemorySink() : undefined),
      onProgress: () => {},
    });
    pair.sender.send(init);
    pair.sender.send(meta);
    // A recipient that cannot open META rejects without sending anything.
    const frame = await Promise.race([
      first,
      receiving.then(
        () => new Promise<never>(() => {}),
        () => undefined,
      ),
    ]);
    abort.abort();
    pair.close();
    return frame;
  };
  // DECLINE in the recorded attempt and ACCEPT in the next would both be the recipient's frame 0.
  const declined = await firstReply(false, recorded);
  const accepted = await firstReply(true, newAttempt());
  const opens = (frame: Uint8Array<ArrayBuffer> | undefined) =>
    frame
      ? new FrameReader(key, "r").decrypt(frame).then(
          () => true,
          () => false,
        )
      : false;
  assert.equal(await opens(declined), true, "the recorded attempt answers as usual");
  assert.equal(
    await opens(accepted),
    false,
    "both attempts sealed their first frame under the same key, so with the same nonce",
  );
});

// The timeout only ends a run whose sender stops short of its window, which would wait forever.
test("a slow sink holds the sender to the credit window", { timeout: 60_000 }, async (t) => {
  const maxMessageSize = 4096;
  const chunkSize = maxMessageSize - FRAME_OVERHEAD_BYTES;
  const bytes = new Uint8Array(randomBytes(4 * CREDIT_WINDOW_CHUNKS * chunkSize));
  const { pair, count } = inFlight();
  // Ends a sender that a failure leaves waiting, which would keep the process alive.
  t.after(() => pair.close());
  // The sender reads a chunk only once it has credit for it. One that overruns its credit reads
  // the next chunk in the same task as it sends the last, before any timer, however busy the machine.
  let peakRead = 0;
  const blob = new Blob([bytes]);
  const file: FileSource = {
    name: BUNDLE_NAME,
    type: BUNDLE_TYPE,
    size: bytes.length,
    slice(start, end) {
      peakRead = Math.max(peakRead, end / chunkSize - count.written);
      return blob.slice(start, end);
    },
  };
  const sink = new RecordingSink();
  const write = sink.write.bind(sink);
  sink.write = async (chunk) => {
    // Each write waits until the sender, however slow, has used all its credit. The recipient
    // grants a full window past what it wrote, again after every half window.
    const toppedUp = count.written - (count.written % (CREDIT_WINDOW_CHUNKS / 2));
    const granted = Math.min(toppedUp + CREDIT_WINDOW_CHUNKS, 4 * CREDIT_WINDOW_CHUNKS);
    do {
      await new Promise((resolve) => setTimeout(resolve, 1));
    } while (count.sent < granted && !t.signal.aborted);
    await write(chunk);
    count.written++;
  };
  const r = run({ bytes, file, pair, sink, maxMessageSize });
  const result = await r.receiving;
  assert.equal(result.type, "received");
  if (result.type !== "received") {
    return;
  }
  assert.deepEqual(new Uint8Array(await (result.blob as Blob).arrayBuffer()), bytes);
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.equal(count.sent, 4 * CREDIT_WINDOW_CHUNKS);
  assert.equal(peakRead, CREDIT_WINDOW_CHUNKS);
});

/** Deterministic bytes for positions [start, end) of a generated file. */
function generated(start: number, end: number, out = new Uint8Array(end - start)) {
  for (let i = 0; i < out.length; i++) {
    const p = start + i;
    out[i] = (p ^ (p >>> 9) ^ (p >>> 17)) & 0xff;
  }
  return out;
}

/** A File-like input of `size` generated bytes that are made only when sliced. */
function generatedFile(size: number, start = 0, end = size): FileSource {
  return {
    name: BUNDLE_NAME,
    type: BUNDLE_TYPE,
    size: end - start,
    slice: (a = 0, b = end - start) =>
      generatedFile(size, start + a, Math.min(start + b, end)) as unknown as Blob,
    arrayBuffer: async () => generated(start, end).buffer,
  } as unknown as FileSource;
}

// Moderate sizes keep `pnpm check` fast. FIDANT_FLOW_FULL=1 sends 1 GiB through
// a slow sink and checks memory stays bounded by the credit window.
const full = process.env.FIDANT_FLOW_FULL === "1";

test("1 GiB through a slow sink keeps memory bounded", {
  skip: full ? false : "set FIDANT_FLOW_FULL=1 to run",
}, async () => {
  const size = 1024 ** 3;
  // One reused buffer, so hashing leaves no garbage to skew the samples below.
  const expected = createHash("sha256");
  const piece = new Uint8Array(1024 ** 2);
  for (let offset = 0; offset < size; offset += piece.length) {
    expected.update(generated(offset, offset + piece.length, piece));
  }
  const digest = new Uint8Array(expected.digest());

  const used = () => {
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  // Growth is the highest sample minus the lowest, so a collection
  // mid-transfer cannot hide growth.
  (globalThis as { gc?: () => void }).gc?.();
  let low = used();
  let high = low;
  let writes = 0;
  const { pair, count } = inFlight();
  const sink: Sink = {
    async write() {
      await new Promise((resolve) => setTimeout(resolve, 1));
      count.written++;
      if (++writes % 16 === 0) {
        const now = used();
        low = Math.min(low, now);
        high = Math.max(high, now);
      }
    },
    close: async () => undefined,
    abort: async () => {},
  };
  const started = performance.now();
  const r = run({
    bytes: new Uint8Array(),
    file: generatedFile(size),
    senderSha256: digest,
    pair,
    sink,
    maxMessageSize: 65536,
  });
  const result = await r.receiving;
  const seconds = (performance.now() - started) / 1000;
  assert.equal(result.type, "received");
  if (result.type === "received") {
    assert.deepEqual(result.sha256, digest);
  }
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  const mib = (high - low) / 1024 ** 2;
  console.log(
    `1 GiB in ${seconds.toFixed(1)} s, peak memory growth ${mib.toFixed(1)} MiB, peak in flight ${count.peak} chunks`,
  );
  assert.ok(count.peak <= CREDIT_WINDOW_CHUNKS, `peak ${count.peak}`);
  assert.ok(mib < 64, `peak memory growth ${mib.toFixed(1)} MiB`);
});

// A time limit on a group's submission after ACCEPT (0125 point 2).

const MiB = GROUP_STALL_BYTES;
const FIELDS: Field[] = [{ kind: "text", label: "Lunch" }];

/** A file of `size` zeros that hands out only the bytes before the last `allow()`; a read past them waits. */
function heldFile(size: number) {
  let allowed = 0;
  const waiting: (() => void)[] = [];
  const file: FileSource = {
    name: BUNDLE_NAME,
    type: BUNDLE_TYPE,
    size,
    slice: (start, end) => ({
      async arrayBuffer() {
        while (end > allowed) {
          await new Promise<void>((resolve) => waiting.push(resolve));
        }
        return new ArrayBuffer(end - start);
      },
    }),
  };
  const allow = (bytes: number) => {
    allowed = bytes;
    for (const resume of waiting.splice(0)) {
      resume();
    }
  };
  return { file, allow };
}

/** Starts a submission of a held file on the real sendFile, and mocks the clock first. */
function held(
  t: TestContext,
  size: number,
  options: Partial<RunOptions> = {},
  chunkSize = MiB / 32,
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { file, allow } = heldFile(size);
  const sink = new RecordingSink();
  const r = run({
    bytes: new Uint8Array(size),
    file,
    sink,
    fields: FIELDS,
    group: true,
    maxMessageSize: chunkSize + FRAME_OVERHEAD_BYTES,
    ...options,
  });
  // Stops the sender's progress timer if an assertion fails first.
  t.after(() => r.pair.close());
  let ended = false;
  const over = () => {
    ended = true;
  };
  r.receiving.then(over, over);
  return {
    ...r,
    sink,
    /** Lets the sender send the file's first `bytes`, and waits until the sink has them. */
    async bring(bytes: number) {
      allow(bytes);
      await until(() => sink.writes * chunkSize >= bytes);
      assert.equal(sink.writes * chunkSize, bytes);
    },
    /** Moves the clock on, and checks that the receive goes on. */
    async goesOn(ms: number) {
      t.mock.timers.tick(ms);
      await settle();
      assert.equal(ended, false);
    },
    /** Moves the clock on, and checks that the receive ends. */
    async ends(ms: number) {
      t.mock.timers.tick(ms);
      await until(() => ended);
      assert.equal(ended, true);
    },
  };
}

test("a group's submission that stalls is declined on both sides and discarded", async (t) => {
  const r = held(t, 3 * MiB);
  await r.bring(MiB / 2);
  await r.goesOn(GROUP_STALL_MS - 1);
  await r.ends(1);
  assert.deepEqual(await r.receiving, { type: "declined" });
  assert.deepEqual(await r.sending, { type: "declined" }, "the sender could decrypt DECLINE");
  assert.equal(r.sink.aborts, 1);
  assert.equal(r.sink.closed, false);
});

test("a group's sender that sends nothing after ACCEPT is cut", async (t) => {
  const pair = channelPair();
  let granted = false;
  pair.sender.addEventListener("message", (event) => {
    granted ||= new Uint8Array(event.data)[1] === RecipientKind.CREDIT;
  });
  const r = held(t, MiB, { pair });
  await until(() => granted);
  await r.ends(GROUP_STALL_MS);
  assert.deepEqual(await r.receiving, { type: "declined" });
  assert.deepEqual(await r.sending, { type: "declined" });
  assert.equal(r.sink.aborts, 1);
});

test("DECLINE follows the CREDITs that went out before a stall", async (t) => {
  // Small chunks, so that the window is topped up several times before the stall.
  const r = held(t, 2 * MiB, {}, 2048);
  await r.bring(MiB / 2);
  await r.ends(GROUP_STALL_MS);
  assert.deepEqual(await r.sending, { type: "declined" });
});

test("a group's submission that trickles in under 1 MiB a minute is cut", async (t) => {
  const r = held(t, 3 * MiB);
  await r.bring(MiB / 4);
  await r.goesOn(GROUP_STALL_MS / 2);
  await r.bring(MiB - MiB / 32);
  await r.ends(GROUP_STALL_MS / 2);
  assert.deepEqual(await r.receiving, { type: "declined" });
  assert.deepEqual(await r.sending, { type: "declined" });
});

test("a group's submission that brings 1 MiB in each minute is never cut", async (t) => {
  const r = held(t, 3.5 * MiB);
  for (const bytes of [MiB, 2 * MiB, 3 * MiB]) {
    await r.goesOn(GROUP_STALL_MS - 1);
    await r.bring(bytes);
  }
  // Less than 1 MiB is left, so the end has a minute too.
  await r.goesOn(GROUP_STALL_MS - 1);
  await r.bring(3.5 * MiB);
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.equal(r.sink.aborts, 0);
});

test("without a group a submission that stalls is never cut", async (t) => {
  const r = held(t, MiB, { group: false });
  await r.bring(MiB / 2);
  await r.goesOn(60 * GROUP_STALL_MS);
  await r.bring(MiB);
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("a group's submission that ended in time is kept however long the check takes", async (t) => {
  const { promise, resolve } = confirmation();
  let checking = false;
  const r = held(t, MiB / 2, {
    check: () => {
      checking = true;
      return promise;
    },
  });
  await r.bring(MiB / 2);
  await until(() => checking);
  await r.goesOn(2 * GROUP_STALL_MS);
  resolve(true);
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
  assert.equal(r.sink.aborts, 0);
});

test("a group's frames that wait for a slow sink count, even when the minute ends meanwhile", async (t) => {
  const slow = confirmation();
  const sink = new RecordingSink();
  const write = sink.write.bind(sink);
  let writing = false;
  sink.write = async (chunk) => {
    writing = true;
    await slow.promise;
    await write(chunk);
  };
  const bytes = new Uint8Array(100_000);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { pair, kinds } = watchedPair();
  const r = run({ bytes, pair, sink, fields: FIELDS, group: true });
  // Everything, END included, waits behind the first write.
  await until(() => writing && kinds.at(-1) === SenderKind.END);
  t.mock.timers.tick(GROUP_STALL_MS);
  await settle();
  slow.resolve(true);
  assert.equal((await r.receiving).type, "received");
  assert.deepEqual(await r.sending, { type: "receipt", match: true });
});

test("a lost connection stays one when the minute ends right after it", async (t) => {
  const r = held(t, 3 * MiB);
  await r.bring(MiB / 2);
  r.pair.close();
  await r.ends(GROUP_STALL_MS);
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error) && /closed/.test(String(error)), String(error));
  await (error as ReceiveError).resumable?.sink.abort();
});

test("a bad frame stays invalid when the minute ended before the page read it", async (t) => {
  const r = held(t, 3 * MiB);
  // The write never finishes, so the page is held up while a frame that can't decrypt arrives.
  const write = r.sink.write.bind(r.sink);
  r.sink.write = async (chunk) => {
    await write(chunk);
    await new Promise(() => {});
  };
  await r.bring(MiB / 32);
  await r.goesOn(GROUP_STALL_MS);
  r.pair.sender.send(new Uint8Array(64));
  const error = await outcome(r.receiving);
  assert.ok(failedWith("invalid")(error), String(error));
  assert.equal(r.sink.aborts, 1);
});

test("a DECLINE that can't go out still ends the receive, with nothing kept", async (t) => {
  const pair = channelPair();
  const send = pair.recipient.send.bind(pair.recipient);
  pair.recipient.send = (frame) => {
    if (frame[1] === RecipientKind.DECLINE) {
      throw new Error("channel is gone");
    }
    send(frame);
  };
  const r = held(t, 3 * MiB, { pair });
  await r.bring(MiB / 2);
  await r.ends(GROUP_STALL_MS);
  const error = await outcome(r.receiving);
  assert.ok(failedWith("connection")(error), String(error));
  assert.ok(!(error as ReceiveError).resumable, "nothing kept");
  assert.equal(r.sink.aborts, 1);
  pair.close();
  await assert.rejects(r.sending);
});

test("reports that every byte has arrived before END, however soon after the last report", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const bytes = new Uint8Array(randomBytes(300_000));
  const pair = channelPair({
    toRecipient: (frame) => (frame[1] === SenderKind.END ? undefined : frame),
  });
  const r = run({ bytes, pair });
  r.receiving.catch(() => {});
  t.after(() => pair.close());
  for (let i = 0; i < 200 && r.progress.at(-1) !== bytes.length; i++) {
    await new Promise((resolve) => realTimeout(resolve, 5));
  }
  assert.equal(r.progress.length, 2);
  assert.equal(r.progress.at(-1), bytes.length);
});

for (const goesOut of [true, false]) {
  test(`a sink that refuses the size ends as too-big with nothing kept${goesOut ? ", and the sender gets DECLINE" : ", also when DECLINE can't go out"}`, {
    timeout: 10_000,
  }, async () => {
    const pair = channelPair();
    const send = pair.recipient.send.bind(pair.recipient);
    pair.recipient.send = (frame) => {
      if (!goesOut && frame[1] === RecipientKind.DECLINE) {
        pair.close();
        throw new Error("channel is gone");
      }
      send(frame);
    };
    const sink = new RecordingSink();
    sink.write = async () => {
      throw new ReceiveError("too-big", "over the limit");
    };
    // Larger than the credit window, so the sender still sends when it is told.
    const r = run({ bytes: new Uint8Array(3 * MiB), sink, pair, maxMessageSize: 65536 });
    const error = await outcome(r.receiving);
    assert.ok(failedWith("too-big")(error), String(error));
    assert.equal((error as ReceiveError).resumable, undefined);
    assert.equal(sink.aborts, 1);
    if (goesOut) {
      assert.deepEqual(await r.sending, { type: "declined" }, "the sender could decrypt DECLINE");
    } else {
      await assert.rejects(r.sending);
    }
  });
}
