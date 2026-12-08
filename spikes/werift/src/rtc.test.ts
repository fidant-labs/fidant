import assert from "node:assert/strict";
import { test } from "node:test";
import { sdpFingerprint } from "@fidant/transfer/check";
import { deriveSignalKey, openSignal } from "@fidant/transfer/keys";
import { createLink } from "@fidant/transfer/link";
import {
  createRecipientPeer,
  createSenderPeer,
  type Peer,
  type PeerOptions,
} from "@fidant/transfer/peer";
import { WeriftRTC } from "./rtc.ts";

const ufragOf = (sdp = "") => /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1];

function until<T>(what: string, ms: number, check: () => T | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = setInterval(() => {
      const value = check();
      if (value !== undefined) {
        clearInterval(poll);
        resolve(value);
      } else if (Date.now() - started > ms) {
        clearInterval(poll);
        reject(new Error(`timed out waiting for ${what}`));
      }
    }, 20);
  });
}

async function newPc(): Promise<RTCPeerConnection> {
  const cert = await WeriftRTC.generateCertificate({
    name: "ECDSA",
    namedCurve: "P-256",
  } as EcKeyGenParams);
  return new WeriftRTC({ iceServers: [], certificates: [cert] });
}

test("setLocalDescription() with no argument makes an offer with one sha-256 fingerprint", async () => {
  const pc = await newPc();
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

test("candidates come out in the browser's form, with the username fragment", async () => {
  const pc = await newPc();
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
    assert.equal(candidate.usernameFragment, ufragOf(pc.localDescription?.sdp));
  } finally {
    pc.close();
  }
});

test("no STUN server is used that iceServers doesn't name", async () => {
  const pc = new WeriftRTC({ iceServers: [] });
  try {
    const types: string[] = [];
    const done = new Promise<void>((resolve) => {
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          types.push(/ typ (\S+)/.exec(event.candidate.candidate)?.[1] ?? "");
        } else {
          resolve();
        }
      };
    });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    await done;
    assert.ok(types.length > 0);
    assert.deepEqual(new Set(types), new Set(["host"]));
  } finally {
    pc.close();
  }
});

test("each connection gets its own certificate, the one handed to it", async () => {
  const fingerprints = [];
  for (let i = 0; i < 2; i++) {
    const cert = await WeriftRTC.generateCertificate({
      name: "ECDSA",
      namedCurve: "P-256",
    } as EcKeyGenParams);
    const pc = new WeriftRTC({ iceServers: [], certificates: [cert] });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    const fingerprint = sdpFingerprint(pc.localDescription?.sdp ?? "");
    assert.equal(fingerprint, cert.getFingerprints()[0]?.value?.toUpperCase());
    fingerprints.push(fingerprint);
    pc.close();
  }
  // Without certificates too: werift's own default is one certificate per process.
  for (let i = 0; i < 2; i++) {
    const pc = new WeriftRTC({ iceServers: [] });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    fingerprints.push(sdpFingerprint(pc.localDescription?.sdp ?? ""));
    pc.close();
  }
  assert.equal(new Set(fingerprints).size, 4);
});

test("setConfiguration takes getConfiguration's own output with new servers", async () => {
  const pc = await newPc();
  try {
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    pc.setConfiguration({
      ...pc.getConfiguration(),
      iceServers: [{ urls: "stun:127.0.0.1:3478" }],
    });
    assert.deepEqual([pc.getConfiguration().iceServers?.[0]?.urls].flat(), ["stun:127.0.0.1:3478"]);
  } finally {
    pc.close();
  }
});

/** Connects two werift connections directly; `forge` swaps the answer's fingerprint for another certificate's. */
async function handshake(forge: boolean) {
  const offerer = await newPc();
  const answerer = await newPc();
  const stranger = await WeriftRTC.generateCertificate({
    name: "ECDSA",
    namedCurve: "P-256",
  } as EcKeyGenParams);
  const wrong = stranger.getFingerprints()[0]?.value?.toUpperCase() ?? "";
  const iceStates: string[] = [];
  let opened = false;
  try {
    offerer.onicecandidate = (e) => void answerer.addIceCandidate(e.candidate ?? undefined);
    answerer.onicecandidate = (e) => void offerer.addIceCandidate(e.candidate ?? undefined);
    offerer.oniceconnectionstatechange = () => iceStates.push(offerer.iceConnectionState);
    const channel = offerer.createDataChannel("fidant", { ordered: true });
    channel.onopen = () => {
      opened = true;
    };
    answerer.ondatachannel = (event) => {
      event.channel.onopen = () => {
        opened = true;
      };
      opened ||= event.channel.readyState === "open";
    };
    await offerer.setLocalDescription();
    await answerer.setRemoteDescription({
      type: "offer",
      sdp: offerer.localDescription?.sdp ?? "",
    });
    await answerer.setLocalDescription();
    const real = sdpFingerprint(answerer.localDescription?.sdp ?? "");
    assert.ok(real && real !== wrong);
    // A valid-looking fingerprint of another certificate, as someone in the middle would send.
    const sdp = answerer.localDescription?.sdp ?? "";
    await offerer.setRemoteDescription({
      type: "answer",
      sdp: forge ? sdp.replace(real, wrong) : sdp,
    });
    assert.equal(sdpFingerprint(offerer.remoteDescription?.sdp ?? ""), forge ? wrong : real);
    const end = await until("the connection to end or open", 15_000, () =>
      ["failed", "closed", "connected"].includes(offerer.connectionState)
        ? offerer.connectionState
        : undefined,
    );
    // Give a channel that would still open the time to do so.
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { end, opened: opened || channel.readyState === "open", iceStates };
  } finally {
    offerer.close();
    answerer.close();
  }
}

test("the same two connections open a channel when the fingerprint is the real one", async () => {
  const { end, opened } = await handshake(false);
  assert.equal(end, "connected");
  assert.equal(opened, true);
});

test("a certificate that differs from the remote SDP's fingerprint never opens a channel", async () => {
  const { end, opened, iceStates } = await handshake(true);
  assert.ok(["failed", "closed"].includes(end), end);
  assert.equal(opened, false);
  // ICE connected first, so it was DTLS that refused the certificate.
  assert.ok(iceStates.includes("connected"), iceStates.join(","));
});

type Relayed = { from: "s" | "r"; kind: string };

/** A sender and a recipient from peer.ts, both on werift, signaled through memory. */
async function pair(recipientRtc: typeof RTCPeerConnection) {
  const { linkId, secret } = createLink("https://localhost");
  const signalKey = await deriveSignalKey(secret, linkId);
  const attempt = "A".repeat(22);
  const relayed: Relayed[] = [];
  const opens: Record<"s" | "r", RTCDataChannel | undefined> = { s: undefined, r: undefined };
  const closes: string[] = [];
  const peers: Partial<Record<"s" | "r", Peer>> = {};
  const options = (side: "s" | "r", rtc: typeof RTCPeerConnection): PeerOptions => ({
    signaling: {
      send(message) {
        if (message.t === "relay") {
          const { data } = message;
          void openSignal(signalKey, linkId, attempt, side, data).then((payload) =>
            relayed.push({ from: side, kind: (payload as { kind: string }).kind }),
          );
          setImmediate(() => void peers[side === "s" ? "r" : "s"]?.handleRelay(data));
        }
        return true;
      },
    },
    linkId,
    attempt,
    signalKey,
    iceServers: [],
    rtc,
    onOpen: (channel) => {
      opens[side] = channel;
    },
    onClose: (reason, detail) => closes.push(`${side}: ${reason} ${detail ?? ""}`),
    onStalled: () => true,
  });
  peers.s = createSenderPeer(options("s", WeriftRTC));
  peers.r = createRecipientPeer(options("r", recipientRtc));
  return {
    sender: peers.s,
    recipient: peers.r,
    relayed,
    opens,
    closes,
    close() {
      peers.s?.close();
      peers.r?.close();
    },
  };
}

/** werift with a hook to tell peer.ts its connection went "disconnected", which the recipient needs before it answers a restart. */
const connections: RTCPeerConnection[] = [];
class Watched extends (WeriftRTC as unknown as new (
  config: RTCConfiguration,
) => RTCPeerConnection) {
  forcedState: RTCPeerConnectionState | undefined;
  constructor(config: RTCConfiguration) {
    super(config);
    connections.push(this);
  }
  override get connectionState(): RTCPeerConnectionState {
    return this.forcedState ?? super.connectionState;
  }
}
const WatchedRTC = Object.assign(Watched, {
  generateCertificate: WeriftRTC.generateCertificate,
}) as unknown as typeof RTCPeerConnection;

test("peer.ts opens the channel between two werift peers, and a restart keeps it open", async () => {
  const p = await pair(WatchedRTC);
  try {
    const [s, r] = await until("both channels to open", 10_000, () =>
      p.opens.s && p.opens.r ? [p.opens.s, p.opens.r] : undefined,
    );
    assert.equal(s.binaryType, "arraybuffer");
    assert.equal(r.label, "fidant");
    assert.equal(r.ordered, true);
    assert.deepEqual(p.closes, []);

    const received: number[] = [];
    r.onmessage = (event: MessageEvent<ArrayBuffer>) =>
      received.push(new Uint8Array(event.data)[0] ?? -1);
    s.send(new Uint8Array([1]));
    await until("the first message", 5_000, () => (received.length === 1 ? true : undefined));

    // The recipient stalls as on a dropped route, so it answers the sender's restart.
    const recipientPc = connections.at(-1) as Watched;
    recipientPc.forcedState = "disconnected";
    recipientPc.onconnectionstatechange?.(new Event("connectionstatechange"));
    recipientPc.forcedState = undefined;

    const ufrags = () => [
      ufragOf(recipientPc.localDescription?.sdp),
      ufragOf(recipientPc.remoteDescription?.sdp),
    ];
    const ufragsBefore = ufrags();
    const before = p.relayed.length;
    p.sender.rejoined([]);
    await until("the restart-answer", 10_000, () =>
      p.relayed.slice(before).some((m) => m.from === "r" && m.kind === "restart-answer")
        ? true
        : undefined,
    );
    assert.deepEqual(
      p.relayed
        .slice(before)
        .filter((m) => m.kind !== "ice")
        .map((m) => `${m.from}:${m.kind}`),
      ["s:restart-offer", "r:restart-answer"],
    );
    // ICE restarted: new credentials in both descriptions, the same channel still open.
    const ufragsAfter = ufrags();
    assert.ok(ufragsAfter.every(Boolean));
    assert.notEqual(ufragsAfter[0], ufragsBefore[0]);
    assert.notEqual(ufragsAfter[1], ufragsBefore[1]);
    await until("the restart to settle", 10_000, () =>
      recipientPc.signalingState === "stable" && recipientPc.connectionState === "connected"
        ? true
        : undefined,
    );
    assert.equal(s.readyState, "open");
    assert.equal(r.readyState, "open");
    s.send(new Uint8Array([2]));
    await until("a message after the restart", 5_000, () =>
      received.length === 2 ? true : undefined,
    );
    assert.deepEqual(received, [1, 2]);
    assert.deepEqual(p.closes, []);
  } finally {
    p.close();
  }
});
