import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  controlRecord,
  frameRecord,
  headersOf,
  RecordLog,
  recordLines,
  redactEmailedFragment,
  redacted,
  requestBody,
  withCookies,
} from "./recorder.ts";

const url = "wss://localhost:51234/signal";

test("records a text frame as it is", () => {
  const record = frameRecord("frame-sent", url, '{"type":"hello"}');
  assert.deepEqual(record, {
    type: "frame-sent",
    time: record.time,
    url,
    payload: '{"type":"hello"}',
  });
  assert.ok(!Number.isNaN(Date.parse(record.time)), record.time);
});

test("records a ping's or pong's data as base64", () => {
  const record = controlRecord("control-sent", url, {
    opcode: "ping",
    data: Buffer.from([0, 255]),
  });
  assert.deepEqual(record, {
    type: "control-sent",
    time: record.time,
    url,
    opcode: "ping",
    payload: "AP8=",
    base64: true,
  });
});

test("records a close frame's code and reason as text, and no code when it had none", () => {
  const closed = controlRecord("control-received", url, {
    opcode: "close",
    code: 4000,
    reason: "r",
  });
  assert.deepEqual(closed, {
    type: "control-received",
    time: closed.time,
    url,
    opcode: "close",
    code: 4000,
    payload: "r",
  });
  const bare = controlRecord("control-sent", url, { opcode: "close", reason: "" });
  assert.equal("code" in bare, false);
  assert.equal(bare.type === "control-sent" && bare.payload, "");
});

test("records a binary frame as base64", () => {
  const record = frameRecord("frame-received", url, Buffer.from([0, 1, 254, 255]));
  assert.deepEqual(record, {
    type: "frame-received",
    time: record.time,
    url,
    payload: "AAH+/w==",
    base64: true,
  });
});

test("uses all headers when the browser has them", async () => {
  const all = { cookie: "a=1", host: "localhost:51234" };
  assert.deepEqual(await headersOf(Promise.resolve(all), { host: "localhost:51234" }), all);
});

test("falls back to the provisional headers once the context has closed", async () => {
  const closed = Promise.reject(new Error("Target page, context or browser has been closed"));
  assert.deepEqual(await headersOf(closed, { host: "localhost:51234" }), {
    host: "localhost:51234",
  });
});

test("records a request body as base64", () => {
  const body = Buffer.from([0, 1, 254, 255]);
  assert.deepEqual(requestBody("POST", {}, body), { body: "AAH+/w==" });
  assert.deepEqual(requestBody("GET", {}, Buffer.from("odd but kept")), {
    body: Buffer.from("odd but kept").toString("base64"),
  });
});

test("records no body for a method without one", () => {
  for (const method of ["GET", "HEAD", "get"]) {
    assert.deepEqual(requestBody(method, {}, null), {}, method);
  }
  const preflight = { "access-control-request-method": "PUT" };
  assert.deepEqual(requestBody("OPTIONS", preflight, null), {});
  assert.deepEqual(requestBody("OPTIONS", {}, null), { bodyMissing: true });
});

test("marks a body that Playwright did not expose", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.deepEqual(requestBody(method, {}, null), { bodyMissing: true }, method);
  }
  assert.deepEqual(requestBody("POST", {}, Buffer.alloc(0)), { bodyMissing: true });
  assert.deepEqual(requestBody("POST", { "transfer-encoding": "chunked" }, null), {
    bodyMissing: true,
  });
});

test("records no body when the request says its length is 0", () => {
  assert.deepEqual(requestBody("POST", { "content-length": "0" }, null), {});
});

test("marks a multipart body by its header or its part framing", () => {
  const body = Buffer.from("--x\r\nContent-Disposition: form-data; name=a\r\n\r\nb\r\n--x--");
  const headers = { "content-type": "multipart/form-data; boundary=x" };
  assert.deepEqual(requestBody("POST", headers, body), {
    body: body.toString("base64"),
    bodyMissing: true,
  });
  assert.deepEqual(requestBody("POST", { "content-type": "text/plain" }, body), {
    body: body.toString("base64"),
    bodyMissing: true,
  });
  assert.deepEqual(requestBody("POST", { "content-type": "text/plain" }, Buffer.from("hi")), {
    body: "aGk=",
  });
});

test("adds the jar's cookies when the headers have none", () => {
  const jar = [
    { name: "a", value: "1" },
    { name: "b", value: "2" },
  ];
  assert.deepEqual(withCookies({ host: "h" }, jar), { host: "h", cookie: "a=1; b=2" });
  assert.deepEqual(withCookies({ cookie: "x=9" }, jar), { cookie: "x=9" });
  assert.deepEqual(withCookies({ host: "h" }, []), { host: "h" });
});

const mark = "m".repeat(22);
const secret = "s".repeat(43);

test("redacts the mark and secret of every message that carries an emailed link's fragment", () => {
  const messages = [
    { t: "email", link: "abc", to: "a@example.test", secret, from: "Anna", lang: "sv" },
    { t: "email", link: "abc", status: "sent", mark },
    { t: "gate", link: "abc", mark },
    { t: "send-code", link: "abc", mark },
    { t: "code", link: "abc", code: "123456", mark },
  ];
  for (const message of messages) {
    for (const type of ["frame-sent", "frame-received"] as const) {
      const record = redactEmailedFragment(frameRecord(type, url, JSON.stringify(message)));
      assert.ok(record.type === type);
      const payload = (record as { payload: string }).payload;
      assert.doesNotMatch(payload, new RegExp(`${mark}|${secret}`), payload);
      const parsed = JSON.parse(payload) as Record<string, unknown>;
      for (const field of ["mark", "secret"]) {
        assert.equal(parsed[field], field in message ? redacted : undefined, payload);
      }
      assert.deepEqual(
        { ...parsed, mark: undefined, secret: undefined },
        { ...message, mark: undefined, secret: undefined },
      );
    }
  }
});

test("leaves every other record as it is", () => {
  const records = [
    frameRecord("frame-sent", url, JSON.stringify({ t: "gate", link: "abc" })),
    frameRecord("frame-sent", url, `{"t":"email","secret":"${secret}"`),
    frameRecord("frame-received", url, JSON.stringify(["email", secret])),
    frameRecord("frame-received", url, Buffer.from(JSON.stringify({ t: "email", secret }))),
    { type: "console" as const, time: "", url: "", text: JSON.stringify({ t: "email", secret }) },
  ];
  for (const record of records) {
    assert.equal(redactEmailedFragment(record), record);
  }
});

test("saves the records with the emailed fragment redacted, one JSON line each", () => {
  const gate = frameRecord("frame-sent", url, JSON.stringify({ t: "gate", link: "abc", mark }));
  const hello = frameRecord("frame-received", url, '{"type":"hello"}');
  const lines = recordLines([gate, hello]).split("\n");
  assert.equal(lines.pop(), "");
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)),
    [{ ...gate, payload: JSON.stringify({ t: "gate", link: "abc", mark: redacted }) }, hello],
  );
});

test("a record log saves its records in order as recordLines does, under its actor's name", async () => {
  const dir = await mkdtemp(join(tmpdir(), "record-log-test-"));
  try {
    const gate = frameRecord("frame-sent", url, JSON.stringify({ t: "gate", link: "abc", mark }));
    const hello = frameRecord("frame-received", url, '{"type":"hello"}');
    const log = new RecordLog("command");
    log.add(Promise.resolve(gate));
    log.add(hello);
    assert.deepEqual(log.blocked, []);
    assert.equal(log.context, undefined);
    assert.deepEqual(await log.records(), [gate, hello]);
    await log.write(join(dir, "test"));
    const saved = await readFile(join(dir, "test", "command.jsonl"), "utf8");
    assert.equal(saved, recordLines([gate, hello]));
    assert.ok(!saved.includes(mark), saved);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
