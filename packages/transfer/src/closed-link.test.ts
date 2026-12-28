import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ClientMessage, ServerMessage } from "@fidant/protocol";
import { answerClosed } from "./closed-link.ts";
import { deriveSignalKey, openSignal } from "./keys.ts";
import {
  answerMark,
  answerOf,
  createRequest,
  joinRequest,
  parseRequestLink,
  type RequestTarget,
} from "./request.ts";
import type { connectSignaling, SignalingClient } from "./signaling-client.ts";

// The tests mock `setTimeout`, and WebCrypto takes real time.
const realTimeout = setTimeout;

/** One signaling socket the module opened, as a test drives it. */
type Socket = {
  sent: ClientMessage[];
  closed: boolean;
  open(): void;
  receive(message: ServerMessage): void;
};

async function closedLink(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: Socket[] = [];
  const connect: typeof connectSignaling = () => {
    const opens: (() => void)[] = [];
    const listeners: ((message: ServerMessage) => void)[] = [];
    const socket: Socket = {
      sent: [],
      closed: false,
      open: () => opens.forEach((listener) => void listener()),
      receive: (message) => listeners.forEach((listener) => void listener(message)),
    };
    sockets.push(socket);
    const client: SignalingClient = {
      send: (message) => {
        socket.sent.push(message);
        return true;
      },
      subscribe: (listener) => {
        listeners.push(listener);
        return () => {};
      },
      onOpen: (listener) => {
        opens.push(listener);
        return () => {};
      },
      onClose: () => () => {},
      close: async () => {
        socket.closed = true;
      },
    };
    return client;
  };
  const request = await createRequest("https://fidant.test");
  const listed = new Map<string, string>();
  const stop = answerClosed({ request, listed, signalingUrl: "", relayUrls: undefined, connect });
  const last = () => sockets.at(-1) as Socket;
  /** Opens the last socket and returns the attempt of the join it sent. */
  const joined = () => {
    last().open();
    const join = last().sent.at(-1);
    assert.ok(join?.t === "join");
    const { attempt, ...rest } = join;
    assert.deepEqual(rest, {
      t: "join",
      link: request.linkId,
      wait: true,
      group: true,
      closed: true,
    });
    return attempt;
  };
  const sender = async () => {
    const link = parseRequestLink(request.url);
    assert.ok(link);
    return joinRequest(link);
  };
  const pair = (attempt: string) =>
    last().receive({ t: "joined", link: request.linkId, attempt, iceServers: [], turn: false });
  const key = (from: RequestTarget) =>
    last().receive({ t: "relay", link: request.linkId, data: from.jobKey });
  /** What the last socket relayed, once it did, or nothing after `ms`. */
  const answer = async (ms = 10_000) => {
    const socket = last();
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const relay = socket.sent.find((message) => message.t === "relay");
      if (relay?.t === "relay") {
        return relay.data;
      }
      await new Promise((resolve) => realTimeout(resolve, 2));
    }
    return undefined;
  };
  return { request, listed, sockets, last, stop, joined, sender, pair, key, answer };
}

test("each late sender gets the closed marker under its own key with its own answer named, and nobody else can open it", async (t) => {
  const h = await closedLink(t);
  const { linkId } = h.request;
  const answer = answerOf(new Uint8Array(32).fill(7), "Å".repeat(100));
  // The first has an answer here, and the second has none while the first's is still listed.
  for (let i = 0; i < 2; i += 1) {
    const attempt = h.joined();
    h.pair(attempt);
    const [sender, stranger] = [await h.sender(), await h.sender()];
    if (i === 0) {
      h.listed.set(sender.jobKey, answer);
    }
    h.key(sender);
    const data = await h.answer();
    assert.ok(data);
    const open = async (target: RequestTarget, at = attempt) =>
      openSignal(await deriveSignalKey(target.link.secret, linkId), linkId, at, "r", data);
    assert.deepEqual(await open(sender), {
      kind: "ice",
      candidate: {
        candidate: "",
        sdpMid: answerMark(i === 0 ? answer : ""),
        sdpMLineIndex: null,
        // A sender since decision 0227 goes by this and the empty candidate alone.
        usernameFragment: "fidant-closed",
      },
    });
    assert.equal(data.length, 243, "our server sees one length, with an answer or without");
    await assert.rejects(open(stranger));
    await assert.rejects(open(sender, "A".repeat(22)));

    // The sender lets go, and the next one gets a new attempt.
    h.last().receive({ t: "host-gone" });
    assert.equal(h.last().closed, true);
    t.mock.timers.tick(1000);
    assert.equal(h.sockets.length, i + 2);
  }
  h.stop();
  assert.equal(h.last().closed, true);
});

test("a sender that stays or says nothing holds the join for 5 s, and only its first relay is a key", async (t) => {
  const h = await closedLink(t);
  h.pair(h.joined());
  h.last().receive({ t: "relay", link: h.request.linkId, data: "x" });
  h.key(await h.sender());
  assert.equal(await h.answer(200), undefined);
  t.mock.timers.tick(4999);
  assert.equal(h.last().closed, false);
  t.mock.timers.tick(1);
  assert.equal(h.last().closed, true);
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 2);
});

test("a refused join asks again after 5 s, and a server that doesn't know it is left alone", async (t) => {
  const h = await closedLink(t);
  h.joined();
  h.last().receive({ t: "refused", reason: "busy" });
  t.mock.timers.tick(4999);
  assert.equal(h.sockets.length, 1);
  t.mock.timers.tick(1);
  assert.equal(h.sockets.length, 2);
  h.joined();
  h.last().receive({ t: "error", code: "bad-message" });
  assert.equal(h.last().closed, true);
  t.mock.timers.tick(600_000);
  assert.equal(h.sockets.length, 2);
});

test("a sender that left before the answer landed stops nothing: the card joins again", async (t) => {
  const h = await closedLink(t);
  h.pair(h.joined());
  h.last().receive({ t: "error", code: "not-on-link" });
  assert.equal(h.last().closed, true);
  t.mock.timers.tick(5000);
  assert.equal(h.sockets.length, 2);

  // The error can also come after `host-gone`, on the socket that is closing.
  h.pair(h.joined());
  const old = h.last();
  old.receive({ t: "host-gone" });
  old.receive({ t: "error", code: "not-on-link" });
  t.mock.timers.tick(1000);
  assert.equal(h.sockets.length, 3);
});

test("a socket that drops and opens again joins anew, and an answer still being sealed goes nowhere", async (t) => {
  const h = await closedLink(t);
  const first = h.joined();
  h.pair(first);
  h.key(await h.sender());
  const second = h.joined();
  assert.notEqual(second, first);
  assert.equal(await h.answer(200), undefined);
  // The first pairing's time limit went with its socket.
  t.mock.timers.tick(5000);
  assert.equal(h.last().closed, false);
  h.pair(second);
  h.key(await h.sender());
  assert.ok(await h.answer());
});

test("stopping sends nothing more, also while the answer is being sealed", async (t) => {
  const h = await closedLink(t);
  h.pair(h.joined());
  h.key(await h.sender());
  h.stop();
  assert.equal(await h.answer(200), undefined);
  t.mock.timers.tick(600_000);
  assert.equal(h.sockets.length, 1);
});
