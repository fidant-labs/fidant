import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAME_VERSION } from "./frames.ts";
import { markedVersion, parseSignalPayload, versionMarker } from "./peer-signal.ts";

const candidate = {
  candidate: "candidate:1 1 udp 2122260223 192.168.1.2 54400 typ host",
  sdpMid: "0",
  sdpMLineIndex: 0,
  usernameFragment: "abcd",
};

const HASH = "eJYHYAxO7JqecPu7xarRNkTK0oca8dgQDy9zzSxGpf4";

test("parseSignalPayload accepts commits, offers, answers and candidates", () => {
  assert.deepEqual(parseSignalPayload({ kind: "commit", hash: HASH }), {
    kind: "commit",
    hash: HASH,
  });
  for (const check of [true, false]) {
    assert.deepEqual(parseSignalPayload({ kind: "offer", sdp: "v=0", check }), {
      kind: "offer",
      sdp: "v=0",
      check,
    });
  }
  assert.deepEqual(parseSignalPayload({ kind: "answer", sdp: "v=0" }), {
    kind: "answer",
    sdp: "v=0",
  });
  for (const kind of ["restart-offer", "restart-answer"]) {
    assert.deepEqual(parseSignalPayload({ kind, sdp: "v=0" }), { kind, sdp: "v=0" });
  }
  assert.deepEqual(parseSignalPayload({ kind: "ice", candidate }), { kind: "ice", candidate });
  assert.deepEqual(parseSignalPayload({ kind: "ice", candidate: null }), {
    kind: "ice",
    candidate: null,
  });
  const nulls = { candidate: "", sdpMid: null, sdpMLineIndex: null, usernameFragment: null };
  assert.deepEqual(parseSignalPayload({ kind: "ice", candidate: nulls }), {
    kind: "ice",
    candidate: nulls,
  });
});

test("parseSignalPayload rejects anything else", () => {
  for (const value of [
    null,
    "offer",
    [],
    {},
    { kind: "commit" },
    { kind: "commit", hash: "" },
    { kind: "commit", hash: HASH.slice(1) },
    { kind: "commit", hash: `${HASH}A` },
    { kind: "commit", hash: `${HASH.slice(1)}+` },
    { kind: "commit", hash: HASH, extra: 1 },
    { kind: "offer" },
    { kind: "offer", sdp: "v=0" },
    { kind: "offer", sdp: "", check: true },
    { kind: "offer", sdp: 1, check: true },
    { kind: "offer", sdp: "v=0", check: "true" },
    { kind: "offer", sdp: "v=0", check: true, name: "x" },
    { kind: "answer", sdp: "v=0", check: true },
    { kind: "restart-offer" },
    { kind: "restart-offer", sdp: "" },
    { kind: "restart-offer", sdp: "v=0", check: true },
    { kind: "restart-answer" },
    { kind: "restart-answer", sdp: "" },
    { kind: "restart-answer", sdp: 1 },
    { kind: "restart-answer", sdp: "v=0", check: true },
    { kind: "restart", sdp: "v=0" },
    { kind: "bye" },
    { kind: "ice" },
    { kind: "ice", candidate: "x" },
    { kind: "ice", candidate: { ...candidate, sdpMLineIndex: -1 } },
    { kind: "ice", candidate: { ...candidate, sdpMLineIndex: 0.5 } },
    { kind: "ice", candidate: { ...candidate, sdpMid: 0 } },
    { kind: "ice", candidate: { ...candidate, extra: 1 } },
    { kind: "ice", candidate: { candidate: candidate.candidate } },
  ]) {
    assert.equal(parseSignalPayload(value), undefined, JSON.stringify(value));
  }
});

test("the version marker is an ICE signal with a fragment no ICE agent makes", () => {
  const marker = versionMarker(FRAME_VERSION);
  assert.deepEqual(parseSignalPayload(marker), marker);
  assert.equal(markedVersion(marker), FRAME_VERSION);
  const fragment = marker.kind === "ice" ? marker.candidate?.usernameFragment : undefined;
  // RFC 8839: an ICE username fragment is ALPHA, DIGIT, "+" and "/" only.
  assert.doesNotMatch(fragment ?? "", /^[A-Za-z0-9+/]*$/);
});

test("markedVersion reads only the exact marker", () => {
  const marker = (fields: object) => ({
    kind: "ice" as const,
    candidate: {
      candidate: "",
      sdpMid: null,
      sdpMLineIndex: null,
      usernameFragment: "fidant-v3",
      ...fields,
    },
  });
  assert.equal(markedVersion(marker({ usernameFragment: "fidant-v1" })), 1);
  assert.equal(markedVersion(marker({ usernameFragment: "fidant-v999" })), 999);
  for (const fields of [
    { usernameFragment: "fidant-v0" },
    { usernameFragment: "fidant-v03" },
    { usernameFragment: "fidant-v1000" },
    { usernameFragment: "fidant-v3 " },
    { usernameFragment: " fidant-v3" },
    { usernameFragment: "fidant-v3\n" },
    { usernameFragment: "fidant-v" },
    { usernameFragment: "fidant-v-3" },
    { usernameFragment: "Fidant-v3" },
    { usernameFragment: null },
    { candidate: candidate.candidate },
    { candidate: " " },
    { sdpMid: "0" },
    { sdpMid: "" },
    { sdpMLineIndex: 0 },
  ]) {
    assert.equal(markedVersion(marker(fields)), undefined, JSON.stringify(fields));
  }
  assert.equal(markedVersion({ kind: "ice", candidate: null }), undefined);
  assert.equal(markedVersion({ kind: "commit", hash: HASH }), undefined);
});
