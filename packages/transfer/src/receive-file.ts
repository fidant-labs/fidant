// Receiving one file from the sender over an open data channel.
//
// Frames on the channel (see @fidant/transfer/frames and @fidant/transfer/send-file):
//
//   sender → recipient   INIT(transferId)                     plaintext
//   both directions      CHECK(matches)                       only with the safety number on
//   recipient → sender   FORM{group, number, fields}          only with `fields`, a request (0107)
//   sender → recipient   META{name, size, type, chunkSize, from}  → onOffer, user decides (or onResume)
//   recipient → sender   ACCEPT(offset)  (or DECLINE: stop here)
//   recipient → sender   CREDIT(granted)                      after ACCEPT, then as chunks are written
//   sender → recipient   CHUNK × n                            verified, file bytes to the sink
//   sender → recipient   END(sha256, size)                    checked against what arrived
//   recipient → sender   RECEIPT(sha256 the recipient computed)
//
// Flow control: the recipient grants CREDIT_WINDOW_CHUNKS chunks with ACCEPT
// and tops the grant back up to that many past the chunks the sink has
// written whenever half of it is used, so a slow sink never has more than the
// window of chunks on their way to it.
//
// The transfer only succeeds on an authenticated END whose size matches META
// and the bytes received and whose checksum matches the bytes received.
//
// A lost connection keeps what arrived: the rejection carries a Resumable (the
// META, the verifier with its running checksum, and the sink) if every frame so
// far checked out and the last write to the sink finished, unless the
// recipient said the safety numbers differ. Passed to the next attempt, it
// continues only if that attempt's META is the same in every field: then
// onOffer is skipped, ACCEPT carries the verifier's offset and the sender sends
// only the rest, which END's checksum still covers with the bytes kept.
// A different META discards it and the offer starts from zero. Any other ending
// (a frame that does not decrypt, wrong order, too many bytes, a decline, a
// differing check or checksum) aborts the sink, so no partial file is kept.
//
// On a group's link (`group`), the sender must keep up after ACCEPT: each
// GROUP_STALL_MS must bring GROUP_STALL_BYTES more of CHUNK bytes, or END (0125).
// A sender that doesn't gets DECLINE in place of the next CREDIT, and the sink is
// aborted. Nothing here limits the time before META (see GROUP_OFFER_MS).
//
// A sink that refuses the bundle's size, which only its manifest shows, throws "too-big" from
// write(): the sender gets DECLINE there too, and the receive rejects with "too-big" (0222).
//
// Every transfer is a bundle (0114): a META that isn't one ends as
// "peer-outdated" before onOffer, with neither ACCEPT nor DECLINE sent.
//
// With `check`, a file that arrived intact but fails it gets no RECEIPT, and
// the receive rejects with "mismatch" (0109).
//
// If every frame was valid but the file bytes do not hash to END's checksum,
// the recipient still sends RECEIPT, with the checksum it computed, so the
// sender learns of the mismatch; then it rejects. Every rejection is a
// ReceiveError whose `reason` tells a checksum mismatch, a misbehaving sender,
// a lost connection and a failed save apart.
//
// The file key comes from the link secret, the sender's transferId in INIT and
// this attempt's own attempt ID (see keys.ts). The attempt ID is fresh for
// every attempt (a repeated `join` keeps it, see below), so an INIT and META replayed from an earlier attempt give a key
// this recipient has never sealed a frame under: META fails to decrypt and
// nothing is sent back.
//
// No DOM or UI here beyond the data channel API, so tests can drive it with a
// fake channel. The file name only ever reaches onOffer or onResume.

import { isBundle } from "./bundle.ts";
import { sendWhenOpen, whenOpen } from "./channel-open.ts";
import { encodeFields, type Field } from "./form.ts";
import {
  assertFrameFits,
  ChecksumMismatchError,
  decodeInit,
  decodeMeta,
  encodeAccept,
  encodeCredit,
  type FileMeta,
  FRAME_VERSION,
  type Frame,
  FrameReader,
  FrameWriter,
  ReceiveVerifier,
  RecipientKind,
  SenderKind,
  VersionError,
} from "./frames.ts";
import { createInbox } from "./inbox.ts";
import { deriveFileKey } from "./keys.ts";
import {
  abortable,
  anySignal,
  exchangeCheck,
  type FrameChannel,
  PROGRESS_INTERVAL_MS,
} from "./send-file.ts";

/** Where a received file goes while it arrives: the web client's sinks are in apps/web/src/lib/sink.ts. */
export type Sink = {
  write(chunk: Uint8Array): Promise<void>;
  /** Finishes the file. Resolves with the Blob for a sink that holds the file in memory, else undefined. */
  close(): Promise<Blob | undefined>;
  /** Discards everything written so far. Safe to call more than once; after close() the finished file stays. */
  abort(): Promise<void>;
  /** As abort(), but removes the file after close() too: a bundle keeps all its files or none (0174). */
  discard?(): Promise<void>;
};

/** CHUNKs the sender may have sent beyond those the sink has written. */
export const CREDIT_WINDOW_CHUNKS = 128;

/**
 * How long a group's sender has, from its key, to make its offer (0125 point 1). The caller arms
 * this one, since only it sees the key arrive: receiveFile runs from the open channel on.
 */
export const GROUP_OFFER_MS = 120_000;
/** After ACCEPT, a group's sender must bring GROUP_STALL_BYTES more, or END, in each such time (0125 point 2)... */
export const GROUP_STALL_MS = 60_000;
/** ...counted in verified CHUNK bytes, padding included. The time starts again each time they have arrived. */
export const GROUP_STALL_BYTES = 1024 * 1024;

/** Runs `fire` after `ms`, unless the function it returns is called first. */
export const startLimit = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms);
  return () => clearTimeout(timer);
};

/** The part of RTCDataChannel that receiving uses, so tests can pass a fake. */
export type ReceiveChannel = Pick<
  FrameChannel,
  "readyState" | "addEventListener" | "removeEventListener" | "send"
>;

/** What the recipient is shown before deciding. `from` is the sender's unverified name, or "". */
export type FileOffer = { name: string; size: number; type: string; from: string };

/** What a dropped transfer kept: its META, its verifier with the checksum so far, and the sink holding what arrived. */
export type Resumable = { meta: FileMeta; verifier: ReceiveVerifier; sink: Sink };

export type ReceiveFileOptions = {
  channel: ReceiveChannel;
  /** From PeerOpenInfo. Every frame is checked against it. */
  maxMessageSize: number;
  /** The link secret from the URL fragment. */
  secret: string;
  /**
   * The attempt ID this attempt sent in `join`. Must be fresh for every attempt. A `join` sent
   * again on the same socket (decision 0031) carries the same ID and keeps the same file key on
   * purpose: the frames go on from the next sequence number, so no nonce repeats.
   */
  attempt: string;
  /** Aborting stops the transfer; receiveFile then rejects. */
  signal: AbortSignal;
  /**
   * With the safety number on: resolves with whether the recipient said the
   * numbers match. Nothing about the file arrives before both sides said so.
   */
  confirm?: Promise<boolean>;
  /** Both sides said the numbers match; the sender's META comes next. */
  onChecked?(): void;
  /**
   * A request's form: sent as FORM after the check, on every attempt, before
   * the sender's META (docs/decisions/0107-request-forms.md).
   */
  fields?: readonly Field[];
  /**
   * Anyone with the link may submit, as often as they like (0108): with `fields`, FORM says so.
   * A sender that stalls after ACCEPT is cut (0125).
   */
  group?: boolean;
  /** With `fields`: FORM asks the submitter to show the connection's safety number (0120). */
  number?: boolean;
  /** With `fields`: the requester's name, which FORM carries when it isn't empty (0145). */
  from?: string;
  /**
   * The sender offers a file. Resolve with a Sink to accept or undefined to
   * decline. Leaving it pending is fine: the transfer waits.
   */
  onOffer(offer: FileOffer): Promise<Sink | undefined>;
  /**
   * What an earlier attempt kept. receiveFile owns it from the call on: it
   * continues it, hands it back in ReceiveError.resumable, or aborts its sink.
   */
  resumable?: Resumable;
  /** The sender offered the kept file again, so it continues without onOffer; `bytes` already arrived. */
  onResume?(offer: FileOffer, bytes: number): void;
  /** File bytes received and verified so far. Throttled. */
  onProgress(bytesReceived: number): void;
  /**
   * Checks the finished file, which the sink must hold in memory, before RECEIPT: a group
   * request's bundle against its form (0109). When it resolves false, no RECEIPT goes out and the
   * receive fails with "mismatch".
   */
  check?(blob: Blob): Promise<boolean>;
  /** END's checksum matched: the sink closes next, and the receive settles once it has. */
  onVerified?(): void;
  /** Arms a group's GROUP_STALL_MS and returns what stops it. For tests. */
  limit?: typeof startLimit;
};

export type ReceiveFailure =
  /** Every frame was valid, but the file did not match END's checksum. RECEIPT was sent. */
  | "checksum"
  /** The sink or `check` refused the answer, such as one that doesn't match the request's form. No RECEIPT was sent. */
  | "mismatch"
  /** The sender sent a frame that failed to decrypt, came out of order or broke the format. */
  | "invalid"
  /** The channel closed or the transfer was aborted. */
  | "connection"
  /** The sink failed to write or close the file. */
  | "save"
  /** The sink refused the bundle's size after ACCEPT; DECLINE went out if the connection still took it (0222). */
  | "too-big"
  /** INIT named a newer frame version, so this page must reload. */
  | "outdated"
  /** INIT named an older frame version, or META a plain transfer, so the sender's page must reload. */
  | "peer-outdated";

/** Why receiveFile rejected. The message is the underlying error's. */
export class ReceiveError extends Error {
  readonly reason: ReceiveFailure;
  /** Set only on a lost connection that kept what arrived; whoever catches it owns it. */
  readonly resumable: Resumable | undefined;
  /** Set only on a connection lost after the sink closed: all of it arrived, but RECEIPT didn't go out (0223). */
  readonly arrived: Arrived | undefined;

  constructor(
    reason: ReceiveFailure,
    message: string,
    options?: { cause: unknown; resumable?: Resumable; arrived?: Arrived },
  ) {
    super(message, options);
    this.name = "ReceiveError";
    this.reason = reason;
    this.resumable = options?.resumable;
    this.arrived = options?.arrived;
  }
}

/** What arrived whole and checked. `blob` is set for a sink that holds it in memory. */
export type Arrived = { sha256: Uint8Array; blob: Blob | undefined };

export type ReceiveResult =
  /** Someone said the safety numbers differ, so nothing about the file arrived. */
  | { type: "check-differs"; by: "sender" | "recipient" }
  /** The recipient declined, or a group's sender stalled after ACCEPT (0125); DECLINE was sent. */
  | { type: "declined" }
  /** The file arrived intact and RECEIPT was sent. */
  | ({ type: "received" } & Arrived);

/**
 * Receives one file. Resolves after sending DECLINE or RECEIPT; the sender
 * closes the channel after either, which is then no longer an error. Rejects
 * with a ReceiveError on any failure, abort or early channel close, after
 * aborting the sink unless the error carries it as `resumable` or says that
 * all of it `arrived`, which leaves it closed and whole.
 */
export async function receiveFile(options: ReceiveFileOptions): Promise<ReceiveResult> {
  const { channel, maxMessageSize, secret, attempt } = options;
  const abort = new AbortController();
  const signal = anySignal([options.signal, abort.signal]);
  const onClose = () => abort.abort(new Error("data channel closed"));
  channel.addEventListener("close", onClose);
  // A sender that keeps to its credit has at most CREDIT_WINDOW_CHUNKS
  // CHUNKs held: it sends no more than `granted` (at most written + window),
  // and every written CHUNK has been handed out. END is the one frame on top.
  // INIT and META can be held together before takeRaw(), but no CHUNK comes
  // until ACCEPT, and by then both have been handed out.
  const inbox = createInbox(channel, signal, CREDIT_WINDOW_CHUNKS + 1);
  // A sender that overruns its credit fails the inbox while the sink may be
  // stuck. Subscribe to that once: racing inbox.failed per CHUNK would leave
  // one reaction on it for every CHUNK of the transfer.
  const inboxFailed = new AbortController();
  inbox.failed.catch((error: unknown) => inboxFailed.abort(error));
  const writeSignal = anySignal([signal, inboxFailed.signal]);
  let part = options.resumable;
  let arrived: Arrived | undefined;
  let saidDiffers = false;
  let lastWrite: Promise<void> = Promise.resolve();
  const limit = options.limit ?? startLimit;
  let stopStall: (() => void) | undefined;

  // A channel that won't open again is a lost connection, not bad data from the
  // sender: aborting makes classify() say so, which keeps a part for "Try again".
  const lost = (error: unknown): never => {
    abort.abort(error);
    throw error;
  };

  try {
    // Only a channel that reads "connecting" after open waits; an open one goes on at once.
    try {
      const reopened = whenOpen(channel, signal);
      if (reopened) {
        await reopened;
      }
    } catch (error) {
      lost(error);
    }

    const send = (frame: Uint8Array<ArrayBuffer>) => {
      signal.throwIfAborted();
      assertFrameFits(maxMessageSize, frame.byteLength);
      return sendWhenOpen(channel, frame, signal).catch(lost);
    };

    const transferId = decodeInit(await inbox.takeRaw());
    const key = await abortable(deriveFileKey(secret, transferId, attempt), signal);
    const writer = new FrameWriter(key, "r");
    inbox.start(new FrameReader(key, "s"));

    if (options.confirm) {
      const own = options.confirm.then((matches) => {
        saidDiffers = !matches;
        return matches;
      });
      const differs = await exchangeCheck(own, "r", {
        channel,
        inbox,
        writer,
        send,
        signal,
      });
      if (differs) {
        return { type: "check-differs", by: differs };
      }
      options.onChecked?.();
    }

    if (options.fields) {
      await send(
        await writer.encrypt(
          RecipientKind.FORM,
          encodeFields(options.fields, options.group, options.number, options.from),
        ),
      );
    }

    const first = await inbox.next();
    if (first.kind !== SenderKind.META) {
      throw new Error("expected META");
    }
    const meta = decodeMeta(first.body);
    // Every transfer is a bundle, so a plain offer comes from an older sender (0114 point 2).
    if (!isBundle(meta)) {
      throw new ReceiveError("peer-outdated", "the sender offered a plain transfer");
    }
    const kept = part && sameMeta(part.meta, meta) ? part : undefined;
    if (part && !kept) {
      const replaced = part;
      part = undefined;
      await replaced.sink.abort().catch(() => {});
    }
    const verifier = kept?.verifier ?? new ReceiveVerifier();
    if (!kept) {
      verifier.meta(meta);
    }

    // The sender may send nothing more until it has our answer, so any frame
    // that arrives before ACCEPT or DECLINE has gone out is a protocol error.
    // Wait for the next frame alongside the decision; once the answer is sent,
    // that frame is the first CHUNK or END.
    const firstAfterAnswer = inbox.next();
    firstAfterAnswer.catch(() => {});
    const early = firstAfterAnswer.then(() => {
      throw new Error("sender sent a frame before the recipient answered");
    });

    const { name, size, type, from } = meta;
    const offer = { name, size, type, from };
    let decision: Promise<Sink | undefined>;
    if (kept) {
      decision = Promise.resolve(kept.sink);
      options.onResume?.(offer, verifier.bytesReceived);
    } else {
      decision = options.onOffer(offer);
      // A sink that arrives after the transfer ended is discarded.
      decision.then(
        (late) => {
          if (signal.aborted) {
            void late?.abort();
          }
        },
        () => {},
      );
    }
    const answer = async (): Promise<Sink | undefined> => {
      const chosen = await abortable(decision, signal);
      part = chosen && { meta, verifier, sink: chosen };
      await send(
        await (chosen
          ? writer.encrypt(RecipientKind.ACCEPT, encodeAccept(verifier.offset))
          : writer.encrypt(RecipientKind.DECLINE, new Uint8Array())),
      );
      return chosen;
    };
    const sink = await Promise.race([answer(), early]);
    if (!sink) {
      return { type: "declined" };
    }
    let granted = CREDIT_WINDOW_CHUNKS;
    let written = 0;
    await send(await writer.encrypt(RecipientKind.CREDIT, encodeCredit(granted)));

    // A group's sender that falls behind is cut only while we wait for its next frame: no CREDIT
    // of ours is then on its way to the channel, so DECLINE takes the next sequence number.
    let stalled = false;
    let cut: (() => void) | undefined;
    let mark = 0;
    const restartStall = () => {
      stopStall?.();
      stalled = false;
      mark = verifier.offset;
      stopStall = limit(GROUP_STALL_MS, () => {
        stalled = true;
        cut?.();
      });
    };
    if (options.group) {
      restartStall();
    }
    /** The next frame, or undefined once the sender stalled. */
    const nextOrCut = (next: Promise<Frame>) =>
      new Promise<Frame | undefined>((resolve, reject) => {
        next.then(resolve, reject);
        // Queued behind `next`, so a frame or an error that is already in goes first.
        cut = () => queueMicrotask(() => resolve(undefined));
        if (stalled) {
          cut();
        }
      });

    let reportedAt = 0;
    let sha256: Uint8Array | undefined;
    let pending: Promise<Frame> | undefined = firstAfterAnswer;
    while (!sha256) {
      const frame = await nextOrCut(pending ?? inbox.next());
      pending = undefined;
      if (!frame) {
        // Discard the part first, so that a DECLINE that can't go out keeps nothing to resume.
        part = undefined;
        await sink.abort().catch(() => {});
        await send(await writer.encrypt(RecipientKind.DECLINE, new Uint8Array()));
        return { type: "declined" };
      }
      if (frame.kind === SenderKind.CHUNK) {
        const data = verifier.chunk(frame.body);
        if (options.group && verifier.offset - mark >= GROUP_STALL_BYTES) {
          restartStall();
        }
        if (data.length > 0) {
          lastWrite = sink.write(data);
          try {
            await abortable(saving(lastWrite), writeSignal);
          } catch (error) {
            if (error instanceof ReceiveError && error.reason === "too-big") {
              // The refusal is the outcome even if this DECLINE can't go out.
              try {
                await send(await writer.encrypt(RecipientKind.DECLINE, new Uint8Array()));
              } catch {}
            }
            throw error;
          }
        }
        written++;
        if (written + CREDIT_WINDOW_CHUNKS - granted >= CREDIT_WINDOW_CHUNKS / 2) {
          granted = written + CREDIT_WINDOW_CHUNKS;
          await send(await writer.encrypt(RecipientKind.CREDIT, encodeCredit(granted)));
        }
        const now = Date.now();
        const last = data.length > 0 && verifier.bytesReceived === meta.size;
        if (last || now - reportedAt >= PROGRESS_INTERVAL_MS) {
          reportedAt = now;
          options.onProgress(verifier.bytesReceived);
        }
      } else if (frame.kind === SenderKind.END) {
        try {
          sha256 = verifier.end(frame.body);
        } catch (error) {
          if (!(error instanceof ChecksumMismatchError)) {
            throw error;
          }
          // Discard the file first, then tell the sender what arrived.
          part = undefined;
          await sink.abort().catch(() => {});
          // The mismatch is the outcome even if this RECEIPT can't go out.
          try {
            await send(await writer.encrypt(RecipientKind.RECEIPT, error.actual));
          } catch {}
          throw new ReceiveError("checksum", error.message, { cause: error });
        }
      } else {
        throw new Error("expected CHUNK or END");
      }
    }
    options.onProgress(verifier.bytesReceived);
    options.onVerified?.();

    const blob = await saving(sink.close());
    part = undefined;
    if (options.check && !(blob && (await options.check(blob)))) {
      throw new ReceiveError("mismatch", "the file doesn't match what was asked for");
    }
    arrived = { sha256, blob };
    await send(await writer.encrypt(RecipientKind.RECEIPT, sha256));
    return { type: "received", ...arrived };
  } catch (error) {
    const failure = classify(error, signal);
    if (arrived && failure.reason === "connection") {
      throw new ReceiveError("connection", failure.message, { cause: failure.cause, arrived });
    }
    // A write still pending may yet fail and leave a hole the checksum can't show, so wait for it.
    if (
      part?.verifier.canContinue &&
      !saidDiffers &&
      failure.reason === "connection" &&
      (await lastWrite.then(
        () => true,
        () => false,
      ))
    ) {
      const resumable = part;
      part = undefined;
      throw new ReceiveError("connection", failure.message, { cause: failure.cause, resumable });
    }
    throw failure;
  } finally {
    if (part) {
      await part.sink.abort().catch(() => {});
    }
    stopStall?.();
    channel.removeEventListener("close", onClose);
    inbox.stop();
    abort.abort();
  }
}

function sameMeta(a: FileMeta, b: FileMeta): boolean {
  return (
    a.name === b.name &&
    a.size === b.size &&
    a.type === b.type &&
    a.chunkSize === b.chunkSize &&
    a.from === b.from
  );
}

/** Marks a sink failure as a save failure, unless the sink threw a ReceiveError of its own (a BundleSink's "invalid"). */
async function saving<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof ReceiveError) {
      throw error;
    }
    throw new ReceiveError("save", messageOf(error), { cause: error });
  }
}

/**
 * The ReceiveError for a failure. Once the transfer was aborted (channel
 * closed, caller gave up), whatever failed next counts as the connection.
 */
function classify(error: unknown, signal: AbortSignal): ReceiveError {
  if (
    error instanceof ReceiveError &&
    (error.reason === "checksum" || error.reason === "mismatch" || error.reason === "too-big")
  ) {
    return error;
  }
  if (signal.aborted) {
    return new ReceiveError("connection", messageOf(signal.reason), { cause: error });
  }
  if (error instanceof ReceiveError) {
    return error;
  }
  if (error instanceof VersionError) {
    const reason = error.version > FRAME_VERSION ? "outdated" : "peer-outdated";
    return new ReceiveError(reason, error.message, { cause: error });
  }
  return new ReceiveError("invalid", messageOf(error), { cause: error });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
