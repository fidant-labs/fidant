import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { RETRY_MAX_MS } from "@fidant/protocol";
import { connectSignaling, retryDelay } from "./signaling-client.ts";

const STABLE = 10_000;
const LINK = "AAAAAAAAAAAAAAAAAAAAAA";

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static throws = 0;
  static firefoxBlock = false;
  readyState = 0;
  sent: string[] = [];
  constructor(_url: string) {
    super();
    if (FakeWebSocket.firefoxBlock) {
      FakeWebSocket.firefoxBlock = false;
      throw { name: "NS_ERROR_CONTENT_BLOCKED" };
    }
    if (FakeWebSocket.throws > 0) {
      FakeWebSocket.throws--;
      throw new DOMException("blocked", "SecurityError");
    }
    fake = this;
    created++;
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {}
}

let fake: FakeWebSocket;
let created = 0;
const original = globalThis.WebSocket;

beforeEach(() => {
  created = 0;
  FakeWebSocket.throws = 0;
  FakeWebSocket.firefoxBlock = false;
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
});
afterEach(() => {
  globalThis.WebSocket = original;
});

function open() {
  fake.readyState = 1;
  fake.dispatchEvent(new Event("open"));
}

function drop(code = 1006) {
  fake.readyState = 3;
  fake.dispatchEvent(Object.assign(new Event("close"), { code }));
}

function receive(message: unknown) {
  fake.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) }));
}

test("tells onMessage each message sent and received, before subscribers, and no failed send or invalid frame", (t) => {
  t.mock.method(console, "warn", () => {});
  const seen: unknown[] = [];
  const client = connectSignaling({
    url: "wss://x/signal",
    relayUrls: undefined,
    onMessage: (...args) => seen.push(args),
  });
  client.subscribe((message) => seen.push(["subscriber", message.t]));
  client.send({ t: "host", links: [LINK], turn: true });
  fake.readyState = 1;
  client.send({ t: "join", link: LINK, attempt: LINK });
  receive({ t: "relay", link: LINK, data: "abc" });
  fake.dispatchEvent(Object.assign(new Event("message"), { data: "not json" }));
  assert.deepEqual(seen, [
    ["sent", { t: "join", link: LINK, attempt: LINK }],
    ["received", { t: "relay", link: LINK, data: "abc" }],
    ["subscriber", "relay"],
  ]);
});

test("a joined keeps only the relays and STUN servers the pages name", () => {
  const stun = "stun:relay.test:3478";
  const otherStun = "stun:evil.test:3478";
  const turn = "turn:relay.test:3478?transport=udp";
  const turns = "turns:relay.test:443?transport=tcp";
  const credentials = { username: "u", credential: "c" };
  const joinedWith = (urls: string[], relayUrls: string[] | undefined) => {
    const seen: unknown[] = [];
    const client = connectSignaling({ url: "wss://x/signal", relayUrls });
    client.subscribe((message) => {
      seen.push(message.t === "joined" && [message.turn, message.iceServers]);
    });
    const iceServers = [{ urls, ...credentials }];
    receive({ t: "joined", link: LINK, attempt: LINK, iceServers, turn: true });
    return seen[0];
  };
  const all = [stun, turn, turns];
  assert.deepEqual(joinedWith(all, all), [true, [{ urls: all, ...credentials }]]);
  assert.deepEqual(joinedWith([otherStun, ...all], all), [true, [{ urls: all, ...credentials }]]);
  assert.deepEqual(joinedWith([otherStun], all), [false, []], "no server is left");
  assert.deepEqual(joinedWith(all, [stun, turns]), [
    true,
    [{ urls: [stun, turns], ...credentials }],
  ]);
  for (const other of [
    "turn:evil.test:3478?transport=udp",
    "turn:relay.test:3479?transport=udp",
    "turn:relay.test:3478?transport=udp@evil.test",
  ]) {
    assert.deepEqual(joinedWith([stun, other], [stun, turn]), [
      false,
      [{ urls: [stun], ...credentials }],
    ]);
    assert.deepEqual(joinedWith([other], [turn]), [false, []], "no server is left");
  }
  assert.deepEqual(
    joinedWith([stun], [stun, turn]),
    [false, [{ urls: [stun], ...credentials }]],
    "`turn` true with no relay's URL",
  );
  assert.deepEqual(
    joinedWith(all, []),
    [false, [{ urls: [stun], ...credentials }]],
    "a list that names no STUN server, as with the relay turned off, takes any",
  );
  assert.deepEqual(joinedWith([turn], undefined), [true, [{ urls: [turn], ...credentials }]]);
});

test("retryDelay waits a random time up to 1 s × 2^failures, capped at 30 s", () => {
  assert.equal(
    retryDelay(0, () => 0),
    0,
  );
  assert.equal(
    retryDelay(0, () => 1),
    1000,
  );
  assert.equal(
    retryDelay(3, () => 0.5),
    4000,
  );
  assert.equal(
    retryDelay(5, () => 1),
    RETRY_MAX_MS,
  );
  assert.equal(
    retryDelay(50, () => 1),
    RETRY_MAX_MS,
  );
});

test("reconnects after a drop and keeps its listeners", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const events: string[] = [];
  client.onOpen(() => events.push("open"));
  client.onClose(({ code, byClient }) => events.push(`close ${code} ${byClient}`));
  client.subscribe((message) => events.push(message.t));
  open();
  t.mock.timers.tick(STABLE);
  drop();
  t.mock.timers.tick(999);
  assert.equal(created, 1);
  t.mock.timers.tick(1);
  assert.equal(created, 2);
  open();
  receive({ t: "error", code: "already-hosted" });
  assert.deepEqual(events, ["open", "close 1006 false", "open", "error"]);
});

test("a failed connect doubles the next wait, and a stable open resets it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  drop();
  t.mock.timers.tick(1999);
  assert.equal(created, 1);
  t.mock.timers.tick(1);
  assert.equal(created, 2);
  drop();
  t.mock.timers.tick(3999);
  assert.equal(created, 2);
  t.mock.timers.tick(1);
  assert.equal(created, 3);
  open();
  t.mock.timers.tick(STABLE);
  drop();
  t.mock.timers.tick(1000);
  assert.equal(created, 4);
});

test("a close with 4012 or 1012 reconnects at once and resets the wait", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  drop();
  t.mock.timers.tick(2000);
  assert.equal(created, 2);
  open();
  drop(4012);
  t.mock.timers.tick(0);
  assert.equal(created, 3);
  drop();
  t.mock.timers.tick(1999);
  assert.equal(created, 3);
  t.mock.timers.tick(1);
  assert.equal(created, 4);
  open();
  drop(1012);
  t.mock.timers.tick(0);
  assert.equal(created, 5);
});

test("a socket that opens and drops at once still backs off", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  open();
  drop(1008);
  t.mock.timers.tick(1999);
  assert.equal(created, 1);
  t.mock.timers.tick(1);
  assert.equal(created, 2);
  open();
  drop(1008);
  t.mock.timers.tick(3999);
  assert.equal(created, 2);
  t.mock.timers.tick(1);
  assert.equal(created, 3);
});

test("a socket that stayed open for STABLE_MS retries within 1 s", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  drop();
  t.mock.timers.tick(2000);
  open();
  t.mock.timers.tick(STABLE);
  drop();
  t.mock.timers.tick(1000);
  assert.equal(created, 3);
});

test("close() from an onClose listener stops the retry", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  client.onClose(() => client.close());
  open();
  drop();
  t.mock.timers.tick(RETRY_MAX_MS);
  assert.equal(created, 1);
});

test("close() during the wait stops reconnecting", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const closes: boolean[] = [];
  client.onClose(({ byClient }) => closes.push(byClient));
  open();
  drop();
  client.close();
  t.mock.timers.tick(RETRY_MAX_MS);
  assert.equal(created, 1);
  assert.deepEqual(closes, [false]);
});

test("close() on an open socket reports byClient and does not reconnect", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const closes: boolean[] = [];
  client.onClose(({ byClient }) => closes.push(byClient));
  open();
  client.close();
  drop(1000);
  t.mock.timers.tick(RETRY_MAX_MS);
  assert.equal(created, 1);
  assert.deepEqual(closes, [true]);
});

test("a socket the CSP blocks fails once the page has its listeners, then backs off", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  FakeWebSocket.throws = 2;
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const events: string[] = [];
  client.onOpen(() => events.push("open"));
  client.onClose(({ code, byClient }) => events.push(`close ${code} ${byClient}`));
  assert.equal(client.send({ t: "host", links: [LINK], turn: true }), false);
  assert.deepEqual(events, []);
  t.mock.timers.tick(0);
  assert.deepEqual(events, ["close 1006 false"]);
  t.mock.timers.tick(1999);
  assert.equal(FakeWebSocket.throws, 1);
  t.mock.timers.tick(1);
  assert.equal(FakeWebSocket.throws, 0);
  assert.deepEqual(events, ["close 1006 false", "close 1006 false"]);
  t.mock.timers.tick(3999);
  assert.equal(created, 0);
  t.mock.timers.tick(1);
  assert.equal(created, 1);
  open();
  assert.deepEqual(events, ["close 1006 false", "close 1006 false", "open"]);
});

test("a socket that reports error and never close fails once and retries once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const closes: string[] = [];
  client.onClose(({ code, byClient }) => closes.push(`${code} ${byClient}`));
  const first = fake;
  first.readyState = 3;
  first.dispatchEvent(new Event("error"));
  assert.deepEqual(closes, ["1006 false"]);
  t.mock.timers.tick(1999);
  assert.equal(created, 1);
  t.mock.timers.tick(1);
  assert.equal(created, 2);
  first.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }));
  t.mock.timers.tick(RETRY_MAX_MS);
  assert.deepEqual(closes, ["1006 false"]);
  assert.equal(created, 2);
});

test("close() while a blocked socket's failure waits reports nothing and stops", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  FakeWebSocket.throws = 1;
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const closes: boolean[] = [];
  client.onClose(({ byClient }) => closes.push(byClient));
  client.close();
  t.mock.timers.tick(RETRY_MAX_MS);
  assert.deepEqual(closes, []);
  assert.equal(created, 0);
});

test("Firefox's CSP block, a thrown non-Error, fails once and retries", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", () => 1);
  FakeWebSocket.firefoxBlock = true;
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const events: string[] = [];
  client.onClose(({ code, byClient }) => events.push(`close ${code} ${byClient}`));
  t.mock.timers.tick(0);
  assert.deepEqual(events, ["close 1006 false"]);
  t.mock.timers.tick(2000);
  assert.equal(created, 1);
});

// Resolves once every pending promise callback has run.
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function watch(promise: Promise<void>) {
  const state = { done: false };
  void promise.then(() => {
    state.done = true;
  });
  return state;
}

test("close() resolves only once the open socket's close event has run", async () => {
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  open();
  const closed = watch(client.close());
  await settle();
  assert.equal(closed.done, false);
  drop(1000);
  await settle();
  assert.equal(closed.done, true);
});

test("close() during the retry wait resolves at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  open();
  drop();
  const closed = watch(client.close());
  await settle();
  assert.equal(closed.done, true);
});

test("close() on a connecting socket resolves on its error", async () => {
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  const closed = watch(client.close());
  await settle();
  assert.equal(closed.done, false);
  fake.dispatchEvent(new Event("error"));
  await settle();
  assert.equal(closed.done, true);
});

test("close() resolves even when an onClose listener throws", async (t) => {
  // Calls the client's own close handler, so the listener's error lands here and not in the
  // test runner's uncaught-exception handler, as an EventTarget dispatch would send it.
  let onSocketClose: ((event: Event) => void) | undefined;
  const add = FakeWebSocket.prototype.addEventListener;
  t.mock.method(
    FakeWebSocket.prototype,
    "addEventListener",
    function (this: FakeWebSocket, type: string, listener: (event: Event) => void) {
      if (type === "close") {
        onSocketClose = listener;
      }
      return add.call(this, type, listener);
    },
  );
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  client.onClose(() => {
    throw new Error("a listener fails");
  });
  open();
  const closed = watch(client.close());
  fake.readyState = 3;
  assert.throws(
    () => onSocketClose?.(Object.assign(new Event("close"), { code: 1000 })),
    /a listener fails/,
  );
  await settle();
  assert.equal(closed.done, true);
});

test("a second close() returns the same promise", () => {
  const client = connectSignaling({ url: "wss://x/signal", relayUrls: undefined });
  open();
  const first = client.close();
  assert.equal(client.close(), first);
});
