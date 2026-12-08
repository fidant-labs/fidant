// An ICE restart in the middle of a transfer from werift to Chromium, the case
// the command would meet: it is always the sender, so it is always the side
// that restarts (werift offers, Chromium answers).
//
//   node src/restart.ts [--mib 1024] [--runs 3] [--at 0.3] [--out results/x.json]
//
// --at above 1 never restarts: the control run. --out appends to the file.
//
// Each run opens a new connection (host candidates only, offline) and sends
// `--mib` MiB paced as bench.ts sends. Once `--at` of it has gone, werift calls
// restartIce, makes a new offer with setLocalDescription() and Chromium
// answers, while the sending goes on. A run records: the local and remote ICE
// username fragments before and after; how many candidates werift gathered
// after the restart; every readyState change of the channel on both sides
// after it opened (none means it stayed "open"); the gaps between messages
// that arrived in the page (the longest of the whole run, and the longest
// from the restart on); the time from restartIce to the applied answer, to
// werift's selected candidate pair changing and to each later ICE and
// connection state change on both sides; and whether every byte arrived.
// os.loadavg() is recorded before and after each run, as the machine is shared.

import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import { FRAME_OVERHEAD_BYTES, MAX_CHUNK_BYTES } from "@fidant/transfer/frames";
import { BUFFER_HIGH_BYTES, BUFFER_LOW_BYTES } from "@fidant/transfer/send-file";
import { chromium } from "@playwright/test";
import { chromiumRemote, type PageReport, type Remote } from "./chromium.ts";
import { type Signal, serial } from "./receiver.ts";
import { WeriftRTC } from "./rtc.ts";

const MiB = 1024 * 1024;
const RUN_CAP_MS = 10 * 60 * 1000;

const now = () => performance.timeOrigin + performance.now();
const round = (value: number) => Math.round(value * 10) / 10;
const ufrag = (sdp: string | undefined) => sdp?.match(/^a=ice-ufrag:(\S+)/m)?.[1];

async function selectedPair(pc: RTCPeerConnection): Promise<string | undefined> {
  const stats = await pc.getStats();
  for (const entry of stats.values()) {
    if (entry.type === "transport" && entry.selectedCandidatePairId) {
      const pair = stats.get(entry.selectedCandidatePairId);
      const local = stats.get(pair?.localCandidateId);
      const remote = stats.get(pair?.remoteCandidateId);
      // No addresses: they are this machine's, and the results are committed.
      const family = (address?: string) => (address?.includes(":") ? "IPv6" : "IPv4");
      return `${entry.selectedCandidatePairId} ${local?.candidateType} ${family(local?.address)} -> ${remote?.candidateType} ${family(remote?.address)}`;
    }
  }
  return undefined;
}

const within = (timeline: [number, string][], from: number) =>
  timeline.filter(([at]) => at >= from).map(([at, state]) => [round(at - from), state]);

async function restartOnce(remote: Remote, bytes: number, at: number) {
  const pc = new WeriftRTC({ iceServers: [] });
  const channel = pc.createDataChannel("fidant", { ordered: true });
  channel.binaryType = "arraybuffer";
  const senderChannel: [number, string][] = [];
  const senderIce: [number, string][] = [];
  const senderConnection: [number, string][] = [];
  pc.oniceconnectionstatechange = () => senderIce.push([now(), pc.iceConnectionState]);
  pc.onconnectionstatechange = () => senderConnection.push([now(), pc.connectionState]);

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
  // Candidates wait until their offer has gone, as the page needs it first.
  let early: RTCIceCandidateInit[] = [];
  let offered = false;
  let gathered = 0;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      gathered++;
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
    // A page that never answers must not hang the run past its own error.
    await Promise.race([
      answer,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("no answer in 30 s")), 30_000).unref(),
      ),
    ]);
  };

  const opened = new Promise<void>((resolve) => channel.addEventListener("open", () => resolve()));
  let stop = false;
  try {
    await remote.post({ type: "expect", bytes });
    await offer();
    await Promise.race([
      opened,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("no channel in 30 s")), 30_000).unref(),
      ),
    ]);
    for (const event of ["closing", "close", "error"]) {
      channel.addEventListener(event, () => senderChannel.push([now(), channel.readyState]));
    }

    const restart = async () => {
      const before = {
        local: ufrag(pc.localDescription?.sdp),
        remote: ufrag(pc.remoteDescription?.sdp),
        pair: await selectedPair(pc),
      };
      const gatheredBefore = gathered;
      const started = now();
      pc.restartIce();
      await offer();
      const answerMs = now() - started;
      // The new pair: poll werift's selected pair until there is one and it differs.
      let pair = before.pair;
      while ((!pair || pair === before.pair) && now() - started < 30_000 && !stop) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        pair = await selectedPair(pc);
      }
      return {
        started,
        ufrag: {
          localBefore: before.local,
          localAfter: ufrag(pc.localDescription?.sdp),
          remoteBefore: before.remote,
          remoteAfter: ufrag(pc.remoteDescription?.sdp),
        },
        pairBefore: before.pair,
        pairAfter: pair,
        answerAppliedMs: round(answerMs),
        pairChangedMs: !pair || pair === before.pair ? null : round(now() - started),
        candidatesAfter: () => gathered - gatheredBefore,
      };
    };

    const chunkBytes = Math.min(
      MAX_CHUNK_BYTES,
      (pc.sctp?.maxMessageSize ?? 0) - FRAME_OVERHEAD_BYTES,
    );
    const chunk = new Uint8Array(chunkBytes);
    channel.bufferedAmountLowThreshold = BUFFER_LOW_BYTES;
    const started = performance.now();
    let restarting: ReturnType<typeof restart> | undefined;
    // A failure of the sending or the restart ends the run at once, as an error the caller records.
    let fail: (error: unknown) => void = () => {};
    const broken = new Promise<never>((_, reject) => {
      fail = reject;
    });
    broken.catch(() => {});
    const sending = (async () => {
      for (let sent = 0; sent < bytes && !stop; ) {
        if (!restarting && sent >= bytes * at) {
          restarting = restart();
          restarting.catch(fail);
        }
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
    const cap = new Promise<"capped">((resolve) =>
      setTimeout(resolve, RUN_CAP_MS, "capped").unref(),
    );
    const outcome = await Promise.race([finished, cap, broken]);
    const seconds = (performance.now() - started) / 1000;
    if (outcome === "capped") {
      stop = true;
      // The restart may be stuck too, so it gets a few seconds, not an await.
      const late = await Promise.race([
        restarting?.catch(() => null) ?? null,
        new Promise<null>((resolve) => setTimeout(resolve, 5_000, null).unref()),
      ]);
      return { failed: `stopped after ${RUN_CAP_MS / 60000} min`, restart: late };
    }
    await sending;
    const { started: restartedAt, candidatesAfter, ...restarted } = (await restarting) ?? {};
    const page = outcome.page as PageReport;
    // With no restart (the control), times count from the first send.
    const from = restartedAt ?? performance.timeOrigin + started;
    return {
      bytesSent: bytes,
      bytesReceived: outcome.bytes,
      intact: outcome.bytes === bytes,
      seconds: round(seconds),
      mbPerSecond: round(bytes / MiB / seconds),
      restart: {
        ...restarted,
        candidatesGathered: candidatesAfter?.(),
        senderChannelReadyState: channel.readyState,
        senderChannelChanges: senderChannel.map(([t, s]) => [round(t - from), s]),
        pageChannelChanges: page.channelStates.map(([t, s]) => [round(t - from), s]),
        senderIceAfter: within(senderIce, from),
        senderConnectionAfter: within(senderConnection, from),
        pageIceAfter: within(page.iceConnectionStates, from),
        pageConnectionAfter: within(page.connectionStates, from),
        maxGapMs: round(page.maxGapMs),
        maxGapFromRestartMs: round(
          Math.max(0, ...page.gaps.filter(([t]) => t >= from).map(([, gap]) => gap)),
        ),
        // Gaps over 100 ms, as [ms after the restart the gap ended, gap ms].
        gaps: page.gaps.map(([t, gap]) => [round(t - from), round(gap)]),
      },
    };
  } finally {
    stop = true;
    pc.close();
  }
}

const version = (name: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8"),
    ) as { version: string }
  ).version;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      mib: { type: "string", default: "1024" },
      runs: { type: "string", default: "3" },
      at: { type: "string", default: "0.3" },
      out: { type: "string" },
    },
  });
  const sizeMiB = Number(values.mib);
  const at = Number(values.at);
  const browser = await chromium.launch({
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  const results: unknown[] = [];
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
      scenario:
        at > 1
          ? "control: the same transfer with no restart"
          : "restart mid-transfer, werift offers, Chromium answers",
      versions: {
        node: process.version,
        werift: version("werift"),
        chromium: browser.version(),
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
    for (let index = 1; index <= Number(values.runs); index++) {
      const remote = await chromiumRemote(browser);
      const loadBefore = os.loadavg().map(round);
      let result: object;
      try {
        result = await restartOnce(remote, sizeMiB * MiB, at);
      } catch (error) {
        result = { failed: String(error) };
      } finally {
        await remote.close();
      }
      const entry = { run: index, sizeMiB, restartAt: at, loadBefore, ...result };
      results.push({ ...entry, loadAfter: os.loadavg().map(round) });
      console.log(JSON.stringify(results.at(-1)));
      save();
    }
  } finally {
    await browser.close();
  }
}

await main();
// Playwright keeps handles; the run is done.
process.exit(0);
