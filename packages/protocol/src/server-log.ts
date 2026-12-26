// The server's log vocabulary: the only events, fields and reasons a log line may carry. It is not a
// wire form: no client sends or parses it. The server logs through it, and /privacy and the leak
// checks list it.

import type { CodeResult, ConnectionPath, ErrorCode, RefusedReason } from "./signaling.ts";

/** A refusal reason the server writes to its log: every one but `turn` (decision 0036). */
export type LoggedRefusal = Exclude<RefusedReason, "turn">;

/** Why the server rejects a WebSocket upgrade. */
export const UPGRADE_REJECT_REASONS = ["path", "origin", "full", "forwarded", "address"] as const;
export type UpgradeRejectReason = (typeof UPGRADE_REJECT_REASONS)[number];

/** Every value the server may write in a log line's `reason` field. Never `turn` (decision 0036). */
export type LogReason = LoggedRefusal | UpgradeRejectReason | CodeResult | "unverified";

/** The only events a log line may name. */
export const LOG_EVENTS = [
  "listening",
  "upgrade-rejected",
  "bad-message",
  "error",
  "host",
  "host-gone",
  "refused",
  "joined",
  "parked",
  "relay-dropped",
  "rate-limited",
  "relay",
  "path",
  "host-closed",
  "left",
  "email",
  "code",
  "verified",
  "resumed",
  "resume-refused",
  "slack-installed",
  "slack-not-installed",
  "relay-key",
  "relay-cert",
] as const;
export type LogEvent = (typeof LOG_EVENTS)[number];

/** The only fields a log line may carry, besides `event`. `link` is cut to its first 6 characters. */
export type LogFields = {
  link?: string;
  links?: number;
  bytes?: number;
  reason?: LogReason;
  code?: ErrorCode;
  port?: number;
  path?: ConnectionPath;
  /** A relay's ID, not a transfer's. */
  relay?: string;
  /** The SHA-256 of a relay certificate's public key (SPKI, DER), in hex. */
  keySha256?: string;
  /** The server kept this key for the relay before, since it started. */
  returned?: true;
  /** Whole days until a relay's certificate expires. */
  daysLeft?: number;
};
