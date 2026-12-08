// The receiver in headless Chromium that bench.ts and restart.ts send to:
// a page on about:blank, signaling through page.evaluate and exposeFunction.
// Besides counting bytes, the page reports what restart.ts checks: the gaps
// between messages, its channel's readyState changes and its connection's
// state changes, all stamped with epoch milliseconds
// (performance.timeOrigin + performance.now(), the same clock as Node's).

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Browser, Page } from "@playwright/test";
import { browserProcesses, parsePs } from "../../split-key/src/runner/rss.ts";
import type { Signal } from "./receiver.ts";

const run = promisify(execFile);

/** A receiver on the other end of the signaling: post a message to it, hear its messages. */
export type Remote = {
  post: (signal: Signal) => Promise<void>;
  onSignal: (handle: (signal: Signal) => void) => void;
  cpuSeconds: () => Promise<number | undefined>;
  /** The receiver's selected pair, where it can be read (the page). */
  selected?: () => Promise<Selected | undefined>;
  /** The receiver's DTLS version and cipher, where they can be read (the page). */
  transport?: () => Promise<Dtls | undefined>;
  close: () => Promise<void>;
};

export type Selected = {
  local: { type?: string; family: string; relayProtocol?: string };
  remote: { type?: string; family: string };
};

/**
 * The selected candidate pair of `pc`: candidate types, address families and the local relay's
 * protocol, never addresses, as they are this machine's and the results are committed.
 * Self-contained, so the page runs it too.
 */
export async function selectedPair(pc: RTCPeerConnection): Promise<Selected | undefined> {
  const stats = await pc.getStats();
  for (const entry of stats.values()) {
    if (entry.type === "transport" && entry.selectedCandidatePairId) {
      const pair = stats.get(entry.selectedCandidatePairId);
      const local = stats.get(pair?.localCandidateId);
      const remote = stats.get(pair?.remoteCandidateId);
      const family = (address?: string) => (address?.includes(":") ? "IPv6" : "IPv4");
      return {
        local: {
          type: local?.candidateType,
          family: family(local?.address),
          relayProtocol: local?.relayProtocol,
        },
        remote: { type: remote?.candidateType, family: family(remote?.address) },
      };
    }
  }
  return undefined;
}

export type Dtls = {
  tlsVersion?: string;
  dtlsCipher?: string;
  dtlsRole?: string;
  dtlsState?: string;
};

/** The DTLS fields of `pc`'s transport stats. Self-contained, so the page runs it too. */
export async function transportStats(pc: RTCPeerConnection): Promise<Dtls | undefined> {
  for (const entry of (await pc.getStats()).values()) {
    if (entry.type === "transport") {
      return {
        tlsVersion: entry.tlsVersion,
        dtlsCipher: entry.dtlsCipher,
        dtlsRole: entry.dtlsRole,
        dtlsState: entry.dtlsState,
      };
    }
  }
  return undefined;
}

/** What the page saw, sent with "done". Times are epoch ms. */
export type PageReport = {
  /** Gaps between two messages longer than GAP_LOG_MS, as [at, ms]. */
  gaps: [number, number][];
  maxGapMs: number;
  /** The channel's readyState changes after it opened, as [at, state]. */
  channelStates: [number, string][];
  connectionStates: [number, string][];
  iceConnectionStates: [number, string][];
};

/** Summed CPU seconds of this process's Chromium processes, from ps. */
async function chromiumCpuSeconds(): Promise<number> {
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,rss=,comm="], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const pids = browserProcesses(parsePs(stdout), process.pid, [], "chromium").map((p) => p.pid);
  const times = await run("ps", ["-o", "time=", "-p", pids.join(",")]);
  let seconds = 0;
  for (const line of times.stdout.trim().split("\n")) {
    // [[dd-]hh:]mm:ss.ss
    for (const [index, part] of line.trim().split(/[:-]/).reverse().entries()) {
      seconds += Number(part) * ([1, 60, 3600, 86400][index] ?? 0);
    }
  }
  return seconds;
}

/** The receiver in the page: the same as receiver.ts, without process.cpuUsage. */
function pageReceiver(config: RTCConfiguration): void {
  const GAP_LOG_MS = 100;
  const w = window as unknown as {
    __signal: (signal: unknown) => void;
    __onSignal: (signal: { type: string; [key: string]: unknown }) => Promise<void>;
  };
  const now = () => performance.timeOrigin + performance.now();
  const pc = new RTCPeerConnection(config);
  (window as unknown as { __pc: RTCPeerConnection }).__pc = pc;
  let expected = Number.POSITIVE_INFINITY;
  let received = 0;
  let last = 0;
  const report = {
    gaps: [] as [number, number][],
    maxGapMs: 0,
    channelStates: [] as [number, string][],
    connectionStates: [] as [number, string][],
    iceConnectionStates: [] as [number, string][],
  };
  pc.onconnectionstatechange = () => report.connectionStates.push([now(), pc.connectionState]);
  pc.oniceconnectionstatechange = () =>
    report.iceConnectionStates.push([now(), pc.iceConnectionState]);
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      w.__signal({ type: "candidate", candidate: event.candidate.toJSON() });
    }
  };
  pc.ondatachannel = ({ channel }) => {
    channel.binaryType = "arraybuffer";
    const state = () => report.channelStates.push([now(), channel.readyState]);
    channel.onclosing = state;
    channel.onclose = state;
    channel.onerror = state;
    channel.onmessage = ({ data }) => {
      const at = now();
      if (last) {
        const gap = at - last;
        report.maxGapMs = Math.max(report.maxGapMs, gap);
        if (gap > GAP_LOG_MS) {
          report.gaps.push([at, gap]);
        }
      }
      last = at;
      received += (data as ArrayBuffer).byteLength;
      if (received >= expected) {
        w.__signal({ type: "done", bytes: received, page: report });
        expected = Number.POSITIVE_INFINITY;
      }
    };
  };
  let chain = Promise.resolve();
  w.__onSignal = (signal) => {
    // The step rejects to its caller with the real cause; the chain itself
    // swallows it so later signals still run.
    const step = chain.then(async () => {
      if (signal.type === "expect") {
        expected = signal.bytes as number;
      } else if (signal.type === "sdp") {
        await pc.setRemoteDescription(signal.sdp as RTCSessionDescriptionInit);
        await pc.setLocalDescription();
        w.__signal({ type: "sdp", sdp: pc.localDescription?.toJSON() });
      } else if (signal.type === "candidate") {
        await pc.addIceCandidate(signal.candidate as RTCIceCandidateInit);
      }
    });
    chain = step.catch(() => {});
    return step;
  };
}

export async function chromiumRemote(
  browser: Browser,
  config: RTCConfiguration = { iceServers: [] },
): Promise<Remote> {
  const page: Page = await browser.newPage();
  let handler: (signal: Signal) => void = () => {};
  await page.exposeFunction("__signal", (signal: Signal) => handler(signal));
  await page.evaluate(pageReceiver, config);
  return {
    post: async (signal) => {
      await page.evaluate(
        (s) => (window as unknown as { __onSignal: (s: unknown) => Promise<void> }).__onSignal(s),
        signal,
      );
    },
    onSignal: (handle) => {
      handler = handle;
    },
    cpuSeconds: chromiumCpuSeconds,
    selected: () =>
      page.evaluate(`(${selectedPair.toString()})(window.__pc)`) as Promise<Selected | undefined>,
    transport: () =>
      page.evaluate(`(${transportStats.toString()})(window.__pc)`) as Promise<Dtls | undefined>,
    close: () => page.close(),
  };
}
