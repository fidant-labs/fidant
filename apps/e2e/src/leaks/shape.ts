import {
  type ClientMessage,
  parseClientMessage,
  parseServerMessage,
  type RelayMessage,
} from "@fidant/protocol";
import type { ObservationRecord } from "../observations.ts";

/**
 * What a recorded signaling socket may carry: the message types its side sends, or, without
 * `sends`, every type the server accepts, as for a page, which may host links and join them.
 */
export interface ShapeRule {
  sends?: readonly ClientMessage["t"][];
}

/** A sealed signal is a 12-byte IV and a 16-byte AES-GCM tag around its ciphertext (keys.ts). */
export const minSealedBytes = 12 + 16;

/**
 * Plaintext SDP or ICE in relay data. The SDP markers keep their line end, as raw CRLF or as
 * JSON escapes, so random ciphertext matches one only once in about 2^40 positions; `candidate:`
 * opens every ICE candidate line, with or without SDP's `a=`.
 */
const plaintextMarkers = ["v=0\r\n", "v=0\\r\\n", "candidate:"];

/** Whether a record is a frame of the signaling socket, the only one `shapeViolations` checks. */
function isSignalFrame(
  record: ObservationRecord,
): record is Extract<ObservationRecord, { type: "frame-sent" | "frame-received" }> {
  return (
    (record.type === "frame-sent" || record.type === "frame-received") &&
    URL.canParse(record.url) &&
    new URL(record.url).pathname === "/signal"
  );
}

/** What is wrong with a relay message's `data`, or undefined when it reads as sealed. */
function relayDataViolation({ data }: RelayMessage): string | undefined {
  const bytes = Buffer.from(data, "base64url");
  if (bytes.length < minSealedBytes) {
    return `relay data is ${bytes.length} bytes, under the ${minSealedBytes} of a sealed signal`;
  }
  try {
    JSON.parse(bytes.toString("utf8"));
    return "relay data is JSON, not sealed";
  } catch {
    // Not JSON, as sealed data should be.
  }
  const text = bytes.toString("latin1");
  const marker = plaintextMarkers.find((needle) => text.includes(needle));
  return marker === undefined ? undefined : `relay data contains ${JSON.stringify(marker)}`;
}

/**
 * Violations of the signaling protocol in one actor's records, as `<file>#<n> <type>: <rule>`,
 * where `n` is the record's 1-based line, as leak findings number it. Only frames of a `/signal`
 * socket are checked. Every sent frame is text that `parseClientMessage` accepts, of a type in
 * `rule.sends` when it is set; every received frame is text that `parseServerMessage` accepts; and the `data` of
 * every relay message, either way, decodes from base64url to at least a sealed signal's IV and tag,
 * does not parse as JSON and holds no plaintext SDP or ICE marker. A frame's payload is never
 * quoted, so the report repeats no secret a broken frame carries. A frame whose text is one of
 * `malformed`, sent so on purpose, is not checked.
 */
export function shapeViolations(
  file: string,
  records: readonly ObservationRecord[],
  rule: ShapeRule,
  malformed: ReadonlySet<string> = new Set(),
): string[] {
  const violations: string[] = [];
  records.forEach((record, index) => {
    if (!isSignalFrame(record) || malformed.has(record.payload)) {
      return;
    }
    const add = (problem: string) =>
      violations.push(`${file}#${index + 1} ${record.type}: ${problem}`);
    if (record.base64) {
      add("binary frame, not a text message");
      return;
    }
    const sent = record.type === "frame-sent";
    const message = sent ? parseClientMessage(record.payload) : parseServerMessage(record.payload);
    if (!message) {
      add(`not a message the ${sent ? "server" : "client"} accepts`);
      return;
    }
    if (sent && rule.sends && !(rule.sends as readonly string[]).includes(message.t)) {
      add(`"${message.t}" is not one of the types this side sends`);
      return;
    }
    if (message.t === "relay") {
      const problem = relayDataViolation(message);
      if (problem) {
        add(problem);
      }
    }
  });
  return violations;
}
