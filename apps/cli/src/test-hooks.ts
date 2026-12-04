// Test-only hooks for `fidant <file>`, read from FIDANT_TEST_* variables. They exist only for
// apps/e2e's loopback stack, which needs the command's waits shorter to reach its relay path
// quickly (as RELAY_CHECK_MS for the server). They are read when the command sends, with the
// menu or without it, and --help leaves them out. Unset, the command behaves exactly as
// without this file.
//
// None of them can make a key or file content leave the machine: they only shorten two timers.
// What goes over the network stays what the command sends anyway.
//
// - FIDANT_TEST_STALL_MS: how long ICE gets without the relay before the attempt counts as
//   stalled (peer.ts's relayFallbackMs, RELAY_FALLBACK_MS without it).
// - FIDANT_TEST_SETUP_TIMEOUT_MS: how long an attempt may take to open (SETUP_TIMEOUT_MS
//   without it).
//
// Any other FIDANT_TEST_* name falls under the unknown-name rule in parseTestHooks.

import { createSenderPeer } from "@fidant/transfer/peer";
import type { SenderSeams } from "./sender.ts";

// main.ts repeats this prefix, so that it can skip importing this file when none is set.
const TEST_PREFIX = "FIDANT_TEST_";

export type TestHooks = {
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

/** The sender's seams for these hooks, on top of the peer it would use. */
export function testSeams(
  hooks: TestHooks,
  create: typeof createSenderPeer = createSenderPeer,
): SenderSeams {
  const { stallMs } = hooks;
  return {
    ...(stallMs !== undefined && {
      createPeer: (options) => create({ ...options, relayFallbackMs: stallMs }),
    }),
    ...(hooks.setupTimeoutMs !== undefined && { setupTimeoutMs: hooks.setupTimeoutMs }),
  };
}
