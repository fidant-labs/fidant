// The Node receiver of the throughput bench, forked by bench.ts with the
// implementation to use as its argument ("werift" or "ndc"). Signaling runs
// over the fork's IPC channel. It answers the sender's offer, counts the bytes
// that arrive on the data channel and, once it has them all, reports its own
// CPU time since the sender's "mark", which the sender sends just before its
// first chunk.

import { NodeRTC } from "../../../apps/cli/src/rtc.ts";
import type { PageReport } from "./chromium.ts";
import { WeriftRTC } from "./rtc.ts";

export type Impl = "werift" | "ndc";

export const rtcFor = (impl: Impl): typeof RTCPeerConnection =>
  impl === "werift" ? WeriftRTC : NodeRTC;

/** Signaling between the bench's sender and a receiver, in Node or in Chromium. */
export type Signal =
  | { type: "expect"; bytes: number }
  | { type: "sdp"; sdp: RTCSessionDescriptionInit }
  | { type: "candidate"; candidate: RTCIceCandidateInit }
  | { type: "mark" }
  | { type: "done"; bytes: number; cpuSeconds?: number; page?: PageReport };

/** Runs `handle` on each message in order, so a candidate never overtakes the description before it. */
export function serial<T>(handle: (message: T) => Promise<void>): (message: T) => void {
  let chain = Promise.resolve();
  return (message) => {
    chain = chain.then(() => handle(message)).catch((error: unknown) => console.error(error));
  };
}

function receive(
  impl: Impl,
  config: RTCConfiguration,
  send: (signal: Signal) => void,
): (signal: Signal) => void {
  const pc = new (rtcFor(impl))(config);
  let expected = Number.POSITIVE_INFINITY;
  let received = 0;
  let cpuStart: NodeJS.CpuUsage | undefined;
  // Candidates wait until the answer has gone: libdatachannel gathers before it shows the answer.
  const early: RTCIceCandidateInit[] = [];
  let answered = false;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const candidate = event.candidate.toJSON?.() ?? event.candidate;
      if (answered) {
        send({ type: "candidate", candidate });
      } else {
        early.push(candidate);
      }
    }
  };
  pc.ondatachannel = ({ channel }) => {
    channel.binaryType = "arraybuffer";
    channel.onmessage = ({ data }) => {
      received += (data as ArrayBuffer).byteLength;
      if (received >= expected) {
        const cpu = process.cpuUsage(cpuStart);
        send({ type: "done", bytes: received, cpuSeconds: (cpu.user + cpu.system) / 1e6 });
        expected = Number.POSITIVE_INFINITY;
      }
    };
  };
  return serial(async (signal: Signal) => {
    if (signal.type === "expect") {
      expected = signal.bytes;
    } else if (signal.type === "mark") {
      cpuStart = process.cpuUsage();
    } else if (signal.type === "sdp") {
      await pc.setRemoteDescription(signal.sdp);
      // The type is named: node-datachannel's polyfill reads signalingState
      // "stable" after a remote offer, so NodeRTC's no-argument form would make
      // a new offer. The command only ever offers, so it never meets this.
      await pc.setLocalDescription({ type: "answer" });
      send({ type: "sdp", sdp: { type: "answer", sdp: pc.localDescription?.sdp ?? "" } });
      answered = true;
      for (const candidate of early) {
        send({ type: "candidate", candidate });
      }
    } else if (signal.type === "candidate") {
      await pc.addIceCandidate(signal.candidate);
    }
  });
}

if (import.meta.main && process.send) {
  const impl = process.argv[2] as Impl;
  // The bench's {iceServers: []}, or turn.ts's TURN server and policy.
  const config = JSON.parse(process.argv[3] ?? '{"iceServers":[]}') as RTCConfiguration;
  const handle = receive(impl, config, (signal) => process.send?.(signal));
  process.on("message", (signal: Signal) => handle(signal));
}
