import assert from "node:assert/strict";
import { test } from "node:test";
import type { ObservationRecord } from "../observations.ts";
import {
  bodyLimits,
  commandOutputCaptures,
  linkPlaceholder,
  logCaptures,
  logSlice,
  namePlaceholder,
  recordCaptures,
} from "./captures.ts";

const time = "2026-11-23T00:00:00.000Z";
const url = "https://localhost:51234/a?b=c";
const file = "observations/t/sender.jsonl";

/** `point = text` for each capture, for compact assertions. */
const shown = (captures: { point: string; bytes: Uint8Array }[]) =>
  captures.map(({ point, bytes }) => `${point} = ${Buffer.from(bytes).toString("latin1")}`);

test("captures a request's URL, each header and its decoded body", () => {
  const records: ObservationRecord[] = [
    { type: "websocket-open", time, url: "wss://localhost:51234/signal" },
    {
      type: "request",
      time,
      method: "POST",
      url,
      headers: { referer: "https://localhost:51234/", "content-type": "text/plain" },
      body: Buffer.from("hello").toString("base64"),
    },
  ];
  assert.deepEqual(shown(recordCaptures(file, records)), [
    `${file}#1 websocket-open.url = wss://localhost:51234/signal`,
    `${file}#2 request.url = ${url}`,
    `${file}#2 request.headers.referer = referer: https://localhost:51234/`,
    `${file}#2 request.headers.content-type = content-type: text/plain`,
    `${file}#2 request.body = hello`,
  ]);
});

test("passes the request's content-encoding as a decode hint", () => {
  const [, body] = recordCaptures(file, [
    {
      type: "request",
      time,
      method: "POST",
      url,
      headers: {},
      body: "AA==",
    },
    {
      type: "request",
      time,
      method: "POST",
      url,
      headers: { "content-encoding": "br" },
      body: "AA==",
    },
  ]).filter((capture) => capture.point.endsWith("body"));
  assert.deepEqual(body?.hints, { contentEncoding: "br" });
});

test("captures response headers, failures and blocked URLs", () => {
  const records: ObservationRecord[] = [
    { type: "response", time, url, status: 200, headers: { "set-cookie": "a=1" } },
    { type: "requestfailed", time, url, failure: "net::ERR_ABORTED" },
    { type: "blocked", time, url: "https://example.com/", kind: "http" },
  ];
  assert.deepEqual(shown(recordCaptures(file, records)), [
    `${file}#1 response.url = ${url}`,
    `${file}#1 response.headers.set-cookie = set-cookie: a=1`,
    `${file}#2 requestfailed.url = ${url}`,
    `${file}#2 requestfailed.failure = net::ERR_ABORTED`,
    `${file}#3 blocked.url = https://example.com/`,
  ]);
});

test("skips only the headers of a local response, the command's handoff of decision 0040", () => {
  const local = "http://127.0.0.1:40123/file";
  const records: ObservationRecord[] = [
    { type: "request", time, method: "GET", url: local, headers: { origin: "https://a" } },
    { type: "response", time, url: local, status: 200, headers: { "x-fidant-name": "n" } },
    {
      type: "response",
      time,
      url: local,
      status: 200,
      headers: { "x-fidant-name": "n" },
      local: true,
    },
  ];
  assert.deepEqual(shown(recordCaptures(file, records)), [
    `${file}#1 request.url = ${local}`,
    `${file}#1 request.headers.origin = origin: https://a`,
    `${file}#2 response.url = ${local}`,
    `${file}#2 response.headers.x-fidant-name = x-fidant-name: n`,
    `${file}#3 response.url = ${local}`,
  ]);
});

test("captures text frames as they are and binary frames decoded", () => {
  const ws = "wss://localhost:51234/signal";
  const captures = recordCaptures(file, [
    { type: "frame-sent", time, url: ws, payload: '{"t":"host","links":[]}' },
    { type: "frame-received", time, url: ws, payload: "AAH+/w==", base64: true },
  ]);
  assert.equal(captures[1]?.point, `${file}#1 frame-sent.payload`);
  assert.equal(Buffer.from(captures[1]?.bytes ?? []).toString(), '{"t":"host","links":[]}');
  assert.equal(captures[3]?.point, `${file}#2 frame-received.payload`);
  assert.deepEqual([...(captures[3]?.bytes ?? [])], [0, 1, 254, 255]);
});

test("captures a control frame's payload: ping and pong data decoded, a close reason as text", () => {
  const ws = "wss://localhost:51234/signal";
  const records: ObservationRecord[] = [
    { type: "control-sent", time, url: ws, opcode: "ping", payload: "U0VDUkVU", base64: true },
    { type: "control-received", time, url: ws, opcode: "pong", payload: "U0VDUkVU", base64: true },
    { type: "control-sent", time, url: ws, opcode: "close", code: 4000, payload: "SECRET" },
  ];
  assert.deepEqual(shown(recordCaptures(file, records)), [
    `${file}#1 control-sent.url = ${ws}`,
    `${file}#1 control-sent.payload = SECRET`,
    `${file}#2 control-received.url = ${ws}`,
    `${file}#2 control-received.payload = SECRET`,
    `${file}#3 control-sent.url = ${ws}`,
    `${file}#3 control-sent.payload = SECRET`,
  ]);
});

test("captures a console message's page URL and text", () => {
  const records: ObservationRecord[] = [{ type: "console", time, url, text: "fidant: key=SECRET" }];
  assert.deepEqual(shown(recordCaptures(file, records)), [
    `${file}#1 console.url = ${url}`,
    `${file}#1 console.text = fidant: key=SECRET`,
  ]);
});

const log = Buffer.from("one\ntwo\nthree\nfou");

test("slices a whole log into its complete lines", () => {
  assert.deepEqual(logSlice(log), { lines: ["one", "two", "three"], firstLine: 1 });
  assert.deepEqual(logSlice(Buffer.alloc(0)), { lines: [], firstLine: 1 });
  assert.deepEqual(logSlice(Buffer.from("a\n\nb\n")), { lines: ["a", "", "b"], firstLine: 1 });
});

test("slices from a line start, counting the lines before it", () => {
  assert.deepEqual(logSlice(log, 4), { lines: ["two", "three"], firstLine: 2 });
  assert.deepEqual(logSlice(log, 8), { lines: ["three"], firstLine: 3 });
});

test("leaves out a line that began before the start or is still being written", () => {
  assert.deepEqual(logSlice(log, 5), { lines: ["three"], firstLine: 3 });
  assert.deepEqual(logSlice(log, 14), { lines: [], firstLine: 4 });
  assert.deepEqual(logSlice(log, 100), { lines: [], firstLine: 4 });
});

test("names each log line by file and line number", () => {
  assert.deepEqual(shown(logCaptures("observations/run/server.stdout.log", logSlice(log, 4))), [
    "observations/run/server.stdout.log:2 = two",
    "observations/run/server.stdout.log:3 = three",
  ]);
});

test("keeps an unterminated last line when the log is complete", () => {
  const stopped = Buffer.from("one\ntwo\nkey=SECRET");
  assert.deepEqual(logSlice(stopped, 0, { complete: true }), {
    lines: ["one", "two", "key=SECRET"],
    firstLine: 1,
  });
  assert.deepEqual(logSlice(stopped), { lines: ["one", "two"], firstLine: 1 });
  assert.deepEqual(logSlice(Buffer.from("a\n\n"), 0, { complete: true }).lines, ["a", ""]);
  assert.deepEqual(logSlice(Buffer.from("a\nb\n"), 0, { complete: true }).lines, ["a", "b"]);
  assert.deepEqual(logSlice(stopped, 4, { complete: true }), {
    lines: ["two", "key=SECRET"],
    firstLine: 2,
  });
  assert.deepEqual(
    shown(logCaptures("run/server.stdout.log", logSlice(stopped, 8, { complete: true }))),
    ["run/server.stdout.log:3 = key=SECRET"],
  );
});

test("reports a limit finding for each request whose body was not visible", () => {
  const records: ObservationRecord[] = [
    { type: "request", time, method: "POST", url, headers: {}, bodyMissing: true },
    { type: "request", time, method: "GET", url, headers: {} },
    { type: "request", time, method: "PUT", url, headers: {}, bodyMissing: true },
  ];
  assert.deepEqual(
    bodyLimits(file, records).map(({ class: cls, label, point }) => ({ cls, label, point })),
    [
      { cls: "limit", label: "request body not visible", point: `${file}#1 request.body` },
      { cls: "limit", label: "request body not visible", point: `${file}#3 request.body` },
    ],
  );
  assert.deepEqual(bodyLimits(file, [records[1] as ObservationRecord]), []);
});

const outputLink = "https://127.0.0.1:8443/r/AAAAAAAAAAAAAAAAAAAAAA#secret-part";

test("captures a command's output line by line, masking only the first link on stdout", () => {
  const captures = commandOutputCaptures(
    "t command",
    {
      stdout: `${outputLink}\nagain ${outputLink}\n`,
      stderr: `Waiting\n${outputLink}\nDelivered\n`,
    },
    outputLink,
  );
  assert.deepEqual(shown(captures), [
    `t command stdout:1 = ${linkPlaceholder}`,
    `t command stdout:2 = again ${outputLink}`,
    "t command stderr:1 = Waiting",
    `t command stderr:2 = ${outputLink}`,
    "t command stderr:3 = Delivered",
  ]);
});

test("masks the first copy of each of several links on stdout", () => {
  const other = "https://127.0.0.1:8443/r/BBBBBBBBBBBBBBBBBBBBBB#other-part";
  const captures = commandOutputCaptures(
    "c",
    { stdout: `Anna\t${outputLink}\nBuild box\t${other}\n${other}\n`, stderr: `${other}\n` },
    [outputLink, other],
  );
  assert.deepEqual(shown(captures), [
    `c stdout:1 = Anna\t${linkPlaceholder}`,
    `c stdout:2 = Build box\t${linkPlaceholder}`,
    `c stdout:3 = ${other}`,
    `c stderr:1 = ${other}`,
  ]);
});

test("masks every copy of each --to name on stdout and stderr, after the links", () => {
  const captures = commandOutputCaptures(
    "c",
    {
      stdout: `Anna-Lindqvist\t${outputLink}\n`,
      stderr: "Anna-Lindqvist: delivered\nAnna-Lindqvist again\nBuild box: declined the file.\n",
    },
    [outputLink],
    ["Anna-Lindqvist", "Build box"],
  );
  assert.deepEqual(shown(captures), [
    `c stdout:1 = ${namePlaceholder}\t${linkPlaceholder}`,
    `c stderr:1 = ${namePlaceholder}: delivered`,
    `c stderr:2 = ${namePlaceholder} again`,
    `c stderr:3 = ${namePlaceholder}: declined the file.`,
  ]);
});

test("masks nothing without a link and captures nothing from empty output", () => {
  assert.deepEqual(shown(commandOutputCaptures("c", { stdout: `${outputLink}`, stderr: "" })), [
    `c stdout:1 = ${outputLink}`,
  ]);
  assert.deepEqual(commandOutputCaptures("c", { stdout: "", stderr: "" }, outputLink), []);
  assert.deepEqual(shown(commandOutputCaptures("c", { stdout: "", stderr: "a\n\nb" })), [
    "c stderr:1 = a",
    "c stderr:2 = ",
    "c stderr:3 = b",
  ]);
});
