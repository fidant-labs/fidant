// Throughput and CPU of a data channel sent from Node, with werift or with
// node-datachannel (the command's apps/cli/src/rtc.ts), to a receiver in a
// forked Node process on the same library or in headless Chromium.
//
//   node src/bench.ts --impl werift|ndc --peer node|chromium \
//     [--sizes 100,1024] [--runs 3] [--out results/x.json]
//
// Sizes are in MiB. The sender is always Node, as the command is always the
// sender. It sends like packages/transfer/src/send-file.ts: chunks of
// min(MAX_CHUNK_BYTES, maxMessageSize - FRAME_OVERHEAD_BYTES), pausing above
// BUFFER_HIGH_BYTES until bufferedamountlow at BUFFER_LOW_BYTES. It leaves out
// what send-file adds on top: encryption, hashing, reading the file and the
// recipient's CREDIT window. A run is timed from the first send to the
// receiver's report that it counted every byte. CPU is the sender process's
// process.cpuUsage() over that window, the Node receiver's own, and for
// Chromium the summed `ps -o time=` of its processes. Each run is a new
// connection, and a run that passes RUN_CAP_MS is stopped and recorded.
// Offline: iceServers is empty, so only host candidates on this machine.

import { type ChildProcess, execFile, fork } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs, promisify } from "node:util";
import { FRAME_OVERHEAD_BYTES, MAX_CHUNK_BYTES } from "@fidant/transfer/frames";
import { BUFFER_HIGH_BYTES, BUFFER_LOW_BYTES } from "@fidant/transfer/send-file";
import { type Browser, chromium, type Page } from "@playwright/test";
import { browserProcesses, parsePs } from "../../split-key/src/runner/rss.ts";
import { type Impl, rtcFor, type Signal, serial } from "./receiver.ts";

const MiB = 1024 * 1024;
const RUN_CAP_MS = 10 * 60 * 1000;
const run = promisify(execFile);

type Peer = "node" | "chromium";
type Result = {
  sizeMiB: number;
  run: number;
  seconds?: number;
  mbPerSecond?: number;
  senderCpuSeconds?: number;
  receiverCpuSeconds?: number;
  chunkBytes?: number;
  failed?: string;
};

/** A receiver on the other end of the signaling: post a message to it, hear its messages. */
type Remote = {
  post: (signal: Signal) => Promise<void>;
  onSignal: (handle: (signal: Signal) => void) => void;
  cpuSeconds: () => Promise<number | undefined>;
  close: () => Promise<void>;
};

function nodeRemote(impl: Impl): Remote {
  const child: ChildProcess = fork(new URL("./receiver.ts", import.meta.url), [impl]);
  return {
    post: async (signal) => void child.send(signal),
    onSignal: (handle) => child.on("message", (signal: Signal) => handle(signal)),
    cpuSeconds: async () => undefined, // The child reports its own in "done".
    close: async () => void child.kill(),
  };
}

/** Summed CPU seconds of this process's Chromium processes, from ps. */
async function chromiumCpuSeconds(): Promise<number> {
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,rss=,comm="], { maxBuffer: 16 * MiB });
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
function pageReceiver(): void {
  const w = window as unknown as {
    __signal: (signal: unknown) => void;
    __onSignal: (signal: { type: string; [key: string]: unknown }) => Promise<void>;
  };
  const pc = new RTCPeerConnection({ iceServers: [] });
  let expected = Number.POSITIVE_INFINITY;
  let received = 0;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      w.__signal({ type: "candidate", candidate: event.candidate.toJSON() });
    }
  };
  pc.ondatachannel = ({ channel }) => {
    channel.binaryType = "arraybuffer";
    channel.onmessage = ({ data }) => {
      received += (data as ArrayBuffer).byteLength;
      if (received >= expected) {
        w.__signal({ type: "done", bytes: received });
        expected = Number.POSITIVE_INFINITY;
      }
    };
  };
  let chain = Promise.resolve();
  w.__onSignal = (signal) => {
    chain = chain.then(async () => {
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
    return chain;
  };
}

async function chromiumRemote(browser: Browser): Promise<Remote> {
  const page: Page = await browser.newPage();
  let handler: (signal: Signal) => void = () => {};
  await page.exposeFunction("__signal", (signal: Signal) => handler(signal));
  await page.evaluate(pageReceiver);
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
    close: () => page.close(),
  };
}

async function sendOnce(
  impl: Impl,
  remote: Remote,
  bytes: number,
): Promise<Omit<Result, "sizeMiB" | "run">> {
  const pc = new (rtcFor(impl))({ iceServers: [] });
  const channel = pc.createDataChannel("fidant", { ordered: true });
  channel.binaryType = "arraybuffer";
  let done: (signal: Extract<Signal, { type: "done" }>) => void = () => {};
  const finished = new Promise<Extract<Signal, { type: "done" }>>((resolve) => {
    done = resolve;
  });
  remote.onSignal(
    serial(async (signal: Signal) => {
      if (signal.type === "sdp") {
        await pc.setRemoteDescription(signal.sdp);
      } else if (signal.type === "candidate") {
        await pc.addIceCandidate(signal.candidate);
      } else if (signal.type === "done") {
        done(signal);
      }
    }),
  );
  // Candidates wait until the offer has gone, as the receiver needs it first.
  const early: RTCIceCandidateInit[] = [];
  let offered = false;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const candidate = event.candidate.toJSON?.() ?? event.candidate;
      if (offered) {
        void remote.post({ type: "candidate", candidate });
      } else {
        early.push(candidate);
      }
    }
  };
  const opened = new Promise<void>((resolve) => channel.addEventListener("open", () => resolve()));
  let stop = false;
  try {
    await remote.post({ type: "expect", bytes });
    await pc.setLocalDescription();
    await remote.post({ type: "sdp", sdp: { type: "offer", sdp: pc.localDescription?.sdp ?? "" } });
    offered = true;
    for (const candidate of early) {
      await remote.post({ type: "candidate", candidate });
    }
    await Promise.race([
      opened,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("no channel in 30 s")), 30_000).unref(),
      ),
    ]);

    const chunkBytes = Math.min(
      MAX_CHUNK_BYTES,
      (pc.sctp?.maxMessageSize ?? 0) - FRAME_OVERHEAD_BYTES,
    );
    const chunk = new Uint8Array(chunkBytes);
    channel.bufferedAmountLowThreshold = BUFFER_LOW_BYTES;
    await remote.post({ type: "mark" });
    const browserCpu = await remote.cpuSeconds();
    const cpu = process.cpuUsage();
    const started = performance.now();
    const cap = new Promise<"capped">((resolve) =>
      setTimeout(resolve, RUN_CAP_MS, "capped").unref(),
    );

    const sending = (async () => {
      for (let sent = 0; sent < bytes && !stop; ) {
        if (channel.bufferedAmount > BUFFER_HIGH_BYTES) {
          await new Promise<void>((resolve) =>
            channel.addEventListener("bufferedamountlow", () => resolve(), { once: true }),
          );
          continue;
        }
        const slice = bytes - sent < chunkBytes ? chunk.subarray(0, bytes - sent) : chunk;
        channel.send(slice);
        sent += slice.byteLength;
      }
    })();
    const outcome = await Promise.race([finished, cap]);
    const seconds = (performance.now() - started) / 1000;
    const senderCpu = process.cpuUsage(cpu);
    if (outcome === "capped") {
      stop = true;
      return { chunkBytes, failed: `stopped after ${RUN_CAP_MS / 60000} min` };
    }
    await sending;
    const after = await remote.cpuSeconds();
    return {
      seconds: round(seconds),
      mbPerSecond: round(bytes / MiB / seconds),
      senderCpuSeconds: round((senderCpu.user + senderCpu.system) / 1e6),
      receiverCpuSeconds: round(
        outcome.cpuSeconds ??
          (after !== undefined && browserCpu !== undefined ? after - browserCpu : NaN),
      ),
      chunkBytes,
    };
  } finally {
    stop = true;
    pc.close();
  }
}

const round = (value: number) => Math.round(value * 100) / 100;

const version = (name: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8"),
    ) as { version: string }
  ).version;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      impl: { type: "string", default: "werift" },
      peer: { type: "string", default: "node" },
      sizes: { type: "string", default: "100,1024" },
      runs: { type: "string", default: "3" },
      out: { type: "string" },
    },
  });
  const impl = values.impl as Impl;
  const peer = values.peer as Peer;
  const sizes = values.sizes.split(",").map(Number);
  const runs = Number(values.runs);
  const browser =
    peer === "chromium"
      ? await chromium.launch({
          args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
        })
      : undefined;
  const chromiumVersion = browser?.version();
  const results: Result[] = [];
  try {
    for (const sizeMiB of sizes) {
      for (let index = 1; index <= runs; index++) {
        const remote = browser ? await chromiumRemote(browser) : nodeRemote(impl);
        let result: Result;
        try {
          result = { sizeMiB, run: index, ...(await sendOnce(impl, remote, sizeMiB * MiB)) };
        } catch (error) {
          result = { sizeMiB, run: index, failed: String(error) };
        } finally {
          await remote.close();
        }
        results.push(result);
        console.log(JSON.stringify({ impl, peer, ...result }));
      }
    }
  } finally {
    await browser?.close();
  }
  const entry = {
    impl,
    peer,
    versions: {
      node: process.version,
      werift: version("werift"),
      nodeDatachannel: version("node-datachannel"),
      chromium: chromiumVersion,
    },
    machine: {
      os: `${os.type()} ${os.release()} ${os.arch()}`,
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
    },
    results,
  };
  if (values.out) {
    let existing: unknown[] = [];
    try {
      existing = JSON.parse(readFileSync(values.out, "utf8")) as unknown[];
    } catch {
      // A new file.
    }
    writeFileSync(values.out, `${JSON.stringify([...existing, entry], null, 2)}\n`);
  }
}

await main();
// The forked receiver and Playwright keep handles; the bench is done.
process.exit(0);
