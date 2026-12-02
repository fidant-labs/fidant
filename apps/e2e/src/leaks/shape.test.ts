import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientMessage, RelayMessage, ServerMessage } from "@fidant/protocol";
import type { ObservationRecord } from "../observations.ts";
import { frameRecord } from "../recorder.ts";
import { minSealedBytes, shapeViolations } from "./shape.ts";

const file = "observations/t/command.jsonl";
const signal = "wss://127.0.0.1:8443/signal";
const link = "AAAAAAAAAAAAAAAAAAAAAA";
const attempt = "BBBBBBBBBBBBBBBBBBBBBB";
const rule = { sends: ["host", "relay", "refuse", "path"] } as const;

/** Bytes shaped like a sealed signal: no JSON, no SDP. */
const sealed = Buffer.alloc(64, 0xa5).toString("base64url");

const sent = (message: ClientMessage, url = signal) =>
  frameRecord("frame-sent", url, JSON.stringify(message));
const received = (message: ServerMessage, url = signal) =>
  frameRecord("frame-received", url, JSON.stringify(message));
const relayOf = (bytes: Buffer): RelayMessage => ({
  t: "relay",
  link,
  data: bytes.toString("base64url"),
});

const check = (...records: ObservationRecord[]) => shapeViolations(file, records, rule);

test("passes the frames of a sender that keeps to the protocol", () => {
  assert.deepEqual(
    check(
      { type: "websocket-open", time: "", url: signal },
      received({ t: "hello", mail: false }),
      sent({ t: "host", links: [link], turn: false }),
      received({ t: "joined", link, attempt, iceServers: [], turn: false }),
      received({ t: "relay", link, data: sealed }),
      sent({ t: "relay", link, data: sealed }),
      sent({ t: "path", link, path: "direct" }),
      sent({ t: "refuse", link, attempt, reason: "busy" }),
      { type: "websocket-close", time: "", url: signal },
    ),
    [],
  );
});

test("names a sent frame the server would not accept, by line and type", () => {
  assert.deepEqual(
    check(
      received({ t: "hello", mail: false }),
      frameRecord(
        "frame-sent",
        signal,
        JSON.stringify({ t: "host", links: [link], turn: false, name: "x" }),
      ),
      frameRecord("frame-sent", signal, "not json"),
    ),
    [
      `${file}#2 frame-sent: not a message the server accepts`,
      `${file}#3 frame-sent: not a message the server accepts`,
    ],
  );
});

test("names a sent message of a type this side does not send", () => {
  assert.deepEqual(check(sent({ t: "join", link, attempt })), [
    `${file}#1 frame-sent: "join" is not one of the types this side sends`,
  ]);
});

test("names a received frame the client would not accept", () => {
  assert.deepEqual(
    check(
      frameRecord("frame-received", signal, JSON.stringify({ t: "hello", mail: false, size: 1 })),
    ),
    [`${file}#1 frame-received: not a message the client accepts`],
  );
});

test("names binary frames either way", () => {
  const bytes = Buffer.from(JSON.stringify({ t: "path", link, path: "direct" }));
  assert.deepEqual(
    check(frameRecord("frame-sent", signal, bytes), frameRecord("frame-received", signal, bytes)),
    [
      `${file}#1 frame-sent: binary frame, not a text message`,
      `${file}#2 frame-received: binary frame, not a text message`,
    ],
  );
});

test("names relay data shorter than a sealed signal's IV and tag", () => {
  assert.deepEqual(check(sent(relayOf(Buffer.alloc(minSealedBytes, 0xa5)))), []);
  assert.deepEqual(check(sent(relayOf(Buffer.alloc(minSealedBytes - 1, 0xa5)))), [
    `${file}#1 frame-sent: relay data is 27 bytes, under the 28 of a sealed signal`,
  ]);
});

test("names relay data that is JSON, either way", () => {
  const json = Buffer.from(JSON.stringify({ kind: "ice", candidate: null, pad: "x".repeat(20) }));
  assert.deepEqual(check(sent(relayOf(json)), received(relayOf(json))), [
    `${file}#1 frame-sent: relay data is JSON, not sealed`,
    `${file}#2 frame-received: relay data is JSON, not sealed`,
  ]);
});

test("names relay data that holds plaintext SDP or ICE", () => {
  const sealedWith = (text: string) =>
    relayOf(Buffer.concat([Buffer.alloc(32, 0xa5), Buffer.from(text, "latin1")]));
  assert.deepEqual(
    check(
      sent(sealedWith("v=0\r\no=- 1 2 IN IP4 127.0.0.1")),
      sent(sealedWith('"sdp":"v=0\\r\\no=- 1')),
      received(sealedWith("a=candidate:1 1 udp 1 10.0.0.1 9 typ host")),
      sent(sealedWith("candidate:1 1 udp 1 10.0.0.1 9 typ host")),
    ),
    [
      `${file}#1 frame-sent: relay data contains "v=0\\r\\n"`,
      `${file}#2 frame-sent: relay data contains "v=0\\\\r\\\\n"`,
      `${file}#3 frame-received: relay data contains "candidate:"`,
      `${file}#4 frame-sent: relay data contains "candidate:"`,
    ],
  );
});

test("checks only frames of the signaling socket", () => {
  const other = "wss://127.0.0.1:8443/elsewhere";
  assert.deepEqual(
    check(
      frameRecord("frame-sent", other, "not json"),
      frameRecord("frame-received", other, Buffer.from("x")),
      frameRecord("frame-sent", `${signal}?x=1`, "not json"),
    ),
    [`${file}#3 frame-sent: not a message the server accepts`],
  );
});
