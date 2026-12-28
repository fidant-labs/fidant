import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { on, once } from "node:events";
import { createServer, request, type Server } from "node:http";
import { type AddressInfo, BlockList, type Socket, connect as tcpConnect } from "node:net";
import { networkInterfaces } from "node:os";
import { after, before, type TestContext, test } from "node:test";
import {
  CODE_RESULTS,
  CONNECTION_PATHS,
  ERROR_CODES,
  type LogFields,
  MAX_RELAY_DATA,
  parseEmailedFragment,
  parseServerMessage,
  REFUSED_REASONS,
  type ServerMessage,
  UPGRADE_REJECT_REASONS,
} from "@fidant/protocol";
import { type ClientOptions, WebSocket as WsClient } from "ws";
import type { Mail, Mailer } from "./mail.ts";
import { attachSignaling, clientAddress, HEARTBEAT_MS, LIMITS, TAKEOVER_MS } from "./signaling.ts";

const logLines: { event: string; fields: LogFields | undefined }[] = [];
const RELAY = { urls: ["turn:relay.example:3478"], username: "1700000000", credential: "hmac" };
const server = createServer((_req, res) => res.writeHead(404).end());
const signaling = attachSignaling(server, {
  log: (event, fields) => logLines.push({ event, fields }),
  iceServers: (turn) => (turn ? [RELAY] : []),
  // Every test's sockets stay open until after(), and all come from one address.
  limits: { socketsPerAddress: 1000 },
  // Past the warm-up window at once, so a link nobody hosts is `unknown`.
  startingMs: 0,
});
let port = 0;
const clients: Client[] = [];

before(async () => {
  await new Promise<void>((done) => server.listen(0, done));
  port = (server.address() as AddressInfo).port;
});
after(() => {
  for (const client of clients) {
    client.socket.close();
  }
  signaling.close();
  server.close();
});

let counter = 0;
/** A fresh, valid link ID (22 base64url characters). */
function linkId(): string {
  counter += 1;
  return `link${String(counter).padStart(18, "0")}`;
}

/** How long next() waits, so a missing message fails the test instead of hanging it. */
const NEXT_TIMEOUT_MS = 2000;

type Client = {
  socket: WebSocket;
  send(message: unknown): void;
  next(): Promise<ServerMessage>;
  closed: Promise<number>;
};

/** Opens a WebSocket to /signal, checks its hello and queues the messages after it. */
async function connect(url = `ws://localhost:${port}/signal`, mail = false): Promise<Client> {
  const socket = new WebSocket(url);
  const queue: ServerMessage[] = [];
  const waiting: ((message: ServerMessage) => void)[] = [];
  socket.addEventListener("message", (event) => {
    const message = parseServerMessage(String(event.data));
    assert.ok(message, `server sent an invalid message: ${event.data}`);
    const waiter = waiting.shift();
    if (waiter) {
      waiter(message);
    } else {
      queue.push(message);
    }
  });
  const closed = new Promise<number>((done) =>
    socket.addEventListener("close", (event) => done(event.code)),
  );
  await new Promise<void>((done, fail) => {
    socket.addEventListener("open", () => done());
    socket.addEventListener("error", () => fail(new Error("connect failed")));
  });
  const client: Client = {
    socket,
    send: (message) => socket.send(typeof message === "string" ? message : JSON.stringify(message)),
    next: () => {
      const message = queue.shift();
      if (message) {
        return Promise.resolve(message);
      }
      return new Promise((done, fail) => {
        const timer = setTimeout(() => {
          waiting.splice(waiting.indexOf(waiter), 1);
          fail(new Error(`no message within ${NEXT_TIMEOUT_MS} ms`));
        }, NEXT_TIMEOUT_MS);
        const waiter = (m: ServerMessage) => {
          clearTimeout(timer);
          done(m);
        };
        waiting.push(waiter);
      });
    },
    closed,
  };
  clients.push(client);
  assert.deepEqual(await client.next(), { t: "hello", mail });
  return client;
}

/** Connects a host for the given links and waits until the server has registered them. */
async function hostFor(...links: string[]): Promise<Client> {
  const host = await connect();
  host.send({ t: "host", links, turn: true });
  // Messages on one socket are handled in order, so a round trip proves the host is registered.
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  return host;
}

/**
 * Joins a fresh guest to a link with a fresh attempt ID and waits until both ends hear of it,
 * with `turn` as the host's relay choice.
 */
async function joinAs(
  link: string,
  host: Client,
  turn = true,
): Promise<Client & { attempt: string }> {
  const guest = await connect();
  const attempt = randomBytes(16).toString("base64url");
  guest.send({ t: "join", link, attempt });
  const joined = { t: "joined", link, attempt, iceServers: turn ? [RELAY] : [], turn };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  return Object.assign(guest, { attempt });
}

// One client asking for codes on its own links must not be able to lock an address out.
test("keeps a client's code cap below an address's", () => {
  assert.ok(LIMITS.codesPerClient < LIMITS.codesPerRecipient);
});

test("says hello first with whether the server can email links", async (t) => {
  await connect((await mailServer(t)).url, true);
  await connect();
});

test("relays messages between host and guest in both directions", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.send({ t: "relay", link, data: "b2ZmZXI" });
  assert.deepEqual(await guest.next(), { t: "relay", link, data: "b2ZmZXI" });
  guest.send({ t: "relay", link, data: "YW5zd2Vy" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "YW5zd2Vy" });
});

test("refuses a join for a link nobody hosts", async () => {
  const guest = await connect();
  guest.send({ t: "join", link: linkId(), attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "unknown" });
});

test("refuses a link nobody hosts as starting while the server warms up, then as unknown", async (t) => {
  // The tick below ends the warm-up, however long a busy machine takes to get there.
  t.mock.timers.enable({ apis: ["Date"] });
  const warming = createServer();
  const warmingSignaling = attachSignaling(warming, { log: () => {}, startingMs: 300 });
  t.after(() => {
    warmingSignaling.close();
    warming.close();
  });
  await new Promise<void>((done) => warming.listen(0, done));
  const url = `ws://localhost:${(warming.address() as AddressInfo).port}/signal`;

  const link = linkId();
  const guest = await connect(url);
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "starting" });

  // A hosted link still pairs, and a link with a guest is still busy.
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await host.next(), { t: "joined", link, attempt, iceServers: [], turn: false });
  const second = await connect(url);
  second.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });

  t.mock.timers.tick(300);
  second.send({ t: "join", link: linkId(), attempt: linkId() });
  assert.deepEqual(await second.next(), { t: "refused", reason: "unknown" });
});

test("refuses a second concurrent guest as busy and frees the link when the first leaves", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const first = await joinAs(link, host);
  const second = await connect();
  second.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });

  first.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  // A refused guest may try again once the link is free.
  const attempt = linkId();
  second.send({ t: "join", link, attempt });
  const joined = { t: "joined", link, attempt, iceServers: [RELAY], turn: true };
  assert.deepEqual(await second.next(), joined);
  assert.deepEqual(await host.next(), joined);
});

test("forwards the sender's refusal to the guest and unbinds it", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.send({ t: "refuse", link, attempt: guest.attempt, reason: "used" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "used" });
  guest.send({ t: "relay", link, data: "bGF0ZQ" });
  assert.deepEqual(await guest.next(), { t: "error", code: "not-on-link" });
  // The link is free again for the next opener.
  await joinAs(link, host);
});

test("treats a join repeated after the sender's refusal as a first join (0031)", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.send({ t: "refuse", link, attempt: guest.attempt, reason: "drop" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "drop" });
  guest.send({ t: "join", link, attempt: guest.attempt });
  const joined = { t: "joined", link, attempt: guest.attempt, iceServers: [RELAY], turn: true };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  guest.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "eA" });
});

test("tells a sender that stops hosting a link that its guest is gone, before a new pairing", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.send({ t: "host", links: [], turn: true });
  host.send({ t: "host", links: [link], turn: true });
  assert.deepEqual(await guest.next(), { t: "host-gone" });
  assert.deepEqual(await host.next(), { t: "left", link });
  const next = await joinAs(link, host);
  next.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "eA" });
});

test("treats a join repeated from a new socket after the guest's own closed as a first join (0031)", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const first = await joinAs(link, host);
  first.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  const second = await connect();
  second.send({ t: "join", link, attempt: first.attempt });
  const joined = { t: "joined", link, attempt: first.attempt, iceServers: [RELAY], turn: true };
  assert.deepEqual(await second.next(), joined);
  assert.deepEqual(await host.next(), joined);
});

test("does not charge a refused second socket's join to the bound guest's pairings (0031)", async (t) => {
  const limited = createServer();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const signaling = attachSignaling(limited, {
    log: () => {},
    heartbeatMs: 1000,
    limits: { pairingsPerLink: 2 },
  });
  t.after(() => {
    signaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, done));
  const url = `ws://localhost:${(limited.address() as AddressInfo).port}/signal`;
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await connect(url);
  const attempt = linkId();
  const join = { t: "join", link, attempt };
  guest.send(join);
  assert.equal((await guest.next()).t, "joined");
  assert.equal((await host.next()).t, "joined");
  // Three refused joins from another socket would use up the cap if they counted.
  const other = await connect(url);
  for (let i = 0; i < 3; i += 1) {
    other.send({ t: "join", link, attempt: linkId() });
    assert.deepEqual(await other.next(), { t: "refused", reason: "busy" });
  }
  guest.send(join);
  assert.equal((await guest.next()).t, "joined");
  assert.equal((await host.next()).t, "joined");
  // The budget of 2 is now spent by the guest's own pairings alone.
  guest.send(join);
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
});

test("ignores a refusal of an earlier attempt once another guest is bound", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const first = await joinAs(link, host);
  first.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  const second = await joinAs(link, host);
  const before = logLines.length;
  host.send({ t: "refuse", link, attempt: first.attempt, reason: "used" });
  // Had the refusal reached the second guest, it would arrive before this relay.
  host.send({ t: "relay", link, data: "c3RpbGw" });
  assert.deepEqual(await second.next(), { t: "relay", link, data: "c3RpbGw" });
  second.send({ t: "relay", link, data: "Ym91bmQ" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "Ym91bmQ" });
  assert.ok(!logLines.slice(before).some((line) => line.event === "refused"));
});

test("ignores a refusal when no guest is bound", async () => {
  const link = linkId();
  const host = await hostFor(link);
  host.send({ t: "refuse", link, attempt: linkId(), reason: "busy" });
  // The refusal gets no reply, so the next message's answer is the first one.
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  // The link is still open to the next opener.
  await joinAs(link, host);
});

test("tells the guest when the host goes away and frees its links", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.socket.close();
  assert.deepEqual(await guest.next(), { t: "host-gone" });

  const late = await connect();
  late.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await late.next(), { t: "refused", reason: "unknown" });
  // Another sender may now host the same link.
  await hostFor(link);
});

test("keeps the guest bound when the host re-sends an unchanged list", async () => {
  const link = linkId();
  const other = linkId();
  const host = await hostFor(link, other);
  const guest = await joinAs(link, host);
  host.send({ t: "host", links: [link, other], turn: true });
  host.send({ t: "host", links: [other, link], turn: true });
  // Had the guest been told host-gone, that would arrive before this relay.
  host.send({ t: "relay", link, data: "c3RpbGw" });
  assert.deepEqual(await guest.next(), { t: "relay", link, data: "c3RpbGw" });
  guest.send({ t: "relay", link, data: "Ym91bmQ" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "Ym91bmQ" });
});

test("echoes the host's relay choice at each join and keeps the guest bound when it changes", async () => {
  const bound = linkId();
  const fresh = linkId();
  const host = await hostFor(bound, fresh);
  const guest = await joinAs(bound, host);
  host.send({ t: "host", links: [bound, fresh], turn: false });
  // Had the guest been told host-gone, that would arrive before this relay.
  host.send({ t: "relay", link: bound, data: "c3RpbGw" });
  assert.deepEqual(await guest.next(), { t: "relay", link: bound, data: "c3RpbGw" });
  await joinAs(fresh, host, false);
  guest.send({ t: "relay", link: bound, data: "Ym91bmQ" });
  assert.deepEqual(await host.next(), { t: "relay", link: bound, data: "Ym91bmQ" });
});

test("logs host only when the link list changes, so a relay toggle or grant leaves no log line", async () => {
  const link = linkId();
  const before = logLines.length;
  const host = await hostFor(link);
  host.send({ t: "host", links: [link], turn: false });
  host.send({ t: "host", links: [link], turn: false, turnLinks: [link] });
  host.send({ t: "host", links: [link], turn: true });
  host.send({ t: "host", links: [link, linkId()], turn: true });
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  assert.deepEqual(
    logLines
      .slice(before)
      .filter((line) => line.event === "host")
      .map((line) => line.fields),
    [{ links: 1 }, { links: 2 }],
  );
});

test("hands TURN to a link in turnLinks and to no other link, until a host leaves it out", async () => {
  const granted = linkId();
  const other = linkId();
  const host = await connect();
  host.send({ t: "host", links: [granted, other], turn: false, turnLinks: [granted] });
  const guest = await joinAs(granted, host, true);
  await joinAs(other, host, false);
  guest.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link: granted });
  host.send({ t: "host", links: [granted, other], turn: false });
  await joinAs(granted, host, false);
});

test("forwards a refusal with turn, unbinds the guest and logs nothing of it", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  const before = logLines.length;
  host.send({ t: "refuse", link, attempt: guest.attempt, reason: "turn" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "turn" });
  guest.send({ t: "relay", link, data: "bGF0ZQ" });
  assert.deepEqual(await guest.next(), { t: "error", code: "not-on-link" });
  assert.deepEqual(logLines.slice(before), [{ event: "error", fields: { code: "not-on-link" } }]);
  // The link is free again for the recipient's next attempt.
  await joinAs(link, host);
});

test("sends turn-up to both pages only when the sender hasn't allowed the relay and one is up, minting and logging nothing", async (t) => {
  let up = true;
  const minted: boolean[] = [];
  const lines: unknown[] = [];
  const second = createServer();
  const secondSignaling = attachSignaling(second, {
    log: (event, fields) => lines.push({ event, fields }),
    iceServers: (turn) => {
      minted.push(turn);
      return turn ? [RELAY] : [];
    },
    relayUp: () => up,
  });
  t.after(() => {
    secondSignaling.close();
    second.close();
  });
  await new Promise<void>((done) => second.listen(0, done));
  const url = `ws://localhost:${(second.address() as AddressInfo).port}/signal`;
  const [asked, granted, down] = [linkId(), linkId(), linkId()];
  const host = await connect(url);
  host.send({ t: "host", links: [asked, granted, down], turn: false, turnLinks: [granted] });
  /** Joins a guest and checks both pages hear `joined` and then `turn-up`, or no `turn-up`. */
  const pair = async (link: string, turn: boolean, turnUp: boolean) => {
    const guest = await connect(url);
    const attempt = randomBytes(16).toString("base64url");
    guest.send({ t: "join", link, attempt });
    // Had a turn-up been sent, it would arrive before the answer to this relay.
    guest.send({ t: "relay", link: linkId(), data: "sync" });
    const joined = { t: "joined", link, attempt, iceServers: turn ? [RELAY] : [], turn };
    for (const page of [guest, host]) {
      assert.deepEqual(await page.next(), joined);
      if (turnUp) {
        assert.deepEqual(await page.next(), { t: "turn-up", link, attempt });
      }
    }
    assert.deepEqual(await guest.next(), { t: "error", code: "not-on-link" });
    host.send({ t: "relay", link: linkId(), data: "sync" });
    assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
    return attempt;
  };
  const attempts = [await pair(asked, false, true), await pair(granted, true, false)];
  up = false;
  attempts.push(await pair(down, false, false));
  // One call per pairing, with the sender's own choice: finding out that a relay is up mints nothing.
  assert.deepEqual(minted, [false, true, false]);
  const log = JSON.stringify(lines);
  assert.ok(lines.length > 3 && !log.includes("turn"), log);
  for (const attempt of attempts) {
    assert.ok(!log.includes(attempt.slice(0, 6)), log);
  }
});

/** Starts a server on which a relay is up, so a pairing without TURN gets `turn-up` (0036). */
async function relayUpServer(t: TestContext): Promise<{ url: string; lines: string[] }> {
  const lines: string[] = [];
  const relayed = createServer();
  const relayedSignaling = attachSignaling(relayed, {
    log: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    iceServers: (turn) => (turn ? [RELAY] : []),
    relayUp: () => true,
    startingMs: 0,
  });
  t.after(() => {
    relayedSignaling.close();
    relayed.close();
  });
  await new Promise<void>((done) => relayed.listen(0, done));
  return { url: `ws://localhost:${(relayed.address() as AddressInfo).port}/signal`, lines };
}

/**
 * Checks that each page heard `joined` with the sender's relay choice, then `turn-up` or nothing:
 * had a `turn-up` been sent, it would arrive before the answer to the page's next relay.
 */
async function heardJoined(
  pages: Pick<Client, "send" | "next">[],
  link: string,
  attempt: string,
  turn: boolean,
  turnUp: boolean,
): Promise<void> {
  const joined = { t: "joined", link, attempt, iceServers: turn ? [RELAY] : [], turn };
  for (const page of pages) {
    assert.deepEqual(await page.next(), joined);
    if (turnUp) {
      assert.deepEqual(await page.next(), { t: "turn-up", link, attempt });
    }
    page.send({ t: "relay", link: linkId(), data: "sync" });
    assert.deepEqual(await page.next(), { t: "error", code: "not-on-link" });
  }
}

test("sends no turn-up at a bound guest's repeated join, with a relay up and none allowed (0031, 0036)", async (t) => {
  const { url } = await relayUpServer(t);
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await connect(url);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, false, true);
  // The repeat comes after the channel opened, when there is nothing to ask.
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, false, false);
});

test("hands TURN at a repeated join to an attempt armed on a link in turnLinks (0033, 0036)", async (t) => {
  const { url } = await relayUpServer(t);
  const [link, other] = [linkId(), linkId()];
  const host = await connect(url);
  host.send({ t: "host", links: [link, other], turn: false, turnLinks: [link] });
  const guest = await connect(url);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, true, false);
  host.send({ t: "path", link, path: "relay" });
  assert.equal((await host.next()).t, "resume");
  assert.equal((await guest.next()).t, "resume");
  // The armed attempt keeps the grant its sender made for this link, not the send's `turn`.
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, true, false);
});

test("pairs with the relay after the whole ask: turn-up, a grant, refused with turn and a new join (0036)", async (t) => {
  const { url, lines } = await relayUpServer(t);
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await connect(url);
  const first = linkId();
  guest.send({ t: "join", link, attempt: first });
  await heardJoined([guest, host], link, first, false, true);
  // The sender allows the relay for this link and tells the recipient to join again.
  host.send({ t: "host", links: [link], turn: false, turnLinks: [link] });
  host.send({ t: "refuse", link, attempt: first, reason: "turn" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "turn" });
  const second = linkId();
  guest.send({ t: "join", link, attempt: second });
  await heardJoined([guest, host], link, second, true, false);
  // Neither the grant nor the refusal leaves a trace in the log.
  assert.ok(!lines.join("\n").includes("turn"), lines.join("\n"));
});

test("leaves TURN out of joined when the host refuses it", async () => {
  const link = linkId();
  const host = await connect();
  host.send({ t: "host", links: [link], turn: false });
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  await joinAs(link, host, false);
});

test("tells the guest when the host drops its link from the list", async () => {
  const kept = linkId();
  const dropped = linkId();
  const host = await hostFor(kept, dropped);
  const guest = await joinAs(dropped, host);
  host.send({ t: "host", links: [kept], turn: true });
  assert.deepEqual(await guest.next(), { t: "host-gone" });
});

test("rejects hosting a link another socket already hosts but hosts the rest", async () => {
  const link = linkId();
  const fresh = linkId();
  const owner = await hostFor(link);
  const rival = await connect();
  rival.send({ t: "host", links: [fresh, link], turn: true });
  assert.deepEqual(await rival.next(), { t: "error", code: "already-hosted" });
  await joinAs(link, owner);
  await joinAs(fresh, rival);
});

test("keeps a reconnecting sender's other links hosted when another socket took one (FID-233)", async () => {
  const [taken, kept, third] = [linkId(), linkId(), linkId()];
  const sender = await hostFor(taken, kept, third);
  sender.socket.close();
  await sender.closed;
  // Someone who knows one link ID hosts it as soon as the server has noticed the close.
  const other = await connect();
  for (;;) {
    other.send({ t: "host", links: [taken], turn: false });
    other.send({ t: "relay", link: linkId(), data: "sync" });
    const answer = await other.next();
    if (answer.t === "error" && answer.code === "not-on-link") {
      break;
    }
    assert.deepEqual(answer, { t: "error", code: "already-hosted" });
    assert.deepEqual(await other.next(), { t: "error", code: "not-on-link" });
    await new Promise((done) => setTimeout(done, 5));
  }
  // The send page sends its whole list again after a reconnect.
  const back = await connect();
  back.send({ t: "host", links: [taken, kept, third], turn: true });
  assert.deepEqual(await back.next(), { t: "error", code: "already-hosted" });
  await joinAs(kept, back);
  await joinAs(third, back);
  await joinAs(taken, other, false);
  // Once the other socket is gone, the same list hosts the taken link too.
  other.socket.close();
  await other.closed;
  for (;;) {
    back.send({ t: "host", links: [taken, kept, third], turn: true });
    back.send({ t: "relay", link: linkId(), data: "sync" });
    const answer = await back.next();
    if (answer.t === "error" && answer.code === "not-on-link") {
      break;
    }
    assert.deepEqual(answer, { t: "error", code: "already-hosted" });
    assert.deepEqual(await back.next(), { t: "error", code: "not-on-link" });
    await new Promise((done) => setTimeout(done, 5));
  }
  await joinAs(taken, back);
});

test("rejects messages from a socket that is not on the link or has the wrong role", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const stranger = await connect();
  stranger.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await stranger.next(), { t: "error", code: "not-on-link" });
  stranger.send({ t: "refuse", link, attempt: linkId(), reason: "used" });
  assert.deepEqual(await stranger.next(), { t: "error", code: "not-on-link" });
  stranger.send({ t: "path", link, path: "relay" });
  assert.deepEqual(await stranger.next(), { t: "error", code: "not-on-link" });
  host.send({ t: "join", link: linkId(), attempt: linkId() });
  assert.deepEqual(await host.next(), { t: "error", code: "wrong-role" });
  const guest = await joinAs(link, host);
  guest.send({ t: "host", links: [linkId()], turn: true });
  assert.deepEqual(await guest.next(), { t: "error", code: "wrong-role" });
  guest.send({ t: "join", link: linkId(), attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "error", code: "already-joined" });
  guest.send({ t: "path", link, path: "direct" });
  assert.deepEqual(await guest.next(), { t: "error", code: "not-on-link" });
});

test("logs the path a host reports with nothing else", async () => {
  const link = linkId();
  const host = await hostFor(link);
  const before = logLines.length;
  host.send({ t: "path", link, path: "relay" });
  // A message that answers proves the path report was handled first.
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  assert.deepEqual(logLines.slice(before, before + 1), [
    { event: "path", fields: { path: "relay" } },
  ]);
});

test("closes the socket with 1008 on an invalid message", async () => {
  for (const raw of ["not json", JSON.stringify({ t: "join", link: "short" })]) {
    const client = await connect();
    client.send(raw);
    assert.deepEqual(await client.next(), { t: "error", code: "bad-message" });
    assert.equal(await client.closed, 1008);
  }
  const binary = await connect();
  binary.socket.send(new Uint8Array([1, 2, 3]));
  assert.deepEqual(await binary.next(), { t: "error", code: "bad-message" });
  assert.equal(await binary.closed, 1008);
});

function upgradeStatus(
  path: string,
  headers: Record<string, string | string[]> = {},
  to: { host: string; port: number } = { host: "localhost", port },
): Promise<number> {
  return new Promise((done, fail) => {
    const req = request({
      ...to,
      path,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": randomBytes(16).toString("base64"),
        "sec-websocket-version": "13",
        ...headers,
      },
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      done(res.statusCode ?? 0);
    });
    req.on("response", (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on("error", fail);
    req.end();
  });
}

test("accepts upgrades only on /signal from the same origin", async () => {
  assert.equal(await upgradeStatus("/signal"), 101);
  assert.equal(await upgradeStatus("/signal", { origin: `http://localhost:${port}` }), 101);
  assert.equal(await upgradeStatus("/other"), 404);
  assert.equal(await upgradeStatus("/signal", { origin: "https://evil.example" }), 403);
  assert.equal(await upgradeStatus("/signal", { origin: "null" }), 403);
});

test("logs only allowlisted fields and never relay payloads", async () => {
  const marker = "MARKERc2VjcmV0LXBheWxvYWQ";
  const link = linkId();
  const host = await hostFor(link);
  const guest = await joinAs(link, host);
  host.send({ t: "relay", link, data: marker });
  assert.deepEqual(await guest.next(), { t: "relay", link, data: marker });
  guest.send({ t: "relay", link, data: marker });
  assert.deepEqual(await host.next(), { t: "relay", link, data: marker });
  host.send({ t: "path", link, path: "stun" });
  // The path report arms the attempt (0033), whose tokens must stay out of the log too.
  const tokens = [await host.next(), await guest.next()].map((answer) =>
    answer.t === "resume" ? answer.token : undefined,
  );
  host.send({ t: "refuse", link, attempt: guest.attempt, reason: "busy" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  const bad = await connect();
  bad.send(`{"t":"relay","data":"${marker}"}`);
  await bad.closed;

  const allowed = new Set(["link", "links", "bytes", "reason", "code", "port", "path"]);
  const logReasons: readonly unknown[] = [
    // The server never logs a refusal with `turn` (decision 0036).
    ...REFUSED_REASONS.filter((reason) => reason !== "turn"),
    ...UPGRADE_REJECT_REASONS,
    ...CODE_RESULTS,
    "unverified",
  ];
  const errorCodes: readonly unknown[] = ERROR_CODES;
  const connectionPaths: readonly unknown[] = CONNECTION_PATHS;
  assert.ok(logLines.some((line) => line.event === "relay"));
  assert.ok(logLines.some((line) => line.event === "path"));
  for (const line of logLines) {
    const text = JSON.stringify(line);
    assert.ok(!text.includes(marker), `payload leaked into the log: ${text}`);
    assert.ok(!text.includes(link), `full link ID leaked into the log: ${text}`);
    assert.ok(!text.includes(guest.attempt.slice(0, 6)), `attempt ID leaked into the log: ${text}`);
    for (const token of tokens) {
      assert.ok(token && !text.includes(token.slice(0, 6)), `resume token leaked: ${text}`);
    }
    for (const [key, value] of Object.entries(line.fields ?? {})) {
      assert.ok(allowed.has(key), `field ${key} is not allowlisted`);
      if (key === "link") {
        assert.match(String(value), /^[A-Za-z0-9_-]{6}$/);
      }
      if (key === "reason") {
        assert.ok(logReasons.includes(value), `unknown reason ${value}`);
      }
      if (key === "code") {
        assert.ok(errorCodes.includes(value), `unknown code ${value}`);
      }
      if (key === "path") {
        assert.ok(connectionPaths.includes(value), `unknown path ${value}`);
      }
    }
  }
});

test("heartbeat lets the trace log promise a dropped connection is noticed within a minute", () => {
  assert.ok(
    2 * HEARTBEAT_MS <= 60_000,
    "the trace log's `dropped` text (traces.stated in apps/web/src/i18n) promises a dropped connection is let go within a minute",
  );
});

test("terminates a guest that never answers pings and tells the host it left", async (t) => {
  const quickServer = createServer();
  // The test, not the clock, decides when a heartbeat runs, so a busy machine can't make the host
  // miss a pong too.
  t.mock.timers.enable({ apis: ["setInterval"] });
  const heartbeatMs = 1000;
  const quickSignaling = attachSignaling(quickServer, { log: () => {}, heartbeatMs });
  t.after(() => {
    quickSignaling.close();
    quickServer.close();
  });
  await new Promise<void>((done) => quickServer.listen(0, done));
  const url = `ws://localhost:${(quickServer.address() as AddressInfo).port}/signal`;

  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: true });
  /** A round trip: whatever the host sent before it, a pong included, has reached the server. */
  const sync = async () => {
    host.send({ t: "relay", link: linkId(), data: "sync" });
    assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
  };
  await sync();

  const guest = new WsClient(url, { autoPong: false });
  const attempt = linkId();
  guest.on("open", () => guest.send(JSON.stringify({ t: "join", link, attempt })));
  assert.deepEqual(await host.next(), { t: "joined", link, attempt, iceServers: [], turn: true });

  // The first heartbeat pings both. The host's first reply after it comes after the ping, so its
  // pong is written by then, and the second round trip makes sure the server has read it.
  t.mock.timers.tick(heartbeatMs);
  await sync();
  await sync();
  // The second heartbeat ends the guest, which never answered, and keeps the host.
  t.mock.timers.tick(heartbeatMs);
  assert.deepEqual(await host.next(), { t: "left", link });
  await sync();
});

test("close() closes every socket with 4012, so clients know the server is restarting", async (t) => {
  const closing = createServer();
  const closingSignaling = attachSignaling(closing, { log: () => {} });
  t.after(() => closing.close());
  await new Promise<void>((done) => closing.listen(0, done));
  const url = `ws://localhost:${(closing.address() as AddressInfo).port}/signal`;
  const host = await connect(url);
  const guest = await connect(url);
  closingSignaling.close();
  assert.deepEqual(await Promise.all([host.closed, guest.closed]), [4012, 4012]);
});

test("keys clients by address, trusting X-Forwarded-For only from loopback without proxies", () => {
  assert.equal(clientAddress("203.0.113.7", undefined), "203.0.113.7");
  assert.equal(clientAddress("::ffff:203.0.113.7", undefined), "203.0.113.7");
  assert.equal(clientAddress("203.0.113.7", "198.51.100.1"), "203.0.113.7");
  assert.equal(clientAddress("127.0.0.1", undefined), "127.0.0.1");
  assert.equal(clientAddress("127.0.0.1", "198.51.100.1"), "198.51.100.1");
  assert.equal(clientAddress("::1", "198.51.100.1"), "198.51.100.1");
  assert.equal(clientAddress("::ffff:127.0.0.1", "198.51.100.1"), "198.51.100.1");
  assert.equal(clientAddress("127.0.0.1", "10.0.0.1, 198.51.100.1"), "198.51.100.1");
  assert.equal(clientAddress("127.0.0.1", ["10.0.0.1", "198.51.100.1"]), "198.51.100.1");
  assert.equal(clientAddress("127.0.0.1", "::ffff:198.51.100.1"), "198.51.100.1");
  assert.equal(clientAddress("127.0.0.1", "not-an-ip"), "127.0.0.1");
  assert.equal(clientAddress("2001:db8:1:2:3:4:5:6", undefined), "2001:db8:1:2::/64");
  assert.equal(clientAddress("2001:DB8:1:2::9", undefined), "2001:db8:1:2::/64");
  assert.equal(clientAddress("2001:db8::1", undefined), "2001:db8:0:0::/64");
  assert.equal(clientAddress("fe80::1%en0", undefined), "fe80:0:0:0::/64");
  assert.equal(clientAddress("::1", undefined), "0:0:0:0::/64");
  assert.equal(clientAddress("127.0.0.1", "2001:db8:1:2::9"), "2001:db8:1:2::/64");
});

test("trusts X-Forwarded-For from a configured range and from no other peer", () => {
  const proxies = new BlockList();
  proxies.addSubnet("10.0.1.0", 24, "ipv4");
  proxies.addSubnet("2001:db8:aa::", 48, "ipv6");
  assert.equal(clientAddress("10.0.1.5", "198.51.100.1", proxies), "198.51.100.1");
  assert.equal(clientAddress("::ffff:10.0.1.5", "198.51.100.1", proxies), "198.51.100.1");
  assert.equal(clientAddress("10.0.1.5", "203.0.113.9, 198.51.100.1", proxies), "198.51.100.1");
  assert.equal(clientAddress("2001:db8:aa::7", "198.51.100.1", proxies), "198.51.100.1");
  assert.equal(clientAddress("10.0.1.5", "2001:db8:1:2::9", proxies), "2001:db8:1:2::/64");
  assert.equal(clientAddress("10.0.2.5", "198.51.100.1", proxies), "10.0.2.5");
  assert.equal(clientAddress("203.0.113.7", "198.51.100.1", proxies), "203.0.113.7");
  assert.equal(clientAddress("10.0.1.5", "not-an-ip", proxies), "10.0.1.5");
  assert.equal(clientAddress("10.0.1.5", undefined, proxies), "10.0.1.5");
  assert.equal(clientAddress("127.0.0.1", "198.51.100.1", proxies), "198.51.100.1");
  assert.equal(clientAddress(undefined, "198.51.100.1", proxies), "");
});

/**
 * Starts a second signaling server with lowered limits, on 127.0.0.1 unless `extra.host` names
 * another address, so every client in the test counts against the same address.
 */
async function limitedServer(
  t: { after(fn: () => void): void },
  limits: Partial<typeof LIMITS>,
  extra: { host?: string; proxies?: BlockList; siteOrigin?: string } = {},
): Promise<{ host: string; port: number; server: Server }> {
  const host = extra.host ?? "127.0.0.1";
  const limited = createServer();
  const limitedSignaling = attachSignaling(limited, {
    log: (event, fields) => logLines.push({ event, fields }),
    limits,
    proxies: extra.proxies,
    siteOrigin: extra.siteOrigin,
  });
  t.after(() => {
    limitedSignaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, host, done));
  return { host, port: (limited.address() as AddressInfo).port, server: limited };
}

test("also accepts upgrades from the configured site origin", async (t) => {
  const site = await limitedServer(t, {}, { siteOrigin: "https://fidant.se" });
  const ok = (origin?: string) => upgradeStatus("/signal", origin ? { origin } : {}, site);
  assert.equal(await ok(), 101);
  assert.equal(await ok("https://fidant.se"), 101);
  assert.equal(await ok(`http://127.0.0.1:${site.port}`), 101);
  for (const origin of [
    "http://fidant.se",
    "https://fidant.se.evil.example",
    "https://fidant.se:8443",
    "https://www.fidant.se",
    "https://evil.example",
    "null",
  ]) {
    assert.equal(await ok(origin), 403, origin);
  }
  assert.equal(await upgradeStatus("/signal", { origin: "https://fidant.se" }), 403);
});

test("counts a socket behind a configured proxy against the forwarded address", async (t) => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === "IPv4" && !a.internal)?.address;
  if (!lan) {
    t.skip("no LAN address");
    return;
  }
  const proxies = new BlockList();
  proxies.addAddress(lan, "ipv4");
  const trusting = await limitedServer(t, { socketsPerAddress: 1 }, { host: lan, proxies });
  const plain = await limitedServer(t, { socketsPerAddress: 1 }, { host: lan });
  const forwarded = { "x-forwarded-for": "198.51.100.1" };
  const twoLines = { "x-forwarded-for": ["203.0.113.9", "198.51.100.2"] };
  await connect(`ws://${lan}:${trusting.port}/signal`);
  assert.equal(await upgradeStatus("/signal", {}, trusting), 429);
  assert.equal(await upgradeStatus("/signal", forwarded, trusting), 101);
  assert.equal(await upgradeStatus("/signal", twoLines, trusting), 400);
  await connect(`ws://${lan}:${plain.port}/signal`);
  assert.equal(await upgradeStatus("/signal", forwarded, plain), 429);
  assert.equal(await upgradeStatus("/signal", twoLines, plain), 429);
});

test("refuses more than one X-Forwarded-For line from a trusted proxy before counting it", async (t) => {
  assert.equal(
    await upgradeStatus("/signal", { "X-Forwarded-For": ["198.51.100.3", "198.51.100.4"] }),
    400,
  );
  assert.ok(
    logLines.some(
      (line) => line.event === "upgrade-rejected" && line.fields?.reason === "forwarded",
    ),
  );
  const limited = await limitedServer(t, { socketsPerAddress: 1 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  await connect(url);
  const held = new WsClient(url, { headers: { "x-forwarded-for": "198.51.100.1" } });
  t.after(() => held.terminate());
  await new Promise((done) => held.once("open", done));
  assert.equal(await upgradeStatus("/signal", {}, limited), 429);
  const twoLines = (last: string) => ({ "x-forwarded-for": ["203.0.113.9", last] });
  assert.equal(await upgradeStatus("/signal", twoLines("198.51.100.1"), limited), 400);
  assert.equal(await upgradeStatus("/signal", twoLines("198.51.100.2"), limited), 400);
  assert.equal(await upgradeStatus("/signal", { "x-forwarded-for": "198.51.100.2" }, limited), 101);
  const oneLine = (entries: string) => ({ "x-forwarded-for": entries });
  assert.equal(await upgradeStatus("/signal", oneLine("203.0.113.9, 198.51.100.1"), limited), 429);
  assert.equal(await upgradeStatus("/signal", oneLine("198.51.100.1, 198.51.100.3"), limited), 101);
});

/** Retries an upgrade until the server has noticed a close and freed the slot. */
async function upgradeAfterClose(
  to: { host: string; port: number },
  headers: Record<string, string> = {},
) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const status = await upgradeStatus("/signal", headers, to);
    if (status === 101) {
      return status;
    }
    await new Promise((done) => setTimeout(done, 10));
  }
  return 0;
}

test("rejects upgrades with 503 once the server holds its total of sockets", async (t) => {
  const limited = await limitedServer(t, { sockets: 2 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const first = await connect(url);
  await connect(url);
  const other = { "x-forwarded-for": "198.51.100.1" };
  const before = logLines.length;
  assert.equal(await upgradeStatus("/signal", other, limited), 503);
  assert.deepEqual(logLines.slice(before), [
    { event: "upgrade-rejected", fields: { reason: "full" } },
  ]);
  first.socket.close();
  await first.closed;
  assert.equal(await upgradeAfterClose(limited, other), 101);
});

test("rejects upgrades with 429 once one address holds its share of sockets", async (t) => {
  const limited = await limitedServer(t, { socketsPerAddress: 2 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const first = await connect(url);
  await connect(url);
  assert.equal(await upgradeStatus("/signal", {}, limited), 429);
  const proxied = { "x-forwarded-for": "198.51.100.1" };
  assert.equal(await upgradeStatus("/signal", proxied, limited), 101);
  first.socket.close();
  await first.closed;
  assert.equal(await upgradeAfterClose(limited), 101);
});

/** Heartbeat of `rateLimitedServer`; each tick of it ends a message window. */
const RATE_WINDOW_MS = 1000;

/**
 * A signaling server with a low message limit, and the events it logs. Its heartbeat is mocked, so
 * a window ends, and a socket that missed a ping is dropped, only when the test ticks it.
 */
async function rateLimitedServer(t: TestContext) {
  const events: string[] = [];
  const limited = createServer();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const limitedSignaling = attachSignaling(limited, {
    log: (event) => events.push(event),
    heartbeatMs: RATE_WINDOW_MS,
    limits: { messagesPerWindow: 5 },
  });
  t.after(() => {
    limitedSignaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, done));
  return { events, url: `ws://localhost:${(limited.address() as AddressInfo).port}/signal` };
}

test("closes a socket with 1008 once it sends too many messages and logs it once", async (t) => {
  const { events, url } = await rateLimitedServer(t);
  const client = await connect(url);
  for (let i = 0; i < 50; i += 1) {
    client.send({ t: "relay", link: linkId(), data: "flood" });
  }
  assert.equal(await client.closed, 1008);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(events.filter((event) => event === "rate-limited").length, 1);
});

test("keeps a socket under the message limit open across window resets", async (t) => {
  const { events, url } = await rateLimitedServer(t);
  // A ws client, not connect()'s WebSocket, because only ws tells the test when a ping came.
  const socket = new WsClient(url);
  t.after(() => socket.terminate());
  // A close ends the iterator, so a server that drops the socket fails the test instead of hanging it.
  const incoming = on(socket, "message", { close: ["close"] });
  const next = async () => {
    const { done, value } = await incoming.next();
    assert.ok(!done, "socket closed while waiting for a message");
    return JSON.parse(String(value[0]));
  };
  const closed = once(socket, "close");
  await once(socket, "open");
  assert.deepEqual(await next(), { t: "hello", mail: false });
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < 4; i += 1) {
      socket.send(JSON.stringify({ t: "relay", link: linkId(), data: "sync" }));
    }
    for (let i = 0; i < 4; i += 1) {
      assert.deepEqual(await next(), { t: "error", code: "not-on-link" });
    }
    // ws sends its pong before it emits "ping", so the pong goes out ahead of the next round's
    // messages, and the server has it once it has answered them, before the next tick checks it.
    const pinged = once(socket, "ping");
    t.mock.timers.tick(RATE_WINDOW_MS);
    const first = await Promise.race([pinged.then(() => "ping"), closed.then(() => "close")]);
    assert.equal(first, "ping", "socket closed before the ping");
  }
  assert.equal(socket.readyState, WsClient.OPEN);
  assert.ok(!events.includes("rate-limited"));
});

test("refuses a link's joins as busy past its pairings per window, so a guest cannot spend the host's limit", async (t) => {
  const limited = createServer();
  // The heartbeat tick ends the window; mock it so the test, not the clock, decides when.
  t.mock.timers.enable({ apis: ["setInterval"] });
  const heartbeatMs = 1000;
  const signaling = attachSignaling(limited, {
    log: () => {},
    heartbeatMs,
    limits: { pairingsPerLink: 3 },
  });
  t.after(() => {
    signaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, done));
  const url = `ws://localhost:${(limited.address() as AddressInfo).port}/signal`;
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await connect(url);
  // Join, get refused by the host, join again: one socket, as a guest without the secret would.
  const pair = async () => {
    const attempt = linkId();
    guest.send({ t: "join", link, attempt });
    const reply = await guest.next();
    if (reply.t !== "joined") {
      return reply;
    }
    assert.equal((await host.next()).t, "joined");
    host.send({ t: "refuse", link, attempt, reason: "drop" });
    assert.deepEqual(await guest.next(), { t: "refused", reason: "drop" });
    return reply;
  };
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await pair()).t, "joined");
  }
  assert.deepEqual(await pair(), { t: "refused", reason: "busy" });
  t.mock.timers.tick(heartbeatMs);
  assert.equal((await pair()).t, "joined");
});

test("answers a bound guest's repeated join with fresh ICE servers, charged as a pairing (0031)", async (t) => {
  const limited = createServer();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const heartbeatMs = 1000;
  const lines: string[] = [];
  let minted = 0;
  const signaling = attachSignaling(limited, {
    log: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    heartbeatMs,
    startingMs: 0,
    limits: { pairingsPerLink: 3 },
    // A new username each time, as a credential minted in a later second has.
    iceServers: (turn) =>
      turn
        ? [{ urls: ["turn:relay.example:3478"], username: String(++minted), credential: "hmac" }]
        : [],
  });
  t.after(() => {
    signaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, done));
  const url = `ws://localhost:${(limited.address() as AddressInfo).port}/signal`;
  const [link, other] = [linkId(), linkId()];
  const host = await connect(url);
  host.send({ t: "host", links: [link, other], turn: true });
  const guest = await connect(url);
  const attempt = linkId();
  const join = { t: "join", link, attempt };
  /** Sends the join and checks that the guest and then the host get the same `joined`. */
  const joined = async () => {
    guest.send(join);
    const reply = await guest.next();
    assert.ok(reply.t === "joined" && reply.link === link && reply.attempt === attempt);
    assert.deepEqual(await host.next(), reply);
    return reply;
  };
  /** Checks the guest is still bound: its relay reaches the host. */
  const stillBound = async () => {
    guest.send({ t: "relay", link, data: "eA" });
    assert.deepEqual(await host.next(), { t: "relay", link, data: "eA" });
  };
  const relay = { urls: ["turn:relay.example:3478"], credential: "hmac" };
  assert.deepEqual((await joined()).iceServers, [{ ...relay, username: "1" }]);
  assert.deepEqual((await joined()).iceServers, [{ ...relay, username: "2" }]);
  // The same line as a first join, and nothing else.
  const line = JSON.stringify({ event: "joined", link: link.slice(0, 6) });
  assert.deepEqual(lines, [JSON.stringify({ event: "host", links: 2 }), line, line]);

  // Only its own join may come again: another attempt or another link is still an error.
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "error", code: "already-joined" });
  guest.send({ t: "join", link: other, attempt });
  assert.deepEqual(await guest.next(), { t: "error", code: "already-joined" });
  await stillBound();
  // Another socket can't use the bound guest's attempt ID to reach the host.
  const second = await connect(url);
  second.send(join);
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });

  // The answer carries the sender's relay choice as it stands now.
  host.send({ t: "host", links: [link, other], turn: false });
  assert.deepEqual(await joined(), { t: "joined", link, attempt, iceServers: [], turn: false });
  assert.equal(minted, 2);

  // The first join and two repeats used up the window. The next is refused, and stays bound.
  guest.send(join);
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  await stillBound();
  t.mock.timers.tick(heartbeatMs);
  await joined();

  // Once the host is gone the guest is unbound, and its join is a first join again.
  host.socket.close();
  assert.deepEqual(await guest.next(), { t: "host-gone" });
  guest.send(join);
  assert.deepEqual(await guest.next(), { t: "refused", reason: "unknown" });
});

/**
 * Hosts a link on a server with a low buffer limit, joins a ws guest, and returns a function that
 * relays large messages to the guest until `relay-dropped` is logged or `rounds` run out.
 */
async function bufferedRelay(t: { after(fn: () => void): void }) {
  const events: string[] = [];
  const limited = createServer();
  const limitedSignaling = attachSignaling(limited, {
    log: (event) => events.push(event),
    limits: { bufferedBytes: 64 * 1024, messagesPerWindow: 10_000_000 },
  });
  t.after(() => {
    limitedSignaling.close();
    limited.close();
  });
  await new Promise<void>((done) => limited.listen(0, done));
  const url = `ws://localhost:${(limited.address() as AddressInfo).port}/signal`;
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: true });
  const guest = new WsClient(url);
  t.after(() => guest.terminate());
  let received = 0;
  guest.on("message", () => {
    received += 1;
  });
  const attempt = linkId();
  guest.on("open", () => guest.send(JSON.stringify({ t: "join", link, attempt })));
  assert.deepEqual(await host.next(), { t: "joined", link, attempt, iceServers: [], turn: true });
  const data = "A".repeat(MAX_RELAY_DATA);
  return {
    events,
    host,
    guest,
    link,
    received: () => received,
    async flood(rounds: number) {
      for (let round = 0; round < rounds && !events.includes("relay-dropped"); round += 1) {
        for (let i = 0; i < 20; i += 1) {
          host.send({ t: "relay", link, data });
        }
        await new Promise((done) => setTimeout(done, 5));
      }
    },
  };
}

test("drops relays to a socket that stops reading and keeps the sender open", async (t) => {
  const relay = await bufferedRelay(t);
  relay.guest.pause();
  await relay.flood(500);
  assert.ok(relay.events.includes("relay-dropped"), "nothing was dropped");
  assert.equal(relay.host.socket.readyState, WebSocket.OPEN);
});

test("drops nothing to a socket that keeps reading", async (t) => {
  const relay = await bufferedRelay(t);
  const data = "A".repeat(MAX_RELAY_DATA);
  const link = relay.link;
  for (let sent = 0; sent < 200 && !relay.events.includes("relay-dropped"); sent += 3) {
    const burst = Math.min(3, 200 - sent);
    const before = relay.received();
    for (let i = 0; i < burst; i += 1) {
      relay.host.send({ t: "relay", link, data });
    }
    for (let wait = 0; wait < 400 && relay.received() < before + burst; wait += 1) {
      await new Promise((done) => setTimeout(done, 5));
    }
  }
  assert.ok(!relay.events.includes("relay-dropped"), "a relay was dropped");
  // The guest's hello and joined ack, then 200 relays.
  assert.equal(relay.received(), 202);
});

const rawUpgrade = (path: string) =>
  `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
  `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`;

test("survives clients that reset during a rejected upgrade", async (t) => {
  const limited = await limitedServer(t, { socketsPerAddress: 1 });
  const crashes: Error[] = [];
  const onCrash = (error: Error) => crashes.push(error);
  process.on("uncaughtException", onCrash);
  t.after(() => process.off("uncaughtException", onCrash));
  await connect(`ws://127.0.0.1:${limited.port}/signal`);
  for (let i = 0; i < 10; i += 1) {
    for (const path of ["/nope", "/signal"]) {
      const socket = tcpConnect(limited);
      socket.on("error", () => {});
      socket.write(rawUpgrade(path));
      socket.resetAndDestroy();
    }
  }
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(crashes, []);
  assert.equal(await upgradeStatus("/signal", { "x-forwarded-for": "198.51.100.1" }, limited), 101);
});

test("closes the server side of a rejected upgrade the client never ends", async (t) => {
  const limited = await limitedServer(t, { socketsPerAddress: 1 });
  await connect(`ws://127.0.0.1:${limited.port}/signal`);
  const connections = () =>
    new Promise<number>((done, fail) =>
      limited.server.getConnections((error, count) => (error ? fail(error) : done(count))),
    );
  for (const path of ["/nope", "/signal"]) {
    // A client that gets its answer but never sends its own FIN.
    const socket = tcpConnect({ host: limited.host, port: limited.port, allowHalfOpen: true });
    socket.on("error", () => {});
    const answered = new Promise((done) => socket.once("data", done));
    socket.resume();
    socket.write(rawUpgrade(path));
    try {
      await answered;
      // Only the open WebSocket may remain once the server has dropped its side.
      const deadline = Date.now() + 1000;
      while ((await connections()) > 1) {
        assert.ok(Date.now() < deadline, `${path} stayed open on the server`);
        await new Promise((done) => setTimeout(done, 10));
      }
    } finally {
      socket.destroy();
    }
  }
});

const ORIGIN = "https://fidant.se";
const SECRET = randomBytes(32).toString("base64url");
const HOUR_MS = 60 * 60 * 1000;
const CODE_GAP_MS = 30 * 1000;
const CODE_MS = 10 * 60 * 1000;

/** A signaling server on 127.0.0.1 that records each mail before `send` and keeps its log lines. */
async function mailServer(
  t: { after(fn: () => void): void },
  send: Mailer = async () => {},
  options: {
    heartbeatMs?: number;
    limits?: {
      noticesPerSocket?: number;
      noticesPerClient?: number;
      noticesPerRecipient?: number;
      noticesTotal?: number;
      codesTotal?: number;
    };
  } = {},
) {
  const mails: Mail[] = [];
  const lines: string[] = [];
  const mailing = createServer();
  const mailingSignaling = attachSignaling(mailing, {
    log: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    startingMs: 0,
    mail: {
      origin: ORIGIN,
      send: (mail) => {
        mails.push(mail);
        return send(mail);
      },
    },
    ...options,
  });
  t.after(() => {
    mailingSignaling.close();
    mailing.close();
  });
  await new Promise<void>((done) => mailing.listen(0, "127.0.0.1", done));
  const url = `ws://127.0.0.1:${(mailing.address() as AddressInfo).port}/signal`;
  return { url, mails, lines, server: mailing };
}

/** Connects a host for the given links on a mail server. */
async function mailHost(url: string, ...links: string[]): Promise<Client> {
  const host = await connect(url, true);
  host.send({ t: "host", links, turn: true });
  return host;
}

type EmailFields = { to?: string; secret?: string; from?: string; lang?: string };

function emailMessage(link: string, fields: EmailFields = {}) {
  return {
    t: "email",
    link,
    to: "anna@example.se",
    secret: SECRET,
    from: "Bertil",
    lang: "sv",
    ...fields,
  };
}

/** Checks that a reply for a registration the server took carries a mark, and returns it. */
function markIn(answer: ServerMessage, link: string, status: "sent" | "failed" = "sent"): string {
  assert.ok(
    answer.t === "email" && answer.link === link && answer.status === status && answer.mark,
    `not a marked ${status}: ${answer.t}`,
  );
  return answer.mark;
}

/** The mark in a notice's link. */
function noticeMark(mail: Mail | undefined): string {
  assert.ok(mail && "url" in mail, "no notice was mailed");
  const marked = parseEmailedFragment(new URL(mail.url).hash.slice(1));
  assert.ok(marked, `no mark in the notice's link`);
  return marked.mark;
}

/** Emails a hosted link's notice, checks it went out and returns the mark in its link. */
async function emailLink(
  host: Pick<Client, "send" | "next">,
  link: string,
  fields: EmailFields = {},
): Promise<string> {
  host.send(emailMessage(link, fields));
  return markIn(await host.next(), link);
}

/** Asks, with a mark if given, where a link's code goes and returns the masked address, or "". */
async function gateOf(guest: Client, link: string, mark?: string): Promise<string> {
  guest.send({ t: "gate", link, mark });
  const answer = await guest.next();
  assert.ok(answer.t === "gate" && answer.link === link, `not a gate answer: ${answer.t}`);
  return answer.to;
}

/** Joins a guest to a link on a mail server, with a token if given, and returns its attempt ID. */
async function mailJoin(
  guest: Client,
  host: Pick<Client, "send" | "next">,
  link: string,
  token?: string,
) {
  const attempt = randomBytes(16).toString("base64url");
  guest.send({ t: "join", link, attempt, token });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: true };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  return attempt;
}

/** Checks the host was sent nothing more: its next message answers this round trip. */
async function heardNothing(host: Client): Promise<void> {
  host.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await host.next(), { t: "error", code: "not-on-link" });
}

/** Asks for a code, checks the host hears `verifying`, and returns the code that was mailed. */
async function codeFor(
  guest: Pick<Client, "send" | "next">,
  host: Pick<Client, "send" | "next">,
  link: string,
  mails: Mail[],
  mark: string,
) {
  guest.send({ t: "send-code", link, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "sent" });
  assert.deepEqual(await host.next(), { t: "email", link, status: "verifying" });
  const mail = mails.at(-1);
  assert.ok(mail && "code" in mail, "no code was mailed");
  assert.match(mail.code, /^[0-9]{6}$/);
  return mail.code;
}

/** Enters a fresh right code, checks the host hears `verified`, and returns the token. */
async function tokenFor(
  guest: Client,
  host: Pick<Client, "send" | "next">,
  link: string,
  mails: Mail[],
  mark: string,
) {
  guest.send({ t: "code", link, mark, code: await codeFor(guest, host, link, mails, mark) });
  const answer = await guest.next();
  assert.ok(answer.t === "token" && answer.link === link, `not a token: ${answer.t}`);
  assert.match(answer.token, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(await host.next(), { t: "email", link, status: "verified" });
  return answer.token;
}

const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");

test("answers failed to an email when the server cannot send mail", async () => {
  const link = linkId();
  const host = await hostFor(link);
  host.send(emailMessage(link));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
});

test("emails a hosted link's notice once and tells the host it was sent", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const mark = await emailLink(host, link, { from: "" });
  assert.deepEqual(mails, [
    { to: "anna@example.se", lang: "sv", from: "", url: `${ORIGIN}/r/${link}#e.${mark}.${SECRET}` },
  ]);
});

test("builds the emailed link from the configured origin, never the request's Host", async (t) => {
  const { url, mails, server: mailing } = await mailServer(t);
  const hostHeaders: (string | undefined)[] = [];
  mailing.prependListener("upgrade", (req) => hostHeaders.push(req.headers.host));
  const socket = new WsClient(url, { headers: { host: "evil.example" } });
  t.after(() => socket.terminate());
  const received: unknown[] = [];
  socket.on("message", (data) => received.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once("open", done));
  const link = linkId();
  socket.send(JSON.stringify({ t: "host", links: [link], turn: true }));
  socket.send(JSON.stringify(emailMessage(link)));
  for (let wait = 0; wait < 200 && received.length < 2; wait += 1) {
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.deepEqual(hostHeaders, ["evil.example"]);
  const mark = noticeMark(mails[0]);
  assert.deepEqual(received, [
    { t: "hello", mail: true },
    { t: "email", link, status: "sent", mark },
  ]);
  assert.deepEqual(
    mails.map((mail) => ("url" in mail ? mail.url : "")),
    [`${ORIGIN}/r/${link}#e.${mark}.${SECRET}`],
  );
});

test("refuses an email from a guest or for a link this socket does not host", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  await mailHost(url, link);
  const stranger = await connect(url, true);
  stranger.send(emailMessage(link));
  assert.deepEqual(await stranger.next(), { t: "email", link, status: "failed" });
  const guest = await connect(url, true);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), { t: "joined", link, attempt, iceServers: [], turn: true });
  guest.send(emailMessage(link));
  assert.deepEqual(await guest.next(), { t: "error", code: "wrong-role" });
  assert.deepEqual(mails, []);
});

test("refuses a second email for a bound link, even while the first is out", async (t) => {
  let finish = () => {};
  const { url, mails } = await mailServer(
    t,
    () =>
      new Promise<void>((done) => {
        finish = done;
      }),
  );
  const link = linkId();
  const host = await mailHost(url, link);
  host.send(emailMessage(link));
  host.send(emailMessage(link, { to: "bob@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
  finish();
  markIn(await host.next(), link);
  host.send(emailMessage(link, { to: "bob@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
  assert.deepEqual(
    mails.map((mail) => mail.to),
    ["anna@example.se"],
  );
});

test("keeps a link gated when its notice fails and refuses any later email for it", async (t) => {
  let fail = true;
  const { url, mails } = await mailServer(t, async () => {
    if (fail) {
      throw new Error("mail not sent");
    }
  });
  const link = linkId();
  const host = await mailHost(url, link);
  host.send(emailMessage(link));
  const mark = markIn(await host.next(), link, "failed");
  assert.equal(noticeMark(mails[0]), mark);
  fail = false;
  host.send(emailMessage(link));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
  const guest = await connect(url, true);
  assert.equal(await gateOf(guest, link, mark), "a***@example.se");
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  await heardNothing(host);
  assert.equal(mails.length, 1);
  await codeFor(guest, host, link, mails, mark);
});

test("returns no mark for a link whose email hit a notice cap, and spends it even after the hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t, async () => {}, {
    limits: { noticesPerRecipient: 1 },
  });
  const [first, capped, fresh] = [linkId(), linkId(), linkId()];
  const host = await mailHost(url, first, capped, fresh);
  await emailLink(host, first);
  host.send(emailMessage(capped));
  assert.deepEqual(await host.next(), { t: "email", link: capped, status: "limit" });
  t.mock.timers.tick(HOUR_MS);
  host.send(emailMessage(capped));
  assert.deepEqual(await host.next(), { t: "email", link: capped, status: "failed" });
  assert.equal(mails.length, 1);
  await emailLink(host, fresh);
  assert.equal(mails.length, 2);
});

test("refuses an email for a link that had a guest", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const guest = await connect(url, true);
  await mailJoin(guest, host, link);
  guest.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  host.send(emailMessage(link));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
  assert.deepEqual(mails, []);
});

test("keeps a link's binding when the host re-sends its set and drops it when unhosted", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const other = linkId();
  const host = await mailHost(url, link, other);
  await emailLink(host, link);
  host.send({ t: "host", links: [other, link], turn: true });
  host.send(emailMessage(link, { to: "bob@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link, status: "failed" });
  host.send({ t: "host", links: [other], turn: true });
  host.send({ t: "host", links: [other, link], turn: true });
  await emailLink(host, link, { to: "bob@example.se" });
  assert.deepEqual(
    mails.map((mail) => mail.to),
    ["anna@example.se", "bob@example.se"],
  );
});

test("refuses a host message that carries an address", async (t) => {
  const { url } = await mailServer(t);
  const host = await connect(url, true);
  host.send({ t: "host", links: [linkId()], turn: true, to: "anna@example.se" });
  assert.deepEqual(await host.next(), { t: "error", code: "bad-message" });
  assert.equal(await host.closed, 1008);
});

test("forgets a link's binding when its host closes while the mail is still out", async (t) => {
  let calls = 0;
  let failFirst: (error: Error) => void = () => {};
  const { url, mails } = await mailServer(t, () => {
    calls += 1;
    return calls === 1
      ? new Promise<void>((_, fail) => {
          failFirst = fail;
        })
      : Promise.resolve();
  });
  const link = linkId();
  const first = await mailHost(url, link);
  first.send(emailMessage(link));
  const guest = await connect(url, true);
  const mark = noticeMark(mails[0]);
  assert.equal(await gateOf(guest, link, mark), "a***@example.se");
  first.socket.close();
  while ((await gateOf(guest, link, mark)) !== "") {
    await new Promise((done) => setTimeout(done, 5));
  }

  const second = await mailHost(url, link);
  const fresh = await emailLink(second, link, { to: "bob@example.se" });
  // The first send failing late must not unbind the second host's link.
  failFirst(new Error("mail not sent"));
  second.send(emailMessage(link));
  assert.deepEqual(await second.next(), { t: "email", link, status: "failed" });
  assert.equal(await gateOf(guest, link, fresh), "b***@example.se");
  assert.equal(mails.length, 2);
});

test("caps one socket at 20 notices an hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url } = await mailServer(t);
  const links = Array.from({ length: 20 }, linkId);
  const last = linkId();
  const host = await mailHost(url, ...links, last);
  for (const [i, link] of links.entries()) {
    await emailLink(host, link, { to: `r${i}@example.se` });
  }
  host.send(emailMessage(last, { to: "last@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link: last, status: "limit" });
  t.mock.timers.tick(HOUR_MS);
  const again = linkId();
  host.send({ t: "host", links: [...links, last, again], turn: true });
  await emailLink(host, again, { to: "last@example.se" });
});

test("caps one client address at 50 notices an hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url } = await mailServer(t);
  let count = 0;
  for (const size of [20, 20, 10]) {
    const links = Array.from({ length: size }, linkId);
    const host = await mailHost(url, ...links);
    for (const link of links) {
      await emailLink(host, link, { to: `r${count}@example.se` });
      count += 1;
    }
  }
  const [last, again] = [linkId(), linkId()];
  const host = await mailHost(url, last, again);
  host.send(emailMessage(last, { to: "last@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link: last, status: "limit" });
  t.mock.timers.tick(HOUR_MS);
  await emailLink(host, again, { to: "last@example.se" });
});

test("caps one destination address at 5 notices an hour, in any case, across heartbeats", async (t) => {
  // The test, not the clock, decides when a heartbeat runs, so a busy machine can't make the host
  // miss a pong and be ended.
  t.mock.timers.enable({ apis: ["Date", "setInterval"] });
  const heartbeatMs = HOUR_MS / 2;
  const { url } = await mailServer(t, async () => {}, { heartbeatMs });
  const addresses = [
    "anna@example.se",
    "ANNA@example.se",
    "Anna@Example.SE",
    "anna@EXAMPLE.se",
    "aNNa@example.se",
  ];
  const links = addresses.map(() => linkId());
  const [last, other] = [linkId(), linkId()];
  const host = await mailHost(url, ...links, last, other);
  for (const [i, link] of links.entries()) {
    await emailLink(host, link, { to: addresses[i] ?? "" });
  }
  // A heartbeat half an hour after the five keeps them, and pings the host.
  t.mock.timers.tick(heartbeatMs);
  host.send(emailMessage(last, { to: "ANNA@EXAMPLE.SE" }));
  assert.deepEqual(await host.next(), { t: "email", link: last, status: "limit" });
  // The ping came before that reply, so the host's pong reaches the server before this message.
  await emailLink(host, other, { to: "bertil@example.se" });
  // An hour after the five, a heartbeat drops them, and keeps the host, which answered its ping.
  t.mock.timers.tick(heartbeatMs);
  const again = linkId();
  host.send({ t: "host", links: [...links, last, other, again], turn: true });
  await emailLink(host, again, { to: "ANNA@EXAMPLE.SE" });
});

test("counts a notice against no cap when another cap refuses it", async (t) => {
  const { url } = await mailServer(t, async () => {}, {
    limits: { noticesPerRecipient: 1, noticesPerClient: 2 },
  });
  const [first, refused, second] = [linkId(), linkId(), linkId()];
  const host = await mailHost(url, first, refused, second);
  await emailLink(host, first);
  host.send(emailMessage(refused));
  assert.deepEqual(await host.next(), { t: "email", link: refused, status: "limit" });
  await emailLink(host, second, { to: "bob@example.se" });
});

test("never logs an emailed link's address, secret, URL, mark or sender name", async (t) => {
  const secret = randomBytes(32).toString("base64url");
  const from = "Kanarie Namnsson";
  const { url, mails, lines } = await mailServer(
    t,
    async (mail) => {
      if (mail.to.startsWith("leaky")) {
        // An SMTP error that quotes everything it was given.
        throw new Error(`550 <${mail.to}> ${"url" in mail ? `${mail.url} ${mail.from}` : ""}`);
      }
    },
    { limits: { noticesPerRecipient: 1 } },
  );
  const [sent, limited, failed] = [linkId(), linkId(), linkId()];
  const host = await mailHost(url, sent, limited, failed);
  const canary = "Canary.Address@Example.se";
  const marks = [await emailLink(host, sent, { to: canary, secret, from })];
  host.send(emailMessage(sent, { to: canary, secret, from }));
  assert.deepEqual(await host.next(), { t: "email", link: sent, status: "failed" });
  host.send(emailMessage(limited, { to: canary.toLowerCase(), secret, from }));
  assert.deepEqual(await host.next(), { t: "email", link: limited, status: "limit" });
  host.send(emailMessage(failed, { to: "leaky.canary@example.se", secret, from }));
  marks.push(markIn(await host.next(), failed, "failed"));
  assert.equal(mails.length, 2);

  const emails = lines.filter((line) => line.includes('"event":"email"'));
  assert.deepEqual(
    emails.map((line) => JSON.parse(line).reason),
    [undefined, "failed", "limit", "failed"],
  );
  for (const line of lines) {
    const lower = line.toLowerCase();
    const needles = ["canary", "kanarie", "namnsson", secret, "fidant.se", ...marks];
    for (const needle of needles.map((needle) => needle.toLowerCase())) {
      assert.ok(!lower.includes(needle), `${needle} leaked into the log: ${line}`);
    }
  }
  for (const line of emails) {
    assert.deepEqual(
      Object.keys(JSON.parse(line)).filter((key) => key !== "reason"),
      ["event", "link"],
    );
  }
});

test("answers a gate with an emailed link's masked address and nothing for other links", async (t) => {
  const { url } = await mailServer(t);
  const [emailed, plain] = [linkId(), linkId()];
  const host = await mailHost(url, emailed, plain);
  const mark = await emailLink(host, emailed);
  const guest = await connect(url, true);
  assert.equal(await gateOf(guest, emailed, mark), "a***@example.se");
  assert.equal(await gateOf(guest, plain), "");
  assert.equal(await gateOf(guest, plain, mark), "");
  assert.equal(await gateOf(guest, linkId(), mark), "");
  guest.send({ t: "host", links: [linkId()], turn: true });
  assert.deepEqual(await guest.next(), { t: "error", code: "wrong-role" });
  for (const message of [
    { t: "gate", link: emailed, mark },
    { t: "send-code", link: emailed, mark },
    { t: "code", link: emailed, code: "123456", mark },
  ]) {
    host.send(message);
    assert.deepEqual(await host.next(), { t: "error", code: "wrong-role" });
  }
});

test("answers anyone without an emailed link's mark as for a plain link, and spends nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const mark = await emailLink(host, link);
  const stranger = await connect(url, true);
  const guesses = [undefined, linkId(), `${mark.startsWith("A") ? "B" : "A"}${mark.slice(1)}`];
  for (const guess of guesses) {
    assert.equal(await gateOf(stranger, link, guess), "");
    stranger.send({ t: "send-code", link, mark: guess });
    assert.deepEqual(await stranger.next(), { t: "code", link, result: "failed" });
    stranger.send({ t: "join", link, attempt: linkId() });
    assert.deepEqual(await stranger.next(), { t: "gate", link, to: "" });
  }
  assert.equal(mails.length, 1);
  await heardNothing(host);

  // The recipient still gets a code at once, and keeps all its tries.
  const guest = await connect(url, true);
  const code = await codeFor(guest, host, link, mails, mark);
  for (const guess of guesses) {
    for (const tried of [wrongCode(code), wrongCode(code), code]) {
      stranger.send({ t: "code", link, code: tried, mark: guess });
      assert.deepEqual(await stranger.next(), { t: "code", link, result: "expired" });
    }
  }
  for (let i = 1; i < 5; i += 1) {
    guest.send({ t: "code", link, code: wrongCode(code), mark });
    assert.deepEqual(await guest.next(), { t: "code", link, result: "wrong" });
  }
  guest.send({ t: "code", link, code, mark });
  assert.equal((await guest.next()).t, "token");
  await heardNothing(stranger);
});

test("gives each registration of a link a new mark and answers an old mark as plain", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const first = await mailHost(url, link);
  const old = await emailLink(first, link);
  assert.equal(noticeMark(mails[0]), old);
  const guest = await connect(url, true);
  first.socket.close();
  while ((await gateOf(guest, link, old)) !== "") {
    await new Promise((done) => setTimeout(done, 5));
  }
  const second = await mailHost(url, link);
  const fresh = await emailLink(second, link, { to: "bob@example.se" });
  assert.notEqual(fresh, old);
  assert.equal(noticeMark(mails[1]), fresh);
  assert.equal(await gateOf(guest, link, old), "");
  guest.send({ t: "send-code", link, mark: old });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "failed" });
  assert.equal(await gateOf(guest, link, fresh), "b***@example.se");
  assert.equal(mails.length, 2);
});

test("answers a mark from before a restart as plain", async (t) => {
  const first = await mailServer(t);
  const link = linkId();
  const mark = await emailLink(await mailHost(first.url, link), link);
  const restarted = await mailServer(t);
  const host = await mailHost(restarted.url, link);
  const guest = await connect(restarted.url, true);
  assert.equal(await gateOf(guest, link, mark), "");
  guest.send({ t: "send-code", link, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "failed" });
  assert.deepEqual(restarted.mails, []);
  await mailJoin(guest, host, link);
});

test("refuses a token on a link that is no longer email-bound, and lets a plain join through", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const first = await mailHost(url, link);
  const mark = await emailLink(first, link);
  const guest = await connect(url, true);
  const token = await tokenFor(guest, first, link, mails, mark);
  first.send({ t: "host", links: [], turn: true });
  await heardNothing(first);
  const second = await mailHost(url, link);
  await heardNothing(second);
  guest.send({ t: "join", link, attempt: linkId(), token });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  await heardNothing(second);
  await mailJoin(guest, second, link);
});

test("emails up to 5 codes per link, 30 seconds apart, in the link's language", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t);
  const [link, plain] = [linkId(), linkId()];
  const host = await mailHost(url, link, plain);
  const mark = await emailLink(host, link, { lang: "en" });
  const guest = await connect(url, true);
  const first = await codeFor(guest, host, link, mails, mark);
  assert.deepEqual(mails.at(-1), { to: "anna@example.se", lang: "en", code: first });
  t.mock.timers.tick(CODE_GAP_MS - 1);
  guest.send({ t: "send-code", link, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "wait" });
  let last = first;
  for (let i = 1; i < 5; i += 1) {
    t.mock.timers.tick(i === 1 ? 1 : CODE_GAP_MS);
    last = await codeFor(guest, host, link, mails, mark);
  }
  t.mock.timers.tick(CODE_GAP_MS);
  guest.send({ t: "send-code", link, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "limit" });
  assert.equal(mails.length, 6);
  // The newest code is the one that works.
  guest.send({ t: "code", link, code: last, mark });
  assert.equal((await guest.next()).t, "token");
  guest.send({ t: "send-code", link: plain });
  assert.deepEqual(await guest.next(), { t: "code", link: plain, result: "failed" });
  guest.send({ t: "code", link: plain, code: "123456" });
  assert.deepEqual(await guest.next(), { t: "code", link: plain, result: "expired" });
});

test("caps codes to one address at 10 an hour, in any case, across links", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t);
  const addresses = ["anna@example.se", "ANNA@example.se", "anna@EXAMPLE.se"];
  const links = addresses.map(() => linkId());
  const host = await mailHost(url, ...links);
  const marks: string[] = [];
  for (const [i, link] of links.entries()) {
    marks.push(await emailLink(host, link, { to: addresses[i] ?? "" }));
  }
  // Two clients, so that neither reaches its own cap of 5 codes an hour.
  const one = await connectFrom(t, url, "192.0.2.1");
  const two = await connectFrom(t, url, "192.0.2.2");
  const guest = await connectFrom(t, url, "192.0.2.3");
  const [first = "", second = "", third = ""] = links;
  const [firstMark = "", secondMark = "", thirdMark = ""] = marks;
  for (let i = 0; i < 5; i += 1) {
    await codeFor(one, host, first, mails, firstMark);
    await codeFor(two, host, second, mails, secondMark);
    t.mock.timers.tick(CODE_GAP_MS);
  }
  guest.send({ t: "send-code", link: third, mark: thirdMark });
  assert.deepEqual(await guest.next(), { t: "code", link: third, result: "wait" });
  t.mock.timers.tick(HOUR_MS);
  await codeFor(guest, host, third, mails, thirdMark);
});

test("kills a code after 5 wrong tries, after 10 minutes and once it is right", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const mark = await emailLink(host, link);
  const guest = await connect(url, true);
  const tried = await codeFor(guest, host, link, mails, mark);
  for (let i = 1; i < 5; i += 1) {
    guest.send({ t: "code", link, code: wrongCode(tried), mark });
    assert.deepEqual(await guest.next(), { t: "code", link, result: "wrong" });
  }
  guest.send({ t: "code", link, code: wrongCode(tried), mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "tries" });
  guest.send({ t: "code", link, code: tried, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "expired" });

  t.mock.timers.tick(CODE_GAP_MS);
  const late = await codeFor(guest, host, link, mails, mark);
  t.mock.timers.tick(CODE_MS);
  guest.send({ t: "code", link, code: late, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "expired" });

  const right = await codeFor(guest, host, link, mails, mark);
  t.mock.timers.tick(CODE_MS - 1);
  guest.send({ t: "code", link, code: right, mark });
  const answer = await guest.next();
  assert.ok(answer.t === "token" && answer.link === link);
  assert.deepEqual(await host.next(), { t: "email", link, status: "verified" });
  guest.send({ t: "code", link, code: right, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "expired" });
});

test("lets a verified browser join its emailed link again, and no other link", async (t) => {
  const { url, mails } = await mailServer(t);
  const [link, other] = [linkId(), linkId()];
  const host = await mailHost(url, link, other);
  const mark = await emailLink(host, link);
  await emailLink(host, other, { to: "bob@example.se" });
  const guest = await connect(url, true);
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  const token = await tokenFor(guest, host, link, mails, mark);
  guest.send({ t: "join", link: other, attempt: linkId(), token });
  assert.deepEqual(await guest.next(), { t: "gate", link: other, to: "" });
  guest.send({ t: "join", link, attempt: linkId(), token: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  await heardNothing(host);

  const attempt = await mailJoin(guest, host, link, token);
  // Gate before busy, so a browser without the token learns nothing about the bound guest.
  const second = await connect(url, true);
  second.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await second.next(), { t: "gate", link, to: "" });
  second.send({ t: "join", link, attempt: linkId(), token });
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });

  host.send({ t: "refuse", link, attempt, reason: "busy" });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  await mailJoin(guest, host, link, token);
  // A reload after a decline or a drop is a new socket with the same token.
  guest.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  const reloaded = await connect(url, true);
  await mailJoin(reloaded, host, link, token);
  reloaded.socket.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  await mailJoin(second, host, link, token);

  host.socket.close();
  assert.deepEqual(await second.next(), { t: "host-gone" });
  const late = await connect(url, true);
  late.send({ t: "join", link, attempt: linkId(), token });
  assert.deepEqual(await late.next(), { t: "gate", link, to: "" });
  late.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await late.next(), { t: "refused", reason: "unknown" });
  assert.equal(await gateOf(late, link, mark), "");
});

test("checks the token of a repeated join on an emailed link, as on a first join (0031)", async (t) => {
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const mark = await emailLink(host, link);
  const guest = await connect(url, true);
  const token = await tokenFor(guest, host, link, mails, mark);
  const attempt = await mailJoin(guest, host, link, token);
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  guest.send({ t: "join", link, attempt, token: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  // The host heard neither, and the guest it had is still bound.
  guest.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "eA" });

  guest.send({ t: "join", link, attempt, token });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: true };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
});

test("forgets an emailed link's codes and tokens when it is unhosted", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t);
  const link = linkId();
  const host = await mailHost(url, link);
  const mark = await emailLink(host, link);
  const guest = await connect(url, true);
  const token = await tokenFor(guest, host, link, mails, mark);
  t.mock.timers.tick(CODE_GAP_MS);
  const code = await codeFor(guest, host, link, mails, mark);
  host.send({ t: "host", links: [], turn: true });
  host.send({ t: "host", links: [link], turn: true });
  const fresh = await emailLink(host, link);
  for (const tried of [mark, fresh]) {
    guest.send({ t: "code", link, code, mark: tried });
    assert.deepEqual(await guest.next(), { t: "code", link, result: "expired" });
  }
  guest.send({ t: "join", link, attempt: linkId(), token });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
});

test("never logs an emailed link's address, mark, code or token", async (t) => {
  const { url, mails, lines } = await mailServer(t, async (mail) => {
    if ("code" in mail && mail.to.startsWith("leaky")) {
      // An SMTP error that quotes everything it was given.
      throw new Error(`550 <${mail.to}> ${mail.code}`);
    }
  });
  const [link, leaky] = [linkId(), linkId()];
  const host = await mailHost(url, link, leaky);
  const canary = "Canary.Address@Example.se";
  const mark = await emailLink(host, link, { to: canary });
  const leakyMark = await emailLink(host, leaky, { to: "leaky.canary@example.se" });
  const guest = await connect(url, true);
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  assert.equal(await gateOf(guest, link, mark), "C***@Example.se");
  guest.send({ t: "send-code", link: leaky, mark: leakyMark });
  assert.deepEqual(await guest.next(), { t: "code", link: leaky, result: "failed" });
  const code = await codeFor(guest, host, link, mails, mark);
  guest.send({ t: "send-code", link, mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "wait" });
  guest.send({ t: "code", link, code: wrongCode(code), mark });
  assert.deepEqual(await guest.next(), { t: "code", link, result: "wrong" });
  guest.send({ t: "code", link, code, mark });
  const answer = await guest.next();
  assert.ok(answer.t === "token");
  assert.deepEqual(await host.next(), { t: "email", link, status: "verified" });
  await mailJoin(guest, host, link, answer.token);

  const prefix = link.slice(0, 6);
  assert.deepEqual(
    lines
      .map((line) => JSON.parse(line))
      .filter((line) => ["code", "verified", "refused"].includes(line.event)),
    [
      { event: "refused", link: prefix, reason: "unverified" },
      { event: "code", link: leaky.slice(0, 6), reason: "failed" },
      { event: "code", link: prefix },
      { event: "code", link: prefix, reason: "wait" },
      { event: "code", link: prefix, reason: "wrong" },
      { event: "verified", link: prefix },
    ],
  );
  const codes = mails.flatMap((mail) => ("code" in mail ? [mail.code] : []));
  assert.equal(codes.length, 2);
  for (const line of lines) {
    const lower = line.toLowerCase();
    assert.ok(!lower.includes("canary"), `an address leaked into the log: ${line}`);
    assert.ok(!line.includes(answer.token), `the token leaked into the log: ${line}`);
    for (const value of [mark, leakyMark]) {
      assert.ok(!line.includes(value), `a mark leaked into the log: ${line}`);
    }
    for (const value of codes) {
      assert.ok(!line.includes(value), `a code leaked into the log: ${line}`);
    }
  }
});

// The tests below come from the security audit of 2026-11-25.

test("closes a socket that never reads once the replies queued for it pass the limit (FID-234)", {}, async (t) => {
  const relay = await bufferedRelay(t);
  relay.guest.pause();
  await relay.flood(500);
  assert.ok(relay.events.includes("relay-dropped"), "the guest's queue never reached the limit");
  await starve(relay);
});

/**
 * Makes a paused guest whose queue is at the relay limit send until the server ends it, and
 * checks that the queue limit ended it, which tells the host it left.
 */
async function starve(relay: Awaited<ReturnType<typeof bufferedRelay>>): Promise<void> {
  // The queue is at the limit. Each message below earns the guest an `error` reply it never
  // reads, and unlike a relay those replies are queued whatever is already waiting.
  const count = (event: string) => relay.events.filter((e) => e === event).length;
  const before = count("error");
  const message = JSON.stringify({ t: "relay", link: linkId(), data: "sync" });
  // The kernel's socket buffers grow on localhost and take replies Node no longer counts as
  // queued, so a fixed number of messages may never reach the limit: send until the socket closes.
  let asked = 0;
  const deadline = Date.now() + 60_000;
  while (count("left") === 0 && Date.now() < deadline) {
    for (let i = 0; i < 1000; i += 1) {
      relay.guest.send(message);
    }
    asked += 1000;
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.equal(count("rate-limited"), 0, "the rate limit closed the socket, not the queue limit");
  assert.equal(
    count("left"),
    1,
    `the server queued ${count("error") - before} of ${asked} replies`,
  );
}

test("answers one ping at a time, and closes a client that sends the next one before the pong is out", async (t) => {
  const limited = await limitedServer(t, {});
  const connected = once(limited.server, "connection");
  const client = tcpConnect(limited.port, "127.0.0.1");
  t.after(() => client.destroy());
  client.on("error", () => {});
  const [accepted] = (await connected) as [Socket];
  const received: Buffer[] = [];
  client.on("data", (chunk: Buffer) => received.push(chunk));
  const pongs = () => Buffer.concat(received).toString("latin1").split("\x8a\x02hi").length - 1;
  client.write(rawUpgrade("/signal"));
  // A masked ping frame that carries "hi", with a mask of zeros.
  const ping = Buffer.from([0x89, 0x82, 0, 0, 0, 0, 0x68, 0x69]);
  for (const count of [1, 2]) {
    client.write(ping);
    await until(() => pongs() === count, `pong ${count}`);
  }
  client.write(Buffer.concat([ping, ping]));
  await until(() => accepted.destroyed, "the end of the socket");
});

// The tests below bound what is queued to all sockets together (decision 0204).

/** What a message counts for while it is queued. */
const counted = (message: unknown) => JSON.stringify(message).length + 300;

test("ends sockets that don't read once all queues pass their total, and keeps those that read (0204)", async (t) => {
  const limited = await limitedServer(t, {
    messagesPerWindow: 10_000_000,
    queuedBytes: 512 * 1024,
  });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const reading = await pairAndReport(t, url, "failed");
  const stuck = await Promise.all(Array.from({ length: 6 }, () => pairAndReport(t, url, "failed")));
  // A host hears `left` once its guest's socket ended.
  let left = 0;
  for (const { host, guest } of stuck) {
    guest.socket.pause();
    host.socket.on("message", (text) => {
      left += parseServerMessage(String(text))?.t === "left" ? 1 : 0;
    });
  }
  const data = "A".repeat(MAX_RELAY_DATA);
  const deadline = Date.now() + 60_000;
  // Relays to a socket stop at 256 KiB queued, so at least four of the six must go.
  while (left < 4 && Date.now() < deadline) {
    for (const { host, link } of stuck) {
      for (let i = 0; i < 10; i += 1) {
        host.send({ t: "relay", link, data });
      }
    }
    const hi = { t: "relay", link: reading.link, data: "hi" };
    reading.host.send(hi);
    assert.deepEqual(await reading.guest.next(), hi);
  }
  assert.ok(left >= 4, `only ${left} of the 6 sockets that never read were ended`);
  assert.equal(reading.host.socket.readyState, WsClient.OPEN);
});

test("ends a socket of the address that counts for the most, and not the largest socket (0204)", async (t) => {
  const limited = await limitedServer(t, { queuedBytes: 33_000 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const relay = async (pair: Awaited<ReturnType<typeof pairAndReport>>, length: number) => {
    const message = { t: "relay", link: pair.link, data: "A".repeat(length) };
    pair.host.send(message);
    assert.deepEqual(await pair.guest.next(), message);
  };
  const pairFrom = (address: string) =>
    pairAndReport(t, url, "failed", { headers: { "x-forwarded-for": address } });
  const largest = await pairFrom("192.0.2.1");
  // More sockets than the other address, which has more bytes.
  for (let i = 0; i < 8; i += 1) {
    await wsClient(t, url, { headers: { "x-forwarded-for": "192.0.2.1" } });
  }
  const others = [];
  for (let i = 0; i < 4; i += 1) {
    const pair = await pairFrom("192.0.2.2");
    await relay(pair, 4000 + i);
    others.push(pair);
  }
  // Every guest read its message, and still counts for it. This one takes the total past the limit.
  await relay(largest, 12_000);
  const ended = others.pop();
  assert.deepEqual(await ended?.host.next(), { t: "left", link: ended?.link });
  for (const pair of [largest, ...others]) {
    await silent(pair.host);
    await silent(pair.guest);
  }
});

test("ends no socket within its share, whatever its address counts for (0204)", async (t) => {
  // A share is 454 bytes, and a socket that got only `hello` and `joined` counts for less.
  const limited = await limitedServer(t, { sockets: 22, queuedBytes: 10_000 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const headers = { "x-forwarded-for": "192.0.2.1" };
  const small: WsSide[] = [];
  for (let i = 0; i < 20; i += 1) {
    small.push(await wsClient(t, url, { headers }));
  }
  const { link, host } = await pairAndReport(t, url, "failed");
  host.send({ t: "relay", link, data: "A".repeat(4000) });
  assert.deepEqual(await host.next(), { t: "left", link });
  for (const side of small) {
    await silent(side);
  }
});

test("counts nothing for a message that went out or a socket that closed (0204)", async (t) => {
  const limited = await limitedServer(t, { queuedBytes: 8 * 1024 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const kept = await wsClient(t, url);
  for (let i = 0; i < 100; i += 1) {
    const side = await wsClient(t, url);
    await silent(side);
    side.close();
    await once(side.socket, "close");
    await silent(kept);
  }
});

test("stops counting a socket before the answer to the takeover that replaces it (0033, 0204)", async (t) => {
  const [first, second] = [linkId(), linkId()];
  const token = "A".repeat(22);
  const relay = { t: "relay", link: second, data: "A".repeat(9000) };
  const resume = { t: "resume", link: first, attempt: first, token };
  // Room for all four sockets below, but not for the takeover's answer as well.
  const queuedBytes =
    counted(relay) + 2 * counted(resume) + counted({ t: "hello", mail: false }) + 40;
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS, limits: { queuedBytes } });
  const old = await wsClient(t, url);
  old.send({ t: "host", links: [first, second], turn: false });
  const tokens: (string | undefined)[] = [];
  const guests: WsSide[] = [];
  for (const link of [first, second]) {
    const guest = await wsClient(t, url);
    guest.send({ t: "join", link, attempt: link });
    assert.equal((await guest.next()).t, "joined");
    assert.equal((await old.next()).t, "joined");
    old.send({ t: "path", link, path: "direct" });
    const answer = await old.next();
    assert.ok(answer.t === "resume");
    tokens.push(answer.token);
    assert.equal((await guest.next()).t, "resume");
    guests.push(guest);
  }
  guests[1]?.send(relay);
  assert.deepEqual(await old.next(), relay);
  const back = await wsClient(t, url);
  await resumeWith(back, first, first, tokens[0]);
  await once(old.socket, "close");
  // The old socket's other attempt is held, as after a lost network, and not let go.
  await resumeWith(back, second, second, tokens[1]);
});

test("closes a socket whose unfinished message is in more parts than allowed (0204)", async (t) => {
  const limited = await limitedServer(t, { messageParts: 8 });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const text = JSON.stringify({ t: "relay", link: linkId(), data: "parts" });
  const sendIn = (socket: WsClient, frames: number) => {
    for (let i = 0; i < frames; i += 1) {
      const fin = i === frames - 1;
      socket.send(fin ? text.slice(i) : text.charAt(i), { fin });
    }
  };
  const whole = await wsClient(t, url);
  sendIn(whole.socket, 8);
  assert.deepEqual(await whole.next(), { t: "error", code: "not-on-link" });
  sendIn(whole.socket, 9);
  await once(whole.socket, "close", { signal: AbortSignal.timeout(5000) });

  const connected = once(limited.server, "connection");
  const slow = tcpConnect(limited.port, "127.0.0.1");
  t.after(() => slow.destroy());
  slow.on("error", () => {});
  const [accepted] = (await connected) as [Socket];
  slow.write(rawUpgrade("/signal"));
  await once(slow, "data");
  let pieces = 0;
  accepted.on("data", () => {
    pieces += 1;
  });
  // One frame of 100 bytes, its header and then its payload a byte at a time.
  slow.write(Buffer.from([0x81, 0x80 | 100, 1, 2, 3, 4]));
  for (let sent = 1; sent <= 9; sent += 1) {
    await until(() => pieces === sent, `piece ${sent}`);
    slow.write("A");
  }
  await until(() => accepted.destroyed, "the end of the socket");
});

/** Opens a ws socket, with its options, checks its hello and queues the messages after it. */
async function wsClient(
  t: { after(fn: () => void): void },
  url: string,
  options: ClientOptions & { mail?: boolean } = {},
) {
  const { mail = false, ...clientOptions } = options;
  const socket = new WsClient(url, clientOptions);
  t.after(() => socket.terminate());
  const queue: ServerMessage[] = [];
  const waiting: ((message: ServerMessage) => void)[] = [];
  socket.on("message", (data) => {
    const message = parseServerMessage(String(data));
    assert.ok(message, `server sent an invalid message: ${data}`);
    const waiter = waiting.shift();
    if (waiter) {
      waiter(message);
    } else {
      queue.push(message);
    }
  });
  await new Promise<void>((done, fail) => {
    socket.once("open", () => done());
    socket.once("error", fail);
  });
  const next = () => {
    const message = queue.shift();
    if (message) {
      return Promise.resolve(message);
    }
    return new Promise<ServerMessage>((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error(`no message within ${NEXT_TIMEOUT_MS} ms`)),
        NEXT_TIMEOUT_MS,
      );
      waiting.push((message) => {
        clearTimeout(timer);
        done(message);
      });
    });
  };
  assert.deepEqual(await next(), { t: "hello", mail });
  return {
    socket,
    send: (message: unknown) => socket.send(JSON.stringify(message)),
    next,
    close: () => socket.close(),
  };
}

/** Opens a socket to a mail server as a client at `address`, the way a trusted proxy reports one. */
function connectFrom(t: { after(fn: () => void): void }, url: string, address: string) {
  return wsClient(t, url, { headers: { "x-forwarded-for": address }, mail: true });
}

test("bounds the notices one IPv6 /48 can send by moving between its /64s (FID-221)", {}, async (t) => {
  const { url, mails } = await mailServer(t);
  const [networks, each] = [3, 20];
  for (let network = 0; network < networks; network += 1) {
    const client = await connectFrom(t, url, `2001:db8:1:${network.toString(16)}::1`);
    const links = Array.from({ length: each }, linkId);
    client.send({ t: "host", links, turn: false });
    for (const [i, link] of links.entries()) {
      client.send(emailMessage(link, { to: `r${network}-${i}@example.se` }));
    }
    for (const _ of links) {
      assert.equal((await client.next()).t, "email");
    }
    client.close();
  }
  // 60 notices from three /64s of one /48: noticesPerClient (50) must stop the last 10.
  assert.equal(mails.length, 50, `${mails.length} notices went out from one /48`);
});

test("sends a recipient their code although another client asked for codes on its own links to that address (FID-223)", {}, async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url } = await mailServer(t);
  const sender = await connectFrom(t, url, "192.0.2.1");
  const link = linkId();
  sender.send({ t: "host", links: [link], turn: true });
  sender.send(emailMessage(link));
  const mark = markIn(await sender.next(), link);

  // A stranger with nobody's link registers four of its own to the same address and asks for
  // codes on them. Whether each is sent is the fix's choice, so only the answer is awaited.
  const stranger = await connectFrom(t, url, "198.51.100.8");
  const own = Array.from({ length: 4 }, linkId);
  stranger.send({ t: "host", links: own, turn: true });
  const marks: string[] = [];
  for (const each of own) {
    stranger.send(emailMessage(each));
    const answer = await stranger.next();
    marks.push(answer.t === "email" ? (answer.mark ?? "") : "");
  }
  const asker = await connectFrom(t, url, "198.51.100.8");
  for (let asked = 0; asked < 10; asked += 1) {
    const index = asked % own.length;
    if (asked > 0 && index === 0) {
      t.mock.timers.tick(CODE_GAP_MS);
    }
    asker.send({ t: "send-code", link: own[index], mark: marks[index] || undefined });
    assert.equal((await asker.next()).t, "code");
  }

  const recipient = await connectFrom(t, url, "203.0.113.5");
  recipient.send({ t: "send-code", link, mark });
  assert.deepEqual(await recipient.next(), { t: "code", link, result: "sent" });
});

test("caps the notices and codes the whole server sends in an hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url, mails } = await mailServer(t, async () => {}, {
    limits: { noticesTotal: 2, codesTotal: 1 },
  });
  const [a, b, c, d] = [linkId(), linkId(), linkId(), linkId()];
  const host = await mailHost(url, a, b, c, d);
  const marks = [await emailLink(host, a, { to: "a@example.se" })];
  marks.push(await emailLink(host, b, { to: "b@example.se" }));
  host.send(emailMessage(c, { to: "c@example.se" }));
  assert.deepEqual(await host.next(), { t: "email", link: c, status: "limit" });

  const first = await connectFrom(t, url, "192.0.2.1");
  await codeFor(first, host, a, mails, marks[0] ?? "");
  const second = await connectFrom(t, url, "192.0.2.2");
  second.send({ t: "send-code", link: b, mark: marks[1] });
  assert.deepEqual(await second.next(), { t: "code", link: b, result: "wait" });

  t.mock.timers.tick(HOUR_MS);
  await emailLink(host, d, { to: "d@example.se" });
});

test("counts an IPv6 client's notices by its /48", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url } = await mailServer(t, async () => {}, { limits: { noticesPerClient: 2 } });
  const statuses: string[] = [];
  for (const [i, network] of ["2001:db8:1:1::1", "2001:db8:1:2::1", "2001:db8:1:3::1"].entries()) {
    const client = await connectFrom(t, url, network);
    const link = linkId();
    client.send({ t: "host", links: [link], turn: false });
    client.send(emailMessage(link, { to: `r${i}@example.se` }));
    const answer = await client.next();
    statuses.push(answer.t === "email" ? answer.status : answer.t);
  }
  assert.deepEqual(statuses, ["sent", "sent", "limit"]);
  // Another /48 is another client.
  const other = await connectFrom(t, url, "2001:db8:2:1::1");
  const link = linkId();
  other.send({ t: "host", links: [link], turn: false });
  other.send(emailMessage(link, { to: "r9@example.se" }));
  assert.equal(markIn(await other.next(), link).length, 22);
});

// The tests below hold an armed attempt when its socket drops (decision 0033).

/**
 * A signaling server for the hold and park tests, with its log lines, on 127.0.0.1 so every
 * socket shares one address.
 */
async function holdServer(
  t: { after(fn: () => void): void },
  options: {
    takeoverMs?: number;
    heartbeatMs?: number;
    startingMs?: number;
    relayUp?: () => boolean;
    limits?: Partial<typeof LIMITS>;
  } = {},
) {
  const lines: string[] = [];
  const holding = createServer();
  const holdingSignaling = attachSignaling(holding, {
    log: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    startingMs: 0,
    ...options,
  });
  t.after(() => {
    holdingSignaling.close();
    holding.close();
  });
  await new Promise<void>((done) => holding.listen(0, "127.0.0.1", done));
  const url = `ws://127.0.0.1:${(holding.address() as AddressInfo).port}/signal`;
  const has = (event: string) => lines.some((line) => JSON.parse(line).event === event);
  return { url, lines, has };
}

type WsSide = Awaited<ReturnType<typeof wsClient>>;

/** Checks the side was sent nothing more: its next message answers this round trip. */
async function silent(side: WsSide): Promise<void> {
  side.send({ t: "relay", link: linkId(), data: "sync" });
  assert.deepEqual(await side.next(), { t: "error", code: "not-on-link" });
}

/**
 * Waits until the server has read the side's answer to a ping it sent: the side answers on
 * receipt, so its pong goes out before the second round trip's message.
 */
async function ponged(side: WsSide): Promise<void> {
  await silent(side);
  await silent(side);
}

/** Waits until `ready` holds, for the server's handling of a close that sends nothing. */
async function until(ready: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + NEXT_TIMEOUT_MS;
  while (!ready()) {
    assert.ok(Date.now() < deadline, `${what} never happened`);
    await new Promise((done) => setTimeout(done, 5));
  }
}

/**
 * Pairs a host and a guest on a fresh link, has the host report `path`, and returns both with
 * the attempt and, when it armed, each side's resume token.
 */
async function pairAndReport(
  t: { after(fn: () => void): void },
  url: string,
  path: "direct" | "stun" | "relay" | "failed" = "direct",
  options: {
    hostPong?: boolean;
    turn?: boolean;
    headers?: Record<string, string>;
    owner?: string;
  } = {},
) {
  const link = linkId();
  const turn = options.turn ?? false;
  const { headers = {}, owner } = options;
  const host = await wsClient(t, url, { autoPong: options.hostPong ?? true, headers });
  host.send({ t: "host", links: [link], turn, owner });
  const guest = await wsClient(t, url, { headers });
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  const joined = { t: "joined", link, attempt, iceServers: [], turn };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  // Nothing is armed at joined.
  await silent(guest);
  host.send({ t: "path", link, path });
  let hostToken: string | undefined;
  let guestToken: string | undefined;
  if (path !== "failed") {
    const [toHost, toGuest] = [await host.next(), await guest.next()];
    assert.ok(toHost.t === "resume" && toGuest.t === "resume", "the attempt was not armed");
    for (const answer of [toHost, toGuest]) {
      assert.equal(answer.link, link);
      assert.equal(answer.attempt, attempt);
    }
    hostToken = toHost.token;
    guestToken = toGuest.token;
  }
  return { link, attempt, host, guest, hostToken, guestToken };
}

test("arms an attempt at the sender's open path and gives each side its own token (0033)", async (t) => {
  const { url, lines } = await holdServer(t);
  for (const path of ["direct", "stun", "relay"] as const) {
    const { host, guest, link, hostToken, guestToken } = await pairAndReport(t, url, path);
    assert.match(hostToken ?? "", /^[A-Za-z0-9_-]{22}$/);
    assert.match(guestToken ?? "", /^[A-Za-z0-9_-]{22}$/);
    assert.notEqual(hostToken, guestToken);
    // A second report for the same attempt makes no new tokens.
    host.send({ t: "path", link, path });
    await silent(host);
    await silent(guest);
    for (const line of lines) {
      assert.ok(!line.includes(hostToken ?? "") && !line.includes(guestToken ?? ""), line);
    }
  }
});

test("arms nothing on a failed path or without a bound guest (0033)", async (t) => {
  const { url } = await holdServer(t);
  // A failed path: a guest that drops is gone at once, as before 0033.
  const failed = await pairAndReport(t, url, "failed");
  await silent(failed.host);
  await silent(failed.guest);
  failed.guest.socket.terminate();
  assert.deepEqual(await failed.host.next(), { t: "left", link: failed.link });

  // No guest: the report comes after a short transfer's guest already left.
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  host.send({ t: "path", link, path: "direct" });
  await silent(host);
  const guest = await wsClient(t, url);
  guest.send({ t: "join", link, attempt: linkId() });
  assert.equal((await guest.next()).t, "joined");
  assert.equal((await host.next()).t, "joined");
  guest.socket.terminate();
  assert.deepEqual(await host.next(), { t: "left", link });
});

test("holds a side only after a close with no frame, 1006, and not after 1000, 1001, 4000 or a policy close (0033)", async (t) => {
  const holds = holdTimers(t);
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const closes: [string, (side: WsSide) => void, boolean][] = [
    ["1000", (side) => side.socket.close(1000), false],
    // A page whose tab closes sends 1001.
    ["1001", (side) => side.socket.close(1001), false],
    ["4000", (side) => side.socket.close(4000), false],
    ["1006", (side) => side.socket.terminate(), true],
    // A message the server can't parse ends the socket with 1008.
    ["1008", (side) => side.socket.send("not json"), false],
  ];
  for (const [code, close, held] of closes) {
    for (const side of ["guest", "host"] as const) {
      const pair = await pairAndReport(t, url);
      const other = side === "guest" ? pair.host : pair.guest;
      const gone = side === "guest" ? { t: "left", link: pair.link } : { t: "host-gone" };
      close(pair[side]);
      if (held) {
        await until(() => holds().running === 1, `${side} ${code}'s hold`);
        await silent(other);
        holds.end();
      }
      assert.deepEqual(await other.next(), gone);
    }
  }
  assert.deepEqual(holds(), { started: 2, running: 0 });
});

test("frees an armed attempt at once when the server ends a socket for a missed ping (0033)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const heartbeatMs = 1000;
  const { url } = await holdServer(t, { heartbeatMs });
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await wsClient(t, url, { autoPong: false });
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  assert.equal((await host.next()).t, "joined");
  host.send({ t: "path", link, path: "direct" });
  assert.equal((await host.next()).t, "resume");
  t.mock.timers.tick(heartbeatMs);
  // The host answers its ping; the guest sends none.
  await ponged(host);
  t.mock.timers.tick(heartbeatMs);
  // No later heartbeat and no takeover time: the server ended it, so nothing is held.
  assert.deepEqual(await host.next(), { t: "left", link });
});

test("frees an armed attempt at once when the server ends a socket that stopped reading (0033)", {}, async (t) => {
  const relay = await bufferedRelay(t);
  relay.host.send({ t: "path", link: relay.link, path: "direct" });
  assert.equal((await relay.host.next()).t, "resume");
  relay.guest.pause();
  await relay.flood(500);
  assert.ok(relay.events.includes("relay-dropped"), "the guest's queue never reached the limit");
  // The default hold is 30 s, so a `left` within starve()'s 10 s comes from no hold.
  await starve(relay);
});

test("keeps a held sender's link from everyone else and its guest bound (0033)", async (t) => {
  const { url, lines, has } = await holdServer(t);
  const { link, attempt, host, guest } = await pairAndReport(t, url);
  host.socket.terminate();
  await until(() => has("host-closed"), "the host's close");

  // Another socket can't host the link, and no one else can join it.
  const other = await wsClient(t, url);
  other.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await other.next(), { t: "error", code: "already-hosted" });
  const stranger = await wsClient(t, url);
  stranger.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await stranger.next(), { t: "refused", reason: "busy" });
  stranger.send({ t: "join", link, attempt });
  assert.deepEqual(await stranger.next(), { t: "refused", reason: "busy" });

  // The guest's repeated join is refused as busy and it stays bound.
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  guest.send({ t: "join", link: linkId(), attempt });
  assert.deepEqual(await guest.next(), { t: "error", code: "already-joined" });

  // Its relays to the held sender are dropped.
  guest.send({ t: "relay", link, data: "eA" });
  await until(() => has("relay-dropped"), "a dropped relay");
  await silent(guest);
  assert.ok(!has("host-gone"), "the held sender's guest was told host-gone");
  assert.deepEqual(
    lines.filter((line) => line.includes("host-closed")),
    [JSON.stringify({ event: "host-closed", links: 1 })],
  );
});

test("keeps a held guest's link from everyone else and tells the sender nothing (0033)", async (t) => {
  const { url, has } = await holdServer(t);
  const { link, attempt, host, guest } = await pairAndReport(t, url);
  guest.socket.terminate();
  // The server took the close once the sender's relays to the guest are dropped.
  const dropped = () => {
    host.send({ t: "relay", link, data: "eA" });
    return has("relay-dropped");
  };
  await until(dropped, "a dropped relay");

  const stranger = await wsClient(t, url);
  stranger.send({ t: "join", link, attempt });
  assert.deepEqual(await stranger.next(), { t: "refused", reason: "busy" });
  // The relays sent while waiting never reached anyone, and no left came.
  await silent(host);
  assert.ok(!has("left"), "the held guest's sender was told left");
});

test("ends a hold that runs out with the messages and lines of the close before 0033", async (t) => {
  const takeoverMs = 100;
  const { url, lines } = await holdServer(t, { takeoverMs });
  const sender = await pairAndReport(t, url);
  const before = lines.length;
  sender.host.socket.terminate();
  assert.deepEqual(await sender.guest.next(), { t: "host-gone" });
  const short6 = sender.link.slice(0, 6);
  assert.deepEqual(lines.slice(before), [
    JSON.stringify({ event: "host-closed", links: 1 }),
    JSON.stringify({ event: "host-gone", link: short6 }),
  ]);
  // The link is free: another socket hosts it, and the old guest joins it again as a first join.
  const next = await wsClient(t, url);
  next.send({ t: "host", links: [sender.link], turn: false });
  await silent(next);
  sender.guest.send({ t: "join", link: sender.link, attempt: sender.attempt });
  assert.equal((await sender.guest.next()).t, "joined");
  assert.equal((await next.next()).t, "joined");

  const recipient = await pairAndReport(t, url);
  const mark = lines.length;
  recipient.guest.socket.terminate();
  assert.deepEqual(await recipient.host.next(), { t: "left", link: recipient.link });
  assert.deepEqual(lines.slice(mark), [
    JSON.stringify({ event: "left", link: recipient.link.slice(0, 6) }),
  ]);
  const newcomer = await wsClient(t, url);
  newcomer.send({ t: "join", link: recipient.link, attempt: linkId() });
  assert.equal((await newcomer.next()).t, "joined");
});

test("ends a hold early when the attempt ends on the other side (0033)", async (t) => {
  const { url, lines } = await holdServer(t);
  const count = (event: string) => lines.filter((line) => JSON.parse(line).event === event).length;
  /** Pairs, drops the guest with no close frame and waits until the server holds it. */
  const heldGuest = async () => {
    const pair = await pairAndReport(t, url);
    const dropped = count("relay-dropped");
    pair.guest.socket.terminate();
    const held = () => {
      pair.host.send({ t: "relay", link: pair.link, data: "eA" });
      return count("relay-dropped") > dropped;
    };
    await until(held, "the guest's hold");
    await silent(pair.host);
    return pair;
  };
  /** Checks that another socket can host the link at once. */
  const hostable = async (link: string) => {
    const next = await wsClient(t, url);
    next.send({ t: "host", links: [link], turn: false });
    await silent(next);
  };

  // The sender refuses the held guest's attempt: the guest leaves as at its close.
  const refused = await heldGuest();
  refused.host.send({ t: "refuse", link: refused.link, attempt: refused.attempt, reason: "used" });
  assert.deepEqual(await refused.host.next(), { t: "left", link: refused.link });
  const after = await wsClient(t, url);
  after.send({ t: "join", link: refused.link, attempt: linkId() });
  assert.equal((await after.next()).t, "joined");

  // The sender stops hosting the link.
  const unhosted = await heldGuest();
  unhosted.host.send({ t: "host", links: [], turn: false });
  assert.deepEqual(await unhosted.host.next(), { t: "left", link: unhosted.link });
  await hostable(unhosted.link);

  // The sender's page leaves with 1000.
  const closed = await heldGuest();
  const left = count("left");
  closed.host.socket.close(1000);
  await until(() => count("left") > left, "the held guest's release");
  await hostable(closed.link);

  // The guest's page leaves with 1000 while the sender's side is held.
  const sender = await pairAndReport(t, url);
  const hostClosed = count("host-closed");
  sender.host.socket.terminate();
  await until(() => count("host-closed") > hostClosed, "the sender's close");
  const guestLeft = count("left");
  sender.guest.socket.close(1000);
  await until(() => count("left") > guestLeft, "the guest's close");
  await hostable(sender.link);
});

test("never holds a side past the heartbeat that would have ended its socket (0033)", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const heartbeatMs = 1000;
  // The hold itself would last far longer than the heartbeats below.
  const { url, lines } = await holdServer(t, { heartbeatMs, takeoverMs: 60 * heartbeatMs });
  const count = (event: string) => lines.filter((line) => JSON.parse(line).event === event).length;

  // A page that answered its last ping is ended at the second heartbeat, as an open socket is.
  const answered = await pairAndReport(t, url);
  answered.host.socket.terminate();
  await until(() => count("host-closed") === 1, "the host's close");
  t.mock.timers.tick(heartbeatMs);
  await ponged(answered.guest);
  t.mock.timers.tick(heartbeatMs);
  assert.deepEqual(await answered.guest.next(), { t: "host-gone" });

  // A page that left the last ping unanswered is ended at the next heartbeat.
  const quiet = await pairAndReport(t, url, "direct", { hostPong: false });
  t.mock.timers.tick(heartbeatMs);
  // The guest answers its ping, so only the host is behind.
  await ponged(quiet.guest);
  quiet.host.socket.terminate();
  await until(() => count("host-closed") === 2, "the host's close");
  t.mock.timers.tick(heartbeatMs);
  assert.deepEqual(await quiet.guest.next(), { t: "host-gone" });

  // So a held side is forgotten within two heartbeats of its page's last sign of life.
  assert.ok(2 * HEARTBEAT_MS <= 60_000 && TAKEOVER_MS <= 2 * HEARTBEAT_MS);
});

// The tests below take an armed attempt over with its resume token (decision 0033).

/** Sends `resume` and returns the new token, or fails if the server refused it. */
async function resumeWith(
  side: Pick<WsSide, "send" | "next">,
  link: string,
  attempt: string,
  token: string | undefined,
): Promise<string> {
  side.send({ t: "resume", link, attempt, token });
  const answer = await side.next();
  assert.ok(answer.t === "resume" && answer.link === link && answer.attempt === attempt);
  assert.ok(answer.token, "the resume was refused");
  assert.match(answer.token, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(answer.token, token);
  return answer.token;
}

/** Sends `resume` and checks the server refused it with nothing but the link and attempt. */
async function refusedWith(
  side: Pick<WsSide, "send" | "next">,
  link: string,
  attempt: string,
  token: string | undefined,
): Promise<void> {
  side.send({ t: "resume", link, attempt, token });
  assert.deepEqual(await side.next(), { t: "resume", link, attempt });
}

/** Drops a pair's side with no close frame (1006) and waits until the server holds it. */
async function holdSide(
  pair: Awaited<ReturnType<typeof pairAndReport>>,
  side: "host" | "guest",
  lines: string[],
): Promise<void> {
  const count = (event: string) => lines.filter((line) => JSON.parse(line).event === event).length;
  const [event, other] =
    side === "host" ? ["host-closed", pair.guest] : ["relay-dropped", pair.host];
  const before = count(event);
  pair[side].socket.terminate();
  // A host's close is logged; a guest's shows once relays to it are dropped.
  await until(() => {
    if (side === "guest") {
      other.send({ t: "relay", link: pair.link, data: "eA" });
    }
    return count(event) > before;
  }, `the ${side}'s hold`);
  await silent(other);
}

/** A takeoverMs no test outlasts, and no other timer's delay, so holdTimers can find its timers. */
const LONG_HOLD_MS = 3_600_000;

/**
 * Counts the LONG_HOLD_MS timers started and running; `end()` runs the running ones in start
 * order, and `end(n)` only those among the first n started.
 */
function holdTimers(t: TestContext) {
  const set = t.mock.method(globalThis, "setTimeout").mock;
  const clear = t.mock.method(globalThis, "clearTimeout").mock;
  const started = () => set.calls.filter((call) => call.arguments[1] === LONG_HOLD_MS);
  const running = () => {
    const cleared = new Set<unknown>(clear.calls.map((call) => call.arguments[0]));
    return started().filter((call) => !cleared.has(call.result));
  };
  const end = (first?: number) => {
    for (const call of started().slice(0, first)) {
      if (running().includes(call)) {
        clearTimeout(call.result);
        call.arguments[0]();
      }
    }
  };
  return Object.assign(() => ({ started: started().length, running: running().length }), { end });
}

test("lets a new socket take the recipient's side back, once per token (0033)", async (t) => {
  const holds = holdTimers(t);
  const { url, lines, has } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const pair = await pairAndReport(t, url);
  await holdSide(pair, "guest", lines);
  const back = await wsClient(t, url);
  const token = await resumeWith(back, pair.link, pair.attempt, pair.guestToken);
  // No joined on a recipient's takeover, and the binding works both ways.
  await silent(back);
  await silent(pair.host);
  pair.host.send({ t: "relay", link: pair.link, data: "b2ZmZXI" });
  assert.deepEqual(await back.next(), { t: "relay", link: pair.link, data: "b2ZmZXI" });
  back.send({ t: "relay", link: pair.link, data: "YW5zd2Vy" });
  assert.deepEqual(await pair.host.next(), { t: "relay", link: pair.link, data: "YW5zd2Vy" });
  // The used token is spent; the new one takes the side again.
  const third = await wsClient(t, url);
  await refusedWith(third, pair.link, pair.attempt, pair.guestToken);
  const closed = new Promise<number>((done) => back.socket.once("close", done));
  await resumeWith(third, pair.link, pair.attempt, token);
  // The still-open socket that had the side is ended, and gets no left or host-gone.
  assert.equal(await closed, 1006);
  // The takeover stopped the hold, so no left can follow.
  assert.deepEqual(holds(), { started: 1, running: 0 });
  await silent(pair.host);
  assert.ok(!has("left") && !has("host-gone"), lines.join("\n"));
  assert.equal(lines.filter((line) => line.includes('"resumed"')).length, 2);
  for (const line of lines) {
    assert.ok(!line.includes(pair.attempt) && !line.includes(token), line);
  }
});

test("lets a new socket take the sender's side back and restarts only when the recipient asked (0033)", async (t) => {
  const holds = holdTimers(t);
  const { url, lines, has } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const { link, attempt, guest, ...pair } = await pairAndReport(t, url, "direct", { turn: true });
  await holdSide({ link, attempt, guest, ...pair }, "host", lines);
  const back = await wsClient(t, url);
  const token = await resumeWith(back, link, attempt, pair.hostToken);
  // The recipient didn't ask, so nobody hears anything more.
  await silent(back);
  await silent(guest);
  guest.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await back.next(), { t: "relay", link, data: "eA" });
  // Until the new socket sends host, the attempt keeps the old socket's relay choice.
  const joined = (turn: boolean) => ({ t: "joined", link, attempt, iceServers: [], turn });
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), joined(true));
  assert.deepEqual(await back.next(), joined(true));
  back.send({ t: "host", links: [link], turn: false });
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), joined(false));
  assert.deepEqual(await back.next(), joined(false));

  // Held again, the recipient asks; the takeover then restarts with joined to both.
  back.socket.terminate();
  await until(() => lines.filter((line) => line.includes("host-closed")).length === 2, "close");
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  const again = await wsClient(t, url);
  await resumeWith(again, link, attempt, token);
  assert.deepEqual(await guest.next(), joined(false));
  assert.deepEqual(await again.next(), joined(false));
  // Each takeover stopped its hold, so no host-gone can follow.
  assert.deepEqual(holds(), { started: 2, running: 0 });
  await silent(guest);
  assert.ok(!has("host-gone") && !has("left"), lines.join("\n"));
});

test("takes over a still-open sender socket at once, freeing its idle links and holding its others (0033)", async (t) => {
  // No heartbeat runs, so only the takeover can end the old socket.
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { url, lines } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const [link, idle, other] = [linkId(), linkId(), linkId()];
  // A sender whose network went: its socket stays open on the server and answers nothing.
  const old = await wsClient(t, url, { autoPong: false });
  old.send({ t: "host", links: [link, idle, other], turn: false });
  const tokens = new Map<string, string>();
  const guests = new Map<string, WsSide>();
  for (const each of [link, other]) {
    const guest = await wsClient(t, url);
    guest.send({ t: "join", link: each, attempt: each });
    assert.equal((await guest.next()).t, "joined");
    assert.equal((await old.next()).t, "joined");
    old.send({ t: "path", link: each, path: "direct" });
    const answer = await old.next();
    assert.ok(answer.t === "resume" && answer.token);
    tokens.set(each, answer.token);
    assert.equal((await guest.next()).t, "resume");
    guests.set(each, guest);
  }
  let closed: number | undefined;
  old.socket.once("close", (code) => {
    closed = code;
  });
  const back = await wsClient(t, url);
  await resumeWith(back, link, link, tokens.get(link));
  await until(() => closed !== undefined, "the old socket's close");
  assert.equal(closed, 1006);
  // The old socket's idle link is free at once; its other armed attempt is held.
  const third = await wsClient(t, url);
  third.send({ t: "host", links: [idle], turn: false });
  await silent(third);
  third.send({ t: "host", links: [idle, other], turn: false });
  assert.deepEqual(await third.next(), { t: "error", code: "already-hosted" });
  await silent(guests.get(other) as WsSide);
  await silent(guests.get(link) as WsSide);
  assert.ok(!lines.some((line) => line.includes("host-gone")), lines.join("\n"));
  // And that held attempt can be taken over too, by a socket that already hosts other links.
  await resumeWith(back, other, other, tokens.get(other));
});

test("restarts at a sender's takeover when the recipient asked while the old socket still looked open (0033)", async (t) => {
  const { url } = await holdServer(t);
  const { link, attempt, host, guest, hostToken } = await pairAndReport(t, url);
  const joined = { t: "joined", link, attempt, iceServers: [], turn: false };
  // The sender's network went, but its socket still looks open: the joined goes to it, unanswered.
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  const closed = new Promise<number>((done) => host.socket.once("close", done));
  const back = await wsClient(t, url);
  await resumeWith(back, link, attempt, hostToken);
  assert.equal(await closed, 1006);
  // The takeover restarts, as the recipient asked and nobody answered.
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await back.next(), joined);
});

test("restarts nothing at a sender's takeover once the sender answered the recipient's join (0033)", async (t) => {
  const { url, lines } = await holdServer(t);
  const { link, attempt, host, guest, hostToken } = await pairAndReport(t, url);
  guest.send({ t: "join", link, attempt });
  assert.equal((await guest.next()).t, "joined");
  assert.equal((await host.next()).t, "joined");
  // The sender answers with its restart offer.
  host.send({ t: "relay", link, data: "b2ZmZXI" });
  assert.deepEqual(await guest.next(), { t: "relay", link, data: "b2ZmZXI" });
  await holdSide({ link, attempt, host, guest, hostToken, guestToken: undefined }, "host", lines);
  const back = await wsClient(t, url);
  await resumeWith(back, link, attempt, hostToken);
  await silent(back);
  await silent(guest);
});

test("a sender whose recipient quit while both sockets were down frees its link at once with its token (0214)", async (t) => {
  const holds = holdTimers(t);
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  for (const stillOpen of [false, true]) {
    const { link, attempt, host, guest, hostToken } = await pairAndReport(t, url);
    assert.ok(hostToken);
    if (!stillOpen) {
      host.socket.terminate();
      guest.socket.terminate();
      await until(() => holds().running === 2, "both holds");
    }
    const stranger = await wsClient(t, url);
    stranger.send({ t: "host", links: [link], turn: false });
    assert.deepEqual(await stranger.next(), { t: "error", code: "already-hosted" });

    const back = await wsClient(t, url);
    back.send({ t: "resume", link, attempt, token: hostToken });
    const answer = await back.next();
    assert.ok(answer.t === "resume" && answer.token, "the server gave the link back");
    back.send({ t: "host", links: [link], turn: false });
    back.send({ t: "refuse", link, attempt, reason: "drop" });
    if (!stillOpen) {
      assert.deepEqual(await back.next(), { t: "left", link });
    }
    await silent(back);

    const next = await wsClient(t, url);
    const joined = { t: "joined", link, attempt: linkId(), iceServers: [], turn: false };
    next.send({ t: "join", link, attempt: joined.attempt });
    assert.deepEqual(await next.next(), joined);
    assert.deepEqual(await back.next(), joined);
  }
});

test("a recipient's quit that reaches the server first spends the sender's token, so its old socket keeps the link (0214)", async (t) => {
  const { url, lines } = await holdServer(t);
  const { link, attempt, host, guest, hostToken } = await pairAndReport(t, url);
  guest.socket.close(1000);
  assert.deepEqual(await host.next(), { t: "left", link });

  const back = await wsClient(t, url);
  await refusedWith(back, link, attempt, hostToken);
  const hosts = { t: "host", links: [link], turn: false } as const;
  back.send(hosts);
  assert.deepEqual(await back.next(), { t: "error", code: "already-hosted" });
  const next = await wsClient(t, url);
  next.send({ t: "join", link, attempt: linkId() });
  assert.equal((await next.next()).t, "joined", "with the old socket");
  await silent(back);

  host.socket.terminate();
  assert.deepEqual(await next.next(), { t: "host-gone" });
  await until(() => lines.some((line) => JSON.parse(line).event === "host-closed"), "its close");
  back.send(hosts);
  await silent(back);
});

test("refuses a resume that may not take a side and changes nothing (0033)", async (t) => {
  const { url, lines } = await holdServer(t);
  const pair = await pairAndReport(t, url);
  const elsewhere = await pairAndReport(t, url);
  const { link, attempt } = pair;
  const stranger = await wsClient(t, url);
  // A wrong token, another link's token, the right token for another link or another attempt.
  await refusedWith(stranger, link, attempt, linkId());
  await refusedWith(stranger, link, attempt, elsewhere.guestToken);
  await refusedWith(stranger, elsewhere.link, elsewhere.attempt, pair.guestToken);
  await refusedWith(stranger, link, linkId(), pair.guestToken);
  // The side's own socket, a hosting socket on the recipient's side, a recipient on the sender's.
  await refusedWith(pair.guest, link, attempt, pair.guestToken);
  await refusedWith(pair.host, link, attempt, pair.hostToken);
  await refusedWith(pair.host, link, attempt, pair.guestToken);
  await refusedWith(pair.guest, link, attempt, pair.hostToken);
  await refusedWith(elsewhere.host, link, attempt, pair.guestToken);
  // A socket bound as a recipient to another link, on either side.
  await refusedWith(elsewhere.guest, link, attempt, pair.guestToken);
  await refusedWith(elsewhere.guest, link, attempt, pair.hostToken);
  // A socket that hosts only other links can't take the recipient's side.
  const hosting = await wsClient(t, url);
  hosting.send({ t: "host", links: [linkId()], turn: false });
  await refusedWith(hosting, link, attempt, pair.guestToken);

  // An attempt never armed.
  const plain = linkId();
  const plainHost = await wsClient(t, url);
  plainHost.send({ t: "host", links: [plain], turn: false });
  const plainGuest = await wsClient(t, url);
  plainGuest.send({ t: "join", link: plain, attempt: plain });
  assert.equal((await plainGuest.next()).t, "joined");
  await refusedWith(stranger, plain, plain, pair.guestToken);

  // Nothing changed: both sides still talk, and the genuine tokens still work.
  pair.host.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await pair.guest.next(), { t: "relay", link, data: "eA" });
  await holdSide(pair, "guest", lines);
  const back = await wsClient(t, url);
  await resumeWith(back, link, attempt, pair.guestToken);

  // An attempt that ended: the sender refused it.
  pair.host.send({ t: "refuse", link, attempt, reason: "used" });
  assert.deepEqual(await back.next(), { t: "refused", reason: "used" });
  await refusedWith(await wsClient(t, url), link, attempt, pair.hostToken);

  // A hold that ran out, on its own server: the hold above must outlast a busy machine.
  const short = await holdServer(t, { takeoverMs: 1 });
  const expired = await pairAndReport(t, short.url);
  expired.host.socket.terminate();
  assert.deepEqual(await expired.guest.next(), { t: "host-gone" });
  const late = await wsClient(t, short.url);
  await refusedWith(late, expired.link, expired.attempt, expired.hostToken);

  const refusals = [...lines, ...short.lines].filter((line) => line.includes("resume-refused"));
  assert.equal(refusals.length, 15);
  for (const line of refusals) {
    assert.match(line, /^\{"event":"resume-refused","link":"[A-Za-z0-9_-]{6}"\}$/);
  }
});

test("charges the restart after a takeover to the link's pairings (0033)", async (t) => {
  const { url, lines } = await holdServer(t, { limits: { pairingsPerLink: 2 } });
  const pair = await pairAndReport(t, url);
  const { link, attempt, guest } = pair;
  const joined = { t: "joined", link, attempt, iceServers: [], turn: false };
  /** Holds the sender's side, has the recipient ask, and takes the side over with `token`. */
  const takeOver = async (side: WsSide, token: string | undefined) => {
    await holdSide({ ...pair, host: side }, "host", lines);
    guest.send({ t: "join", link, attempt });
    assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
    const back = await wsClient(t, url);
    return { back, token: await resumeWith(back, link, attempt, token) };
  };
  // The first join and this restart use the window's two pairings.
  const first = await takeOver(pair.host, pair.hostToken);
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await first.back.next(), joined);
  // The next restart is over the cap: the recipient hears busy and stays bound.
  const second = await takeOver(first.back, first.token);
  assert.deepEqual(await guest.next(), { t: "refused", reason: "busy" });
  await silent(second.back);
  guest.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await second.back.next(), { t: "relay", link, data: "eA" });
});

test("keeps an emailed link's binding through the sender's takeover (0033)", async (t) => {
  const { url, mails, lines } = await mailServer(t);
  const link = linkId();
  // A ws client, so its socket can drop with no close frame.
  const host = await wsClient(t, url, { mail: true });
  host.send({ t: "host", links: [link], turn: true });
  const mark = await emailLink(host, link);
  const guest = await connect(url, true);
  const token = await tokenFor(guest, host, link, mails, mark);
  const attempt = await mailJoin(guest, host, link, token);
  host.send({ t: "path", link, path: "direct" });
  const armed = await host.next();
  assert.ok(armed.t === "resume" && armed.token);
  assert.equal((await guest.next()).t, "resume");
  host.socket.terminate();
  await until(() => lines.some((line) => line.includes("host-closed")), "the host's close");
  const back = await connectFrom(t, url, "192.0.2.9");
  await resumeWith(back, link, attempt, armed.token);
  back.send({ t: "host", links: [link], turn: true });
  // The recipient's repeated join still needs, and takes, its email token.
  guest.send({ t: "join", link, attempt });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });
  guest.send({ t: "join", link, attempt, token });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: true };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await back.next(), joined);
  assert.notEqual(await gateOf(await connect(url, true), link, mark), "");
  assert.ok(!lines.some((line) => line.includes("host-gone")));
});

test("hands TURN to a taken-over attempt once the new socket grants it in turnLinks (0033, 0036)", async (t) => {
  const { url } = await relayUpServer(t);
  const link = linkId();
  const host = await connect(url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await connect(url);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, false, true);
  host.send({ t: "path", link, path: "direct" });
  const armed = await host.next();
  assert.ok(armed.t === "resume" && armed.token);
  assert.equal((await guest.next()).t, "resume");
  // A new socket takes the sender's side, then allows the relay for this link alone.
  const back = await connect(url);
  await resumeWith(back, link, attempt, armed.token);
  assert.equal(await host.closed, 1006);
  back.send({ t: "host", links: [link], turn: false, turnLinks: [link] });
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, back], link, attempt, true, false);
});

// The tests below park a request page's join until a sender hosts its link (decision 0074).

/** Sends a join that waits and checks it was parked: the server answers nothing (0074). */
async function park(side: WsSide, link: string, attempt: string): Promise<void> {
  side.send({ t: "join", link, attempt, wait: true });
  await silent(side);
}

/**
 * Sends a join that waits until it parks, for a close the server handles with no message or log
 * line: until then each try is refused as busy.
 */
async function parkOnceFree(side: WsSide, link: string, attempt: string): Promise<void> {
  for (let tries = 0; ; tries += 1) {
    side.send({ t: "join", link, attempt, wait: true });
    side.send({ t: "relay", link: linkId(), data: "sync" });
    const answer = await side.next();
    if (answer.t === "error") {
      assert.deepEqual(answer, { t: "error", code: "not-on-link" });
      return;
    }
    assert.deepEqual(answer, { t: "refused", reason: "busy" });
    assert.deepEqual(await side.next(), { t: "error", code: "not-on-link" });
    assert.ok(tries < 400, "the park never freed");
    await new Promise((done) => setTimeout(done, 5));
  }
}

test("parks a waiting join for a link nobody hosts and pairs it when a sender hosts the link (0074)", async (t) => {
  const { url, lines } = await holdServer(t, { limits: { pairingsPerLink: 1 } });
  const link = linkId();
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await park(guest, link, attempt);
  assert.deepEqual(lines, [
    JSON.stringify({ event: "parked", link: link.slice(0, 6) }),
    JSON.stringify({ event: "error", code: "not-on-link" }),
  ]);

  const host = await wsClient(t, url);
  const before = lines.length;
  host.send({ t: "host", links: [link], turn: false });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: false };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  assert.deepEqual(
    lines.slice(before).map((line) => JSON.parse(line).event),
    ["host", "joined"],
  );
  // The parked guest is now bound: it relays to the sender.
  guest.send({ t: "relay", link, data: "aGk" });
  assert.deepEqual(await host.next(), { t: "relay", link, data: "aGk" });
  // The pairing counted toward pairingsPerLink (1 here), so the next guest is busy.
  guest.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  const next = await wsClient(t, url);
  next.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await next.next(), { t: "refused", reason: "busy" });
});

test("parks a waiting join during warm-up, while a plain join still gets starting and then unknown (0018, 0074)", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { url } = await holdServer(t, { startingMs: 1000 });
  const link = linkId();
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await park(guest, link, attempt);
  const plain = await wsClient(t, url);
  plain.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await plain.next(), { t: "refused", reason: "starting" });
  t.mock.timers.tick(1000);
  plain.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await plain.next(), { t: "refused", reason: "unknown" });
  // The park outlives the window.
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await guest.next(), { t: "joined", link, attempt, iceServers: [], turn: false });
});

test("keeps one parked join per link and refuses a second as busy until the first closes (0074)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  await park(first, link, linkId());
  const second = await wsClient(t, url);
  const attempt = linkId();
  second.send({ t: "join", link, attempt, wait: true });
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });
  assert.equal(
    lines.at(-1),
    JSON.stringify({ event: "refused", link: link.slice(0, 6), reason: "busy" }),
  );
  first.close();
  await parkOnceFree(second, link, attempt);
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await second.next(), {
    t: "joined",
    link,
    attempt,
    iceServers: [],
    turn: false,
  });
});

test("frees a parked join's link and park slot when its socket closes, with nothing logged (0074)", async (t) => {
  const { url, lines } = await holdServer(t, { limits: { parkedPerAddress: 1 } });
  for (const how of ["close", "terminate"] as const) {
    // Random, so its logged prefix differs from that of every linkId().
    const link = randomBytes(16).toString("base64url");
    const parked = await wsClient(t, url);
    await park(parked, link, linkId());
    // The address's one park slot is taken.
    const probe = await wsClient(t, url);
    const other = linkId();
    probe.send({ t: "join", link: other, attempt: linkId(), wait: true });
    assert.deepEqual(await probe.next(), { t: "refused", reason: "busy" });
    const before = lines.length;
    // close() sends 1000; terminate() leaves the server a close with no frame (1006).
    parked.socket[how]();
    await parkOnceFree(probe, other, linkId());
    assert.ok(
      lines.slice(before).every((line) => !line.includes(link.slice(0, 6))),
      lines.slice(before).join("\n"),
    );
    const host = await wsClient(t, url);
    host.send({ t: "host", links: [link], turn: false });
    await silent(host);
    // The probe pairs, which frees the slot before the next round's park.
    host.send({ t: "host", links: [link, other], turn: false });
    assert.equal((await host.next()).t, "joined");
  }
});

test("caps parked joins per address and frees a slot when a parked join pairs (0074)", async (t) => {
  const { url, lines } = await holdServer(t, { limits: { parkedPerAddress: 1 } });
  const [link, other] = [linkId(), linkId()];
  const first = await wsClient(t, url);
  const attempt = linkId();
  await park(first, link, attempt);
  const second = await wsClient(t, url);
  second.send({ t: "join", link: other, attempt: linkId(), wait: true });
  assert.deepEqual(await second.next(), { t: "refused", reason: "busy" });
  assert.equal(
    lines.at(-1),
    JSON.stringify({ event: "refused", link: other.slice(0, 6), reason: "busy" }),
  );
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await host.next(), { t: "joined", link, attempt, iceServers: [], turn: false });
  await park(second, other, linkId());
});

test("gives a parked socket wrong-role on host, already-joined on join, not-on-link on relay and a refused resume (0074)", async (t) => {
  const { url } = await holdServer(t);
  // An armed attempt whose recipient token the parked socket holds.
  const armed = await pairAndReport(t, url, "direct");
  const link = linkId();
  const attempt = linkId();
  const parked = await wsClient(t, url);
  await park(parked, link, attempt);
  parked.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await parked.next(), { t: "error", code: "wrong-role" });
  for (const join of [
    { t: "join", link, attempt, wait: true },
    { t: "join", link, attempt },
    { t: "join", link: armed.link, attempt: linkId() },
  ]) {
    parked.send(join);
    assert.deepEqual(await parked.next(), { t: "error", code: "already-joined" });
  }
  parked.send({ t: "relay", link, data: "aGk" });
  assert.deepEqual(await parked.next(), { t: "error", code: "not-on-link" });
  await refusedWith(parked, armed.link, armed.attempt, armed.guestToken);
  // Still parked: a sender hosting the link pairs it.
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await parked.next(), {
    t: "joined",
    link,
    attempt,
    iceServers: [],
    turn: false,
  });
});

test("pairs a waiting join for a hosted link at once and refuses one for a bound link as busy (0074)", async (t) => {
  const { url, has } = await holdServer(t);
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await wsClient(t, url);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt, wait: true });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: false };
  assert.deepEqual(await guest.next(), joined);
  assert.deepEqual(await host.next(), joined);
  const late = await wsClient(t, url);
  late.send({ t: "join", link, attempt: linkId(), wait: true });
  assert.deepEqual(await late.next(), { t: "refused", reason: "busy" });
  assert.ok(!has("parked"));
});

test("sends turn-up to both when a parked join pairs with a sender that allows no relay while one is up (0036, 0074)", async (t) => {
  const { url } = await holdServer(t, { relayUp: () => true });
  const link = linkId();
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await park(guest, link, attempt);
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  await heardJoined([guest, host], link, attempt, false, true);
});

test("refuses a parked join as busy when its link is past pairingsPerLink as it is hosted (0074)", async (t) => {
  const { url, lines } = await holdServer(t, { limits: { pairingsPerLink: 1 } });
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await wsClient(t, url);
  guest.send({ t: "join", link, attempt: linkId() });
  assert.equal((await guest.next()).t, "joined");
  host.close();
  assert.deepEqual(await guest.next(), { t: "host-gone" });
  const parked = await wsClient(t, url);
  await park(parked, link, linkId());
  const again = await wsClient(t, url);
  again.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await parked.next(), { t: "refused", reason: "busy" });
  assert.equal(
    lines.at(-1),
    JSON.stringify({ event: "refused", link: link.slice(0, 6), reason: "busy" }),
  );
  await silent(again);
  // The park ended: the socket may park again on another link.
  await park(parked, linkId(), linkId());
});

test("does not park a paired guest again after its sender leaves (0074)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await park(guest, link, attempt);
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  assert.equal((await guest.next()).t, "joined");
  assert.equal((await host.next()).t, "joined");
  host.close();
  assert.deepEqual(await guest.next(), { t: "host-gone" });
  const back = await wsClient(t, url);
  back.send({ t: "host", links: [link], turn: false });
  await silent(back);
  await silent(guest);
});

test("refuses a waiting join as busy on a link whose sender's side is held (0033, 0074)", async (t) => {
  const { url, lines, has } = await holdServer(t);
  const pair = await pairAndReport(t, url);
  await holdSide(pair, "host", lines);
  const late = await wsClient(t, url);
  late.send({ t: "join", link: pair.link, attempt: linkId(), wait: true });
  assert.deepEqual(await late.next(), { t: "refused", reason: "busy" });
  assert.ok(!has("parked"));
});

test("pairs a parked join with a sender that allows the relay for its link, with no turn-up (0036, 0074)", async (t) => {
  const { url } = await holdServer(t, { relayUp: () => true });
  const link = linkId();
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await park(guest, link, attempt);
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: true });
  const joined = { t: "joined", link, attempt, iceServers: [], turn: true };
  for (const side of [guest, host]) {
    assert.deepEqual(await side.next(), joined);
    // A turn-up would arrive before the answer to this round trip.
    await silent(side);
  }
});

test("leaves a parked socket the server is closing parked and pairs nothing with it (0074)", async (t) => {
  const { url, has } = await holdServer(t);
  const link = linkId();
  const guest = await wsClient(t, url);
  await park(guest, link, linkId());
  // The guest stops reading, so it never answers the server's close frame and its socket stays
  // in the close handshake, not yet closed, while the sender hosts.
  guest.socket.pause();
  guest.socket.send("not json");
  await until(() => has("bad-message"), "the server's policy close");
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  await silent(host);
  assert.ok(!has("joined"));
});

// The tests below pair several senders with a group link's card at once (decision 0118).

/** Sends a group link's waiting join and checks it was parked: the server answers nothing. */
async function groupPark(side: WsSide, link: string, attempt: string): Promise<void> {
  side.send({ t: "join", link, attempt, wait: true, group: true });
  await silent(side);
}

/** Sends a group link's waiting join and checks it paired with `host` at once. */
async function groupJoin(side: WsSide, host: WsSide, link: string, attempt: string): Promise<void> {
  side.send({ t: "join", link, attempt, wait: true, group: true });
  await heardJoined([side, host], link, attempt, false, false);
}

/** Hosts `link` on a new socket, which must pair with the parked `card` at once. */
async function extraHost(
  t: { after(fn: () => void): void },
  url: string,
  card: WsSide,
  link: string,
  attempt: string,
): Promise<WsSide> {
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  await heardJoined([card, host], link, attempt, false, false);
  return host;
}

/** Checks every log line names a link only by its first 6 characters, never an internal key. */
function prefixesOnly(lines: string[]): void {
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.ok(!line.includes("/"), line);
    const { link } = JSON.parse(line);
    assert.ok(link === undefined || /^[A-Za-z0-9_-]{6}$/.test(link), line);
  }
}

test("pairs a second sender with a group join parked on a hosted link, each pair on its own (0118)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  const oneAttempt = linkId();
  await groupJoin(one, first, link, oneAttempt);
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);
  const second = await extraHost(t, url, two, link, twoAttempt);

  // Relays stay within each pair, both ways, and carry the link ID.
  second.send({ t: "relay", link, data: "dHdv" });
  assert.deepEqual(await two.next(), { t: "relay", link, data: "dHdv" });
  first.send({ t: "relay", link, data: "b25l" });
  assert.deepEqual(await one.next(), { t: "relay", link, data: "b25l" });
  two.send({ t: "relay", link, data: "YmFjaw" });
  assert.deepEqual(await second.next(), { t: "relay", link, data: "YmFjaw" });
  one.send({ t: "relay", link, data: "aGk" });
  assert.deepEqual(await first.next(), { t: "relay", link, data: "aGk" });
  await silent(first);
  await silent(one);

  // A path report arms only the reporting sender's pair.
  second.send({ t: "path", link, path: "direct" });
  for (const side of [second, two]) {
    const armed = await side.next();
    assert.ok(armed.t === "resume" && armed.link === link && armed.attempt === twoAttempt);
  }
  await silent(first);
  await silent(one);

  // A refusal reaches only the refusing sender's guest, and a repeated host keeps the pairing.
  second.send({ t: "host", links: [link], turn: false });
  await silent(second);
  second.send({ t: "refuse", link, attempt: oneAttempt, reason: "used" });
  await silent(one);
  second.send({ t: "refuse", link, attempt: twoAttempt, reason: "used" });
  assert.deepEqual(await two.next(), { t: "refused", reason: "used" });
  await silent(one);

  // A guest that leaves is told only to its own sender.
  one.close();
  assert.deepEqual(await first.next(), { t: "left", link });
  await silent(second);
  prefixesOnly(lines);
});

test("parks a group join on a bound link while a join without group still gets busy (0118)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  await groupJoin(one, host, link, linkId());
  const plain = await wsClient(t, url);
  plain.send({ t: "join", link, attempt: linkId(), wait: true });
  assert.deepEqual(await plain.next(), { t: "refused", reason: "busy" });
  const before = lines.length;
  await groupPark(await wsClient(t, url), link, linkId());
  assert.deepEqual(lines.slice(before, before + 1), [
    JSON.stringify({ event: "parked", link: link.slice(0, 6) }),
  ]);
  // A link still holds one parked join.
  const third = await wsClient(t, url);
  third.send({ t: "join", link, attempt: linkId(), wait: true, group: true });
  assert.deepEqual(await third.next(), { t: "refused", reason: "busy" });
});

test("answers already-hosted to a second host of a link whose join isn't a group's (0118, 0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await wsClient(t, url);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt, wait: true });
  await heardJoined([guest, host], link, attempt, false, false);
  const late = await wsClient(t, url);
  late.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await late.next(), { t: "error", code: "already-hosted" });
  // The guest that leaves goes back to the one sender the link has.
  guest.close();
  assert.deepEqual(await host.next(), { t: "left", link });
  const back = await wsClient(t, url);
  const again = linkId();
  back.send({ t: "join", link, attempt: again, wait: true });
  await heardJoined([back, host], link, again, false, false);
  await silent(late);
});

/** Hosts `link` on a new socket, which must wait in the link's line: the server answers nothing. */
async function lineUp(
  t: { after(fn: () => void): void },
  url: string,
  link: string,
): Promise<WsSide> {
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  await silent(host);
  return host;
}

test("a group join after a silent sender goes to the next in line, also when the silent one hosts again (0218)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const mute = await wsClient(t, url);
  mute.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  await groupJoin(one, mute, link, linkId());
  const second = await lineUp(t, url, link);
  const third = await lineUp(t, url, link);
  one.close();
  assert.deepEqual(await mute.next(), { t: "left", link });
  // The same `host` again keeps a sender's place, and leaving and hosting anew gets the last one.
  mute.send({ t: "host", links: [link], turn: false });
  await silent(mute);
  mute.send({ t: "host", links: [], turn: false });
  mute.send({ t: "host", links: [link], turn: false });
  await silent(mute);
  second.send({ t: "host", links: [link], turn: false });
  await silent(second);

  const two = await wsClient(t, url);
  await groupJoin(two, second, link, linkId());
  const three = await wsClient(t, url);
  await groupJoin(three, third, link, linkId());
  // Alone with no guest, the silent sender gets its next turn.
  await groupJoin(await wsClient(t, url), mute, link, linkId());
  prefixesOnly(lines);
});

test("a fifth sender gets the first place that four senders let go without delivering leave (0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const senders: WsSide[] = [];
  const joins: WsSide[] = [];
  for (let i = 0; i < 4; i += 1) {
    const card = await wsClient(t, url);
    const attempt = linkId();
    await groupPark(card, link, attempt);
    senders.push(await extraHost(t, url, card, link, attempt));
    joins.push(card);
  }
  const fifth = await lineUp(t, url, link);
  for (const [i, card] of joins.entries()) {
    card.close();
    assert.deepEqual(await senders[i]?.next(), { t: "left", link });
  }
  await groupJoin(await wsClient(t, url), fifth, link, linkId());
});

test("a closed group link's join pairs with each sender until it has relayed to it once (0227)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  /** A closed link's join, waiting on the link, and the attempt it pairs under. */
  const closedJoin = async () => {
    const side = await wsClient(t, url);
    const attempt = linkId();
    side.send({ t: "join", link, attempt, wait: true, group: true, closed: true });
    await silent(side);
    return { side, attempt };
  };
  const tell = async (side: WsSide, host: WsSide) => {
    side.send({ t: "relay", link, data: "sealed" });
    assert.deepEqual(await host.next(), { t: "relay", link, data: "sealed" });
  };
  const leave = async (side: WsSide, host: WsSide) => {
    side.close();
    assert.deepEqual(await host.next(), { t: "left", link });
  };
  // What the open group's own join relayed counts for nothing.
  const open = await wsClient(t, url);
  const first = linkId();
  await groupPark(open, link, first);
  const old = await extraHost(t, url, open, link, first);
  await tell(open, old);
  await leave(open, old);
  // A sender that nothing was relayed to is paired again.
  const one = await wsClient(t, url);
  const second = linkId();
  one.send({ t: "join", link, attempt: second, wait: true, group: true, closed: true });
  await heardJoined([one, old], link, second, false, false);
  await leave(one, old);
  const again = await wsClient(t, url);
  const attempt = linkId();
  again.send({ t: "join", link, attempt, wait: true, group: true, closed: true });
  await heardJoined([again, old], link, attempt, false, false);
  await tell(again, old);
  await leave(again, old);

  // Told, it stays on the link, as one from before the record does, and gets no other closed join.
  const two = await closedJoin();
  old.send({ t: "host", links: [link], turn: false });
  await silent(two.side);
  await silent(old);
  const late = await extraHost(t, url, two.side, link, two.attempt);
  await tell(two.side, late);
  await leave(two.side, late);

  // One that lets go and hosts again, as at Submit, is told again.
  const three = await closedJoin();
  old.send({ t: "host", links: [], turn: false });
  old.send({ t: "host", links: [link], turn: false });
  await heardJoined([three.side, old], link, three.attempt, false, false);
  await tell(three.side, old);
  await leave(three.side, old);

  // An open group's join still takes the senders that were told.
  await groupJoin(await wsClient(t, url), late, link, linkId());
  prefixesOnly(lines);
});

test("a closed group link's join gets busy, not a sender already told, when the others are used up (0218, 0227)", async (t) => {
  const { url } = await holdServer(t, { limits: { pairingsPerLink: 2 } });
  const link = linkId();
  const first = await wsClient(t, url);
  const attempt = linkId();
  await groupPark(first, link, attempt);
  const usedUp = await extraHost(t, url, first, link, attempt);
  first.close();
  assert.deepEqual(await usedUp.next(), { t: "left", link });
  const open = await wsClient(t, url);
  await groupJoin(open, usedUp, link, linkId());
  const fresh = await lineUp(t, url, link);
  open.close();
  assert.deepEqual(await usedUp.next(), { t: "left", link });

  const closed = { t: "join", link, wait: true, group: true, closed: true } as const;
  const one = await wsClient(t, url);
  const told = linkId();
  one.send({ ...closed, attempt: told });
  await heardJoined([one, fresh], link, told, false, false);
  one.send({ t: "relay", link, data: "sealed" });
  assert.deepEqual(await fresh.next(), { t: "relay", link, data: "sealed" });
  one.close();
  assert.deepEqual(await fresh.next(), { t: "left", link });

  const two = await wsClient(t, url);
  two.send({ ...closed, attempt: linkId() });
  assert.deepEqual(await two.next(), { t: "refused", reason: "busy" });
});

test("a sender that refused with turn goes first in line for the new join, once per turn (0036, 0218)", async (t) => {
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const asked = await wsClient(t, url);
  asked.send({ t: "host", links: [link], turn: false });
  const card = await wsClient(t, url);
  const first = linkId();
  await groupJoin(card, asked, link, first);
  const next = await lineUp(t, url, link);

  asked.send({ t: "refuse", link, attempt: first, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });
  const second = linkId();
  await groupJoin(card, asked, link, second);

  asked.send({ t: "refuse", link, attempt: second, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });
  await groupJoin(card, next, link, linkId());
});

test("a sender that refused its guest for another reason than turn goes last in line (0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const card = await wsClient(t, url);
  const attempt = linkId();
  await groupJoin(card, first, link, attempt);
  const next = await lineUp(t, url, link);
  first.send({ t: "refuse", link, attempt, reason: "used" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "used" });
  await groupJoin(card, next, link, linkId());
  await groupJoin(await wsClient(t, url), first, link, linkId());
});

test("a sender that refuses a join without group with turn goes last in line (0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const mute = await wsClient(t, url);
  mute.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  await groupJoin(one, mute, link, linkId());
  const next = await lineUp(t, url, link);
  one.close();
  assert.deepEqual(await mute.next(), { t: "left", link });

  const accomplice = await wsClient(t, url);
  const attempt = linkId();
  accomplice.send({ t: "join", link, attempt });
  await heardJoined([accomplice, mute], link, attempt, false, false);
  mute.send({ t: "refuse", link, attempt, reason: "turn" });
  assert.deepEqual(await accomplice.next(), { t: "refused", reason: "turn" });
  await groupJoin(await wsClient(t, url), next, link, linkId());
});

test("a group join passes a sender whose pairings are used up, and gets busy when no other is free (0218)", async (t) => {
  const { url } = await holdServer(t, {
    takeoverMs: LONG_HOLD_MS,
    limits: { pairingsPerLink: 1 },
  });
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  await groupJoin(await wsClient(t, url), first, link, linkId());
  const card = await wsClient(t, url);
  const attempt = linkId();
  await groupPark(card, link, attempt);
  const usedUp = await extraHost(t, url, card, link, attempt);
  usedUp.send({ t: "refuse", link, attempt, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });

  card.send({ t: "join", link, attempt: linkId(), wait: true, group: true });
  assert.deepEqual(await card.next(), { t: "refused", reason: "busy" });
  const waiting = await lineUp(t, url, link);
  await groupJoin(card, waiting, link, linkId());
});

test("a join without group takes the link's first sender, and the next one once that left (0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const card = await wsClient(t, url);
  await groupJoin(card, first, link, linkId());
  const second = await lineUp(t, url, link);
  const third = await lineUp(t, url, link);
  card.close();
  assert.deepEqual(await first.next(), { t: "left", link });

  const plain = await wsClient(t, url);
  const attempt = linkId();
  plain.send({ t: "join", link, attempt, wait: true });
  await heardJoined([plain, first], link, attempt, false, false);
  first.close();
  assert.deepEqual(await plain.next(), { t: "host-gone" });
  const again = linkId();
  plain.send({ t: "join", link, attempt: again, wait: true });
  await heardJoined([plain, second], link, again, false, false);
  // One sender at a time: a second join without `group` never reaches the third.
  const late = await wsClient(t, url);
  late.send({ t: "join", link, attempt: linkId(), wait: true });
  assert.deepEqual(await late.next(), { t: "refused", reason: "busy" });
  await silent(third);
});

test("a sender that comes while another waits for its refused guest gets the parked join (0218)", async (t) => {
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const asked = await wsClient(t, url);
  asked.send({ t: "host", links: [link], turn: false });
  const card = await wsClient(t, url);
  const attempt = linkId();
  await groupJoin(card, asked, link, attempt);
  const parked = await wsClient(t, url);
  const parkedAttempt = linkId();
  await groupPark(parked, link, parkedAttempt);
  asked.send({ t: "refuse", link, attempt, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });
  await extraHost(t, url, parked, link, parkedAttempt);
  await groupJoin(card, asked, link, linkId());
});

test("a sender back with its owner keeps its place in line, and goes last when it had a guest (0215, 0218)", async (t) => {
  const { url } = await holdServer(t);
  const link = linkId();
  const [muteOwner, waitingOwner] = [linkId(), linkId()];
  const mute = await wsClient(t, url);
  mute.send({ t: "host", links: [link], turn: false, owner: muteOwner });
  const one = await wsClient(t, url);
  await groupJoin(one, mute, link, linkId());
  const waiting = await wsClient(t, url);
  waiting.send({ t: "host", links: [link], turn: false, owner: waitingOwner });
  await silent(waiting);
  const behind = await lineUp(t, url, link);

  const waitingBack = await wsClient(t, url);
  waitingBack.send({ t: "host", links: [link], turn: false, owner: waitingOwner });
  await silent(waitingBack);
  // The silent sender ends its own pairing by coming back, which gains it nothing.
  const muteBack = await wsClient(t, url);
  muteBack.send({ t: "host", links: [link], turn: false, owner: muteOwner });
  await silent(muteBack);
  assert.deepEqual(await one.next(), { t: "host-gone" });

  for (const next of [waitingBack, behind, muteBack]) {
    await groupJoin(await wsClient(t, url), next, link, linkId());
  }
});

test("a sender that refused with turn and is back with its owner still goes first, once (0036, 0215, 0218)", async (t) => {
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const owner = linkId();
  const asked = await wsClient(t, url);
  asked.send({ t: "host", links: [link], turn: false, owner });
  const card = await wsClient(t, url);
  const first = linkId();
  await groupJoin(card, asked, link, first);
  const next = await lineUp(t, url, link);
  asked.send({ t: "refuse", link, attempt: first, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });

  const back = await wsClient(t, url);
  back.send({ t: "host", links: [link], turn: false, owner });
  await silent(back);
  const second = linkId();
  await groupJoin(card, back, link, second);
  back.send({ t: "refuse", link, attempt: second, reason: "turn" });
  assert.deepEqual(await card.next(), { t: "refused", reason: "turn" });
  await groupJoin(card, next, link, linkId());
});

test("a link stays a group's while its only guest is held and after it resumed (0033, 0218)", async (t) => {
  const { url, lines } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const guest = await wsClient(t, url);
  const attempt = linkId();
  await groupJoin(guest, host, link, attempt);
  host.send({ t: "path", link, path: "direct" });
  const [toHost, toGuest] = [await host.next(), await guest.next()];
  assert.ok(toHost.t === "resume" && toGuest.t === "resume");
  const [hostToken, guestToken] = [toHost.token, toGuest.token];
  await holdSide({ link, attempt, host, guest, hostToken, guestToken }, "guest", lines);
  const whileHeld = await lineUp(t, url, link);
  const back = await wsClient(t, url);
  await resumeWith(back, link, attempt, guestToken);
  await lineUp(t, url, link);
  await groupJoin(await wsClient(t, url), whileHeld, link, linkId());
});

test("answers already-hosted to a host of a group link that has hostsPerLink hosts (0118)", async (t) => {
  assert.ok(LIMITS.hostsPerLink > LIMITS.socketsPerAddress, "one address can't fill a line");
  const { url } = await holdServer(t, { limits: { hostsPerLink: 2 } });
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  await groupJoin(await wsClient(t, url), first, link, linkId());
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);
  await extraHost(t, url, two, link, twoAttempt);
  const three = await wsClient(t, url);
  await groupPark(three, link, linkId());
  const late = await wsClient(t, url);
  late.send({ t: "host", links: [link], turn: false });
  assert.deepEqual(await late.next(), { t: "error", code: "already-hosted" });
  await silent(late);
  await silent(three);
});

test("pairs a parked group join with a sender whose guest left or was refused (0118)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  const oneAttempt = linkId();
  await groupJoin(one, first, link, oneAttempt);
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);
  const second = await extraHost(t, url, two, link, twoAttempt);

  // The first sender refuses its guest: the parked join pairs with it.
  const three = await wsClient(t, url);
  const threeAttempt = linkId();
  await groupPark(three, link, threeAttempt);
  first.send({ t: "refuse", link, attempt: oneAttempt, reason: "used" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "used" });
  await heardJoined([three, first], link, threeAttempt, false, false);

  // The extra sender's guest leaves: the next parked join pairs with it.
  const four = await wsClient(t, url);
  const fourAttempt = linkId();
  await groupPark(four, link, fourAttempt);
  two.close();
  assert.deepEqual(await second.next(), { t: "left", link });
  await heardJoined([four, second], link, fourAttempt, false, false);

  // With no parked join, a sender left with no guest pairs with the next group join at once.
  four.close();
  assert.deepEqual(await second.next(), { t: "left", link });
  await groupJoin(await wsClient(t, url), second, link, linkId());
  prefixesOnly(lines);
});

test("lets an extra pair's sender and recipient each resume on a new socket (0118)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  await groupJoin(one, first, link, linkId());
  const two = await wsClient(t, url);
  const attempt = linkId();
  await groupPark(two, link, attempt);
  const second = await extraHost(t, url, two, link, attempt);
  second.send({ t: "path", link, path: "direct" });
  const [toHost, toGuest] = [await second.next(), await two.next()];
  assert.ok(toHost.t === "resume" && toGuest.t === "resume");

  const backHost = await wsClient(t, url);
  await resumeWith(backHost, link, attempt, toHost.token);
  two.send({ t: "relay", link, data: "aGk" });
  assert.deepEqual(await backHost.next(), { t: "relay", link, data: "aGk" });
  const backGuest = await wsClient(t, url);
  await resumeWith(backGuest, link, attempt, toGuest.token);
  backHost.send({ t: "relay", link, data: "YmFjaw" });
  assert.deepEqual(await backGuest.next(), { t: "relay", link, data: "YmFjaw" });
  // The first pair is untouched.
  first.send({ t: "relay", link, data: "b25l" });
  assert.deepEqual(await one.next(), { t: "relay", link, data: "b25l" });
  prefixesOnly(lines);
});

test("keeps a group join parked when a sender lets go of the link while its guest is held (0033, 0118)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const host = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  await groupJoin(one, host, link, linkId());
  host.send({ t: "path", link, path: "direct" });
  assert.equal((await host.next()).t, "resume");
  assert.equal((await one.next()).t, "resume");
  one.socket.terminate();
  await until(() => {
    host.send({ t: "relay", link, data: "eA" });
    return lines.some((line) => line.includes("relay-dropped"));
  }, "the guest's hold");
  await silent(host);
  // A held guest counts as a guest, so the next group join parks.
  const two = await wsClient(t, url);
  const attempt = linkId();
  await groupPark(two, link, attempt);
  host.send({ t: "host", links: [], turn: false });
  assert.deepEqual(await host.next(), { t: "left", link });
  await silent(two);
  await extraHost(t, url, two, link, attempt);
});

test("leaves a sender whose guest was refused with turn for that guest's new join, then frees it (0036, 0118)", async (t) => {
  const waits = holdTimers(t);
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  const oneAttempt = linkId();
  await groupJoin(one, first, link, oneAttempt);
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);

  // The sender grants the relay and refuses with turn: the parked join stays parked, and the
  // refused page's new join pairs with the same sender.
  first.send({ t: "host", links: [link], turn: false, turnLinks: [link] });
  first.send({ t: "refuse", link, attempt: oneAttempt, reason: "turn" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "turn" });
  await silent(two);
  const again = linkId();
  one.send({ t: "join", link, attempt: again, wait: true, group: true });
  for (const side of [one, first]) {
    const joined = await side.next();
    assert.ok(joined.t === "joined" && joined.attempt === again && joined.turn === true);
  }
  await silent(two);

  // A second refusal gets its own full wait: the first refusal's takeoverMs ending frees nothing.
  first.send({ t: "refuse", link, attempt: again, reason: "turn" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "turn" });
  waits.end(1);
  await silent(two);
  // Nor does a `host` the sender repeats meanwhile.
  first.send({ t: "host", links: [link], turn: false, turnLinks: [link] });
  await silent(two);
  const last = linkId();
  one.send({ t: "join", link, attempt: last, wait: true, group: true });
  for (const side of [one, first]) {
    const joined = await side.next();
    assert.ok(joined.t === "joined" && joined.attempt === last && joined.turn === true);
  }
  await silent(two);

  // A refused page that never comes back leaves the sender to the parked join once takeoverMs ends.
  first.send({ t: "refuse", link, attempt: last, reason: "turn" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "turn" });
  await silent(two);
  waits.end();
  for (const side of [two, first]) {
    const joined = await side.next();
    assert.ok(joined.t === "joined" && joined.attempt === twoAttempt);
  }
});

/** Parks a closed group link's join on a link whose every sender has a guest. */
async function closedPark(side: WsSide, link: string, attempt: string): Promise<void> {
  side.send({ t: "join", link, attempt, wait: true, group: true, closed: true });
  await silent(side);
}

test("pairs a closed group link's join with its sender when it came just before the sender's refusal with turn (0227, 0254)", async (t) => {
  const { url, lines } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  for (const held of [false, true]) {
    const link = linkId();
    const host = await wsClient(t, url);
    host.send({ t: "host", links: [link], turn: false });
    const guest = await wsClient(t, url);
    const attempt = linkId();
    await groupJoin(guest, host, link, attempt);
    if (held) {
      host.send({ t: "path", link, path: "direct" });
      const [toHost, toGuest] = [await host.next(), await guest.next()];
      assert.ok(toHost.t === "resume" && toGuest.t === "resume");
      const [hostToken, guestToken] = [toHost.token, toGuest.token];
      await holdSide({ link, attempt, host, guest, hostToken, guestToken }, "guest", lines);
    }

    // The card took the last submission, its receipt was lost, and the card keeps its socket (0124).
    const closed = await wsClient(t, url);
    const answers = linkId();
    await closedPark(closed, link, answers);
    host.send({ t: "refuse", link, attempt, reason: "turn" });
    if (held) {
      assert.deepEqual(await host.next(), { t: "left", link });
    } else {
      assert.deepEqual(await guest.next(), { t: "refused", reason: "turn" });
    }
    await heardJoined([closed, host], link, answers, false, false);
  }
});

test("a parked join with closed doesn't take a sender from the recipient of a link for one person (0118, 0254)", async (t) => {
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const sender = await wsClient(t, url);
  sender.send({ t: "host", links: [link], turn: false });
  const recipient = await wsClient(t, url);
  const attempt = linkId();
  recipient.send({ t: "join", link, attempt });
  await heardJoined([recipient, sender], link, attempt, false, false);
  const stranger = await wsClient(t, url);
  await closedPark(stranger, link, linkId());

  sender.send({ t: "refuse", link, attempt, reason: "turn" });
  assert.deepEqual(await recipient.next(), { t: "refused", reason: "turn" });
  await silent(stranger);
  const again = linkId();
  recipient.send({ t: "join", link, attempt: again });
  await heardJoined([recipient, sender], link, again, false, false);
  await silent(stranger);
});

test("a closed group link's join leaves alone a sender whose wait after turn still runs (0118, 0254)", async (t) => {
  const waits = holdTimers(t);
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const one = await wsClient(t, url);
  const oneAttempt = linkId();
  await groupPark(one, link, oneAttempt);
  const first = await extraHost(t, url, one, link, oneAttempt);
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);
  const second = await extraHost(t, url, two, link, twoAttempt);
  first.send({ t: "refuse", link, attempt: oneAttempt, reason: "turn" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "turn" });
  await groupJoin(one, first, link, linkId());

  const closed = await wsClient(t, url);
  const answers = linkId();
  await closedPark(closed, link, answers);
  second.send({ t: "refuse", link, attempt: twoAttempt, reason: "turn" });
  assert.deepEqual(await two.next(), { t: "refused", reason: "turn" });
  await heardJoined([closed, second], link, answers, false, false);
  waits.end();
  for (const side of [one, first, closed, second]) {
    await silent(side);
  }
});

test("a new sender pairs with the parked join at once when the one that refused with turn is gone (0118)", async (t) => {
  const { url } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  const link = linkId();
  const first = await wsClient(t, url);
  first.send({ t: "host", links: [link], turn: false });
  const one = await wsClient(t, url);
  const oneAttempt = linkId();
  await groupJoin(one, first, link, oneAttempt);
  const two = await wsClient(t, url);
  const twoAttempt = linkId();
  await groupPark(two, link, twoAttempt);
  first.send({ t: "refuse", link, attempt: oneAttempt, reason: "turn" });
  assert.deepEqual(await one.next(), { t: "refused", reason: "turn" });
  first.send({ t: "host", links: [], turn: false });
  await silent(two);

  await extraHost(t, url, two, link, twoAttempt);
});

// The tests below take links back with the sender's own secret, `owner` (decision 0215).

/** Whether the server ended a side's socket without a close frame, as at a takeover. */
function endedBy(side: WsSide): () => boolean {
  let code: number | undefined;
  side.socket.once("close", (closed) => {
    code = closed;
  });
  return () => code === 1006;
}

test("gives a sender its link back from its old socket at once, before anyone opened it and with a recipient on it (0215)", async (t) => {
  const { url, lines } = await holdServer(t);
  for (const opened of [false, true]) {
    const [link, owner] = [linkId(), linkId()];
    const hosts = { t: "host", links: [link], turn: false, owner };
    const old = await wsClient(t, url);
    old.send(hosts);
    await silent(old);
    const ended = endedBy(old);
    const guest = await wsClient(t, url);
    if (opened) {
      guest.send({ t: "join", link, attempt: linkId() });
      assert.equal((await guest.next()).t, "joined");
    }
    const back = await wsClient(t, url);
    back.send(hosts);
    await silent(back);
    await until(ended, "the old socket's end");
    if (opened) {
      assert.deepEqual(await guest.next(), { t: "host-gone" });
    }
    const attempt = linkId();
    guest.send({ t: "join", link, attempt });
    await heardJoined([guest, back], link, attempt, false, false);
    assert.ok(!lines.some((line) => line.includes(owner)));
  }
});

test("a sender with its owner gets its link back although the recipient's quit spent its token (0215)", async (t) => {
  const { url } = await holdServer(t);
  const owner = linkId();
  const { link, attempt, host, guest, hostToken } = await pairAndReport(t, url, "direct", {
    owner,
  });
  guest.socket.close(1000);
  assert.deepEqual(await host.next(), { t: "left", link });

  const back = await wsClient(t, url);
  await refusedWith(back, link, attempt, hostToken);
  back.send({ t: "host", links: [link], turn: false, owner });
  await silent(back);
  const next = await wsClient(t, url);
  const joined = linkId();
  next.send({ t: "join", link, attempt: joined });
  await heardJoined([next, back], link, joined, false, false);
});

test("answers already-hosted to a host with another owner, with none, or for a link hosted with none (0215)", async (t) => {
  const { url } = await holdServer(t);
  for (const [held, asked] of [
    [linkId(), linkId()],
    [linkId(), undefined],
    [undefined, linkId()],
    [undefined, undefined],
  ]) {
    const link = linkId();
    const host = await wsClient(t, url);
    host.send({ t: "host", links: [link], turn: false, owner: held });
    const other = await wsClient(t, url);
    other.send({ t: "host", links: [link], turn: false, owner: asked });
    assert.deepEqual(await other.next(), { t: "error", code: "already-hosted" });
    const guest = await wsClient(t, url);
    const attempt = linkId();
    guest.send({ t: "join", link, attempt });
    await heardJoined([guest, host], link, attempt, false, false);
  }
});

test("stops counting a socket before it takes its links from it by their owner (0204, 0215)", async (t) => {
  const [idle, active, owner] = [linkId(), linkId(), linkId()];
  const toHost = { t: "relay", link: active, data: "A".repeat(9000) };
  const toGuest = { t: "relay", link: idle, data: "A".repeat(4000) };
  const resume = { t: "resume", link: active, attempt: active, token: "A".repeat(22) };
  // Room for all four sockets below, but not for the `host-gone` as well.
  const queuedBytes =
    counted(toHost) +
    counted(toGuest) +
    counted(resume) +
    counted({ t: "hello", mail: false }) +
    40;
  const limited = await limitedServer(t, { queuedBytes });
  const url = `ws://127.0.0.1:${limited.port}/signal`;
  const old = await wsClient(t, url);
  old.send({ t: "host", links: [idle, active], turn: false, owner });
  const connected = once(limited.server, "connection");
  const waits = await wsClient(t, url);
  const [toWaits] = (await connected) as [Socket];
  waits.send({ t: "join", link: idle, attempt: idle });
  await heardJoined([waits, old], idle, idle, false, false);
  const receives = await wsClient(t, url);
  receives.send({ t: "join", link: active, attempt: active });
  await heardJoined([receives, old], active, active, false, false);
  old.send({ t: "path", link: active, path: "direct" });
  const armed = await old.next();
  assert.ok(armed.t === "resume");
  assert.equal((await receives.next()).t, "resume");
  receives.send(toHost);
  assert.deepEqual(await old.next(), toHost);
  // Its messages stay queued on the server, so the `host-gone` adds to what they count for.
  toWaits.cork();
  old.send(toGuest);
  await silent(old);

  const back = await wsClient(t, url);
  back.send({ t: "host", links: [idle], turn: false, owner });
  await once(old.socket, "close");
  // The old socket's armed attempt is held, as after a lost network, and not let go.
  await resumeWith(back, active, active, armed.token);
  toWaits.uncork();
  assert.deepEqual(await waits.next(), toGuest);
  assert.deepEqual(await waits.next(), { t: "host-gone" });
});

test("leaves an armed attempt to its token, whatever its sender's owner hosts (0215)", async (t) => {
  const { url, lines } = await holdServer(t, { takeoverMs: LONG_HOLD_MS });
  for (const dropped of [false, true]) {
    const owner = linkId();
    const pair = await pairAndReport(t, url, "direct", { owner });
    const { link, attempt, host, guest, hostToken } = pair;
    const idle = linkId();
    host.send({ t: "host", links: [link, idle], turn: false, owner });
    await silent(host);
    if (dropped) {
      await holdSide(pair, "host", lines);
    }
    const late = await wsClient(t, url);
    late.send({ t: "host", links: [link], turn: false, owner });
    assert.deepEqual(await late.next(), { t: "error", code: "already-hosted" });
    // Taking the idle link ends the old socket, which holds the attempt as any lost socket does.
    late.send({ t: "host", links: [link, idle], turn: false, owner });
    assert.deepEqual(await late.next(), { t: "error", code: "already-hosted" });
    await silent(late);
    await silent(guest);

    const back = await wsClient(t, url);
    await resumeWith(back, link, attempt, hostToken);
    back.send({ t: "host", links: [link, idle], turn: false, owner });
    await silent(back);
    back.send({ t: "relay", link, data: "eA" });
    assert.deepEqual(await guest.next(), { t: "relay", link, data: "eA" });
  }
});

test("a host sent again on the same socket with its owner keeps its recipient (0215)", async (t) => {
  const { url } = await holdServer(t);
  const [link, owner] = [linkId(), linkId()];
  const host = await wsClient(t, url);
  const guest = await wsClient(t, url);
  host.send({ t: "host", links: [link], turn: false, owner });
  await silent(host);
  const attempt = linkId();
  guest.send({ t: "join", link, attempt });
  await heardJoined([guest, host], link, attempt, false, false);
  host.send({ t: "host", links: [link], turn: false, owner });
  await silent(host);
  host.send({ t: "relay", link, data: "eA" });
  assert.deepEqual(await guest.next(), { t: "relay", link, data: "eA" });
});

test("gives each sender of a group link its own place back (0118, 0215)", async (t) => {
  const { url, lines } = await holdServer(t);
  const link = linkId();
  const owners = [linkId(), linkId()];
  const attempts = [linkId(), linkId()];
  const hosts: WsSide[] = [];
  const cards: WsSide[] = [];
  for (const [i, owner] of owners.entries()) {
    const card = await wsClient(t, url);
    const attempt = attempts[i] as string;
    await groupPark(card, link, attempt);
    const host = await wsClient(t, url);
    host.send({ t: "host", links: [link], turn: false, owner });
    await heardJoined([card, host], link, attempt, false, false);
    cards.push(card);
    hosts.push(host);
  }
  for (const i of [1, 0]) {
    const other = 1 - i;
    const back = await wsClient(t, url);
    back.send({ t: "host", links: [link], turn: false, owner: owners[i] });
    await silent(back);
    assert.deepEqual(await cards[i]?.next(), { t: "host-gone" });
    hosts[i] = back;
    await groupJoin(cards[i] as WsSide, back, link, linkId());
    hosts[other]?.send({ t: "relay", link, data: "eA" });
    assert.deepEqual(await cards[other]?.next(), { t: "relay", link, data: "eA" });
  }
  // Another owner takes nobody's place: it waits in line (0218).
  const third = await wsClient(t, url);
  third.send({ t: "host", links: [link], turn: false, owner: linkId() });
  await silent(third);
  await groupJoin(await wsClient(t, url), third, link, linkId());
  prefixesOnly(lines);
});

test("never moves an emailed link by its owner, so its binding holds until its old socket ends (0012, 0215)", async (t) => {
  const { url } = await mailServer(t);
  const [link, plain, owner] = [linkId(), linkId(), linkId()];
  const old = await wsClient(t, url, { mail: true });
  old.send({ t: "host", links: [link, plain], turn: true, owner });
  const mark = await emailLink(old, link);
  const back = await wsClient(t, url, { mail: true });
  back.send({ t: "host", links: [link], turn: true, owner });
  assert.deepEqual(await back.next(), { t: "error", code: "already-hosted" });
  const guest = await connect(url, true);
  assert.notEqual(await gateOf(guest, link, mark), "");
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "gate", link, to: "" });

  const ended = endedBy(old);
  back.send({ t: "host", links: [plain], turn: true, owner });
  await silent(back);
  await until(ended, "the old socket's end");
  guest.send({ t: "join", link, attempt: linkId() });
  assert.deepEqual(await guest.next(), { t: "refused", reason: "unknown" });
});
