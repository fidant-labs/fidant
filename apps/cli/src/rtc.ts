// The browser's RTCPeerConnection for Node, from node-datachannel's polyfill
// (libdatachannel), with the few gaps peer.ts runs into filled in.
//
// - generateCertificate: the polyfill has none. libdatachannel makes the DTLS
//   certificate itself and the sender reads its fingerprint from its own SDP,
//   so the certificate handed back is a stand-in that names no fingerprint.
//   libdatachannel makes a fresh one for every connection (checked with two
//   connections in one process), as browsers do.
// - setLocalDescription() with no argument: the polyfill ignores it. Here it
//   makes the offer or the answer the signaling state calls for, as browsers
//   do, so localDescription is set when the promise resolves.
// - restartIce: not supported by the polyfill; it still throws, and peer.ts
//   treats that as an old browser (no relay added to a running connection, no
//   recovery). sender.ts falls back to the relay with a new join instead.
// - The fingerprint check stays on: libdatachannel refuses a DTLS certificate
//   that differs from the remote SDP's fingerprint.

import { RTCPeerConnection as Polyfill } from "node-datachannel/polyfill";

type Config = RTCConfiguration & { disableFingerprintVerification?: boolean };

class NodeRTCPeerConnection extends Polyfill {
  constructor(config: RTCConfiguration = {}) {
    const { certificates: _ignored, ...rest } = config;
    super({ ...rest, disableFingerprintVerification: false } as Config);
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

  override async setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
    const type =
      description?.type ?? (this.signalingState === "have-remote-offer" ? "answer" : "offer");
    if (type === "offer") {
      await super.setLocalDescription({ type });
    }
    // libdatachannel makes the answer by itself when the remote offer is set.
  }
}

/** A stand-in: peer.ts hands it back to the constructor above, which ignores it. */
async function generateCertificate(): Promise<RTCCertificate> {
  return { expires: Date.now() + 24 * 60 * 60 * 1000, getFingerprints: () => [] };
}

export const NodeRTC = Object.assign(NodeRTCPeerConnection, {
  generateCertificate,
}) as unknown as typeof RTCPeerConnection;
