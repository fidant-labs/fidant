// Test-only hooks for `fidant <file>`, read from FIDANT_TEST_* variables. They exist only for
// apps/e2e, which needs the relay route on a loopback stack where every direct route works,
// and shorter waits to reach it quickly (as RELAY_CHECK_MS for the server). They are read when
// the command sends, with the menu or without it, and --help leaves them out. Unset, the
// command behaves exactly as without this file.
//
// None of them can make a key or file content leave the machine: they bind the ICE agent to
// a local address, ignore some of the recipient's ICE candidates, and shorten two timers.
// What goes over the network stays what the command sends anyway.
//
// - FIDANT_TEST_BIND_ADDRESS=127.0.0.1: the ICE agent's sockets bind to loopback only.
// - FIDANT_TEST_DROP_REMOTE=direct: ignores the recipient's candidates that would connect
//   directly. On a connection without TURN servers (no relay grant yet) it ignores all of
//   them, so the attempt stalls; on one with TURN servers (after the grant) it ignores the
//   server-reflexive ones, which on loopback reach this machine directly. That makes the relay
//   route likely, not certain: the ICE agent can still learn the page's address from its checks
//   and pair with it directly, so the e2e spec doesn't pin the path (FID-591). It filters only
//   trickled candidates, never the a=candidate lines of the remote description's SDP, so a
//   recipient that put its candidates in the SDP instead would not be filtered.
// - FIDANT_TEST_STALL_MS: how long ICE gets without the relay before the attempt counts as
//   stalled (peer.ts's relayFallbackMs, RELAY_FALLBACK_MS without it).
// - FIDANT_TEST_SETUP_TIMEOUT_MS: how long an attempt may take to open (SETUP_TIMEOUT_MS
//   without it).

import { createSenderPeer } from "@fidant/transfer/peer";
import type { SenderSeams } from "./sender.ts";

// main.ts repeats this prefix, so that it can skip importing this file when none is set.
const TEST_PREFIX = "FIDANT_TEST_";

export type TestHooks = {
  bindAddress?: string;
  dropRemote?: "direct";
  stallMs?: number;
  setupTimeoutMs?: number;
};

const MIN_MS = 50;
const MAX_MS = 60_000;

function milliseconds(name: string, value: string): number | string {
  const ms = /^[0-9]{1,6}$/.test(value) ? Number(value) : Number.NaN;
  if (!(ms >= MIN_MS && ms <= MAX_MS)) {
    return `${name} must be a whole number of milliseconds from ${MIN_MS} to ${MAX_MS}.`;
  }
  return ms;
}

/**
 * The hooks the environment sets, or the problem with them. An unknown FIDANT_TEST_* name is
 * refused only beside a known one, where it is likely a mistyped hook; alone it is ignored, so
 * an unrelated variable in someone's environment doesn't stop the command.
 */
export function parseTestHooks(env: NodeJS.ProcessEnv): TestHooks | { problem: string } {
  const hooks: TestHooks = {};
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(TEST_PREFIX) || value === undefined) {
      continue;
    }
    switch (name) {
      case "FIDANT_TEST_BIND_ADDRESS":
        if (value !== "127.0.0.1") {
          return { problem: `${name} can only be 127.0.0.1.` };
        }
        hooks.bindAddress = value;
        break;
      case "FIDANT_TEST_DROP_REMOTE":
        if (value !== "direct") {
          return { problem: `${name} can only be direct.` };
        }
        hooks.dropRemote = value;
        break;
      case "FIDANT_TEST_STALL_MS":
      case "FIDANT_TEST_SETUP_TIMEOUT_MS": {
        const ms = milliseconds(name, value);
        if (typeof ms === "string") {
          return { problem: ms };
        }
        if (name === "FIDANT_TEST_STALL_MS") {
          hooks.stallMs = ms;
        } else {
          hooks.setupTimeoutMs = ms;
        }
        break;
      }
      default:
        unknown.push(name);
    }
  }
  if (unknown.length > 0 && Object.keys(hooks).length > 0) {
    return { problem: `${unknown[0]} is not a test setting this command knows.` };
  }
  return hooks;
}

const hasTurn = (config: RTCConfiguration | undefined) =>
  (config?.iceServers ?? []).some((server) =>
    (Array.isArray(server.urls) ? server.urls : [server.urls]).some(
      (url) => url.startsWith("turn:") || url.startsWith("turns:"),
    ),
  );

/** "candidate:… typ srflx …" in the browser's form, or with the SDP line's a=. */
const candidateType = (candidate: string) => / typ ([a-z]+)/.exec(candidate)?.[1];

/** The peer connection class with the bind address and the dropped candidates. */
export function testRtc(
  base: typeof RTCPeerConnection,
  hooks: Pick<TestHooks, "bindAddress" | "dropRemote">,
): typeof RTCPeerConnection {
  if (!hooks.bindAddress && !hooks.dropRemote) {
    return base;
  }
  const Base = base as unknown as new (config?: RTCConfiguration) => RTCPeerConnection;
  class WithTestHooks extends Base {
    readonly #relayed: boolean;
    constructor(config: RTCConfiguration = {}) {
      // node-datachannel's polyfill hands the whole config on to libdatachannel's RtcConfig,
      // which takes bindAddress.
      super(
        hooks.bindAddress
          ? ({ ...config, bindAddress: hooks.bindAddress } as RTCConfiguration)
          : config,
      );
      this.#relayed = hasTurn(config);
    }

    override addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
      const text = candidate?.candidate;
      if (hooks.dropRemote === "direct" && text) {
        if (!this.#relayed || candidateType(text) === "srflx") {
          return Promise.resolve();
        }
      }
      return super.addIceCandidate(candidate ?? undefined);
    }
  }
  return Object.assign(WithTestHooks, {
    generateCertificate: base.generateCertificate,
  }) as unknown as typeof RTCPeerConnection;
}

/** The sender's seams for these hooks, on top of the connection class and the peer it would use. */
export function testSeams(
  hooks: TestHooks,
  base: typeof RTCPeerConnection,
  create: typeof createSenderPeer = createSenderPeer,
): SenderSeams {
  const { stallMs } = hooks;
  return {
    ...((hooks.bindAddress || hooks.dropRemote) && { rtc: testRtc(base, hooks) }),
    ...(stallMs !== undefined && {
      createPeer: (options) => create({ ...options, relayFallbackMs: stallMs }),
    }),
    ...(hooks.setupTimeoutMs !== undefined && { setupTimeoutMs: hooks.setupTimeoutMs }),
  };
}
