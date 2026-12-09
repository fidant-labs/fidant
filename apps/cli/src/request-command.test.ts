import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { EXIT } from "./exit-codes.ts";
import type { ReceiverEnd, ReceiverEvent, ReceiverOptions } from "./receiver.ts";
import { OLD_SERVER, runRequest, TAKEN } from "./request-command.ts";

/** A right-to-left override, which printable() replaces. */
const BIDI = String.fromCharCode(0x202e);
const URL_LINE = "https://fidant.test/s/abc#key";

/** runRequest with a fake request and receiver that the test drives. */
function harness(waitMs = 60_000, stopEnds = true) {
  const out: string[] = [];
  let err = "";
  const events = new EventEmitter();
  let finish: (end: ReceiverEnd) => void = () => {};
  let options: ReceiverOptions | undefined;
  let stops = 0;
  const code = runRequest({
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    folder: "/tmp/in",
    waitMs,
    upgrade: "upgrade it",
    io: {
      out: (line) => out.push(line),
      err: {
        write(text) {
          err += text;
        },
      },
    },
    events: events as unknown as Pick<NodeJS.Process, "on" | "off">,
    create: async () =>
      ({ linkId: "abc", keys: {} as CryptoKeyPair, publicKey: "key", url: URL_LINE }) as never,
    receive(given) {
      options = given;
      const done = new Promise<ReceiverEnd>((resolve) => {
        finish = resolve;
      });
      return {
        done,
        stop() {
          stops += 1;
          if (stopEnds) {
            finish({ type: "stopped" });
          }
          return done;
        },
      };
    },
  });
  const ready = async () => {
    while (!options) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    code,
    out,
    err: () => err,
    events,
    stops: () => stops,
    ready,
    emit: (event: ReceiverEvent) => options?.onEvent(event),
    finish: (end: ReceiverEnd) => finish(end),
  };
}

test("prints the link, then the saved path only once the checksum matched", async () => {
  const h = harness();
  await h.ready();
  assert.deepEqual(h.out, [URL_LINE]);
  h.emit({ type: "waiting" });
  h.emit({ type: "waiting" });
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  h.emit({ type: "offer", name: "a\x1b[2Jb.txt", size: 1000, from: `Eve${BIDI}` });
  for (let bytes = 0; bytes <= 1000; bytes += 50) {
    h.emit({ type: "progress", bytes });
  }
  h.finish({ type: "saved", path: "/tmp/in/a_b.txt" });
  assert.equal(await h.code, EXIT.delivered);
  assert.deepEqual(h.out, [URL_LINE, "/tmp/in/a_b.txt"]);
  const err = h.err();
  assert.equal(err.match(/Waiting for a sender/g)?.length, 1);
  assert.match(err, /Sender's key fingerprint: F{22}\n/);
  assert.match(err, /fidant submit/);
  assert.match(err, /File: a\?\[2Jb\.txt\n/, "the sender's name goes through printable()");
  assert.match(err, /From Eve\? \(not verified\)\n/);
  assert.equal(err.match(/Received /g)?.length, 10, "a line per 10 % step");
  assert.match(err, /Checksum matched\.\nSaved \/tmp\/in\/a_b\.txt\n$/);
  assert.ok(!err.includes("\x1b") && !err.includes(BIDI), "no escape or bidi control");
});

test("--wait stops the receiver and exits 124 when no file started arriving", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000);
  await h.ready();
  t.mock.timers.tick(5000);
  assert.equal(await h.code, EXIT.timeout);
  assert.equal(h.stops(), 1);
  assert.match(h.err(), /Nobody submitted a file in time\.\n$/);
  assert.deepEqual(h.out, [URL_LINE]);
});

test("--wait stops at the accept and never cuts off a transfer under way", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(5000);
  await h.ready();
  h.emit({ type: "sender-key", fingerprint: "F".repeat(22) });
  t.mock.timers.tick(10_000);
  h.emit({ type: "offer", name: "a.txt", size: 10, from: "" });
  assert.equal(h.stops(), 0);
  assert.doesNotMatch(h.err(), /From /, "no from line without one");
  h.finish({ type: "saved", path: "/tmp/in/a.txt" });
  assert.equal(await h.code, EXIT.delivered);
});

for (const [signal, exit] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  test(`${signal} stops the receiver and exits ${exit}`, async () => {
    const h = harness();
    await h.ready();
    h.events.emit(signal, signal);
    assert.equal(await h.code, exit);
    assert.equal(h.stops(), 1);
    assert.equal(h.events.listenerCount(signal), 0);
    assert.deepEqual(h.out, [URL_LINE]);
  });
}

test("a second signal while the receiver winds down is ignored, and the first one's code wins", async () => {
  const h = harness(60_000, false);
  await h.ready();
  h.events.emit("SIGINT", "SIGINT");
  h.events.emit("SIGTERM", "SIGTERM");
  h.events.emit("SIGINT", "SIGINT");
  assert.ok(h.stops() >= 1);
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    assert.equal(h.events.listenerCount(signal), 1, `${signal} still has our listener`);
  }
  h.finish({ type: "stopped" });
  assert.equal(await h.code, 130);
  assert.equal(h.events.listenerCount("SIGINT"), 0);
});

for (const [end, exit, words] of [
  [{ type: "failed", reason: "mismatch" }, EXIT.failed, /doesn't match this request/],
  [{ type: "failed", reason: "checksum" }, EXIT.failed, /checksum did not match/],
  [{ type: "failed", reason: "invalid" }, EXIT.failed, /isn't valid/],
  [{ type: "failed", reason: "outdated" }, EXIT.failed, /older than the sender's; upgrade it\./],
  [{ type: "failed", reason: "peer-outdated" }, EXIT.failed, /reload or upgrade/],
  [{ type: "failed", reason: "too-big" }, EXIT.failed, /more than 32 MiB/],
  [{ type: "error", problem: "old-server" }, EXIT.error, OLD_SERVER],
  [{ type: "error", problem: "taken" }, EXIT.error, TAKEN],
  [{ type: "error", problem: "bad-key" }, EXIT.error, /The sender's key didn't work\./],
  [{ type: "error", problem: "lost" }, EXIT.error, /lost/],
  [{ type: "error", problem: "save" }, EXIT.error, /couldn't be saved/],
  [{ type: "error", problem: "name" }, EXIT.error, /under its name/],
  [{ type: "error", problem: "check" }, EXIT.error, /safety number/],
  [{ type: "error", problem: "server" }, EXIT.error, /server/],
] as const) {
  test(`${JSON.stringify(end)} exits ${exit} with no second stdout line`, async () => {
    const h = harness();
    await h.ready();
    h.finish(end as ReceiverEnd);
    assert.equal(await h.code, exit);
    assert.deepEqual(h.out, [URL_LINE]);
    if (typeof words === "string") {
      assert.ok(h.err().includes(words));
    } else {
      assert.match(h.err(), words);
    }
  });
}
