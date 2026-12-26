import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { after, test } from "node:test";
import { setTimeout } from "node:timers/promises";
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
 * (401), and keeps the user of each one whose MESSAGE-INTEGRITY `password` gives.
 */
async function fakeRelay(password = "") {
  const socket = createSocket("udp4");
  const users = new Set<string>();
  let packets = 0;
  socket.on("message", (message, from) => {
    packets++;
    let user: string | undefined;
    for (let at = 20; at + 4 <= message.length; ) {
      const [type, length] = [message.readUInt16BE(at), message.readUInt16BE(at + 2)];
      const value = message.subarray(at + 4, at + 4 + length);
      if (type === 0x0006) {
        user = value.toString();
      } else if (type === 0x0008) {
        const signed = Buffer.from(message.subarray(0, at));
        signed.writeUInt16BE(at + 4, 2);
        const key = createHash("md5").update(`${user}:test:${password}`).digest();
        if (user !== undefined && createHmac("sha1", key).update(signed).digest().equals(value)) {
          users.add(user);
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
    const head = Buffer.from(message.subarray(0, 20));
    head.writeUInt16BE(0x0113, 0);
    head.writeUInt16BE(body.length, 2);
    socket.send(Buffer.concat([head, body]), from.port, from.address);
  });
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  socket.unref();
  const at = `127.0.0.1:${socket.address().port}`;
  return { at, users, packets: () => packets };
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
