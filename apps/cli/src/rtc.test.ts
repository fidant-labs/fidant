import assert from "node:assert/strict";
import { after, test } from "node:test";
import { commitFingerprint, sdpFingerprint } from "@fidant/transfer/check";
import { deriveSignalKey, openSignal } from "@fidant/transfer/keys";
import { createLink } from "@fidant/transfer/link";
import {
  createRecipientPeer,
  createSenderPeer,
  type Peer,
  type PeerOpenInfo,
} from "@fidant/transfer/peer";
import { parseSignalPayload } from "@fidant/transfer/peer-signal";
import { cleanup, initLogger } from "node-datachannel";
import { NodeRTC } from "./rtc.ts";

// libdatachannel's threads keep the process alive until cleaned up.
after(() => cleanup());

const warnings: string[] = [];
initLogger("Warning", (_level, message) => warnings.push(message));

test("setLocalDescription() with no argument makes an offer with one sha-256 fingerprint", async () => {
  const pc = new NodeRTC({
    iceServers: [],
    certificates: [
      await NodeRTC.generateCertificate({ name: "ECDSA", namedCurve: "P-256" } as EcKeyGenParams),
    ],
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

test("candidates come out in the browser's form, without the SDP line's a=", async () => {
  const pc = new NodeRTC({ iceServers: [] });
  try {
    const first = new Promise<RTCIceCandidate>((resolve) => {
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          resolve(event.candidate);
        }
      };
    });
    pc.createDataChannel("fidant", { ordered: true });
    await pc.setLocalDescription();
    const candidate = await first;
    assert.match(candidate.candidate, /^candidate:/);
    assert.equal(candidate.sdpMid, "0");
  } finally {
    pc.close();
  }
});

test("each connection gets its own certificate", async () => {
  const fingerprints = [];
  for (let i = 0; i < 2; i++) {
    const certificate = await NodeRTC.generateCertificate({
      name: "ECDSA",
      namedCurve: "P-256",
    } as EcKeyGenParams);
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

// node-datachannel 0.33.7 can lose a connection that comes up while the sender applies the answer (FID-973); without the sender's candidates none does.
class NoCandidatesRTC extends NodeRTC {
  override async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    const sdp = (description.sdp ?? "").replace(/^a=candidate:.*\r?\n/gm, "");
    await super.setRemoteDescription({ ...description, sdp });
  }
  override async addIceCandidate(): Promise<void> {}
}

test("a recipient commits to the fingerprint its answer carries, with no ICE role conflict", async () => {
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
      onOpen: (channel, info) => resolve([channel, info]),
      onClose: (reason, detail) => reject(new Error(`${side} closed: ${reason} ${detail ?? ""}`)),
    });
    return promise;
  };
  const recipient = opened("r");
  const sender = opened("s");
  try {
    const [[channel, info], [, senderInfo]] = await Promise.all([recipient, sender]);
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
    peers.s?.close();
    peers.r?.close();
  }
});
