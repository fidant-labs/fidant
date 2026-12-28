import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { createSocket, Socket } from "node:dgram";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createServer, getCACertificates, setDefaultCACertificates } from "node:tls";
import { commitFingerprint, sdpFingerprint } from "@fidant/transfer/check";
import { deriveSignalKey, openSignal } from "@fidant/transfer/keys";
import { createLink } from "@fidant/transfer/link";
import {
  createRecipientPeer,
  createSenderPeer,
  type Peer,
  type PeerOpenInfo,
  type PeerOptions,
} from "@fidant/transfer/peer";
import { parseSignalPayload } from "@fidant/transfer/peer-signal";
import { cleanup, initLogger } from "node-datachannel";
import { relaysReleased } from "./relay-release.ts";
import { NodeRTC } from "./rtc.ts";

// libdatachannel's threads keep the process alive until cleaned up.
after(() => cleanup());

const warnings: string[] = [];
initLogger("Warning", (_level, message) => warnings.push(message));

const newCertificate = () =>
  NodeRTC.generateCertificate({ name: "ECDSA", namedCurve: "P-256" } as EcKeyGenParams);

test("setLocalDescription() with no argument makes an offer with one sha-256 fingerprint", async () => {
  const pc = new NodeRTC({
    iceServers: [],
    certificates: [await newCertificate()],
  });
  try {
    pc.createDataChannel("fidant", { ordered: true });
    await pc.setLocalDescription();
    assert.equal(pc.localDescription?.type, "offer");
    assert.match(
      sdpFingerprint(pc.localDescription?.sdp ?? "") ?? "",
      /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/,
    );
  } finally {
    pc.close();
  }
});

test("an offer names no candidate, and they come out in the browser's form once the answer is applied", async () => {
  const [sender, recipient] = [new NodeRTC({ iceServers: [] }), new NodeRTC({ iceServers: [] })];
  try {
    const candidates: RTCIceCandidate[] = [];
    sender.onicecandidate = (event) => {
      if (event.candidate) {
        candidates.push(event.candidate);
      }
    };
    sender.createDataChannel("fidant", { ordered: true });
    // Real waits: a candidate that must not come. libdatachannel has gathered them by then.
    await setTimeout(100);
    await sender.setLocalDescription();
    const offer = { type: "offer" as const, sdp: sender.localDescription?.sdp ?? "" };
    assert.doesNotMatch(offer.sdp, /candidate/);
    await recipient.setRemoteDescription(offer);
    await recipient.setLocalDescription();
    await setTimeout(100);
    assert.equal(candidates.length, 0);
    await sender.setRemoteDescription({
      type: "answer",
      sdp: recipient.localDescription?.sdp ?? "",
    });
    assert.ok(candidates[0]);
    assert.match(candidates[0].candidate, /^candidate:/);
    assert.equal(candidates[0].sdpMid, "0");
    assert.match(sender.localDescription?.sdp ?? "", /^a=candidate:/m);
    assert.match(recipient.localDescription?.sdp ?? "", /^a=candidate:/m);
  } finally {
    sender.close();
    recipient.close();
  }
});

test("no connection shares its port with another program's IPv4 socket", async () => {
  // Stands in for those programs: by itself, macOS gives 6 in 100 connections one of these ports.
  const others = await Promise.all(
    Array.from({ length: 1000 }, async () => {
      const socket = createSocket("udp4").bind();
      await once(socket, "listening");
      return socket;
    }),
  );
  const taken = new Set(others.map((socket) => socket.address().port));
  const connection = async () =>
    new NodeRTC({ iceServers: [], certificates: [await newCertificate()] });
  const portOf = async (pc: RTCPeerConnection) => {
    const port = () => / UDP \d+ \S+ (\d+) typ host/.exec(pc.localDescription?.sdp ?? "")?.[1];
    await until(() => port() !== undefined);
    return Number(port());
  };
  const ports: number[] = [];
  try {
    for (let i = 0; i < 60; i++) {
      const [sender, recipient] = [await connection(), await connection()];
      try {
        sender.createDataChannel("fidant");
        await sender.setLocalDescription();
        await recipient.setRemoteDescription(sender.localDescription as RTCSessionDescription);
        await recipient.setLocalDescription();
        await sender.setRemoteDescription(recipient.localDescription as RTCSessionDescription);
        ports.push(await portOf(sender), await portOf(recipient));
      } finally {
        sender.close();
        recipient.close();
      }
    }
  } finally {
    for (const socket of others) {
      socket.close();
    }
  }
  assert.ok(ports.every((port) => port > 0));
  assert.deepEqual(
    ports.filter((port) => taken.has(port)),
    [],
  );
});

test("a second connection with the same certificate works while the first is open", async () => {
  const certificates = [await newCertificate()];
  const pcs = [new NodeRTC({ iceServers: [], certificates })];
  try {
    pcs[0]?.createDataChannel("fidant");
    const second = new NodeRTC({ iceServers: [], certificates });
    pcs.push(second);
    second.createDataChannel("fidant");
    await second.setLocalDescription();
    assert.ok(second.localDescription?.sdp.includes("m=application"));
  } finally {
    for (const pc of pcs) {
      pc.close();
    }
  }
});

test("each connection gets its own certificate", async () => {
  const fingerprints = [];
  for (let i = 0; i < 2; i++) {
    const certificate = await newCertificate();
    const pc = new NodeRTC({ iceServers: [], certificates: [certificate] });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    const fingerprint = sdpFingerprint(pc.localDescription?.sdp ?? "");
    assert.equal(fingerprint, certificate.getFingerprints()[0]?.value);
    fingerprints.push(fingerprint);
    pc.close();
  }
  assert.notEqual(fingerprints[0], fingerprints[1]);
});

// node-datachannel 0.33.7 can lose a connection whose recipient starts DTLS before the sender's ICE connects (FID-973); without the sender's candidates none does.
class NoCandidatesRTC extends NodeRTC {
  override async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    const sdp = (description.sdp ?? "").replace(/^a=candidate:.*\r?\n/gm, "");
    await super.setRemoteDescription({ ...description, sdp });
  }
  override async addIceCandidate(): Promise<void> {}
}

/** Pairs a sender and a recipient, each with its own options, until both channels open. */
async function pair(own: Partial<Record<"s" | "r", Partial<PeerOptions>>> = {}) {
  const { linkId, secret } = createLink("https://localhost");
  const signalKey = await deriveSignalKey(secret, linkId);
  const attempt = "A".repeat(22);
  const fromRecipient: Promise<unknown>[] = [];
  const peers: Partial<Record<"s" | "r", Peer>> = {};
  const opened = (side: "s" | "r") => {
    const { promise, resolve, reject } = Promise.withResolvers<[RTCDataChannel, PeerOpenInfo]>();
    peers[side] = (side === "s" ? createSenderPeer : createRecipientPeer)({
      signaling: {
        send(message) {
          if (message.t === "relay") {
            if (side === "r") {
              fromRecipient.push(openSignal(signalKey, linkId, attempt, "r", message.data));
            }
            void peers[side === "s" ? "r" : "s"]?.handleRelay(message.data);
          }
          return true;
        },
      },
      linkId,
      attempt,
      signalKey,
      iceServers: [],
      rtc: side === "r" ? NoCandidatesRTC : NodeRTC,
      ...own[side],
      onOpen: (channel, info) => resolve([channel, info]),
      onClose: (reason, detail) => reject(new Error(`${side} closed: ${reason} ${detail ?? ""}`)),
    });
    return promise;
  };
  const both = Promise.all([opened("r"), opened("s")]);
  const close = () => {
    peers.s?.close();
    peers.r?.close();
  };
  return { both, close, fromRecipient };
}

/** One STUN attribute, padded to four bytes. */
function attribute(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(value.length, 2);
  return Buffer.concat([head, value, Buffer.alloc(-value.length & 3)]);
}

/**
 * A UDP socket in place of a relay: it counts its packets, asks each Allocate for credentials
 * (401), and keeps the user of each one whose MESSAGE-INTEGRITY `password` gives. It gives that one
 * a relay address, held by the port it came from until a signed Refresh with lifetime 0.
 */
async function fakeRelay(password = "") {
  const socket = createSocket("udp4");
  const users = new Set<string>();
  const held = new Set<number>();
  let packets = 0;
  socket.on("message", (message, from) => {
    packets++;
    const method = message.readUInt16BE(0);
    // An answer. Answering it too would never end when it comes from another fake relay.
    if (method & 0x0100) {
      return;
    }
    const answer = (type: number, body: Buffer, key?: Buffer) => {
      const head = Buffer.from(message.subarray(0, 20));
      head.writeUInt16BE(type, 0);
      head.writeUInt16BE(body.length + (key ? 24 : 0), 2);
      const plain = Buffer.concat([head, body]);
      const mac = key && attribute(0x0008, createHmac("sha1", key).update(plain).digest());
      socket.send(mac ? Buffer.concat([plain, mac]) : plain, from.port, from.address);
    };
    let user: string | undefined;
    let lifetime: number | undefined;
    for (let at = 20; at + 4 <= message.length; ) {
      const [type, length] = [message.readUInt16BE(at), message.readUInt16BE(at + 2)];
      const value = message.subarray(at + 4, at + 4 + length);
      if (type === 0x0006) {
        user = value.toString();
      } else if (type === 0x000d) {
        lifetime = value.readUInt32BE();
      } else if (type === 0x0008) {
        const signed = Buffer.from(message.subarray(0, at));
        signed.writeUInt16BE(at + 4, 2);
        const key = createHash("md5").update(`${user}:test:${password}`).digest();
        if (user !== undefined && createHmac("sha1", key).update(signed).digest().equals(value)) {
          users.add(user);
          if (method === 0x0004 && lifetime === 0) {
            held.delete(from.port);
            answer(0x0104, attribute(0x000d, Buffer.alloc(4)), key);
          } else if (method === 0x0003) {
            held.add(from.port);
            // 127.0.0.1:9, XORed with the magic cookie.
            const address = Buffer.from("0001211b5e12a443", "hex");
            const body = [
              attribute(0x0016, address),
              attribute(0x0020, address),
              attribute(0x000d, Buffer.from([0, 0, 2, 88])),
            ];
            answer(0x0103, Buffer.concat(body), key);
          }
        }
        return;
      }
      at += 4 + length + (-length & 3);
    }
    const body = Buffer.concat([
      attribute(0x0009, Buffer.from([0, 0, 4, 1])),
      attribute(0x0014, Buffer.from("test")),
      attribute(0x0015, Buffer.from("nonce")),
    ]);
    answer(method | 0x0110, body);
  });
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  socket.unref();
  const at = `127.0.0.1:${socket.address().port}`;
  return {
    at,
    users,
    held,
    packets: () => packets,
    silence: () => socket.removeAllListeners("message"),
  };
}

const turn = (at: string, username = "u", credential = "c"): RTCIceServer[] => [
  { urls: [`turn:${at}?transport=udp`], username, credential },
];

async function until(done: () => boolean) {
  for (let i = 0; i < 150 && !done(); i++) {
    await setTimeout(20);
  }
}

test("a recipient commits to the fingerprint its answer carries, with no ICE role conflict", async () => {
  const { both, close, fromRecipient } = await pair();
  try {
    const [[channel, info], [, senderInfo]] = await both;
    assert.equal(channel.label, "fidant");
    assert.equal(await info.checkNumber, await senderInfo.checkNumber);
    const payloads = (await Promise.all(fromRecipient)).map((value) => parseSignalPayload(value));
    const commit = payloads.find((p) => p?.kind === "commit");
    const answer = payloads.find((p) => p?.kind === "answer");
    assert.ok(commit?.kind === "commit" && answer?.kind === "answer");
    assert.equal(commit.hash, await commitFingerprint(sdpFingerprint(answer.sdp) ?? ""));
    // Both sides controlling takes Firefox 1 s or more to settle, past the sender's 3 s at times.
    assert.deepEqual(
      warnings.filter((message) => /role conflict/i.test(message)),
      [],
    );
  } finally {
    close();
  }
});

test("a recipient built with the relay connects directly and sends it nothing once the offer refuses it", async () => {
  const relay = await fakeRelay();
  const added: string[] = [];
  const recipient = (label: string) => ({
    iceServers: turn(relay.at),
    relayFromStart: true,
    onRelayAdded: () => added.push(label),
  });
  const refused = await pair({ r: recipient("refused") });
  try {
    const [[, info], [, senderInfo]] = await refused.both;
    assert.equal(await info.checkNumber, await senderInfo.checkNumber);
    assert.notEqual(await info.path, "relay");
    // A real wait: a packet that must not come.
    await setTimeout(500);
    assert.equal(relay.packets(), 0);
    assert.deepEqual(added, []);
  } finally {
    refused.close();
  }
  // The sender allows the relay but has no server for it, as a page older than this relay.
  const unknown = await pair({ s: { relayAllowed: true }, r: recipient("allowed") });
  try {
    assert.notEqual(await (await unknown.both)[0][1].path, "relay");
    await until(() => relay.packets() > 0);
    assert.ok(relay.packets() > 0, "the recipient's own relay stays in use");
    assert.deepEqual(added, ["allowed"]);
  } finally {
    unknown.close();
  }
});

test("ICE credentials reach the relay as they are, and none names another host", async () => {
  const other = await fakeRelay();
  for (const [username, credential] of [
    ["1766448000:abc", "p+/=w%40"],
    ["u", `p@${other.at}?x=`],
    [`u:p@${other.at}?x=`, "p"],
  ] as const) {
    const relay = await fakeRelay(credential);
    // With a certificate, as every peer has: on macOS it brings a port no other program has.
    const pc = new NodeRTC({
      iceServers: turn(relay.at, username, credential),
      certificates: [await newCertificate()],
    });
    try {
      pc.createDataChannel("fidant");
      await pc.setLocalDescription();
      await until(() => relay.users.size > 0);
      assert.deepEqual([...relay.users], [username]);
    } finally {
      pc.close();
    }
  }
  assert.equal(other.packets(), 0);
});

test("a closed connection releases its relay address, and a silent relay holds nothing up for long", async () => {
  const relay = await fakeRelay("c");
  /** Resolves once the connection has its relay address. */
  const connect = async () => {
    const pc = new NodeRTC({
      iceServers: turn(relay.at.replace("127.0.0.1", "localhost")),
      certificates: [await newCertificate()],
    });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    // No event names it, because the offer's addresses are held until an answer is applied.
    const own = pc as unknown as { ext_localCandidates: RTCIceCandidate[] };
    const relayed = () =>
      own.ext_localCandidates.some(({ candidate }) => candidate.includes(" typ relay "));
    await until(relayed);
    assert.ok(relayed(), "the connection has no relay address");
    return pc;
  };
  const pc = await connect();
  assert.equal(relay.held.size, 1);
  const send = mock.method(Socket.prototype, "send");
  pc.close();
  await relaysReleased();
  assert.equal(relay.held.size, 0);
  // Never the relay's name: a lookup in flight would hold up the exit.
  const hosts = send.mock.calls.map(({ arguments: args }) =>
    args.find((a) => typeof a === "string"),
  );
  assert.deepEqual([...new Set(hosts)], ["127.0.0.1"]);
  send.mock.restore();

  const late = await connect();
  relay.silence();
  const start = performance.now();
  late.close();
  await relaysReleased();
  const took = performance.now() - start;
  assert.ok(took > 900 && took < 2000, `${took} ms`);
});

/** The fake relay's TLS side, on `localhost`: it passes each connection's messages on to the UDP one. */
async function overTls(at: string) {
  const dir = mkdtempSync(join(tmpdir(), "fidant-rtc-"));
  const [key, cert] = [join(dir, "key"), join(dir, "cert")];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
      ...["-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  const pem = readFileSync(cert, "utf8");
  let [connections, open] = [0, 0];
  const server = createServer({ key: readFileSync(key), cert: pem }, (socket) => {
    connections++;
    open++;
    const udp = createSocket("udp4");
    udp.on("message", (message) => socket.write(message));
    // A STUN request's length is a multiple of 4, so it is the same over UDP.
    socket.on("data", (message) => udp.send(message, Number(at.split(":")[1]), "127.0.0.1"));
    socket.on("error", () => {});
    socket.on("close", () => {
      open--;
      udp.close();
    });
  });
  server.on("tlsClientError", () => {});
  rmSync(dir, { recursive: true });
  server.listen(0);
  await once(server, "listening");
  return {
    url: `turns:localhost:${(server.address() as AddressInfo).port}?transport=tcp`,
    pem,
    connections: () => connections,
    open: () => open,
    close: () => server.close(),
  };
}

test("a relay over TLS is used once UDP gives no answer, and only with a trusted certificate", async () => {
  const relay = await fakeRelay("c");
  const tls = await overTls(relay.at);
  const silent = createSocket("udp4").bind(0, "127.0.0.1");
  await once(silent, "listening");
  let stunRequests = 0;
  silent.on("message", () => stunRequests++);
  const quiet = `turn:127.0.0.1:${silent.address().port}?transport=udp`;
  /** The types of the candidates that come out within `ms`, or once one is a relay's and `stay` has passed. */
  const gather = async (urls: string[], ms: number, stay = 0) => {
    const iceServers = [{ urls, username: "u", credential: "c" }];
    const pc = new NodeRTC({ iceServers, certificates: [await newCertificate()] });
    const other = new NodeRTC({ iceServers: [] });
    const types: string[] = [];
    pc.onicecandidate = ({ candidate }) => {
      types.push(/ typ (\w+)/.exec(candidate?.candidate ?? "")?.[1] ?? "");
    };
    try {
      pc.createDataChannel("fidant");
      await pc.setLocalDescription();
      await other.setRemoteDescription(pc.localDescription as RTCSessionDescription);
      await other.setLocalDescription();
      await pc.setRemoteDescription(other.localDescription as RTCSessionDescription);
      const end = performance.now() + ms;
      while (performance.now() < end && !types.includes("relay")) {
        await setTimeout(20);
      }
      await setTimeout(stay);
      return types;
    } finally {
      pc.close();
      other.close();
      await relaysReleased();
    }
  };
  const trusted = getCACertificates("default");
  try {
    // Real waits: a relay address and a connection that must not come. The first repeat is at 500 ms.
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    assert.ok(!(await gather([quiet, tls.url], 1200)).includes("relay"), "an untrusted relay");
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    assert.equal(relay.users.size, 0);

    setDefaultCACertificates([...trusted, tls.pem]);
    const before = tls.connections();
    const udp = `turn:${relay.at}?transport=udp`;
    assert.ok((await gather([udp, tls.url], 1200, 1200)).includes("relay"));
    assert.equal(tls.connections(), before, "UDP answered");

    const types = await gather([quiet, tls.url], 5000);
    assert.ok(types.includes("relay"), "a relay address over TLS");
    assert.ok(!types.includes("srflx"), "the TLS connection's own address");
    assert.equal(tls.connections(), before + 1);
    await until(() => tls.open() === 0);
    assert.equal(tls.open(), 0, "closed with the connection");

    stunRequests = 0;
    await gather([quiet.replace(/^turn:(.*)\?.*$/, "stun:$1"), tls.url], 5000);
    assert.ok(stunRequests > 0, "the STUN server is still asked");
  } finally {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    setDefaultCACertificates(trusted);
    silent.close();
    tls.close();
  }
});

test("a connection whose bridge gets no port still has its relay over UDP", async () => {
  const relay = await fakeRelay("c");
  const certificates = [await newCertificate()];
  const urls = [`turn:${relay.at}?transport=udp`, "turns:localhost:443?transport=tcp"];
  // As when a Node release binds later than bind() returns.
  const bind = mock.method(Socket.prototype, "bind", function (this: Socket) {
    return this;
  });
  let pc: RTCPeerConnection;
  try {
    pc = new NodeRTC({ iceServers: [{ urls, username: "u", credential: "c" }], certificates });
  } finally {
    bind.mock.restore();
  }
  try {
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    await until(() => relay.held.size > 0);
    assert.equal(relay.held.size, 1);
  } finally {
    pc.close();
    await relaysReleased();
  }
});
