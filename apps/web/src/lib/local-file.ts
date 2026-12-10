// A file handed to the send page by the CLI (`fidant browser <file>`, apps/cli).
//
// The CLI serves the file on 127.0.0.1 and opens the send page with the handoff in its
// fragment (the format is in @fidant/protocol's handoff.ts).
// The fragment never reaches Fidant's server. The page trades the token for a
// session token, which works only from then on and never goes in an address, and opens the hold
// with it: an answer that names the file and its size and lasts as long as the page holds the
// file. While the hold is open, the page reads the file from that port range by range, as the
// hash and each transfer ask for it, at most 4 MiB in memory for each read (so a file that small
// can be in memory whole for a moment), and never builds a Blob from it or stores it in the browser's profile
// (decision 0085). A transfer's chunks come from a window of up to 4 MiB, at most 8 windows at once
// (decision 0103). The token in the address works once (decision 0042).
// Once the hold is open the page asks the person whether to take the file, with its name and size,
// and reads nothing of it until they do (decision 0099). When they choose another, pick a file, add
// a secret or a link or start a new send before that, the page tells the CLI with the session
// token, so it stops at once instead of waiting (decision 0052). Once the page took the file it
// lets go by aborting the hold.

import {
  formatHandoffRange,
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_HOLD,
  HANDOFF_MAX_RANGE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_SIZE_HEADER,
  HANDOFF_TOKEN_PATTERN,
  type LocalHandoff,
  parseHandoffContentRange,
} from "@fidant/protocol";
import { MAX_CHUNK_BYTES, MAX_PADDABLE_SIZE } from "@fidant/transfer/frames";
import type { FileSource } from "@fidant/transfer/send-file";

/** Bytes of a handed file, read from the CLI only when `arrayBuffer` is called. */
export interface HandedSlice {
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * The file the CLI handed over, read range by range while the hold is open. It is no `Blob`
 * and keeps no bytes of the file between reads, except each transfer's window (decision 0103).
 */
export interface HandedFile extends FileSource {
  readonly name: string;
  /** Always "": the CLI sends no type. */
  readonly type: string;
  readonly size: number;
  /** `Blob.slice`'s clamping: negative ends count from the end, and an empty span reads nothing. */
  slice(start?: number, end?: number): HandedSlice;
  /** Lets go of the file: aborts the hold and every read under way. Safe to call again. */
  close(): void;
  /**
   * Calls `callback` once when the hold ends without `close`, drop or the page closing, that is
   * when the CLI stopped. Right away, after this call returns, when it already ended so.
   */
  onLost(callback: () => void): void;
}

/** A handoff on its way, from `startLocalHandoff`. */
export interface LocalHandoffHandle {
  /**
   * The handed-over file, once the hold is open. Rejects when the CLI isn't running or
   * refuses, when the hold can't be opened, or after `drop` or `close` first.
   */
  readonly file: Promise<HandedFile>;
  /**
   * The person acted first, or the page doesn't take the handed file: cancels the hold or closes
   * the handed file, and tells the CLI, at most once, once the trade has answered a session
   * token. Never call it once the page took the file; let go with the file's `close` instead.
   * Does nothing after the file's `close`, after the hold was lost or its opening failed.
   */
  drop(): void;
  /** The page closes: cancels the trade, the hold and every read, and tells the CLI nothing. */
  close(): void;
  /** Whether `drop` ended the handoff. */
  readonly dropped: boolean;
}

/** `Blob.slice`'s reading of one end: relative to the end when negative, clamped to the size. */
function clampEnd(at: number | undefined, size: number, fallback: number): number {
  const n = at === undefined ? fallback : Math.trunc(Number(at)) || 0;
  return n < 0 ? Math.max(size + n, 0) : Math.min(n, size);
}

/** Strict decimal, no sign or leading zero, at most MAX_PADDABLE_SIZE; otherwise undefined. */
function parseSize(header: string | null): number | undefined {
  if (!header || !/^(0|[1-9]\d{0,15})$/.test(header)) {
    return undefined;
  }
  const size = Number(header);
  return Number.isSafeInteger(size) && size <= MAX_PADDABLE_SIZE ? size : undefined;
}

/**
 * Starts the handoff: trades the address's token for a session token once, then opens the hold
 * with that. The trade listens only to `close`, so a trade on its way when the person acts still
 * yields the session token that the drop request needs.
 */
export function startLocalHandoff(
  handoff: LocalHandoff,
  fetcher: typeof fetch = fetch,
): LocalHandoffHandle {
  // No closure keeps `handoff`: the handle outlives the handoff, and the address token in it must
  // not. run() takes the token once, for the trade.
  const port = handoff.port;
  let address: string | undefined = handoff.token;
  const url = (path: string) => `http://127.0.0.1:${port}${path}`;
  const init = (token: string, extra: Record<string, string> = {}): RequestInit => ({
    headers: { authorization: `Bearer ${token}`, ...extra },
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  // close() cancels the trade; drop(), close(), the file's close() or a lost hold cancel the hold
  // and every range read.
  const closing = new AbortController();
  const holding = new AbortController();
  // The session token, kept while the page opens the hold, asks about the file and holds it, or
  // until the drop request is sent (decisions 0052, 0085). The handle outlives the handoff, so
  // every end clears it.
  let session: string | undefined;
  let dropped = false;
  let closed = false;
  // The page let go of the file, the hold was lost, or the trade or the hold failed: nothing is
  // left to tell the CLI.
  let over = false;
  let lost = false;
  const lostCallbacks: (() => void)[] = [];

  const tell = async () => {
    if (closed || !session) {
      return;
    }
    const token = session;
    // Cleared here, so the drop request goes at most once.
    session = undefined;
    // Settles whatever the answer: an older CLI answers 404 and a stopped one none (0052).
    await (async () => fetcher(url(HANDOFF_DROP), init(token)))().catch(() => {});
  };

  const ask = async (path: string, token: string, signal: AbortSignal) => {
    const res = await fetcher(url(path), { ...init(token), signal });
    if (!res.ok) {
      throw new Error(`the CLI answered ${res.status}`);
    }
    return res;
  };

  // Synchronous, so no paused frame of run() keeps the address token while the file is held.
  const trade = () => {
    const token = address ?? "";
    address = undefined;
    return ask(HANDOFF_SESSION, token, closing.signal);
  };

  const loseHold = () => {
    // After a drop the CLI cuts the hold itself, before the page aborts it: no loss.
    if (holding.signal.aborted || dropped) {
      return;
    }
    lost = true;
    over = true;
    session = undefined;
    holding.abort(new Error("the CLI stopped"));
    for (const callback of lostCallbacks.splice(0)) {
      callback();
    }
  };

  /** Reads the hold's body and throws it away, until it ends or fails. */
  const watch = async (body: ReadableStream<Uint8Array> | null) => {
    try {
      const reader = body?.getReader();
      if (reader) {
        holding.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), {
          once: true,
        });
        while (!(await reader.read()).done) {
          // The heartbeat bytes mean nothing.
        }
      }
    } catch {
      // Ended either way.
    }
    loseHold();
  };

  /** One range, `start` to `end` exclusive, checked to be exactly what was asked. */
  const readRange = async (start: number, end: number, size: number): Promise<ArrayBuffer> => {
    const token = session;
    if (!token || holding.signal.aborted) {
      throw new Error("the handed file is no longer held");
    }
    const res = await fetcher(url(HANDOFF_FILE), {
      ...init(token, { range: formatHandoffRange(start, end - 1) }),
      signal: holding.signal,
    });
    if (res.status !== 206) {
      throw new Error(`the CLI answered ${res.status}`);
    }
    const range = parseHandoffContentRange(res.headers.get("content-range"));
    if (!range || range.start !== start || range.end !== end - 1 || range.size !== size) {
      throw new Error("the CLI answered another range");
    }
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength !== end - start) {
      throw new Error("the CLI answered the wrong number of bytes");
    }
    return bytes;
  };

  // The windows a transfer's chunks are read from (decision 0103): one range each, fetched on the
  // first chunk no window holds, dropped once its last chunk was read and all when the hold ends.
  // ponytail: fetched on a miss, no prefetch, so a transfer still waits once per window.
  const windows: { start: number; end: number; bytes: Promise<ArrayBuffer> }[] = [];
  const unwindow = (win: (typeof windows)[number]) => {
    const at = windows.indexOf(win);
    if (at >= 0) {
      windows.splice(at, 1);
    }
  };
  holding.signal.addEventListener("abort", () => windows.splice(0), { once: true });

  /** A chunk, from the window that holds it, or from a new one: a copy, never the window's buffer. */
  const readChunk = async (start: number, end: number, size: number): Promise<ArrayBuffer> => {
    let win = windows.find((w) => w.start <= start && end <= w.end);
    if (!win) {
      // ponytail: 8 windows (32 MiB) at most; a further transfer reads chunk by chunk, and the
      // window of a transfer that stopped partway stays until the file is let go.
      if (windows.length >= 8) {
        return readRange(start, end, size);
      }
      // As many whole chunks of this length as fit, so the transfer's last read ends at its end.
      const span = Math.floor(HANDOFF_MAX_RANGE / (end - start)) * (end - start);
      const to = Math.min(start + span, size);
      win = { start, end: to, bytes: readRange(start, to, size) };
      windows.push(win);
    }
    try {
      const bytes = await win.bytes;
      // Done once no read of this length can follow: a bundle's reads are shifted by its header,
      // so they rarely end exactly on the window's end. A window to the file's end waits for the
      // last, short read.
      if (end === win.end || (win.end < size && win.end - end < end - start)) {
        unwindow(win);
      }
      return bytes.slice(start - win.start, end - win.start);
    } catch (error) {
      // Gone, so the next read fetches again.
      unwindow(win);
      throw error;
    }
  };

  /** Bytes `start` to `end` exclusive, in ranges of at most HANDOFF_MAX_RANGE, one after another. */
  const read = async (start: number, end: number, size: number): Promise<ArrayBuffer> => {
    if (holding.signal.aborted) {
      throw new Error("the handed file is no longer held");
    }
    if (end <= start) {
      return new ArrayBuffer(0);
    }
    // Only reads of at most a chunk use windows: a transfer's chunks, and a hash slice that short.
    // Every longer read, the hash's 4 MiB slices included, is one request each.
    if (end - start <= MAX_CHUNK_BYTES) {
      return readChunk(start, end, size);
    }
    if (end - start <= HANDOFF_MAX_RANGE) {
      return readRange(start, end, size);
    }
    const whole = new Uint8Array(end - start);
    for (let at = start; at < end; at += HANDOFF_MAX_RANGE) {
      const part = await readRange(at, Math.min(at + HANDOFF_MAX_RANGE, end), size);
      whole.set(new Uint8Array(part), at - start);
    }
    return whole.buffer;
  };

  const handed = (name: string, size: number): HandedFile => ({
    name,
    type: "",
    size,
    slice(start, end) {
      const from = clampEnd(start, size, 0);
      const to = Math.max(clampEnd(end, size, size), from);
      return { size: to - from, arrayBuffer: () => read(from, to, size) };
    },
    close() {
      over = true;
      session = undefined;
      holding.abort(new Error("the send page let go of the file"));
    },
    onLost(callback) {
      if (lost) {
        queueMicrotask(callback);
      } else if (!holding.signal.aborted) {
        lostCallbacks.push(callback);
      }
    },
  });

  const run = async () => {
    const traded = await (await trade()).text();
    if (!HANDOFF_TOKEN_PATTERN.test(traded)) {
      throw new Error("the CLI sent no session token");
    }
    session = traded;
    if (dropped) {
      await tell();
      throw new Error("the person acted first");
    }
    const res = await ask(HANDOFF_HOLD, traded, holding.signal);
    if (holding.signal.aborted) {
      void res.body?.cancel().catch(() => {});
      throw holding.signal.reason;
    }
    if (dropped) {
      // The hold opened while the drop is on its way. Its answer is cancelled only once drop()
      // aborts the hold, after the drop settled: closing it sooner would make the CLI end
      // "handed" and refuse the drop (decision 0085).
      const cancel = () => void res.body?.cancel().catch(() => {});
      holding.signal.addEventListener("abort", cancel, { once: true });
      throw new Error("the person acted first");
    }
    const name = decodeURIComponent(res.headers.get(HANDOFF_NAME_HEADER) ?? "");
    const size = parseSize(res.headers.get(HANDOFF_SIZE_HEADER));
    if (!name || size === undefined) {
      void res.body?.cancel().catch(() => {});
      throw new Error("the CLI sent no file name or size");
    }
    void watch(res.body);
    return handed(name, size);
  };

  const file = run().catch((error: unknown) => {
    over = true;
    session = undefined;
    // A hold whose answer was refused after it opened is let go of too. After a drop, drop() aborts
    // it once the drop settled, so the CLI ends "dropped" rather than "handed".
    if (!dropped) {
      holding.abort(error);
    }
    throw error;
  });

  return {
    file,
    drop() {
      if (dropped || over || closed) {
        return;
      }
      dropped = true;
      // The drop goes first and the hold is aborted once it settles: the CLI takes the hold's
      // close for "the page let go" and would end "handed", and refuse the drop that follows
      // (decision 0085). Still trading: run() tells the CLI once the trade answers. Aborted
      // either way, whether the drop was answered, refused or failed.
      const abort = () => holding.abort(new Error("the person acted first"));
      if (session) {
        void tell().then(abort, abort);
      } else {
        abort();
      }
    },
    close() {
      closed = true;
      session = undefined;
      closing.abort(new Error("the send page closed"));
      holding.abort(new Error("the send page closed"));
    },
    get dropped() {
      return dropped;
    },
  };
}

/**
 * Whether a handoff's `file` rejected because no answer came from 127.0.0.1, rather than an answer
 * the CLI refused: fetch rejects with a TypeError when the browser blocks the page from this
 * device (Chrome's and Firefox's question about other apps and services on this device, answered
 * Block), and when the CLI stopped (FID-671).
 */
export const unreachable = (error: unknown): boolean => error instanceof TypeError;

/** Safari, like every WebKit browser, blocks http://127.0.0.1 from an https page as mixed content (0048). */
export const blocksLoopback = (vendor: string = navigator.vendor): boolean =>
  vendor.startsWith("Apple");

/**
 * Whether the page may ask about a handed-over file (decision 0099). Not once the person has
 * acted: a file they picked, a link they added or a new send they started wins, and a late handoff
 * never replaces a file that links already use.
 */
export function takesHandoff(state: {
  aborted: boolean;
  hasRecipients: boolean;
  hasFile: boolean;
}): boolean {
  return !state.aborted && !state.hasRecipients && !state.hasFile;
}
