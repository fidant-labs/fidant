import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { WebSocket, WebSocketServer } from "ws";
import type { ObservationRecord } from "../observations.ts";
import { RecordLog } from "../recorder.ts";
import { type RecordingProxy, startRecordingProxy } from "./recording-proxy.ts";

const run = promisify(execFile);

/** What the stand-in for the stack server saw. */
const seen = {
  frames: [] as { data: string; isBinary: boolean }[],
  closes: [] as { code: number; reason: string }[],
  pings: [] as string[],
  pongs: [] as string[],
  requests: [] as { method: string; url: string; host: string }[],
  upgrades: [] as Record<string, string | string[] | undefined>[],
  /** The server's side of each socket, in the order they opened. */
  sockets: [] as WebSocket[],
};
const upstreamSockets = new Set<Duplex>();
let upstream: Server;
let upstreamOrigin: string;
let ca: string;
let dir: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-proxy-test-"));
  await run("openssl", [
    ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
    ...["-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
    ...["-keyout", join(dir, "up.key"), "-out", join(dir, "up.crt")],
  ]);
  ca = await readFile(join(dir, "up.crt"), "utf8");
  upstream = createServer({ cert: ca, key: await readFile(join(dir, "up.key")) }, (req, res) => {
    seen.requests.push({
      method: req.method ?? "",
      url: req.url ?? "",
      host: req.headers.host ?? "",
    });
    res.writeHead(204, { "x-upstream": "yes" }).end();
  });
  upstream.on("secureConnection", (socket) => {
    upstreamSockets.add(socket);
    socket.on("close", () => upstreamSockets.delete(socket));
  });
  const wss = new WebSocketServer({ noServer: true });
  upstream.on("upgrade", (req, socket, head) => {
    if (req.url === "/refuse") {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    seen.upgrades.push(req.headers);
    wss.handleUpgrade(req, socket, head, (ws) => {
      seen.sockets.push(ws);
      ws.send("hello");
      ws.on("message", (data, isBinary) => {
        const text = data.toString();
        seen.frames.push({ data: isBinary ? (data as Buffer).toString("hex") : text, isBinary });
        if (text === "bye") {
          ws.close(4012, "server bye");
        } else if (text === "ping me") {
          ws.ping("from server");
        } else if (isBinary) {
          ws.send(Buffer.from([9, 8, 7]));
        } else {
          ws.send(`echo ${text}`);
        }
      });
      ws.on("ping", (data) => seen.pings.push(data.toString()));
      ws.on("pong", (data) => seen.pongs.push(data.toString()));
      ws.on("close", (code, reason) => seen.closes.push({ code, reason: reason.toString() }));
    });
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  upstreamOrigin = `https://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

after(async () => {
  upstream.closeAllConnections();
  upstream.close();
  await rm(dir, { recursive: true, force: true });
});

async function proxied(): Promise<{ proxy: RecordingProxy; log: RecordLog; proxyCa: string }> {
  const log = new RecordLog("command");
  const proxy = await startRecordingProxy({ upstream: upstreamOrigin, ca, log });
  return { proxy, log, proxyCa: await readFile(proxy.cert, "utf8") };
}

/** A `ws` client that trusts the proxy's certificate. Node's global WebSocket only reads extra CAs at startup. */
async function connect(
  proxy: RecordingProxy,
  proxyCa: string,
  path = "/signal",
): Promise<WebSocket> {
  const ws = new WebSocket(`${proxy.origin.replace("https:", "wss:")}${path}`, {
    ca: proxyCa,
    headers: { "user-agent": "fidant-test" },
  });
  await once(ws, "open");
  return ws;
}

function nextMessage(ws: WebSocket): Promise<{ data: Buffer; isBinary: boolean }> {
  return new Promise((resolve) =>
    ws.once("message", (data, isBinary) => resolve({ data: data as Buffer, isBinary })),
  );
}

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("condition not met in time");
}

async function closeRecorded(log: RecordLog): Promise<void> {
  await until(async () => kinds(await log.records()).includes("websocket-close"));
}

const kinds = (records: ObservationRecord[]) => records.map((record) => record.type);

/** The control frames in `records`, as `[type, opcode, code, payload as text]`. */
const controls = (records: ObservationRecord[]) =>
  records.flatMap((r) =>
    r.type === "control-sent" || r.type === "control-received"
      ? [
          [
            r.type,
            r.opcode,
            r.code,
            Buffer.from(r.payload, r.base64 ? "base64" : "utf8").toString(),
          ],
        ]
      : [],
  );

test("forwards frames both ways in order and records them with the handshake", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    const ws = await connect(proxy, proxyCa);
    const url = `${proxy.origin.replace("https:", "wss:")}/signal`;
    assert.equal((await nextMessage(ws)).data.toString(), "hello");
    const replies: string[] = [];
    for (const frame of ["one", Buffer.from([1, 2, 3]), "two"]) {
      const reply = nextMessage(ws);
      ws.send(frame, { binary: typeof frame !== "string" });
      const { data, isBinary } = await reply;
      replies.push(isBinary ? data.toString("hex") : data.toString());
    }
    assert.deepEqual(replies, ["echo one", "090807", "echo two"]);
    assert.deepEqual(seen.frames.slice(-3), [
      { data: "one", isBinary: false },
      { data: "010203", isBinary: true },
      { data: "two", isBinary: false },
    ]);
    assert.equal(seen.upgrades.at(-1)?.["user-agent"], "fidant-test");
    assert.equal(seen.upgrades.at(-1)?.host, new URL(upstreamOrigin).host);

    ws.close(1000);
    await once(ws, "close");
    await closeRecorded(log);
    const records = await log.records();
    assert.deepEqual(kinds(records), [
      "request",
      "response",
      "websocket-open",
      "frame-received",
      "frame-sent",
      "frame-received",
      "frame-sent",
      "frame-received",
      "frame-sent",
      "frame-received",
      "control-sent",
      "control-received",
      "websocket-close",
    ]);
    for (const record of records) {
      assert.equal(record.url, url);
    }
    const [handshake, answer] = records;
    assert.ok(handshake?.type === "request" && answer?.type === "response");
    assert.equal(handshake.method, "GET");
    assert.equal(handshake.headers["user-agent"], "fidant-test");
    assert.ok(handshake.headers["sec-websocket-key"]);
    assert.equal(answer.status, 101);
    const frames = records.flatMap((r) =>
      r.type === "frame-sent" || r.type === "frame-received"
        ? [[r.type, r.payload, r.base64 ?? false]]
        : [],
    );
    assert.deepEqual(frames, [
      ["frame-received", "hello", false],
      ["frame-sent", "one", false],
      ["frame-received", "echo one", false],
      ["frame-sent", "AQID", true],
      ["frame-received", "CQgH", true],
      ["frame-sent", "two", false],
      ["frame-received", "echo two", false],
    ]);
  } finally {
    await proxy.close();
  }
});

test("passes the server's close code to the client and the client's to the server", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    const first = await connect(proxy, proxyCa);
    first.send("bye");
    const [code, reason] = (await once(first, "close")) as [number, Buffer];
    assert.equal(code, 4012);
    assert.equal(reason.toString(), "server bye");

    const second = await connect(proxy, proxyCa);
    second.close(4100, "client bye");
    await once(second, "close");
    await until(() => seen.closes.some((close) => close.code === 4100));
    assert.deepEqual(seen.closes.at(-1), { code: 4100, reason: "client bye" });
    await until(
      async () =>
        (await log.records()).filter((record) => record.type === "websocket-close").length === 2,
    );
    // Each side's close frame, the echo `ws` sends back included, before each socket's end.
    const records = await log.records();
    assert.deepEqual(controls(records), [
      ["control-received", "close", 4012, "server bye"],
      ["control-sent", "close", 4012, "server bye"],
      ["control-sent", "close", 4100, "client bye"],
      ["control-received", "close", 4100, "client bye"],
    ]);
    const ends = kinds(records).filter(
      (kind) => kind.startsWith("control-") || kind.endsWith("close"),
    );
    assert.deepEqual(ends, [
      ...["control-received", "control-sent", "websocket-close"],
      ...["control-sent", "control-received", "websocket-close"],
    ]);
  } finally {
    await proxy.close();
  }
});

test("passes pings and pongs on both ways with their data and records them", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    const ws = await connect(proxy, proxyCa);
    await nextMessage(ws);

    const pong = once(ws, "pong");
    ws.ping("from client");
    const [answer] = (await pong) as [Buffer];
    assert.equal(answer.toString(), "from client");
    assert.deepEqual(seen.pings.at(-1), "from client");

    const ping = once(ws, "ping");
    ws.send("ping me");
    const [asked] = (await ping) as [Buffer];
    assert.equal(asked.toString(), "from server");
    await until(() => seen.pongs.at(-1) === "from server");

    await until(async () => controls(await log.records()).length === 4);
    assert.deepEqual(controls(await log.records()), [
      ["control-sent", "ping", undefined, "from client"],
      ["control-received", "pong", undefined, "from client"],
      ["control-received", "ping", undefined, "from server"],
      ["control-sent", "pong", undefined, "from server"],
    ]);
    for (const record of await log.records()) {
      if (record.type === "control-sent" || record.type === "control-received") {
        assert.equal(record.base64, true);
      }
    }
    ws.close(1000);
    await once(ws, "close");
  } finally {
    await proxy.close();
  }
});

test("answers an upgrade the server refuses with its status and leaves nothing open", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    const ws = new WebSocket(`${proxy.origin.replace("https:", "wss:")}/refuse`, { ca: proxyCa });
    const [error] = (await once(ws, "error")) as [Error];
    assert.match(error.message, /Unexpected server response: 403/);
    await until(() => upstreamSockets.size === 0);
    const records = await log.records();
    assert.deepEqual(kinds(records), ["request", "response"]);
    assert.ok(records[1]?.type === "response" && records[1].status === 403);
  } finally {
    await proxy.close();
  }
});

test("forwards a HEAD request and records it and its response", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${proxy.origin}/`, { method: "HEAD", ca: proxyCa }, (res) => {
        assert.equal(res.headers["x-upstream"], "yes");
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 204);
    assert.deepEqual(seen.requests.at(-1), {
      method: "HEAD",
      url: "/",
      host: new URL(upstreamOrigin).host,
    });
    const records = await log.records();
    assert.deepEqual(kinds(records), ["request", "response"]);
    const [sent, answer] = records;
    assert.ok(sent?.type === "request" && answer?.type === "response");
    assert.equal(sent.method, "HEAD");
    assert.equal(sent.url, `${proxy.origin}/`);
    assert.equal(sent.bodyMissing, undefined);
    assert.equal(answer.status, 204);
    assert.equal(answer.headers["x-upstream"], "yes");
  } finally {
    await proxy.close();
  }
});

test("answers the paths in `answers` itself, records them and forwards the rest", async () => {
  const log = new RecordLog("command");
  const body = '{"minimum":"9.0.0","current":"9.0.0"}';
  const proxy = await startRecordingProxy({
    upstream: upstreamOrigin,
    ca,
    log,
    answers: { "/command.json": body },
  });
  const proxyCa = await readFile(proxy.cert, "utf8");
  const get = (path: string) =>
    new Promise<{ status: number | undefined; type: string | undefined; text: string }>(
      (resolve, reject) => {
        const req = request(`${proxy.origin}${path}`, { ca: proxyCa }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              type: res.headers["content-type"],
              text: Buffer.concat(chunks).toString(),
            }),
          );
        });
        req.on("error", reject);
        req.end();
      },
    );
  try {
    const upstreamSeen = seen.requests.length;
    assert.deepEqual(await get("/command.json"), {
      status: 200,
      type: "application/json",
      text: body,
    });
    assert.equal(seen.requests.length, upstreamSeen, "the upstream never saw it");
    // Only the exact path: with a query, the request goes on to the upstream.
    assert.equal((await get("/command.json?x=1")).status, 204);
    assert.deepEqual(seen.requests.slice(upstreamSeen), [
      { method: "GET", url: "/command.json?x=1", host: new URL(upstreamOrigin).host },
    ]);
    const records = await log.records();
    assert.deepEqual(
      records.map((record) => [
        record.type,
        record.url,
        record.type === "response" ? record.status : record.type === "request" && record.method,
      ]),
      [
        ["request", `${proxy.origin}/command.json`, "GET"],
        ["response", `${proxy.origin}/command.json`, 200],
        ["request", `${proxy.origin}/command.json?x=1`, "GET"],
        ["response", `${proxy.origin}/command.json?x=1`, 204],
      ],
    );
    const answered = records[1];
    assert.ok(answered?.type === "response");
    assert.equal(answered.headers["content-type"], "application/json");
  } finally {
    await proxy.close();
  }
});

test("close() ends open sockets and removes the certificate", async () => {
  const { proxy, log, proxyCa } = await proxied();
  const ws = await connect(proxy, proxyCa);
  await nextMessage(ws);
  const closed = once(ws, "close");
  await proxy.close();
  const [code] = (await closed) as [number];
  assert.equal(code, 1006);
  await until(() => upstreamSockets.size === 0);
  await assert.rejects(access(proxy.cert));
  assert.equal(kinds(await log.records()).at(-1), "websocket-close");
});

test("cut() ends the client's side with 1006 and leaves the server's side open and silent", async () => {
  const { proxy, log, proxyCa } = await proxied();
  try {
    await assert.rejects(proxy.cut(), /No socket is open/);
    const ws = await connect(proxy, proxyCa);
    assert.equal((await nextMessage(ws)).data.toString(), "hello");
    const server = seen.sockets.at(-1);
    assert.ok(server);
    const framesBefore = seen.frames.length;
    const closesBefore = seen.closes.length;
    const received: string[] = [];
    ws.on("message", (data) => received.push(data.toString()));
    const closed = once(ws, "close");

    await proxy.cut();
    const [code] = (await closed) as [number];
    assert.equal(code, 1006);
    assert.equal(proxy.serverClosedAt(), undefined);
    // The server's side is still open and heard nothing: no frame and no close.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.readyState, WebSocket.OPEN);
    assert.equal(seen.frames.length, framesBefore);
    assert.equal(seen.closes.length, closesBefore);

    // What the server sends now is recorded but goes nowhere.
    server.send("into the void");
    const pong = once(server, "pong").then(() => "pong");
    server.ping("anyone");
    const raced = await Promise.race([
      pong,
      new Promise((resolve) => setTimeout(() => resolve("silent"), 100)),
    ]);
    assert.equal(raced, "silent");
    assert.deepEqual(received, []);

    const beforeClose = Date.now();
    server.close(4001, "held too long");
    await until(() => proxy.serverClosedAt() !== undefined);
    assert.ok((proxy.serverClosedAt() ?? 0) >= beforeClose);
    await closeRecorded(log);
    const records = await log.records();
    assert.deepEqual(kinds(records), [
      "request",
      "response",
      "websocket-open",
      "frame-received",
      "frame-received",
      "control-received",
      "control-received",
      "websocket-close",
    ]);
    assert.deepEqual(controls(records), [
      ["control-received", "ping", undefined, "anyone"],
      ["control-received", "close", 4001, "held too long"],
    ]);

    // A socket opened after the cut passes and is recorded as before.
    const next = await connect(proxy, proxyCa);
    assert.equal((await nextMessage(next)).data.toString(), "hello");
    const reply = nextMessage(next);
    next.send("again");
    assert.equal((await reply).data.toString(), "echo again");
    next.close(1000);
    await once(next, "close");
    await until(
      async () =>
        (await log.records()).filter((record) => record.type === "websocket-close").length === 2,
    );
    assert.deepEqual(kinds(await log.records()).slice(8), [
      ...["request", "response", "websocket-open", "frame-received", "frame-sent"],
      ...["frame-received", "control-sent", "control-received", "websocket-close"],
    ]);
  } finally {
    await proxy.close();
  }
});
