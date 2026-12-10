// The browser's RTCPeerConnection for Node, from node-datachannel's polyfill
// (libdatachannel), with the few gaps peer.ts runs into filled in.
//
// - generateCertificate: the polyfill has none. libdatachannel makes the DTLS
//   certificate itself, a fresh one for every connection (checked with two
//   connections in one process), as browsers do, so the certificate handed
//   back is a stand-in. The sender reads its fingerprint from its own SDP and
//   never asks the stand-in. The recipient commits to its fingerprint before
//   the sender's offer, so the stand-in, once handed to the constructor below,
//   reads it from a probe: a local offer on the connection, rolled back at
//   once. The probe's ICE agent and certificate are the ones the answer uses
//   (same ufrag, same fingerprint), so its early candidates stay valid. The
//   probe opens a channel first, because a local offer with no channel aborts
//   the whole process natively, and closes it unannounced.
// - setLocalDescription() with no argument: the polyfill ignores it. Here it
//   makes the offer or the answer the signaling state calls for, as browsers
//   do, so localDescription is set when the promise resolves.
// - remoteDescription: the polyfill hands back an empty one where browsers say
//   null, so peer.ts would add a trickled candidate that arrives before the
//   description (libdatachannel trickles them during setLocalDescription)
//   instead of queueing it. Here it is null until one is set.
// - restartIce: not supported by the polyfill; it still throws. sender.ts
//   never asks for one: it falls back to the relay, and recovers a dropped
//   transfer, with a new attempt that the recipient's page joins instead.
//   Nor can a recipient here take a restart-offer: libdatachannel refuses a
//   remote offer with new ICE credentials ("Invalid ICE settings from remote
//   SDP"; checked against Chromium's restartIce).
// - The fingerprint check stays on: libdatachannel refuses a DTLS certificate
//   that differs from the remote SDP's fingerprint.

import { sdpFingerprint } from "@fidant/transfer/check";
import { PeerConnection, type RtcConfig } from "node-datachannel";
import { RTCPeerConnection as Polyfill } from "node-datachannel/polyfill";

type Config = RTCConfiguration & { peerConnection?: PeerConnection };

/** The fingerprint each stand-in reads, once bound to its connection. */
const probes = new WeakMap<RTCCertificate, () => string>();

/** Each connection's probe channel, held as long as the connection is. */
const probeChannels = new WeakMap<object, unknown>();

/** Reads the connection's own fingerprint from an offer it rolls back; only before any description. */
function probeFingerprint(native: PeerConnection, keep: (channel: unknown) => void): string {
  const channel = native.createDataChannel("probe");
  // Held as long as the connection: collected after node-datachannel's cleanup(), it crashes the process.
  keep(channel);
  try {
    native.setLocalDescription("offer");
    const sdp = native.localDescription()?.sdp ?? "";
    native.setLocalDescription("rollback");
    return sdpFingerprint(sdp) ?? "";
  } finally {
    channel.close();
  }
}

class NodeRTCPeerConnection extends Polyfill {
  constructor(config: RTCConfiguration = {}) {
    const { certificates, ...rest } = config;
    // Made here rather than by the polyfill, which keeps its own private, so the probe can roll back.
    const native = new PeerConnection("fidant", {
      ...rest,
      iceServers: (rest.iceServers ?? []).flatMap((server) =>
        [server.urls].flat().map((url) => {
          if (!server.username || !server.credential) {
            return url;
          }
          const [scheme, address] = url.split(/:(.*)/);
          return `${scheme}:${server.username}:${server.credential}@${address}`;
        }),
      ),
      disableFingerprintVerification: false,
    } as RtcConfig);
    super({ ...rest, peerConnection: native } as Config);
    const cert = certificates?.[0];
    if (cert) {
      probes.set(cert, () =>
        probeFingerprint(native, (channel) => probeChannels.set(this, channel)),
      );
    }
  }

  /** libdatachannel writes candidates as SDP lines, "a=candidate:…"; browsers expect "candidate:…". */
  override dispatchEvent(event: Event): boolean {
    const candidate = (event as RTCPeerConnectionIceEvent).candidate;
    if (event.type === "icecandidate" && candidate?.candidate.startsWith("a=")) {
      const fixed = {
        candidate: candidate.candidate.slice(2),
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment,
      };
      const copy = new Event("icecandidate") as Event & { candidate: typeof fixed };
      copy.candidate = fixed;
      return super.dispatchEvent(copy);
    }
    return super.dispatchEvent(event);
  }

  override get remoteDescription(): RTCSessionDescription {
    const description = super.remoteDescription;
    return (description.sdp ? description : null) as RTCSessionDescription;
  }

  override async setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
    // libdatachannel makes the answer by itself when the remote offer is set,
    // so the state is "stable" again by now: the remote offer says it's an answer.
    const type =
      description?.type ?? (this.remoteDescription?.type === "offer" ? "answer" : "offer");
    if (type === "offer") {
      await super.setLocalDescription({ type });
    }
  }
}

/** A stand-in: no fingerprint until peer.ts hands it to the constructor above, then the probe's. */
async function generateCertificate(): Promise<RTCCertificate> {
  let value: string | undefined;
  const cert: RTCCertificate = {
    expires: Date.now() + 24 * 60 * 60 * 1000,
    getFingerprints() {
      const probe = probes.get(cert);
      if (!probe) {
        return [];
      }
      value ??= probe();
      return [{ algorithm: "sha-256", value }];
    },
  };
  return cert;
}

export const NodeRTC = Object.assign(NodeRTCPeerConnection, {
  generateCertificate,
}) as unknown as typeof RTCPeerConnection;
