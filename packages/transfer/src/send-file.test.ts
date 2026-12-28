import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { HANDOFF_MAX_RANGE } from "@fidant/protocol";
import { bundleSource } from "./bundle.ts";
import { encodeFields, type Field, UnknownFieldKindError } from "./form.ts";
import {
  decodeCheck,
  decodeInit,
  decodeMeta,
  encodeAccept,
  encodeCheck,
  encodeCredit,
  type FileMeta,
  FORM_PADDED_BYTES,
  FRAME_OVERHEAD_BYTES,
  FrameReader,
  FrameWriter,
  HEADER_BYTES,
  MAX_CHUNK_BYTES,
  MIN_CHUNK_BYTES,
  paddedLength,
  padJson,
  ReceiveVerifier,
  RecipientKind,
  SenderKind,
  TAG_BYTES,
} from "./frames.ts";
import { deriveFileKey } from "./keys.ts";
import { createLink } from "./link.ts";
import { DEFAULT_MAX_MESSAGE_SIZE } from "./peer.ts";
import {
  abortable,
  anySignal,
  anySignalFallback,
  type FileSource,
  type FrameChannel,
  HASH_SLICE_BYTES,
  hashFile,
  sendFile,
  watchReads,
} from "./send-file.ts";
import { acceptingChannel } from "./sender-fakes.ts";
import {
  MAX_TEXT_BYTES,
  MAX_TEXT_LENGTH,
  TEXT_TYPE,
  textFile,
  textFitsOneChunk,
} from "./text-secret.ts";

/** The recipient's attempt ID (22 base64url characters, like a link ID). */
const ATTEMPT = "A".repeat(22);

type Behaviour =
  | "accept"
  | "decline"
  /** Accepts, then sends DECLINE after the first CHUNK. */
  | "decline-mid-stream"
  /** Sends DECLINE after END, in RECEIPT's place. */
  | "decline-after-end"
  | "bad-receipt"
  | "close-after-meta"
  | "wrong-key"
  | "garbage-mid-stream"
  /** Never grants credit, so no CHUNK may be sent. */
  | "no-credit"
  /** Grants 1 chunk with ACCEPT, then 1 more per chunk received. */
  | "stingy"
  /** Sends one more CREDIT after END, before RECEIPT. */
  | "credit-after-end";

/** The window the scripted recipient grants unless it is "stingy". */
const WINDOW = 8;

/**
 * A fake open data channel whose far end is a scripted recipient using the
 * real frame code. Messages are delivered asynchronously, like a real channel.
 * It accepts at `resume.offset`, holding the chunks of `resume.held` before it,
 * and closes the channel if a frame fails its checks.
 */
function fakeChannel(
  secret: string,
  behaviour: Behaviour,
  resume: { offset: number; held?: Uint8Array } = { offset: 0 },
) {
  const target = new EventTarget();
  const received: {
    meta?: FileMeta;
    bytes: number;
    frames: number;
    chunkFrames: number[];
    /** CHUNKs the sender sent beyond the credit delivered to it so far. */
    overdrawn: number;
    /** The kind of every frame the sender sent, in order. */
    kinds: number[];
    /** The sender's CHECK verdicts. */
    checks: boolean[];
  } = { bytes: 0, frames: 0, chunkFrames: [], overdrawn: 0, kinds: [], checks: [] };
  let granted = 0;
  let delivered = 0;
  let chunksSent = 0;
  let readyState: RTCDataChannelState = "open";
  let incoming: Promise<void> = Promise.resolve();
  let reader: FrameReader | undefined;
  let writer: FrameWriter | undefined;
  const verifier = new ReceiveVerifier();
  let replies: Promise<void> = Promise.resolve();

  const reply = async (kind: RecipientKind, body: Uint8Array) => {
    const current = writer;
    if (!current) {
      throw new Error("no writer");
    }
    // A writer's encrypts must not overlap (frames.ts), or frames can go out of seq order.
    replies = replies.then(async () => {
      const frame = await current.encrypt(kind, body);
      const to = granted;
      setTimeout(() => {
        if (kind === RecipientKind.CREDIT) {
          delivered = to;
        }
        target.dispatchEvent(new MessageEvent("message", { data: frame.buffer }));
      });
    });
    await replies;
  };
  const grant = async (to: number) => {
    granted = to;
    await reply(RecipientKind.CREDIT, encodeCredit(to));
  };
  const close = () => {
    readyState = "closed";
    target.dispatchEvent(new Event("close"));
  };

  const handle = async (data: Uint8Array) => {
    received.frames++;
    if (!reader) {
      const transferId = decodeInit(data);
      const key = await deriveFileKey(secret, transferId, ATTEMPT);
      reader = new FrameReader(key, "s");
      const replyKey =
        behaviour === "wrong-key"
          ? await deriveFileKey(createLink("https://localhost").secret, transferId, ATTEMPT)
          : key;
      writer = new FrameWriter(replyKey, "r");
      return;
    }
    const frame = await reader.decrypt(data);
    if (frame.kind === SenderKind.CHECK) {
      received.checks.push(decodeCheck(frame.body));
      if (!decodeCheck(frame.body)) {
        close();
      }
      return;
    }
    if (frame.kind === SenderKind.CHUNK) {
      received.chunkFrames.push(data.length);
    }
    if (frame.kind === SenderKind.META) {
      received.meta = decodeMeta(frame.body);
      verifier.meta(received.meta);
      const { chunkSize } = received.meta;
      for (let offset = 0; resume.held && offset < resume.offset; offset += chunkSize) {
        const body = new Uint8Array(chunkSize);
        body.set(resume.held.subarray(offset, offset + chunkSize));
        verifier.chunk(body);
      }
      if (behaviour === "close-after-meta") {
        close();
      } else if (behaviour === "decline") {
        await reply(RecipientKind.DECLINE, new Uint8Array());
      } else {
        await reply(RecipientKind.ACCEPT, encodeAccept(resume.offset));
        if (behaviour !== "no-credit") {
          await grant(behaviour === "stingy" ? 1 : WINDOW);
        }
      }
    } else if (frame.kind === SenderKind.CHUNK) {
      received.bytes += verifier.chunk(frame.body).length;
      if (behaviour === "decline-mid-stream") {
        if (received.chunkFrames.length === 1) {
          await reply(RecipientKind.DECLINE, new Uint8Array());
        }
        return;
      }
      await grant(received.chunkFrames.length + (behaviour === "stingy" ? 1 : WINDOW));
      if (behaviour === "garbage-mid-stream" && received.chunkFrames.length === 1) {
        const garbage = new Uint8Array(HEADER_BYTES + TAG_BYTES + 32);
        setTimeout(() =>
          target.dispatchEvent(new MessageEvent("message", { data: garbage.buffer })),
        );
      }
    } else if (frame.kind === SenderKind.END && behaviour === "decline-after-end") {
      await reply(RecipientKind.DECLINE, new Uint8Array());
    } else if (frame.kind === SenderKind.END) {
      const sha = verifier.end(frame.body);
      if (behaviour === "bad-receipt") {
        sha[0] = (sha[0] as number) ^ 1;
      }
      if (behaviour === "credit-after-end") {
        await grant(granted + WINDOW);
      }
      await reply(RecipientKind.RECEIPT, sha);
    }
  };

  const channel: FrameChannel = {
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    get readyState() {
      return readyState;
    },
    send(data) {
      received.kinds.push(data[1] as number);
      if (data[1] === SenderKind.CHUNK && chunksSent++ >= delivered) {
        received.overdrawn++;
      }
      const copy = data.slice();
      incoming = incoming.then(() => handle(copy));
      incoming.catch(close);
    },
    addEventListener: target.addEventListener.bind(target) as FrameChannel["addEventListener"],
    removeEventListener: target.removeEventListener.bind(
      target,
    ) as FrameChannel["removeEventListener"],
  };
  /** Sends a recipient's frame once INIT has arrived. */
  const frame = async (kind: RecipientKind, body: Uint8Array) => {
    await incoming;
    await reply(kind, body);
  };
  /** Sends the recipient's CHECK verdict once INIT has arrived. */
  const check = (matches: boolean) => frame(RecipientKind.CHECK, encodeCheck(matches));
  /** Resolves once every frame sent so far is decrypted and handled; `kinds` alone doesn't wait for that. */
  const done = () => incoming;
  return { channel, received, check, frame, done };
}

function sha256(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}

function options(channel: FrameChannel, secret: string, bytes: Uint8Array, signal?: AbortSignal) {
  const file = new File([bytes as Uint8Array<ArrayBuffer>], "report.bin", {
    type: "application/octet-stream",
  });
  const progress: number[] = [];
  let accepted = false;
  return {
    progress,
    wasAccepted: () => accepted,
    value: {
      channel,
      maxMessageSize: 65536,
      file,
      from: "Anna",
      secret,
      attempt: ATTEMPT,
      sha256: Promise.resolve(sha256(bytes)),
      signal: signal ?? new AbortController().signal,
      onAccepted: () => {
        accepted = true;
      },
      onProgress: (n: number) => {
        progress.push(n);
      },
    },
  };
}

test("sends a file and reports a matching receipt", async () => {
  const { secret } = createLink("https://localhost");
  const bytes = new Uint8Array(randomBytes(300_000));
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, bytes);
  const result = await sendFile(o.value);
  await fake.done();
  assert.deepEqual(result, { type: "receipt", match: true });
  assert.equal(o.wasAccepted(), true);
  assert.equal(fake.received.bytes, bytes.length);
  assert.deepEqual(fake.received.meta, {
    name: "report.bin",
    size: bytes.length,
    type: "application/octet-stream",
    chunkSize: 48 * 1024,
    from: "Anna",
  });
  assert.equal(o.progress.at(-1), bytes.length);
});

test("onEndSent is called once all of the file and END went out, and not before", async () => {
  const { secret } = createLink("https://localhost");
  for (const credit of [0, 1]) {
    const abort = new AbortController();
    const o = options(
      acceptingChannel(secret, ATTEMPT, credit),
      secret,
      new Uint8Array(5),
      abort.signal,
    );
    let ends = 0;
    const result = sendFile({ ...o.value, onEndSent: () => ends++ });
    const rejected = assert.rejects(result);
    for (let turn = 0; turn < 200 && ends === 0; turn++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(o.wasAccepted(), true);
    assert.equal(ends, credit, `${credit} CHUNK granted`);
    abort.abort();
    await rejected;
  }
});

test("sends an empty file", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const result = await sendFile(options(fake.channel, secret, new Uint8Array()).value);
  assert.deepEqual(result, { type: "receipt", match: true });
});

test("every CHUNK frame is full size, so the exact file size stays hidden", async () => {
  const c = MAX_CHUNK_BYTES;
  for (const size of [0, 1, c - 1, c, c + 1, 3 * c + 7]) {
    const { secret } = createLink("https://localhost");
    const fake = fakeChannel(secret, "accept");
    const bytes = new Uint8Array(randomBytes(size));
    const o = options(fake.channel, secret, bytes);
    assert.deepEqual(await sendFile(o.value), { type: "receipt", match: true }, `size ${size}`);
    await fake.done();
    assert.equal(fake.received.bytes, size);
    assert.equal(fake.received.chunkFrames.length, paddedLength(size) / c, `size ${size}`);
    assert.ok(fake.received.chunkFrames.length >= 1);
    for (const length of fake.received.chunkFrames) {
      assert.equal(length, HEADER_BYTES + c + TAG_BYTES, `size ${size}`);
    }
    assert.equal(o.progress.at(-1) ?? 0, size);
    assert.ok(o.progress.every((n) => n <= size));
  }
});

test("a text goes as exactly one CHUNK on every connection that may carry it", async () => {
  const sizes = [262_144, DEFAULT_MAX_MESSAGE_SIZE, MAX_TEXT_BYTES + FRAME_OVERHEAD_BYTES];
  for (const maxMessageSize of sizes) {
    for (const text of ["x", "€".repeat(MAX_TEXT_LENGTH)]) {
      const label = `max message size ${maxMessageSize}, text of ${text.length} characters`;
      const file = textFile(text);
      assert.ok(file, label);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { secret } = createLink("https://localhost");
      const fake = fakeChannel(secret, "accept");
      const o = options(fake.channel, secret, bytes);
      const result = await sendFile({ ...o.value, file, maxMessageSize });
      await fake.done();
      const chunkSize = Math.min(MAX_CHUNK_BYTES, maxMessageSize - FRAME_OVERHEAD_BYTES);
      assert.deepEqual(result, { type: "receipt", match: true }, label);
      assert.deepEqual(fake.received.chunkFrames, [HEADER_BYTES + chunkSize + TAG_BYTES], label);
      assert.equal(fake.received.meta?.type, TEXT_TYPE, label);
      assert.equal(fake.received.meta?.chunkSize, chunkSize, label);
      assert.equal(fake.received.bytes, bytes.length, label);
    }
  }
});

test("reports a declined offer without sending chunks", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "decline");
  const o = options(fake.channel, secret, new Uint8Array(randomBytes(100_000)));
  const result = await sendFile(o.value);
  await fake.done();
  assert.deepEqual(result, { type: "declined" });
  assert.equal(o.wasAccepted(), false);
  assert.equal(fake.received.frames, 2);
});

test("reports a DECLINE after ACCEPT as declined, and stops sending", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "decline-mid-stream");
  const o = options(fake.channel, secret, new Uint8Array(4 * 1024 * 1024));
  assert.deepEqual(await sendFile(o.value), { type: "declined" });
  await fake.done();
  assert.equal(o.wasAccepted(), true);
  assert.equal(fake.received.kinds.includes(SenderKind.END), false);
});

test("reports a DECLINE after END as declined", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "decline-after-end");
  const o = options(fake.channel, secret, new Uint8Array(1000));
  assert.deepEqual(await sendFile(o.value), { type: "declined" });
  assert.equal(fake.received.kinds.at(-1), SenderKind.END);
});

test("reports a DECLINE as declined while a read of the file hangs", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, new Uint8Array(1000));
  const hanging = { arrayBuffer: () => new Promise<ArrayBuffer>(() => {}) };
  const file = { ...plainSource(new Uint8Array(1000)).source, slice: () => hanging };
  const sending = sendFile({ ...o.value, file });
  await until(() => o.wasAccepted());
  await fake.frame(RecipientKind.DECLINE, new Uint8Array());
  assert.deepEqual(await sending, { type: "declined" });
});

test("reports a receipt that does not match", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "bad-receipt");
  const result = await sendFile(options(fake.channel, secret, new Uint8Array(1000)).value);
  assert.deepEqual(result, { type: "receipt", match: false });
});

test("rejects when the channel closes", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "close-after-meta");
  await assert.rejects(
    sendFile(options(fake.channel, secret, new Uint8Array(1000)).value),
    /data channel closed/,
  );
});

test("rejects when aborted", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const controller = new AbortController();
  const o = options(fake.channel, secret, new Uint8Array(1000), controller.signal);
  const pending = sendFile(o.value);
  controller.abort(new Error("stopped"));
  await assert.rejects(pending, /stopped/);
});

test("abortable on an aborted signal leaves no unhandled rejection behind", async () => {
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", note);
  try {
    const controller = new AbortController();
    controller.abort(new Error("aborted"));
    await assert.rejects(abortable(Promise.reject(new Error("late")), controller.signal), {
      message: "aborted",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("unhandledRejection", note);
  }
  assert.deepEqual(unhandled, []);
});

test("rejects an answer sealed with the wrong key", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "wrong-key");
  await assert.rejects(sendFile(options(fake.channel, secret, new Uint8Array(10)).value));
});

test("stops sending as soon as the recipient sends a bad frame mid-stream", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "garbage-mid-stream");
  const size = 4 * 1024 * 1024;
  await assert.rejects(sendFile(options(fake.channel, secret, new Uint8Array(size)).value));
  await fake.done();
  const total = paddedLength(size) / MAX_CHUNK_BYTES;
  assert.ok(
    fake.received.chunkFrames.length < total / 2,
    `sent ${fake.received.chunkFrames.length} of ${total} chunks`,
  );
});

test("sends no CHUNK without credit, and aborting still rejects", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "no-credit");
  const controller = new AbortController();
  const o = options(fake.channel, secret, new Uint8Array(100_000), controller.signal);
  const pending = sendFile(o.value);
  await until(() => o.wasAccepted());
  // Abort before asserting, so a failure here cannot leave sendFile waiting for credit and the run hanging.
  controller.abort(new Error("stopped"));
  assert.equal(o.wasAccepted(), true);
  await assert.rejects(pending, /stopped/);
  await fake.done();
  assert.equal(fake.received.chunkFrames.length, 0);
});

test("never sends more CHUNKs than the recipient granted", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "stingy");
  const bytes = new Uint8Array(randomBytes(10 * MAX_CHUNK_BYTES + 5));
  const result = await sendFile(options(fake.channel, secret, bytes).value);
  await fake.done();
  assert.deepEqual(result, { type: "receipt", match: true });
  assert.equal(fake.received.chunkFrames.length, 11);
  assert.equal(fake.received.overdrawn, 0);
});

test("continues from ACCEPT's offset: only the remaining CHUNKs, then END with the whole file's checksum", async () => {
  const { secret } = createLink("https://localhost");
  const bytes = new Uint8Array(randomBytes(5 * MAX_CHUNK_BYTES + 7));
  const chunks = paddedLength(bytes.length) / MAX_CHUNK_BYTES;
  const offset = 2 * MAX_CHUNK_BYTES;
  const fake = fakeChannel(secret, "accept", { offset, held: bytes });
  const o = options(fake.channel, secret, bytes);
  assert.deepEqual(await sendFile(o.value), { type: "receipt", match: true });
  await fake.done();
  assert.equal(fake.received.chunkFrames.length, chunks - 2);
  assert.equal(fake.received.bytes, bytes.length - offset);
  assert.equal(o.progress[0], offset, "progress starts at the offset");
  assert.equal(o.progress.at(-1), bytes.length);
});

test("an offset at the padded length sends END only", async () => {
  const { secret } = createLink("https://localhost");
  const bytes = new Uint8Array(randomBytes(3 * MAX_CHUNK_BYTES + 7));
  const offset = paddedLength(bytes.length);
  const fake = fakeChannel(secret, "accept", { offset, held: bytes });
  const result = await sendFile(options(fake.channel, secret, bytes).value);
  await fake.done();
  assert.deepEqual(result, { type: "receipt", match: true });
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.META, SenderKind.END]);
});

test("refuses an offset off a chunk boundary or past the padded length, and sends no CHUNK", async () => {
  const bytes = new Uint8Array(randomBytes(3 * MAX_CHUNK_BYTES + 7));
  const padded = paddedLength(bytes.length);
  for (const offset of [1, MAX_CHUNK_BYTES - 1, MAX_CHUNK_BYTES + 1, padded + MAX_CHUNK_BYTES]) {
    const { secret } = createLink("https://localhost");
    const fake = fakeChannel(secret, "accept", { offset });
    const o = options(fake.channel, secret, bytes);
    await assert.rejects(sendFile(o.value), /ACCEPT offset/, `offset ${offset}`);
    await fake.done();
    assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.META], `offset ${offset}`);
    assert.equal(o.wasAccepted(), false);
  }
});

test("a CREDIT after END is accepted", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "credit-after-end");
  const result = await sendFile(options(fake.channel, secret, new Uint8Array(1000)).value);
  assert.deepEqual(result, { type: "receipt", match: true });
});

for (const [label, any] of [
  ["anySignal", anySignal],
  ["anySignalFallback", anySignalFallback],
] as const) {
  test(`${label} aborts with the first signal's reason`, () => {
    const a = new AbortController();
    const b = new AbortController();
    const signal = any([a.signal, b.signal]);
    assert.equal(signal.aborted, false);
    let events = 0;
    signal.addEventListener("abort", () => events++);
    b.abort(new Error("second"));
    a.abort(new Error("first"));
    assert.equal(signal.aborted, true);
    assert.equal((signal.reason as Error).message, "second");
    assert.equal(events, 1);

    const done = new AbortController();
    done.abort(new Error("already"));
    const early = any([new AbortController().signal, done.signal]);
    assert.equal(early.aborted, true);
    assert.equal((early.reason as Error).message, "already");
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Waits, for up to 5 s, until `done()` holds, then a little longer for anything that should not follow. */
async function until(done: () => boolean) {
  for (let i = 0; i < 250 && !done(); i++) {
    await settle();
  }
  await settle();
}

function confirmation() {
  let resolve: (matches: boolean) => void = () => {};
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("waits for both checks before META", async () => {
  const { secret } = createLink("https://localhost");
  const bytes = new Uint8Array(randomBytes(1000));
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, bytes);
  const own = confirmation();
  let checked = 0;
  const sending = sendFile({ ...o.value, confirm: own.promise, onChecked: () => checked++ });
  await until(() => fake.received.kinds.length >= 1);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT]);

  own.resolve(true);
  await until(() => fake.received.kinds.length >= 2);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.CHECK]);
  await fake.done();
  assert.deepEqual(fake.received.checks, [true]);
  assert.equal(checked, 0);

  await fake.check(true);
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.equal(checked, 1);
  assert.deepEqual(fake.received.kinds.slice(0, 3), [
    SenderKind.INIT,
    SenderKind.CHECK,
    SenderKind.META,
  ]);
});

test("the recipient's match alone sends nothing about the file", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, new Uint8Array(10));
  const own = confirmation();
  const sending = sendFile({ ...o.value, confirm: own.promise });
  await fake.check(true);
  await settle();
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT]);
  own.resolve(true);
  assert.deepEqual(await sending, { type: "receipt", match: true });
});

test("recipient differs: no META, even before the sender clicked", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile({ ...o.value, confirm: new Promise<boolean>(() => {}) });
  await fake.check(false);
  assert.deepEqual(await sending, { type: "check-differs", by: "recipient" });
  await settle();
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT]);
  assert.equal(fake.received.meta, undefined);
});

test("sender differs: CHECK(0) goes out and nothing about the file", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile({ ...o.value, confirm: Promise.resolve(false) });
  assert.deepEqual(await sending, { type: "check-differs", by: "sender" });
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.CHECK]);
  assert.deepEqual(fake.received.checks, [false]);
  assert.equal(fake.received.meta, undefined);
});

test("hashFile matches node:crypto across slice boundaries", async () => {
  for (const size of [0, 1, HASH_SLICE_BYTES - 1, HASH_SLICE_BYTES, HASH_SLICE_BYTES + 7]) {
    const bytes = new Uint8Array(randomBytes(size));
    const digest = await hashFile(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    assert.deepEqual(digest, sha256(bytes), `size ${size}`);
  }
});

test("a hash slice of a handed file fits in one handoff range", () => {
  assert.equal(HASH_SLICE_BYTES, HANDOFF_MAX_RANGE);
});

test("hashFile stops when aborted", async () => {
  const controller = new AbortController();
  controller.abort(new Error("other file"));
  await assert.rejects(hashFile(new Blob([new Uint8Array(10)]), controller.signal), /other file/);
});

/**
 * A file that is not a Blob: it hands out copies of `bytes` the way the send
 * page's reader for a handed file does, and fails the test on a range outside
 * the file, an empty one or one that runs backwards.
 */
function plainSource(bytes: Uint8Array, name = "report.bin") {
  const ranges: [number, number][] = [];
  const source: FileSource = {
    name,
    type: "application/octet-stream",
    size: bytes.length,
    slice(start, end) {
      assert.ok(Number.isInteger(start) && Number.isInteger(end), `range ${start}-${end}`);
      assert.ok(0 <= start && start < end && end <= bytes.length, `range ${start}-${end}`);
      ranges.push([start, end]);
      return { arrayBuffer: async () => bytes.slice(start, end).buffer };
    },
  };
  return { source, ranges };
}

test("hashFile reads a source that is not a Blob to the same hash as a Blob", async () => {
  for (const size of [0, 1, HASH_SLICE_BYTES - 1, HASH_SLICE_BYTES, 2 * HASH_SLICE_BYTES + 7]) {
    const bytes = new Uint8Array(randomBytes(size));
    const { source, ranges } = plainSource(bytes);
    const digest = await hashFile(source);
    assert.deepEqual(digest, await hashFile(new Blob([bytes as Uint8Array<ArrayBuffer>])));
    assert.deepEqual(digest, sha256(bytes), `size ${size}`);
    assert.equal(ranges.length, Math.ceil(size / HASH_SLICE_BYTES), `size ${size}`);
  }
});

test("watchReads passes the name, type, size and bytes through", async () => {
  const bytes = new Uint8Array(randomBytes(10));
  const watched = watchReads(plainSource(bytes).source, () => assert.fail("no read failed"));
  assert.equal(watched.name, "report.bin");
  assert.equal(watched.type, "application/octet-stream");
  assert.equal(watched.size, 10);
  assert.deepEqual(new Uint8Array(await watched.slice(2, 7).arrayBuffer()), bytes.slice(2, 7));
});

/** A source whose every read rejects with `error`. */
function unreadable(error: Error): FileSource {
  return {
    ...plainSource(new Uint8Array(10)).source,
    slice: () => ({ arrayBuffer: () => Promise.reject(error) }),
  };
}

test("watchReads reports a failed read before its reader sees the same error", async () => {
  const error = new Error("changed on disk");
  const seen: unknown[] = [];
  const watched = watchReads(unreadable(error), () => seen.push("lost"));
  await watched
    .slice(0, 10)
    .arrayBuffer()
    .catch((reason: unknown) => seen.push(reason));
  assert.equal(seen.length, 2);
  assert.equal(seen[0], "lost");
  assert.equal(seen[1], error);
});

test("a failed read of a bundle reports only the item that failed", async () => {
  const error = new Error("changed on disk");
  const lost: string[] = [];
  const bundle = bundleSource([
    watchReads(plainSource(new Uint8Array(10)).source, () => lost.push("first")),
    watchReads(unreadable(error), () => lost.push("second")),
    watchReads(plainSource(new Uint8Array(10)).source, () => lost.push("third")),
  ]);
  await assert.rejects(hashFile(bundle), error);
  assert.deepEqual(lost, ["second"]);
});

test("sendFile sends a source that is not a Blob as it sends a Blob", async () => {
  const c = MAX_CHUNK_BYTES;
  for (const size of [0, 1, c - 1, c, 3 * c + 7]) {
    const bytes = new Uint8Array(randomBytes(size));
    const sent: { meta: FileMeta | undefined; bytes: number; chunks: number }[] = [];
    for (const kind of ["blob", "plain"] as const) {
      const { secret } = createLink("https://localhost");
      const fake = fakeChannel(secret, "accept");
      const o = options(fake.channel, secret, bytes);
      const plain = plainSource(bytes);
      const file = kind === "plain" ? plain.source : o.value.file;
      const result = await sendFile({ ...o.value, file });
      await fake.done();
      assert.deepEqual(result, { type: "receipt", match: true }, `${kind}, size ${size}`);
      assert.equal(fake.received.bytes, size);
      sent.push({
        meta: fake.received.meta,
        bytes: fake.received.bytes,
        chunks: fake.received.chunkFrames.length,
      });
      if (kind === "plain") {
        assert.equal(plain.ranges.length, Math.ceil(size / c), `size ${size}`);
      }
    }
    assert.deepEqual(sent[1], sent[0], `size ${size}`);
  }
});

test("sendFile resumed from ACCEPT's offset reads a plain source only from there", async () => {
  const c = MAX_CHUNK_BYTES;
  const bytes = new Uint8Array(randomBytes(3 * c + 7));
  const offset = 2 * c;
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept", { offset, held: bytes.subarray(0, offset) });
  const o = options(fake.channel, secret, bytes);
  const plain = plainSource(bytes);
  const result = await sendFile({ ...o.value, file: plain.source });
  assert.deepEqual(result, { type: "receipt", match: true });
  assert.deepEqual(plain.ranges, [
    [2 * c, 3 * c],
    [3 * c, 3 * c + 7],
  ]);
});

test("the sender refuses a connection too small for the smallest chunk a recipient accepts", async () => {
  const smallest = MIN_CHUNK_BYTES + FRAME_OVERHEAD_BYTES;
  assert.equal(smallest, 1_050);
  const { secret } = createLink("https://localhost");
  const refused = options(fakeChannel(secret, "accept").channel, secret, new Uint8Array(10));
  await assert.rejects(
    sendFile({ ...refused.value, maxMessageSize: smallest - 1 }),
    /max message size too small/,
  );
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, new Uint8Array(10));
  const result = await sendFile({ ...o.value, maxMessageSize: smallest });
  await fake.done();
  assert.deepEqual(result, { type: "receipt", match: true });
  assert.equal(fake.received.meta?.chunkSize, MIN_CHUNK_BYTES);
});

test("a shared secret on a connection too small for one chunk gets INIT and the check, as a file does", async () => {
  const maxMessageSize = 32_831;
  assert.equal(textFitsOneChunk(maxMessageSize), false);
  const file = textFile("x");
  assert.ok(file);
  const bytes = new Uint8Array(await file.arrayBuffer());

  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = options(fake.channel, secret, bytes);
  const own = confirmation();
  let checked = 0;
  const sending = sendFile({
    ...o.value,
    file,
    maxMessageSize,
    minChunkBytes: MAX_TEXT_BYTES,
    confirm: own.promise,
    onChecked: () => checked++,
  });
  await until(() => fake.received.kinds.length >= 1);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT]);

  own.resolve(true);
  await until(() => fake.received.kinds.length >= 2);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.CHECK]);

  await fake.check(true);
  assert.deepEqual(await sending, { type: "too-small" });
  assert.equal(checked, 1);
  await settle();
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.CHECK]);
  assert.equal(fake.received.meta, undefined);

  // The same run as a file goes on to META.
  const plain = fakeChannel(secret, "accept");
  const p = options(plain.channel, secret, bytes);
  const asFile = sendFile({ ...p.value, file, maxMessageSize, confirm: Promise.resolve(true) });
  await plain.check(true);
  assert.deepEqual(await asFile, { type: "receipt", match: true });
  assert.deepEqual(plain.received.kinds.slice(0, 3), [
    SenderKind.INIT,
    SenderKind.CHECK,
    SenderKind.META,
  ]);
  assert.equal(plain.received.meta?.chunkSize, 32_767);
});

test("a shared secret ends too-small exactly where textFitsOneChunk refuses", async () => {
  const file = textFile("x");
  assert.ok(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (const maxMessageSize of [32_831, 32_832]) {
    const { secret } = createLink("https://localhost");
    const fake = fakeChannel(secret, "accept");
    const o = options(fake.channel, secret, bytes);
    const sending = sendFile({
      ...o.value,
      file,
      maxMessageSize,
      minChunkBytes: MAX_TEXT_BYTES,
      confirm: Promise.resolve(true),
    });
    await fake.check(true);
    const result = await sending;
    assert.equal(
      result.type === "too-small",
      !textFitsOneChunk(maxMessageSize),
      `max message size ${maxMessageSize}`,
    );
  }
});

/** sendFile's options for a request transfer: `form` records the fields and answers with the file. */
function formOptions(channel: FrameChannel, secret: string, bytes: Uint8Array) {
  const { value } = options(channel, secret, bytes);
  const { file, from, sha256: hash, ...rest } = value;
  const forms: Field[][] = [];
  const groups: boolean[] = [];
  const numbers: boolean[] = [];
  const requesters: string[] = [];
  return {
    forms,
    groups,
    numbers,
    requesters,
    value: {
      ...rest,
      form: async (
        fields: Field[],
        _signal?: AbortSignal,
        group?: boolean,
        number?: boolean,
        name?: string,
      ) => {
        forms.push(fields);
        groups.push(group ?? false);
        numbers.push(number ?? false);
        requesters.push(name ?? "");
        return { file, from, sha256: hash };
      },
    },
  };
}

const FIELDS: Field[] = [{ kind: "file", label: "Signed contract" }];

test("a request transfer waits for FORM, then sends what answers it", async () => {
  const { secret } = createLink("https://localhost");
  const bytes = new Uint8Array(randomBytes(1000));
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, bytes);
  const sending = sendFile(o.value);
  await until(() => fake.received.kinds.length >= 1);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT], "no META before FORM");
  assert.deepEqual(o.forms, []);

  await fake.frame(RecipientKind.FORM, encodeFields(FIELDS));
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(o.forms, [FIELDS]);
  assert.deepEqual(o.groups, [false]);
  assert.equal(fake.received.meta?.name, "report.bin");
  assert.deepEqual(fake.received.kinds.slice(0, 2), [SenderKind.INIT, SenderKind.META]);
});

test("a group request's FORM hands the form its group flag", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile(o.value);
  const fields: Field[] = [{ kind: "text", label: "Lunch" }];
  await fake.frame(RecipientKind.FORM, encodeFields(fields, true));
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(o.forms, [fields]);
  assert.deepEqual(o.groups, [true]);
  assert.deepEqual(o.numbers, [false]);
});

test("a FORM with number hands the form that the requester compares the number", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile(o.value);
  await fake.frame(RecipientKind.FORM, encodeFields(FIELDS, false, true));
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(o.numbers, [true]);
});

test("a FORM with a name hands the form the requester's name, and META keeps the sender's", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile(o.value);
  await fake.frame(RecipientKind.FORM, encodeFields(FIELDS, false, false, "Kim"));
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(o.requesters, ["Kim"]);
  assert.equal(fake.received.meta?.from, "Anna");
});

test("with the check on, FORM follows both CHECKs and META follows FORM", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile({ ...o.value, confirm: Promise.resolve(true) });
  await fake.check(true);
  await until(() => fake.received.kinds.length >= 2);
  assert.deepEqual(fake.received.kinds, [SenderKind.INIT, SenderKind.CHECK]);
  await fake.frame(RecipientKind.FORM, encodeFields(FIELDS));
  assert.deepEqual(await sending, { type: "receipt", match: true });
  assert.deepEqual(o.forms, [FIELDS]);
  assert.equal(fake.received.kinds[2], SenderKind.META);
});

test("a request transfer refuses any other frame in FORM's place and sends no META", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile(o.value);
  await fake.frame(RecipientKind.ACCEPT, encodeAccept(0));
  await assert.rejects(sending, /expected FORM/);
  assert.deepEqual(o.forms, []);
  assert.equal(fake.received.meta, undefined);
});

test("a FORM with a field kind this release doesn't know rejects as UnknownFieldKindError", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const sending = sendFile(o.value);
  const body = padJson(
    { group: false, fields: [["date", "Pick a day", "2026-12-08"]] },
    FORM_PADDED_BYTES,
  );
  assert.ok(body);
  await fake.frame(RecipientKind.FORM, body);
  await assert.rejects(sending, UnknownFieldKindError);
  assert.deepEqual(o.forms, []);
  assert.equal(fake.received.meta, undefined);
});

test("a request's text answer still ends too-small on a connection that can't carry it", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "accept");
  const o = formOptions(fake.channel, secret, new Uint8Array(10));
  const { form } = o.value;
  const sending = sendFile({
    ...o.value,
    form: async (fields: Field[]) => ({
      ...(await form(fields)),
      minChunkBytes: MAX_CHUNK_BYTES + 1,
    }),
  });
  await fake.frame(RecipientKind.FORM, encodeFields([{ kind: "text", label: "Personnummer" }]));
  assert.deepEqual(await sending, { type: "too-small" });
  assert.equal(fake.received.meta, undefined);
});

test("a plain transfer refuses a FORM", async () => {
  const { secret } = createLink("https://localhost");
  const fake = fakeChannel(secret, "no-credit");
  const o = options(fake.channel, secret, new Uint8Array(10));
  const own = confirmation();
  const sending = sendFile({ ...o.value, confirm: own.promise });
  await fake.check(true);
  own.resolve(true);
  await fake.frame(RecipientKind.FORM, encodeFields(FIELDS));
  await assert.rejects(sending, /expected ACCEPT or DECLINE|before END/);
});
