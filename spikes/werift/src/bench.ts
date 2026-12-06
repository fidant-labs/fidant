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

import { type ChildProcess, fork } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import { FRAME_OVERHEAD_BYTES, MAX_CHUNK_BYTES } from "@fidant/transfer/frames";
import { BUFFER_HIGH_BYTES, BUFFER_LOW_BYTES } from "@fidant/transfer/send-file";
import { chromium } from "@playwright/test";
import { chromiumRemote, type Remote } from "./chromium.ts";
import { type Impl, rtcFor, type Signal, serial } from "./receiver.ts";

const MiB = 1024 * 1024;
const RUN_CAP_MS = 10 * 60 * 1000;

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

export function nodeRemote(impl: Impl, config: RTCConfiguration = { iceServers: [] }): Remote {
  const child: ChildProcess = fork(new URL("./receiver.ts", import.meta.url), [
    impl,
    JSON.stringify(config),
  ]);
  return {
    post: async (signal) => void child.send(signal),
    onSignal: (handle) => child.on("message", (signal: Signal) => handle(signal)),
    cpuSeconds: async () => undefined, // The child reports its own in "done".
    close: async () => void child.kill(),
  };
}

/** What `opened` gets: the connection, and a new offer that resolves once its answer is applied. */
export type Opened = { pc: RTCPeerConnection; offer: () => Promise<void> };

/**
 * One transfer of `bytes` on a new connection made with `config`. `opened`, if given, runs once
 * the channel is open and before the first send (turn.ts reads the selected pair and restarts
 * there); what it returns is merged into the result.
 */
export async function sendOnce(
  impl: Impl,
  remote: Remote,
  bytes: number,
  config: RTCConfiguration = { iceServers: [] },
  opened?: (connection: Opened) => Promise<object>,
): Promise<Omit<Result, "sizeMiB" | "run">> {
  const pc = new (rtcFor(impl))(config);
  const channel = pc.createDataChannel("fidant", { ordered: true });
  channel.binaryType = "arraybuffer";
  let done: (signal: Extract<Signal, { type: "done" }>) => void = () => {};
  const finished = new Promise<Extract<Signal, { type: "done" }>>((resolve) => {
    done = resolve;
  });
  let answered: () => void = () => {};
  remote.onSignal(
    serial(async (signal: Signal) => {
      if (signal.type === "sdp") {
        await pc.setRemoteDescription(signal.sdp);
        answered();
      } else if (signal.type === "candidate") {
        await pc.addIceCandidate(signal.candidate);
      } else if (signal.type === "done") {
        done(signal);
      }
    }),
  );
  // Candidates wait until their offer has gone, as the receiver needs it first.
  let early: RTCIceCandidateInit[] = [];
  let offered = false;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const candidate = event.candidate.toJSON?.() ?? event.candidate;
      if (offered) {
        remote.post({ type: "candidate", candidate }).catch(() => {});
      } else {
        early.push(candidate);
      }
    }
  };
  const offer = async () => {
    offered = false;
    early = [];
    const answer = new Promise<void>((resolve) => {
      answered = resolve;
    });
    await pc.setLocalDescription();
    await remote.post({ type: "sdp", sdp: { type: "offer", sdp: pc.localDescription?.sdp ?? "" } });
    offered = true;
    for (const candidate of early) {
      await remote.post({ type: "candidate", candidate });
    }
    // A receiver that never answers must not hang the run.
    await Promise.race([
      answer,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("no answer in 30 s")), 30_000).unref(),
      ),
    ]);
  };
  const open = new Promise<void>((resolve) => channel.addEventListener("open", () => resolve()));
  let stop = false;
  try {
    await remote.post({ type: "expect", bytes });
    await offer();
    await Promise.race([
      open,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("no channel in 30 s")), 30_000).unref(),
      ),
    ]);
    const extra = (await opened?.({ pc, offer })) ?? {};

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

    // A failure of the sending ends the run at once, as an error the caller records.
    let fail: (error: unknown) => void = () => {};
    const broken = new Promise<never>((_, reject) => {
      fail = reject;
    });
    broken.catch(() => {});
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
    sending.catch(fail);
    const outcome = await Promise.race([finished, cap, broken]);
    const seconds = (performance.now() - started) / 1000;
    const senderCpu = process.cpuUsage(cpu);
    if (outcome === "capped") {
      stop = true;
      return { ...extra, chunkBytes, failed: `stopped after ${RUN_CAP_MS / 60000} min` };
    }
    await sending;
    const after = await remote.cpuSeconds();
    return {
      ...extra,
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
  let existing: unknown[] = [];
  if (values.out) {
    try {
      existing = JSON.parse(readFileSync(values.out, "utf8")) as unknown[];
    } catch {
      // A new file.
    }
  }
  // Rewritten after every run, so a crash keeps the runs before it.
  const save = () => {
    if (!values.out) {
      return;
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
    writeFileSync(values.out, `${JSON.stringify([...existing, entry], null, 2)}\n`);
  };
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
        save();
      }
    }
  } finally {
    await browser?.close();
  }
}

if (import.meta.main) {
  await main();
  // The forked receiver and Playwright keep handles; the bench is done.
  process.exit(0);
}
