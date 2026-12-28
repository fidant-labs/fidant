// The plaintext of every sealed relay signal between the two peers (peer.ts):
// the commit, offer, answer, ICE candidates and restart-* descriptions, and each
// side's first signal, the version marker. A released CLI sends and reads this
// form, so a change to it raises FRAME_VERSION (frames.ts) and the CLI floor.
//
// The version marker is an `ice` signal whose empty candidate has the username
// fragment "fidant-v<FRAME_VERSION>". Pages from before the version check drop
// it like a candidate for another ICE username fragment.
//
// The closed marker has the same form, with "fidant-closed", so a sender from before it drops it the
// same way. A group link's card that takes no more seals it as its only signal (decision 0227). Its
// sdpMid names the answer the card has from that sender (decision 0236), which a sender from before
// that doesn't read.

import { decodeBase64url } from "./base64url.ts";

/** The data channel label. Fixed and neutral: never a file or recipient name. */
export const CHANNEL_LABEL = "fidant";

/** Wire form of an ICE candidate inside a sealed signal. */
export type SignalCandidate = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment: string | null;
};

/** The plaintext inside a sealed relay message. `candidate: null` ends trickle ICE. */
export type SignalPayload =
  | { kind: "commit"; hash: string }
  | { kind: "offer"; sdp: string; check: boolean }
  | { kind: "answer" | "restart-offer" | "restart-answer"; sdp: string }
  | { kind: "ice"; candidate: SignalCandidate | null };

type Fields = Record<string, unknown>;

function hasKeys(value: Fields, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function parseCandidate(value: unknown): SignalCandidate | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const fields = value as Fields;
  if (!hasKeys(fields, ["candidate", "sdpMid", "sdpMLineIndex", "usernameFragment"])) {
    return undefined;
  }
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = fields;
  if (typeof candidate !== "string" || !isNullableString(sdpMid)) {
    return undefined;
  }
  if (!isNullableString(usernameFragment)) {
    return undefined;
  }
  if (
    sdpMLineIndex !== null &&
    !(typeof sdpMLineIndex === "number" && Number.isInteger(sdpMLineIndex) && sdpMLineIndex >= 0)
  ) {
    return undefined;
  }
  return { candidate, sdpMid, sdpMLineIndex, usernameFragment };
}

/** Checks an opened signal's shape. Returns undefined if it is not a SignalPayload. */
export function parseSignalPayload(value: unknown): SignalPayload | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const fields = value as Fields;
  switch (fields.kind) {
    case "commit":
      if (!hasKeys(fields, ["kind", "hash"]) || typeof fields.hash !== "string") {
        return undefined;
      }
      return decodeBase64url(fields.hash)?.length === 32
        ? { kind: "commit", hash: fields.hash }
        : undefined;
    case "offer":
      if (!hasKeys(fields, ["kind", "sdp", "check"]) || typeof fields.check !== "boolean") {
        return undefined;
      }
      if (typeof fields.sdp !== "string" || fields.sdp.length === 0) {
        return undefined;
      }
      return { kind: "offer", sdp: fields.sdp, check: fields.check };
    case "answer":
    case "restart-offer":
    case "restart-answer":
      if (!hasKeys(fields, ["kind", "sdp"]) || typeof fields.sdp !== "string") {
        return undefined;
      }
      if (fields.sdp.length === 0) {
        return undefined;
      }
      return { kind: fields.kind, sdp: fields.sdp };
    case "ice": {
      if (!hasKeys(fields, ["kind", "candidate"])) {
        return undefined;
      }
      if (fields.candidate === null) {
        return { kind: "ice", candidate: null };
      }
      const candidate = parseCandidate(fields.candidate);
      return candidate ? { kind: "ice", candidate } : undefined;
    }
    default:
      return undefined;
  }
}

/** Ends the sender's offer SDP: its sealed word on our relay (0167), of one length either way. Peers from before it, and browsers, ignore the line. */
export const relayLine = (allowed: boolean): string =>
  `a=fidant-relay:${allowed ? "yes" : "off"}\r\n`;

/** The frame version assumed for a page that sends no version marker, as no page from before the check does. */
export const UNMARKED_VERSION = 3;

const MARKER = /^fidant-v([1-9][0-9]{0,2})$/;

/** Each side's first signal. Never change its form: pages from before the version check must keep dropping it. */
export function versionMarker(version: number): SignalPayload {
  return {
    kind: "ice",
    candidate: {
      candidate: "",
      sdpMid: null,
      sdpMLineIndex: null,
      usernameFragment: `fidant-v${version}`,
    },
  };
}

/** The version a signal names if it is exactly a version marker, else undefined. */
export function markedVersion(payload: SignalPayload): number | undefined {
  if (payload.kind !== "ice" || payload.candidate === null) {
    return undefined;
  }
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = payload.candidate;
  if (candidate !== "" || sdpMid !== null || sdpMLineIndex !== null || usernameFragment === null) {
    return undefined;
  }
  const digits = MARKER.exec(usernameFragment)?.[1];
  return digits === undefined ? undefined : Number(digits);
}

const CLOSED = "fidant-closed";

/** What a group link that takes no more submissions tells a late sender (decision 0227). */
export function closedMarker(answer: string): SignalPayload {
  return {
    kind: "ice",
    candidate: { candidate: "", sdpMid: answer, sdpMLineIndex: null, usernameFragment: CLOSED },
  };
}

/** What a closed marker names, "" for one from before decision 0236, or undefined for any other signal. */
export function closedAnswer(payload: SignalPayload): string | undefined {
  return payload.kind === "ice" &&
    payload.candidate?.candidate === "" &&
    payload.candidate.usernameFragment === CLOSED
    ? (payload.candidate.sdpMid ?? "")
    : undefined;
}
