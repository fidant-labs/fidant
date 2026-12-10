import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  formatHandoffContentRange,
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_HOLD,
  HANDOFF_MAX_RANGE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_SIZE_HEADER,
  parseHandoffRange,
} from "@fidant/protocol";
import { bundleSource } from "@fidant/transfer/bundle";
import { MAX_CHUNK_BYTES } from "@fidant/transfer/frames";
import { hashFile } from "@fidant/transfer/send-file";
import { blocksLoopback, startLocalHandoff, takesHandoff, unreachable } from "./local-file.ts";

const TOKEN = `${"a".repeat(42)}_`;

const SESSION = `${"b".repeat(42)}-`;

const HANDOFF = { port: 4321, token: TOKEN };

const NAME = "ä b.txt";

interface Asked {
  url: string;
  init: RequestInit | undefined;
}

/** No handoff answer may be read as a Blob (decision 0085). */
function noBlob(res: Response): Response {
  Object.defineProperty(res, "blob", {
    value: () => {
      throw new Error("the page read a handoff answer as a Blob");
    },
  });
  return res;
}

/** A hold's answer whose body the test ends or fails. */
function holdAnswer(size: number, headers: Record<string, string> = {}) {
  let control: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      control = c;
      c.enqueue(new Uint8Array([32]));
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = noBlob(
    new Response(body, {
      headers: {
        [HANDOFF_NAME_HEADER]: encodeURIComponent(NAME),
        [HANDOFF_SIZE_HEADER]: String(size),
        ...headers,
      },
    }),
  );
  return {
    response,
    end: () => control?.close(),
    fail: () => control?.error(new TypeError("network error")),
    get cancelled() {
      return cancelled;
    },
  };
}

/** The 206 a CLI answers to one range of `bytes`. */
function rangeAnswer(bytes: Uint8Array, init: RequestInit | undefined): Response {
  const header = (init?.headers as Record<string, string> | undefined)?.range;
  const range = parseHandoffRange(header, bytes.length);
  if (!range) {
    return noBlob(new Response(null, { status: 416 }));
  }
  return noBlob(
    new Response(bytes.slice(range.start, range.end + 1), {
      status: 206,
      headers: {
        "content-range": formatHandoffContentRange(range.start, range.end, bytes.length),
      },
    }),
  );
}

interface CliOptions {
  bytes?: Uint8Array;
  hold?: () => Response | Promise<Response>;
  range?: (init: RequestInit | undefined) => Response | Promise<Response>;
}

/**
 * A CLI that trades the token for SESSION and answers the hold and ranges to SESSION only.
 * Each fetch rejects when its signal aborts, as a browser's does.
 */
function cli(asked: Asked[], options: CliOptions = {}) {
  const bytes = options.bytes ?? new TextEncoder().encode("data");
  const holds: ReturnType<typeof holdAnswer>[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    init?.signal?.throwIfAborted();
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    if (url.endsWith(HANDOFF_SESSION)) {
      return auth === `Bearer ${TOKEN}`
        ? noBlob(new Response(SESSION))
        : noBlob(new Response(null, { status: 403 }));
    }
    if (url.endsWith(HANDOFF_DROP)) {
      return noBlob(new Response(null, { status: 204 }));
    }
    if (auth !== `Bearer ${SESSION}`) {
      return noBlob(new Response(null, { status: 403 }));
    }
    const answer = url.endsWith(HANDOFF_HOLD)
      ? (
          options.hold ??
          (() => {
            const hold = holdAnswer(bytes.length);
            holds.push(hold);
            return hold.response;
          })
        )()
      : (options.range ?? ((given) => rangeAnswer(bytes, given)))(init);
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      Promise.resolve(answer).then(resolve, reject);
    });
  }) as typeof fetch;
  return { fetcher, holds };
}

/** A promise with its resolve outside. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * A CLI whose answers to the trade and the hold wait until released. Each held fetch rejects
 * when its signal aborts, as a browser's does.
 */
function heldCli(asked: Asked[], trade: Promise<Response>, dropFetch?: () => Promise<Response>) {
  const held = (init: RequestInit | undefined, answer: Promise<Response>) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      answer.then(resolve, reject);
    });
  return (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    if (url.endsWith(HANDOFF_SESSION)) {
      return held(init, trade);
    }
    if (url.endsWith(HANDOFF_DROP)) {
      return dropFetch ? dropFetch() : new Response(null, { status: 204 });
    }
    return held(init, new Promise<Response>(() => {}));
  }) as typeof fetch;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const drops = (asked: Asked[]) => asked.filter(({ url }) => url.endsWith(HANDOFF_DROP));

const holdFetch = (asked: Asked[]) => asked.find(({ url }) => url.endsWith(HANDOFF_HOLD));

const rangeFetches = (asked: Asked[]) => asked.filter(({ url }) => url.endsWith(HANDOFF_FILE));

const rangeOf = ({ init }: Asked) => (init?.headers as Record<string, string> | undefined)?.range;

const SETTINGS = { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" };

test("trades the token for a session token, then opens the hold with it", async () => {
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked).fetcher).file;
  assert.deepEqual(
    asked.map(({ url, init }) => [url, init?.headers]),
    [
      ["http://127.0.0.1:4321/session", { authorization: `Bearer ${TOKEN}` }],
      ["http://127.0.0.1:4321/hold", { authorization: `Bearer ${SESSION}` }],
    ],
  );
  for (const { init } of asked) {
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.cache, "no-store");
  }
  assert.equal(file.name, NAME);
  assert.equal(file.type, "");
  assert.equal(file.size, 4);
  assert.equal(rangeFetches(asked).length, 0, "nothing is read before it is asked for");
  assert.equal(new TextDecoder().decode(await file.slice(0, 4).arrayBuffer()), "data");
  const [range] = rangeFetches(asked);
  assert.equal(range?.url, "http://127.0.0.1:4321/file");
  const { signal, ...settings } = range?.init ?? {};
  assert.ok(signal);
  assert.deepEqual(settings, {
    headers: { authorization: `Bearer ${SESSION}`, range: "bytes=0-3" },
    ...SETTINGS,
  });
  file.close();
});

test("rejects a refused trade, a bad session token or a hold that can't be opened", async () => {
  const refused = (async () => new Response(null, { status: 403 })) as typeof fetch;
  await assert.rejects(startLocalHandoff(HANDOFF, refused).file);
  const badSession = (async () => new Response("not a token")) as typeof fetch;
  await assert.rejects(startLocalHandoff(HANDOFF, badSession).file);
  const answers: (() => Response | Promise<Response>)[] = [
    // A CLI from before decision 0085 has no hold.
    () => new Response(null, { status: 404 }),
    () => Promise.reject(new TypeError("Failed to fetch")),
    () => holdAnswer(4, { [HANDOFF_NAME_HEADER]: "" }).response,
    () => holdAnswer(4, { [HANDOFF_NAME_HEADER]: "%E4" }).response,
  ];
  for (const size of ["", "01", "-1", "1.5", "+4", "4,4", "1e3", "0x10", String(2 ** 52 + 1)]) {
    answers.push(() => holdAnswer(4, { [HANDOFF_SIZE_HEADER]: size }).response);
  }
  for (const hold of answers) {
    const asked: Asked[] = [];
    await assert.rejects(startLocalHandoff(HANDOFF, cli(asked, { hold }).fetcher).file);
    await settle();
    assert.deepEqual(drops(asked), []);
    assert.deepEqual(rangeFetches(asked), [], "never a read without a hold");
  }
});

test("hashes a file of several ranges, one range per request, never as a Blob", async () => {
  const size = 3 * HANDOFF_MAX_RANGE + 1000;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (i * 7 + (i >> 11)) & 0xff;
  }
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  assert.equal(file.size, size);
  const digest = await hashFile(file);
  assert.equal(
    Buffer.from(digest).toString("hex"),
    createHash("sha256").update(bytes).digest("hex"),
  );
  assert.deepEqual(rangeFetches(asked).map(rangeOf), [
    `bytes=0-${HANDOFF_MAX_RANGE - 1}`,
    `bytes=${HANDOFF_MAX_RANGE}-${2 * HANDOFF_MAX_RANGE - 1}`,
    `bytes=${2 * HANDOFF_MAX_RANGE}-${3 * HANDOFF_MAX_RANGE - 1}`,
    `bytes=${3 * HANDOFF_MAX_RANGE}-${size - 1}`,
  ]);

  // A span over the cap is read in ranges of at most the cap, one after another.
  const before = rangeFetches(asked).length;
  const whole = await file.slice(5, size - 5).arrayBuffer();
  assert.deepEqual(new Uint8Array(whole), bytes.subarray(5, size - 5));
  assert.deepEqual(rangeFetches(asked).slice(before).map(rangeOf), [
    `bytes=5-${HANDOFF_MAX_RANGE + 4}`,
    `bytes=${HANDOFF_MAX_RANGE + 5}-${2 * HANDOFF_MAX_RANGE + 4}`,
    `bytes=${2 * HANDOFF_MAX_RANGE + 5}-${3 * HANDOFF_MAX_RANGE + 4}`,
    `bytes=${3 * HANDOFF_MAX_RANGE + 5}-${size - 6}`,
  ]);
  file.close();
});

test("reads 48 KiB chunks from one request per window of up to 4 MiB", async () => {
  const chunk = 48 * 1024;
  const size = 2 * HANDOFF_MAX_RANGE + 1000;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (i * 13 + (i >> 9)) & 0xff;
  }
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  const read = new Uint8Array(size);
  for (let at = 0; at < size; at += chunk) {
    const part = await file.slice(at, at + chunk).arrayBuffer();
    assert.equal(part.byteLength, Math.min(chunk, size - at), "a copy of the chunk alone");
    read.set(new Uint8Array(part), at);
  }
  assert.deepEqual(read, bytes);
  // As many whole chunks as fit in 4 MiB, so each window's last chunk ends it.
  const span = Math.floor(HANDOFF_MAX_RANGE / chunk) * chunk;
  const windows = [];
  for (let at = 0; at < size; at += span) {
    windows.push(`bytes=${at}-${Math.min(at + span, size) - 1}`);
  }
  assert.equal(windows.length, 3);
  assert.deepEqual(rangeFetches(asked).map(rangeOf), windows);
  // Every window was dropped after its last chunk: reading the start again fetches again.
  await file.slice(0, chunk).arrayBuffer();
  assert.equal(rangeFetches(asked).length, 4);
  await file.slice(chunk, 2 * chunk).arrayBuffer();
  assert.equal(rangeFetches(asked).length, 4, "the next chunk comes from the window");
  file.close();
  await assert.rejects(file.slice(2 * chunk, 3 * chunk).arrayBuffer());
  assert.equal(rangeFetches(asked).length, 4, "nothing is read once the file is closed");
});

test("a bundled file's shifted reads drop every window by the end", async () => {
  const chunk = MAX_CHUNK_BYTES;
  const size = 3 * HANDOFF_MAX_RANGE + 1234;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (i * 7 + (i >> 8)) & 0xff;
  }
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  const bundle = bundleSource([file]);
  for (let at = 0; at < bundle.size; at += chunk) {
    await bundle.slice(at, Math.min(at + chunk, bundle.size)).arrayBuffer();
  }
  const before = rangeFetches(asked).length;
  // Nothing is left held: reading the start again fetches again.
  await file.slice(0, chunk).arrayBuffer();
  assert.equal(rangeFetches(asked).length, before + 1);
  file.close();
});

test("nine transfers at once: 8 windows, the 9th reads chunk by chunk, none evicts another", async () => {
  const chunk = MAX_CHUNK_BYTES;
  const size = 10 * HANDOFF_MAX_RANGE;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (i * 31 + (i >> 10)) & 0xff;
  }
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  const origins = Array.from({ length: 9 }, (_, i) => i * HANDOFF_MAX_RANGE);
  const rounds = 5;
  for (let round = 0; round < rounds; round++) {
    for (const origin of origins) {
      const at = origin + round * chunk;
      const part = await file.slice(at, at + chunk).arrayBuffer();
      assert.deepEqual(new Uint8Array(part), bytes.subarray(at, at + chunk));
    }
  }
  const span = Math.floor(HANDOFF_MAX_RANGE / chunk) * chunk;
  const ranges = rangeFetches(asked).map(rangeOf);
  // The first round: 8 windows, then the 9th reader's exact chunk. Nothing is fetched after that
  // for the first 8; the 9th reads each chunk alone.
  assert.deepEqual(
    ranges.slice(0, 8),
    origins.slice(0, 8).map((o) => `bytes=${o}-${o + span - 1}`),
  );
  const ninth = origins[8] ?? 0;
  assert.deepEqual(
    ranges.slice(8),
    Array.from(
      { length: rounds },
      (_, round) => `bytes=${ninth + round * chunk}-${ninth + (round + 1) * chunk - 1}`,
    ),
  );
  file.close();
});

test("a hash-like short last slice is one exact request and leaves a transfer's window", async () => {
  const chunk = MAX_CHUNK_BYTES;
  const size = HANDOFF_MAX_RANGE + 100 * 1024;
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = (i * 17 + (i >> 8)) & 0xff;
  }
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  await file.slice(0, chunk).arrayBuffer();
  const span = Math.floor(HANDOFF_MAX_RANGE / chunk) * chunk;
  assert.deepEqual(rangeFetches(asked).map(rangeOf), [`bytes=0-${span - 1}`]);
  const last = await file.slice(HANDOFF_MAX_RANGE, size).arrayBuffer();
  assert.deepEqual(new Uint8Array(last), bytes.subarray(HANDOFF_MAX_RANGE));
  assert.deepEqual(rangeFetches(asked).map(rangeOf), [
    `bytes=0-${span - 1}`,
    `bytes=${HANDOFF_MAX_RANGE}-${size - 1}`,
  ]);
  // A read longer than a chunk is its own request even inside a transfer's window.
  const inside = await file.slice(2 * chunk, 2 * chunk + 100 * 1024).arrayBuffer();
  assert.deepEqual(new Uint8Array(inside), bytes.subarray(2 * chunk, 2 * chunk + 100 * 1024));
  assert.deepEqual(rangeFetches(asked).slice(2).map(rangeOf), [
    `bytes=${2 * chunk}-${2 * chunk + 100 * 1024 - 1}`,
  ]);
  await file.slice(chunk, 2 * chunk).arrayBuffer();
  assert.equal(rangeFetches(asked).length, 3, "the transfer's window is still there");
  file.close();
});

test("a window whose request failed is fetched again on the next read", async () => {
  const bytes = new TextEncoder().encode("0123456789");
  let fails = 1;
  const asked: Asked[] = [];
  const range = (init: RequestInit | undefined) =>
    fails-- > 0 ? Promise.reject(new TypeError("Failed to fetch")) : rangeAnswer(bytes, init);
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes, range }).fetcher).file;
  await assert.rejects(file.slice(0, 2).arrayBuffer());
  assert.equal(new TextDecoder().decode(await file.slice(0, 2).arrayBuffer()), "01");
  assert.equal(new TextDecoder().decode(await file.slice(2, 4).arrayBuffer()), "23");
  assert.deepEqual(rangeFetches(asked).map(rangeOf), ["bytes=0-9", "bytes=0-9"]);
  file.close();
});

test("a page that gets no answer from 127.0.0.1 tells it from an answer the CLI refused", async () => {
  // Chrome and Firefox reject the fetch with a TypeError when the person chose Block (FID-671).
  const blocked = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  assert.equal(unreachable(await startLocalHandoff(HANDOFF, blocked).file.catch((e) => e)), true);
  const refused = (async () => new Response(null, { status: 403 })) as typeof fetch;
  assert.equal(unreachable(await startLocalHandoff(HANDOFF, refused).file.catch((e) => e)), false);
});

test("slices as Blob.slice does, and an empty slice asks the CLI nothing", async () => {
  const text = "0123456789";
  const bytes = new TextEncoder().encode(text);
  const blob = new Blob([bytes]);
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, cli(asked, { bytes }).fetcher).file;
  const spans: [number | undefined, number | undefined][] = [
    [undefined, undefined],
    [2, undefined],
    [2, 5],
    [-3, undefined],
    [-3, -1],
    [-20, 4],
    [4, 20],
    [8, 3],
    [10, 12],
    [20, 30],
    [0, 0],
    [Number.NaN, 3],
  ];
  for (const [start, end] of spans) {
    const expected = blob.slice(start, end);
    const slice = file.slice(start, end);
    assert.equal(slice.size, expected.size, `slice(${start}, ${end})`);
    const before = rangeFetches(asked).length;
    assert.deepEqual(
      new Uint8Array(await slice.arrayBuffer()),
      new Uint8Array(await expected.arrayBuffer()),
      `slice(${start}, ${end})`,
    );
    // At most one request: a slice may come from the window an earlier one fetched (0103).
    assert.ok(rangeFetches(asked).length - before <= (expected.size === 0 ? 0 : 1));
  }
  file.close();
});

test("rejects a read the CLI doesn't answer with exactly the range asked for", async () => {
  const bytes = new TextEncoder().encode("0123456789");
  // slice(2, 6) fetches the window 2 to the end, bytes 2-9 (0103).
  const wrong: ((init: RequestInit | undefined) => Response | Promise<Response>)[] = [
    () => new Response(bytes.slice(2), { status: 200 }),
    () =>
      new Response(bytes.slice(2), {
        status: 206,
        headers: { "content-range": "bytes 1-8/10" },
      }),
    () =>
      new Response(bytes.slice(2), {
        status: 206,
        headers: { "content-range": "bytes 2-8/10" },
      }),
    () =>
      new Response(bytes.slice(2), {
        status: 206,
        headers: { "content-range": "bytes 2-9/11" },
      }),
    () => new Response(bytes.slice(2), { status: 206 }),
    () =>
      new Response(bytes.slice(2, 9), {
        status: 206,
        headers: { "content-range": "bytes 2-9/10" },
      }),
    () =>
      new Response(new Uint8Array(9), {
        status: 206,
        headers: { "content-range": "bytes 2-9/10" },
      }),
    () => new Response(null, { status: 416 }),
    () => Promise.reject(new TypeError("Failed to fetch")),
  ];
  for (const range of wrong) {
    const file = await startLocalHandoff(
      HANDOFF,
      cli([], { bytes, range: (init) => Promise.resolve(range(init)).then(noBlob) }).fetcher,
    ).file;
    await assert.rejects(file.slice(2, 6).arrayBuffer());
    file.close();
  }
});

test("closing the file aborts the hold and every read, and tells the CLI nothing", async () => {
  const asked: Asked[] = [];
  const pending = new Promise<Response>(() => {});
  const { fetcher, holds } = cli(asked, { range: () => pending });
  const handed = startLocalHandoff(HANDOFF, fetcher);
  const file = await handed.file;
  let lost = 0;
  file.onLost(() => lost++);
  const reads = [file.slice(0, 2).arrayBuffer(), file.slice(2, 4).arrayBuffer()].map((read) =>
    assert.rejects(read),
  );
  await settle();
  file.close();
  file.close();
  await Promise.all(reads);
  await assert.rejects(file.slice(0, 1).arrayBuffer());
  await settle();
  assert.equal(holdFetch(asked)?.init?.signal?.aborted, true);
  assert.ok(rangeFetches(asked).every(({ init }) => init?.signal?.aborted));
  assert.equal(holds[0]?.cancelled, true, "the page stops reading the hold");
  handed.drop();
  await settle();
  assert.deepEqual(drops(asked), [], "no drop once the page let go of the file");
  assert.equal(handed.dropped, false);
  assert.equal(lost, 0);
});

test("closing the page after it took the file aborts the hold", async () => {
  const asked: Asked[] = [];
  const handed = startLocalHandoff(HANDOFF, cli(asked).fetcher);
  const file = await handed.file;
  let lost = 0;
  file.onLost(() => lost++);
  handed.close();
  await settle();
  assert.equal(holdFetch(asked)?.init?.signal?.aborted, true);
  await assert.rejects(file.slice(0, 1).arrayBuffer());
  assert.deepEqual(drops(asked), []);
  assert.equal(lost, 0);
});

test("a hold that ends or fails without the page letting go is lost, once", async () => {
  for (const ending of ["end", "fail"] as const) {
    const asked: Asked[] = [];
    const pending = new Promise<Response>(() => {});
    const { fetcher, holds } = cli(asked, { range: () => pending });
    const file = await startLocalHandoff(HANDOFF, fetcher).file;
    let lost = 0;
    file.onLost(() => lost++);
    const read = assert.rejects(file.slice(0, 2).arrayBuffer(), "a read under way fails");
    await settle();
    holds[0]?.[ending]();
    await settle();
    assert.equal(lost, 1, ending);
    await read;
    await assert.rejects(file.slice(0, 1).arrayBuffer(), "a later read fails");
    let late = 0;
    file.onLost(() => late++);
    await settle();
    assert.equal(late, 1, "a callback added after the loss still hears of it");
    file.close();
    await settle();
    assert.equal(lost, 1);
    assert.deepEqual(drops(asked), []);
  }
});

test("a file the page doesn't take is dropped once, after the hold opened", async () => {
  const asked: Asked[] = [];
  const handed = startLocalHandoff(HANDOFF, cli(asked).fetcher);
  const file = await handed.file;
  let lost = 0;
  file.onLost(() => lost++);
  handed.drop();
  handed.drop();
  await settle();
  assert.equal(handed.dropped, true);
  assert.equal(holdFetch(asked)?.init?.signal?.aborted, true);
  assert.deepEqual(
    drops(asked).map(({ init }) => init?.headers),
    [{ authorization: `Bearer ${SESSION}` }],
  );
  await assert.rejects(file.slice(0, 1).arrayBuffer());
  assert.equal(lost, 0);
});

test("a drop reaches the CLI before the hold closes, whatever the drop's answer", async () => {
  for (const answer of ["ok", "refused", "fails"]) {
    const asked: Asked[] = [];
    const { fetcher, holds } = cli(asked);
    const events: string[] = [];
    const spy = (async (url: string, init?: RequestInit) => {
      if (url.endsWith(HANDOFF_DROP)) {
        events.push(`drop, hold aborted ${holdFetch(asked)?.init?.signal?.aborted}`);
        await settle();
        events.push("drop answered");
        if (answer === "fails") {
          throw new TypeError("network");
        }
        return new Response(null, { status: answer === "ok" ? 204 : 403 });
      }
      return fetcher(url, init);
    }) as typeof fetch;
    const handed = startLocalHandoff(HANDOFF, spy);
    await handed.file;
    holdFetch(asked)?.init?.signal?.addEventListener("abort", () => events.push("hold aborted"));
    handed.drop();
    await settle();
    await settle();
    assert.deepEqual(events, ["drop, hold aborted false", "drop answered", "hold aborted"]);
    assert.equal(holds[0]?.cancelled, true);
  }
});

test("a hold the CLI cuts on a drop is no loss", async () => {
  const asked: Asked[] = [];
  const { fetcher, holds } = cli(asked);
  const spy = (async (url: string, init?: RequestInit) => {
    if (url.endsWith(HANDOFF_DROP)) {
      asked.push({ url, init });
      // As the CLI does: it cuts the hold before it answers the drop.
      holds[0]?.end();
      await settle();
      return new Response(null, { status: 204 });
    }
    return fetcher(url, init);
  }) as typeof fetch;
  const handed = startLocalHandoff(HANDOFF, spy);
  const taken = await handed.file;
  let lost = 0;
  taken.onLost(() => {
    lost += 1;
  });
  handed.drop();
  await settle();
  await settle();
  await settle();
  assert.equal(drops(asked).length, 1);
  assert.equal(lost, 0);
});

test("a hold that opens while the drop is on its way stays open until the drop answered", async () => {
  const asked: Asked[] = [];
  const hold = holdAnswer(4);
  const opened = deferred<Response>();
  const answered = deferred<Response>();
  const events: string[] = [];
  const { fetcher } = cli(asked, { hold: () => opened.promise });
  const spy = (async (url: string, init?: RequestInit) => {
    if (url.endsWith(HANDOFF_DROP)) {
      asked.push({ url, init });
      events.push(`drop, hold cancelled ${hold.cancelled}`);
      const res = await answered.promise;
      events.push("drop answered");
      return res;
    }
    return fetcher(url, init);
  }) as typeof fetch;
  const handed = startLocalHandoff(HANDOFF, spy);
  const rejected = assert.rejects(handed.file);
  await settle();
  assert.ok(holdFetch(asked), "the page asked for the hold");
  handed.drop();
  await settle();
  opened.resolve(hold.response);
  await rejected;
  await settle();
  assert.equal(hold.cancelled, false, "the hold stays open while the drop is on its way");
  answered.resolve(new Response(null, { status: 204 }));
  await settle();
  await settle();
  assert.deepEqual(events, ["drop, hold cancelled false", "drop answered"]);
  assert.equal(hold.cancelled, true);
  assert.equal(drops(asked).length, 1);
});

test("a drop while the hold opens cancels it and tells the CLI once", async () => {
  const asked: Asked[] = [];
  const handed = startLocalHandoff(HANDOFF, heldCli(asked, Promise.resolve(new Response(SESSION))));
  const rejected = assert.rejects(handed.file);
  await settle();
  assert.ok(holdFetch(asked), "the page opened the hold");
  handed.drop();
  handed.drop();
  await rejected;
  await settle();
  assert.equal(handed.dropped, true);
  assert.equal(holdFetch(asked)?.init?.signal?.aborted, true);
  const [drop, ...more] = drops(asked);
  assert.deepEqual(more, []);
  assert.equal(drop?.url, "http://127.0.0.1:4321/drop");
  assert.deepEqual(drop?.init, {
    headers: { authorization: `Bearer ${SESSION}` },
    ...SETTINGS,
  });
});

test("a drop during the trade waits for the session token, then tells the CLI", async () => {
  const asked: Asked[] = [];
  const trade = deferred<Response>();
  const handed = startLocalHandoff(HANDOFF, heldCli(asked, trade.promise));
  const rejected = assert.rejects(handed.file);
  await settle();
  handed.drop();
  await settle();
  assert.deepEqual(drops(asked), [], "no session token yet");
  assert.equal(asked[0]?.init?.signal?.aborted, false, "the drop leaves the trade going");
  trade.resolve(new Response(SESSION));
  await rejected;
  await settle();
  assert.equal(holdFetch(asked), undefined, "no hold after the drop");
  assert.deepEqual(
    drops(asked).map(({ init }) => init?.headers),
    [{ authorization: `Bearer ${SESSION}` }],
  );
});

test("a drop during a trade that fails tells the CLI nothing", async () => {
  for (const answer of [new Response(null, { status: 403 }), new Response("not a token")]) {
    const asked: Asked[] = [];
    const trade = deferred<Response>();
    const handed = startLocalHandoff(HANDOFF, heldCli(asked, trade.promise));
    const rejected = assert.rejects(handed.file);
    handed.drop();
    trade.resolve(answer);
    await rejected;
    await settle();
    assert.deepEqual(drops(asked), []);
  }
});

test("a drop after the hold failed or after the hold was lost tells the CLI nothing", async () => {
  const asked: Asked[] = [];
  const failed = startLocalHandoff(
    HANDOFF,
    cli(asked, { hold: () => new Response(null, { status: 500 }) }).fetcher,
  );
  await assert.rejects(failed.file);
  failed.drop();
  const { fetcher, holds } = cli(asked);
  const gone = startLocalHandoff(HANDOFF, fetcher);
  await gone.file;
  holds[0]?.end();
  await settle();
  gone.drop();
  await settle();
  assert.deepEqual(drops(asked), []);
  assert.equal(failed.dropped, false);
  assert.equal(gone.dropped, false);
});

test("closing the page cancels the trade and tells the CLI nothing", async () => {
  const asked: Asked[] = [];
  const trade = deferred<Response>();
  const handed = startLocalHandoff(HANDOFF, heldCli(asked, trade.promise));
  const rejected = assert.rejects(handed.file);
  await settle();
  handed.close();
  await rejected;
  assert.equal(asked[0]?.init?.signal?.aborted, true);
  handed.drop();
  await settle();
  assert.deepEqual(drops(asked), []);
  assert.equal(handed.dropped, false);
});

test("a drop request that fails is ignored", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    for (const dropFetch of [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => {
        throw new TypeError("thrown at once");
      },
    ]) {
      const asked: Asked[] = [];
      const handed = startLocalHandoff(
        HANDOFF,
        heldCli(asked, Promise.resolve(new Response(SESSION)), dropFetch),
      );
      const rejected = assert.rejects(handed.file);
      await settle();
      handed.drop();
      await rejected;
      await settle();
      assert.equal(drops(asked).length, 1);
    }
    await settle();
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("a handoff is taken only while the person has not acted", () => {
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: false }), true);
  assert.equal(takesHandoff({ aborted: true, hasRecipients: false, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: true, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: true }), false);
});

test("only a WebKit browser counts as blocking loopback", () => {
  assert.equal(blocksLoopback("Apple Computer, Inc."), true);
  assert.equal(blocksLoopback("Google Inc."), false);
  assert.equal(blocksLoopback(""), false);
});
