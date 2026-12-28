import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { bundleOf, MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { MAX_GROUP_PAIRINGS, MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { createRequest, joinRequest, type RequestTarget } from "@fidant/transfer/request";
import { type FrameChannel, sendFile } from "@fidant/transfer/send-file";
import { channelPair, type Fakes, fakes, openInfo } from "@fidant/transfer/sender-fakes";
import type { SignalingClient } from "@fidant/transfer/signaling-client";
import { type Collector, type CollectorEnd, collectRequest } from "./collector.ts";
import type { ReceiverEnd, ReceiverEvent, ReceiverOptions } from "./receiver.ts";

const MIB = 1024 * 1024;
const REPARK = 5000;
const DRAIN = 300_000;
const LOST: ReceiverEnd = { type: "error", problem: "lost" };
const SAVED: Extract<ReceiverEnd, { type: "saved" }> = { type: "saved", paths: ["/nowhere/a.txt"] };

/** Lets every settled promise reach the collector; setImmediate is never mocked here. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Waits on real time, since WebCrypto and the disk take some. */
async function until(done: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!done()) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A fake receiver: the test plays its sender through `emit` and `end`. */
type Run = {
  options: ReceiverOptions;
  stops: number;
  ended: boolean;
  /** What the run reported, in order: event types, then its end. */
  reported: string[];
  emit(...events: ReceiverEvent["type"][]): void;
  /** The `offer`, of a file of `size` bytes. */
  offer(size: number): void;
  /** Its file is saved, and it holds its socket until `end`. */
  hold(): void;
  end(end: ReceiverEnd): Promise<void>;
};

type Harness = {
  collector: Collector;
  runs: Run[];
  live(): Run[];
  /** The newest run. */
  last(): Run;
  /** Each `done` the collector gave, so a test sees it come once. */
  ends: CollectorEnd[];
};

const EVENTS: Record<string, ReceiverEvent> = {
  waiting: { type: "waiting" },
  paired: { type: "paired" },
  "sender-key": { type: "sender-key", fingerprint: "f".repeat(22) },
};

/** Collects with fake receivers. */
async function start(
  limits: Pick<Parameters<typeof collectRequest>[0], "max" | "maxSize"> = {},
): Promise<Harness> {
  const runs: Run[] = [];
  const reports: string[][] = [];
  const collector = collectRequest({
    request: await createRequest("https://fidant.test"),
    folder: "/nowhere",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    ...limits,
    report() {
      const lines: string[] = [];
      reports.push(lines);
      return {
        onEvent: (event) => lines.push(event.type),
        onEnd: (end) => lines.push(end.type),
      };
    },
    receive(options) {
      const { promise, resolve } = Promise.withResolvers<ReceiverEnd>();
      const run: Run = {
        options,
        stops: 0,
        ended: false,
        reported: reports.at(-1) ?? [],
        emit(...types) {
          for (const type of types) {
            options.onEvent(EVENTS[type] as ReceiverEvent);
          }
        },
        offer: (size) =>
          options.onEvent({ type: "offer", files: [{ name: "a.txt", size }], size, from: "" }),
        hold() {
          run.ended = true;
          options.onEvent(SAVED);
        },
        async end(end) {
          if (end.type === "saved" && !run.ended) {
            run.hold();
          }
          run.ended = true;
          resolve(end);
          await settle();
        },
      };
      runs.push(run);
      return {
        done: promise,
        stop() {
          run.stops++;
          run.ended = true;
          resolve({ type: "stopped" });
          return promise;
        },
      };
    },
  });
  const ends: CollectorEnd[] = [];
  void collector.done.then((end) => ends.push(end));
  return {
    collector,
    runs,
    live: () => runs.filter((run) => !run.ended),
    last: () => runs.at(-1) as Run,
    ends,
  };
}

/** The newest run takes one file of `size` bytes and saves it. */
async function save(h: Harness, size = 1): Promise<void> {
  const run = h.last();
  run.emit("paired", "sender-key");
  run.offer(size);
  await run.end(SAVED);
}

const mockTimers = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout"] });

test("parks one group receiver, and the next once it is paired", async () => {
  const h = await start();
  assert.equal(h.runs.length, 1);
  assert.equal(h.last().options.group, true);
  assert.equal(h.last().options.folder, "/nowhere");
  h.last().emit("waiting", "waiting");
  assert.equal(h.runs.length, 1);
  h.last().emit("paired");
  assert.equal(h.runs.length, 2);
  // A turn restart waits and pairs again; the one parked run is enough.
  h.runs[0]?.emit("waiting", "paired");
  assert.equal(h.runs.length, 2);
  assert.deepEqual(h.runs[0]?.reported, ["waiting", "waiting", "paired", "waiting", "paired"]);
  assert.deepEqual(h.runs[1]?.reported, [], "each run has its own report");
  await h.collector.stop();
});

test("never runs more than four receivers, and parks at once when one of four paired ones ends", async () => {
  const h = await start();
  for (let n = 0; n < MAX_GROUP_PAIRINGS; n++) {
    h.last().emit("paired");
  }
  assert.equal(h.runs.length, MAX_GROUP_PAIRINGS);
  await h.runs[1]?.end(LOST);
  assert.equal(h.live().length, MAX_GROUP_PAIRINGS);
  assert.equal(h.runs.length, MAX_GROUP_PAIRINGS + 1);
  // One is parked again, so the next end starts nothing.
  await h.runs[2]?.end(LOST);
  assert.equal(h.runs.length, MAX_GROUP_PAIRINGS + 1);
  await h.collector.stop();
});

test("a receiver that ends before it is paired is replaced after the pause, by one run", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired");
  await h.last().end({ type: "error", problem: "bad-key" });
  assert.equal(h.live().length, 1);
  // Said again by the paired run's turn restart, which must not cut the pause short.
  h.runs[0]?.emit("paired");
  t.mock.timers.tick(REPARK - 1);
  assert.equal(h.runs.length, 2);
  t.mock.timers.tick(1);
  assert.equal(h.runs.length, 3);
  await h.collector.stop();
});

test("a paired receiver that ends during the pause parks the one replacement", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired");
  await h.last().end(LOST);
  await h.runs[0]?.end(LOST);
  assert.equal(h.runs.length, 3);
  t.mock.timers.tick(REPARK);
  assert.equal(h.runs.length, 3, "the pause parks no second one");
  assert.deepEqual(h.ends, []);
  await h.collector.stop();
});

test("a failed submission ends alone, whatever it failed with", async (t) => {
  mockTimers(t);
  const h = await start();
  for (const end of [
    { type: "failed", reason: "checksum" },
    { type: "failed", reason: "outdated" },
    { type: "failed", reason: "too-big" },
    { type: "failed", reason: "too-slow" },
    { type: "error", problem: "name" },
    { type: "error", problem: "check" },
    LOST,
  ] as const) {
    const run = h.last();
    run.emit("paired", "sender-key");
    await run.end(end);
    assert.equal(run.reported.at(-1), end.type);
    assert.equal(h.live().length, 1);
  }
  await save(h);
  assert.deepEqual(h.ends, []);
  assert.deepEqual(await h.collector.stop(), { saved: 1 });
});

test("close keeps accepted receivers, stops the rest and parks no more", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired", "sender-key");
  h.last().emit("paired", "sender-key");
  h.last().emit("paired");
  const [a, b, c, parked] = h.runs;
  h.collector.close();
  await settle();
  assert.deepEqual(
    h.runs.map((run) => run.stops),
    [0, 0, 1, 1],
  );
  assert.equal(c?.reported.at(-1), "stopped");
  assert.equal(parked?.reported.at(-1), "stopped");
  a?.offer(1);
  await a?.end(SAVED);
  assert.deepEqual(h.ends, []);
  await b?.end(LOST);
  t.mock.timers.tick(REPARK);
  assert.equal(h.runs.length, 4);
  assert.deepEqual(h.ends, [{ saved: 1 }]);
});

test("close cuts what is left once the drain time passed, even when it is called again", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired", "sender-key");
  h.collector.close();
  t.mock.timers.tick(DRAIN - 1);
  h.collector.close();
  await settle();
  assert.equal(h.runs[0]?.stops, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(h.runs[0]?.stops, 1);
  assert.deepEqual(h.ends, [{ saved: 0 }]);
});

test("stop during the drain ends every receiver at once", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired", "sender-key");
  h.collector.close();
  await settle();
  assert.deepEqual(h.ends, []);
  assert.deepEqual(await h.collector.stop(), { saved: 0 });
  assert.equal(h.runs[0]?.stops, 1);
});

test("a saved file counts at once, and the next receiver parks without waiting for the hold", async () => {
  const h = await start();
  for (let n = 0; n < MAX_GROUP_PAIRINGS; n++) {
    h.last().emit("paired", "sender-key");
  }
  const delivered = h.runs[0];
  delivered?.offer(1);
  delivered?.hold();
  assert.equal(delivered?.reported.at(-1), "saved");
  assert.equal(h.runs.length, MAX_GROUP_PAIRINGS + 1);
  await delivered?.end(SAVED);
  assert.equal(delivered?.reported.filter((line) => line === "saved").length, 1);
  assert.equal(h.runs.length, MAX_GROUP_PAIRINGS + 1);
  assert.deepEqual(await h.collector.stop(), { saved: 1 });
});

test("a link that fills ends once the last held socket is closed", async () => {
  const h = await start();
  for (let n = 0; n < 15; n++) {
    await save(h, MAX_GROUP_FILES_BYTES);
  }
  const last = h.last();
  last.emit("paired", "sender-key");
  last.offer(1);
  last.hold();
  await settle();
  assert.deepEqual(h.ends, []);
  await last.end(SAVED);
  assert.deepEqual(h.ends, [{ saved: 16 }]);
});

for (const way of ["close", "stop"] as const) {
  test(`${way} during a hold waits for the held socket and keeps the file`, async (t) => {
    mockTimers(t);
    const h = await start();
    h.last().emit("paired", "sender-key");
    const [delivered, parked] = h.runs;
    delivered?.hold();
    void h.collector[way]();
    await settle();
    assert.equal(parked?.stops, 1);
    assert.equal(delivered?.stops, 0);
    assert.deepEqual(h.ends, []);
    await delivered?.end(SAVED);
    assert.deepEqual(h.ends, [{ saved: 1 }]);
  });
}

for (const way of ["close", "stop"] as const) {
  test(`${way} during the pause ends at once`, async (t) => {
    mockTimers(t);
    const h = await start();
    await h.last().end(LOST);
    assert.deepEqual(h.ends, [], "a new receiver is due");
    void h.collector[way]();
    await settle();
    assert.deepEqual(h.ends, [{ saved: 0 }]);
    t.mock.timers.tick(REPARK);
    assert.equal(h.runs.length, 1);
  });
}

test("no timer outlives the end, close after it included", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  const before = timers();
  const h = await start();
  h.last().emit("paired", "sender-key");
  await h.last().end(LOST);
  h.collector.close();
  h.collector.close();
  assert.equal(timers(), before + 1, "one drain, and no pause");
  await h.runs[0]?.end(LOST);
  assert.deepEqual(h.ends, [{ saved: 0 }]);
  h.collector.close();
  assert.equal(timers(), before);
});

test("ends by itself at 100 saved files, counting the pairings in flight", async () => {
  const h = await start();
  for (let n = 0; n < MAX_SUBMISSIONS - 2; n++) {
    await save(h);
  }
  h.last().emit("paired");
  h.last().emit("paired");
  assert.equal(h.live().length, 2, "98 saved and 2 paired leave no room");
  const [first, second] = h.live();
  // A failed one gives its place back.
  await first?.end(LOST);
  assert.equal(h.live().length, 2);
  second?.offer(1);
  await second?.end(SAVED);
  assert.deepEqual(h.ends, []);
  await save(h);
  assert.deepEqual(h.ends, [{ saved: MAX_SUBMISSIONS }]);
});

test("ends by itself at its own limit, and a failed submission gives its place back", async () => {
  const h = await start({ max: 2 });
  h.last().emit("paired");
  h.last().emit("paired");
  assert.equal(h.runs.length, 2, "2 paired leave no room");
  await h.runs[0]?.end({ type: "failed", reason: "too-big" });
  assert.equal(h.runs.length, 3);
  h.runs[1]?.offer(1);
  await h.runs[1]?.end(SAVED);
  await save(h);
  assert.equal(h.runs.length, 3);
  assert.deepEqual(h.ends, [{ saved: 2 }]);
});

test("each pairing reserves only maxSize, so a full link of files at that size still takes 100", async () => {
  const maxSize = 5.1 * 1000 * 1000;
  const h = await start({ maxSize });
  for (let n = 0; n < MAX_SUBMISSIONS; n++) {
    await save(h, maxSize);
  }
  assert.deepEqual(h.ends, [{ saved: MAX_SUBMISSIONS }]);
});

test("parks at 480 MiB of files and ends past it", async () => {
  const h = await start();
  for (let n = 0; n < 15; n++) {
    await save(h, MAX_GROUP_FILES_BYTES);
  }
  assert.equal(h.live().length, 1, "480 MiB leave room for one more");
  h.last().emit("paired", "sender-key");
  assert.equal(h.live().length, 1, "and for no second one");
  h.last().offer(1);
  await h.last().end(SAVED);
  assert.deepEqual(h.ends, [{ saved: 16 }]);
});

test("counts the parked receiver's and each pairing's 32 MiB", async () => {
  const h = await start();
  for (let n = 0; n < 14; n++) {
    await save(h, MAX_GROUP_FILES_BYTES);
  }
  // 448 MiB held: one pairing and the parked one fit, a third doesn't.
  h.last().emit("paired", "sender-key");
  assert.equal(h.live().length, 2);
  h.last().emit("paired", "sender-key");
  assert.equal(h.live().length, 2);
  // A small file frees the rest of what its pairing reserved, but not enough for two.
  const [first, second] = h.live();
  first?.offer(MIB);
  await first?.end(SAVED);
  assert.equal(h.live().length, 1);
  await second?.end(LOST);
  assert.equal(h.live().length, 1, "449 MiB and the parked one");
  await h.collector.stop();
});

test("a link that fills during the pause ends without waiting it out", async (t) => {
  mockTimers(t);
  const h = await start();
  for (let n = 0; n < 14; n++) {
    await save(h, MAX_GROUP_FILES_BYTES);
  }
  const last = h.last();
  last.emit("paired", "sender-key");
  await h.last().end(LOST);
  // The offer's cap leaves room for the manifest, so a file can be a little over 32 MiB.
  last.offer(MAX_GROUP_FILES_BYTES + 1);
  await last.end(SAVED);
  assert.deepEqual(h.ends, [{ saved: 15 }]);
});

test("a file saved without a known size counts as 32 MiB", async () => {
  const h = await start();
  for (let n = 0; n < 16; n++) {
    const run = h.last();
    run.emit("paired", "sender-key");
    await run.end(SAVED);
  }
  assert.deepEqual(h.ends, [{ saved: 16 }]);
});

test("a folder that takes no file stops the collecting, and accepted files may finish", async (t) => {
  mockTimers(t);
  const h = await start();
  h.last().emit("paired", "sender-key");
  h.last().emit("paired", "sender-key");
  const [a, b, parked] = h.runs;
  await a?.end({ type: "error", problem: "save" });
  assert.equal(parked?.stops, 1);
  assert.equal(b?.stops, 0);
  assert.deepEqual(h.ends, []);
  b?.offer(1);
  await b?.end(SAVED);
  assert.deepEqual(h.ends, [{ saved: 1, problem: "save" }]);
  assert.equal(h.runs.length, 3);
});

test("an old server ends the collecting at once", async () => {
  const h = await start();
  await h.last().end({ type: "error", problem: "old-server" });
  assert.deepEqual(h.ends, [{ saved: 0, problem: "old-server" }]);
  assert.equal(h.runs.length, 1);
});

/**
 * Collects on real receivers, each on a socket of its own as on the network, into a new folder.
 * `pair` pairs a sender with the parked receiver, and the function it gives sends one file.
 */
async function real(
  t: TestContext,
  { linger = 1, ...limits }: { max?: number; linger?: number } = {},
) {
  const folder = await mkdtemp(join(tmpdir(), "fidant-collector-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const request = await createRequest("https://fidant.test");
  const sockets: { f: Fakes; client: SignalingClient }[] = [];
  const ends: ReceiverEnd[] = [];
  /** The requester's name in each sender's FORM. */
  const names: string[] = [];
  const collector = collectRequest({
    request,
    folder,
    from: "Bo Ek",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    ...limits,
    connect: (options) => {
      const f = fakes();
      const client = f.seams.connect(options);
      sockets.push({ f, client });
      return client;
    },
    createPeer: (options) => {
      const socket = sockets.find(({ client }) => client === options.signaling);
      assert.ok(socket);
      return socket.f.seams.createPeer(options);
    },
    rtc: fakes().seams.rtc,
    delays: { linger, closeWait: 1, stillParked: 50 },
    report: () => ({ onEvent: () => {}, onEnd: (end) => ends.push(end) }),
  });
  t.after(() => collector.stop());

  /** A sender's key pair, which it keeps for every connection of one submission. */
  const newKey = () => joinRequest({ ...request, origin: "https://fidant.test" });
  const pair = async (sender?: RequestTarget, from = "") => {
    const { jobKey, link } = sender ?? (await newKey());
    const f = sockets.at(-1)?.f as Fakes;
    f.open();
    const parked = f.sent.find((message) => message.t === "join");
    assert.ok(parked?.group && parked.wait);
    const joined = f.join(request.linkId, parked.attempt);
    f.receive({ t: "relay", link: request.linkId, data: jobKey });
    const peer = await joined;
    return async (text: string, checksumOf = text) => {
      const channels = channelPair();
      peer.onOpen(channels.recipient as unknown as RTCDataChannel, openInfo());
      const file = bundleOf([new File([text], "cv.txt")]);
      const claimed = bundleOf([new File([checksumOf], "cv.txt")]);
      const bytes = Buffer.from(await claimed.arrayBuffer());
      const result = await sendFile({
        channel: channels.sender as unknown as FrameChannel,
        maxMessageSize: 65536,
        form: async (_fields, _signal, _group, _number, requester) => {
          names.push(requester);
          return {
            file,
            from,
            sha256: Promise.resolve(createHash("sha256").update(bytes).digest()),
          };
        },
        secret: link.secret,
        attempt: parked.attempt,
        // A RECEIPT that never comes fails the test instead of hanging it.
        signal: AbortSignal.timeout(10_000),
        onAccepted: () => {},
        onProgress: () => {},
      });
      channels.sender.close();
      return result;
    };
  };
  return { folder, collector, sockets, ends, names, newKey, pair };
}

test("real receivers save two senders' files around one that fails", async (t) => {
  const { folder, collector, sockets, ends, names, pair } = await real(t);
  const first = await pair();
  const second = await pair();
  assert.deepEqual(await second("bad", "sad"), { type: "receipt", match: false });
  const third = await pair();
  assert.deepEqual(await third("third"), { type: "receipt", match: true });
  assert.deepEqual(await first("first"), { type: "receipt", match: true });
  // The stop must not beat the linger of the last file, which counts either way.
  assert.deepEqual(await collector.stop(), { saved: 2 });
  assert.deepEqual((await readdir(folder)).sort(), ["cv (1).txt", "cv.txt"]);
  assert.equal(await readFile(join(folder, "cv.txt"), "utf8"), "third");
  assert.equal(await readFile(join(folder, "cv (1).txt"), "utf8"), "first");
  assert.equal(ends.filter((end) => end.type === "failed").length, 1);
  assert.equal(sockets.length, 4);
  assert.deepEqual(names, ["Bo Ek", "Bo Ek", "Bo Ek"]);
});

test("an answer that the same sender sends again is delivered but saved and counted once", async (t) => {
  const { folder, collector, ends, newKey, pair } = await real(t, { max: 6 });
  const anna = await newKey();
  const took = { type: "receipt", match: true };
  const send = async (text: string, sender?: RequestTarget, from = "Anna") => {
    const before = ends.length;
    assert.deepEqual(await (await pair(sender, from))(text), took);
    await until(() => ends.length > before, "the submission's end");
    return ends.at(-1)?.type;
  };
  assert.equal(await send("same", anna), "saved");
  assert.equal(await send("same", anna), "repeated");
  assert.equal(await send("same", anna), "repeated");
  assert.deepEqual(await readdir(folder), ["cv.txt"]);

  assert.equal(await send("changed", anna), "saved");
  assert.equal(await send("same", anna), "saved", "changed back");
  assert.equal(await send("same", anna, "Anna Ek"), "saved");
  assert.equal(await send("same", await newKey()), "saved");
  assert.equal(await send("same", anna, "Anna Ek"), "repeated", "after another sender's");
  assert.equal(await send("sixth"), "saved");
  assert.deepEqual(await collector.done, { saved: 6 });
  assert.equal((await readdir(folder)).length, 6);
});

test("a repeat's copy is gone and its end is told while its socket is still held", async (t) => {
  const { folder, sockets, ends, newKey, pair } = await real(t, { linger: 5000 });
  const anna = await newKey();
  await (await pair(anna))("same");
  await until(() => ends.length === 1, "the first end");
  await (await pair(anna))("same");
  await until(() => ends.length === 2, "the repeat's end");
  assert.equal(ends[1]?.type, "repeated");
  assert.deepEqual(await readdir(folder), ["cv.txt"]);
  assert.equal(sockets[1]?.f.closes(), 0, "the socket is still held");
  for (const { f } of sockets.slice(0, 2)) {
    f.receive({ t: "host-gone" });
  }
});

test("a sender whose receipt was lost gets a new join, unless the parked one is being paired", async (t) => {
  const { folder, collector, sockets, ends, newKey, pair } = await real(t, { linger: 5000 });
  const anna = await newKey();
  await (await pair(anna))("same");
  await until(() => ends.length === 1, "the first end");
  sockets[1]?.f.open();
  sockets[0]?.f.receive({ t: "refused", reason: "turn" });
  await until(() => sockets.length === 3, "the new join");
  assert.equal(sockets[1]?.f.closes(), 1, "one join waits at a time");

  await (await pair(anna))("same");
  await until(() => ends.length === 2, "the repeat's end");
  assert.equal(ends[1]?.type, "repeated");
  assert.deepEqual(await readdir(folder), ["cv.txt"]);

  assert.equal(sockets.length, 4);
  const next = sockets[3]?.f;
  next?.open();
  const parked = next?.sent.find((message) => message.t === "join");
  assert.ok(parked);
  const { link, attempt } = parked;
  next?.receive({ t: "joined", link, attempt, iceServers: [], turn: false });
  sockets[2]?.f.receive({ t: "refused", reason: "turn" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual([sockets.length, next?.closes()], [4, 0], "its sender keeps its place");
  assert.deepEqual(await collector.stop(), { saved: 1 });
});

test("the same file with a checksum that doesn't match it is no repeat", async (t) => {
  const { folder, collector, ends, newKey, pair } = await real(t);
  const anna = await newKey();
  assert.deepEqual(await (await pair(anna))("same"), { type: "receipt", match: true });
  assert.deepEqual(await (await pair(anna))("other", "same"), { type: "receipt", match: false });
  await until(() => ends.length === 2, "both ends");
  assert.deepEqual(ends[1], { type: "failed", reason: "checksum" });
  assert.deepEqual(await collector.stop(), { saved: 1 });
  assert.deepEqual(await readdir(folder), ["cv.txt"]);
});
