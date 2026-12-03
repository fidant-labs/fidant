import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  STATUS_CODES,
} from "node:http";
import { Agent, createServer, request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { promisify } from "node:util";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import type { Headers, ObservationRecord } from "../observations.ts";
import { controlRecord, frameRecord, type RecordLog, requestBody } from "../recorder.ts";

const run = promisify(execFile);
const now = () => new Date().toISOString();

/**
 * The largest frame the proxy passes on. Far above any signaling limit, so the server, not the
 * proxy, is what refuses an oversized frame.
 */
const maxPayload = 256 * 1024 * 1024;

/** Headers that belong to one hop, or to the WebSocket handshake that `ws` makes itself. */
const hopHeaders = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "host",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
]);

export interface RecordingProxyOptions {
  /** The origin the proxy forwards to, such as the stack server's `https://127.0.0.1:8443`. Only `https:` is supported. */
  upstream: string;
  /** The PEM certificate the upstream's certificate is checked against. */
  ca: string | Buffer;
  /** Where the proxy adds its records, with "sent" meaning from the client to the upstream. */
  log: RecordLog;
  /**
   * Bodies the proxy answers itself, with 200 and `application/json`, for requests whose path
   * and query are exactly a key, such as `/command.json`. Such a request never reaches the
   * upstream, and it and its answer are recorded like any other.
   */
  answers?: Readonly<Record<string, string>>;
}

export interface RecordingProxy {
  /** The proxy's own origin, `https://127.0.0.1:<port>`. */
  origin: string;
  /** Path to the proxy's throwaway certificate in PEM, for the client's `NODE_EXTRA_CA_CERTS`. */
  cert: string;
  /**
   * Cuts every WebSocket that is open through the proxy the way a lost network does: the
   * client's side ends with no close frame, so the client sees 1006, while the server's side
   * stays open and nothing more passes either way. What the server still sends on it is
   * recorded, as is its close, so the socket's records end as before. Resolves once the
   * client's sides are closed, and rejects when no socket is open. Sockets opened after the cut
   * pass and are recorded as before.
   */
  cut(): Promise<void>;
  /**
   * When the server had closed the server's side of every socket the last `cut()` cut, in
   * `Date.now()` milliseconds, or undefined while one is still open or before any cut.
   */
  serverClosedAt(): number | undefined;
  /** Ends every open socket and request, stops the server and removes the certificate. */
  close(): Promise<void>;
}

/**
 * A recording proxy for a client outside the browser, such as the `fidant` command: the
 * "Signaling frames" observation point of decision 0001. It serves HTTPS on 127.0.0.1 with a
 * throwaway certificate, forwards plain requests and WebSocket upgrades to `upstream`, and adds
 * each request, response, socket and frame to `log` as the browser recorder would.
 */
export async function startRecordingProxy(options: RecordingProxyOptions): Promise<RecordingProxy> {
  const upstream = new URL(options.upstream);
  const { ca, log, answers = {} } = options;
  const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-proxy-"));
  const certPath = join(dir, "proxy.crt");
  const keyPath = join(dir, "proxy.key");
  try {
    await run("openssl", [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
      ...["-days", "1", "-subj", "/CN=127.0.0.1"],
      ...["-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost"],
      ...["-keyout", keyPath, "-out", certPath],
    ]);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }

  const server = createServer({
    cert: await readFile(certPath),
    key: await readFile(keyPath),
  });
  // `autoPong: false` on both sides, so a ping goes on to the other side and its answer comes
  // back from there, instead of `ws` answering it at the proxy (decision 0051).
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload,
    autoPong: false,
  });
  // Its own agent, so close() can end the kept-alive connections to the upstream too.
  const agent = new Agent({ ca });
  const sockets = new Set<WebSocket>();
  const rawSockets = new Set<Duplex>();
  /** Each socket whose client's side is open, with how to cut it. */
  const live = new Set<{ cut: () => Promise<void>; serverClosedAt: () => number | undefined }>();
  let lastCut: { serverClosedAt: () => number | undefined }[] = [];
  let origin = "";

  server.on("request", (req, res) => {
    const url = `${origin}${req.url ?? "/"}`;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    const headers = headersOf(req.headers);
    log.add(
      new Promise<ObservationRecord>((resolve) => {
        const record = () => {
          const body = chunks.length > 0 ? Buffer.concat(chunks) : null;
          const method = req.method ?? "GET";
          resolve({
            type: "request",
            time: now(),
            method,
            url,
            headers,
            ...requestBody(method, headers, body),
          });
        };
        req.on("end", record);
        req.on("close", record);
      }),
    );
    const answer = Object.hasOwn(answers, req.url ?? "/") ? answers[req.url ?? "/"] : undefined;
    if (answer !== undefined) {
      const headers = {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(answer)),
      };
      req.resume();
      log.add({ type: "response", time: now(), url, status: 200, headers });
      res.writeHead(200, headers).end(answer);
      return;
    }
    const forward = httpsRequest(
      {
        host: upstream.hostname,
        port: upstream.port || 443,
        method: req.method,
        path: req.url,
        headers: forwardHeaders(req.headers, upstream.host),
        agent,
      },
      (answer) => {
        const status = answer.statusCode ?? 502;
        log.add({
          type: "response",
          time: now(),
          url,
          status,
          headers: headersOf(answer.headers),
        });
        res.writeHead(status, responseHeaders(answer.headers));
        answer.pipe(res);
      },
    );
    forward.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502).end();
      } else {
        res.destroy();
      }
    });
    req.pipe(forward);
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    rawSockets.add(socket);
    socket.on("close", () => rawSockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const url = `${origin.replace(/^https:/, "wss:")}${req.url ?? "/"}`;
    log.add({
      type: "request",
      time: now(),
      method: req.method ?? "GET",
      url,
      headers: headersOf(req.headers),
    });

    const protocols = req.headers["sec-websocket-protocol"]
      ?.split(",")
      .map((protocol) => protocol.trim())
      .filter(Boolean);
    const target = `wss://${upstream.host}${req.url ?? "/"}`;
    const up = new WebSocket(target, protocols, {
      ca,
      headers: forwardHeaders(req.headers, upstream.host) as Record<string, string>,
      perMessageDeflate: false,
      maxPayload,
      autoPong: false,
    });
    sockets.add(up);
    // What the upstream sent before the client's side was open, passed on once it is.
    const early: ((to: WebSocket) => void)[] = [];
    let down: WebSocket | undefined;
    let upClosed = false;
    let downClosed = false;
    // Set by cut(): nothing passes either way from then on, and the server's side stays open.
    let cut = false;
    let upClosedAt: number | undefined;
    const pair = {
      cut: async () => {
        cut = true;
        const client = down;
        if (client && client.readyState !== WebSocket.CLOSED) {
          const closed = once(client, "close");
          client.terminate();
          await closed;
        }
      },
      serverClosedAt: () => upClosedAt,
    };
    const toDown = (send: (to: WebSocket) => void) => {
      if (down) {
        send(down);
      } else {
        early.push(send);
      }
    };
    up.on("message", (data, isBinary) =>
      toDown((to) => relay("frame-received", data, isBinary, to)),
    );
    up.on("ping", (data) => toDown((to) => control("control-received", "ping", data, to)));
    up.on("pong", (data) => toDown((to) => control("control-received", "pong", data, to)));
    up.on("error", () => {
      // An error before the upgrade is answered leaves the client with a 502; after it, `close`
      // follows and ends the client's side.
      if (!down) {
        refuse(socket, 502);
      }
    });
    socket.on("close", () => {
      if (!down) {
        up.terminate();
      }
    });
    up.on("unexpected-response", (request, response) => {
      const status = response.statusCode ?? 502;
      log.add({ type: "response", time: now(), url, status, headers: headersOf(response.headers) });
      sockets.delete(up);
      response.resume();
      request.destroy();
      refuse(socket, status);
    });
    up.on("upgrade", (response) => {
      log.add({
        type: "response",
        time: now(),
        url,
        status: response.statusCode ?? 101,
        headers: headersOf(response.headers),
      });
    });
    up.on("open", () => {
      if (socket.destroyed) {
        up.terminate();
        return;
      }
      wss.handleUpgrade(req, socket, head, (client) => {
        down = client;
        sockets.add(client);
        live.add(pair);
        log.add({ type: "websocket-open", time: now(), url });
        client.on("message", (data, isBinary) => relay("frame-sent", data, isBinary, up));
        client.on("ping", (data) => control("control-sent", "ping", data, up));
        client.on("pong", (data) => control("control-sent", "pong", data, up));
        client.on("error", () => client.terminate());
        client.on("close", (code, reason) => {
          sockets.delete(client);
          live.delete(pair);
          closeFrame("control-sent", code, reason);
          downClosed = true;
          ended();
          if (!cut) {
            pass(code, reason, up);
          }
        });
        for (const send of early.splice(0)) {
          send(client);
        }
      });
    });
    up.on("close", (code, reason) => {
      sockets.delete(up);
      upClosed = true;
      upClosedAt = Date.now();
      if (down) {
        closeFrame("control-received", code, reason);
        ended();
        pass(code, reason, down);
      }
    });

    function relay(
      type: "frame-sent" | "frame-received",
      data: RawData,
      isBinary: boolean,
      to: WebSocket,
    ): void {
      const bytes = toBuffer(data);
      log.add(frameRecord(type, url, isBinary ? bytes : bytes.toString("utf8")));
      // After a cut the proxy still records what the server sends, but passes nothing on.
      if (!cut && to.readyState === WebSocket.OPEN) {
        to.send(bytes, { binary: isBinary });
      }
    }

    /** Records a ping or a pong and passes it on with its data. */
    function control(
      type: "control-sent" | "control-received",
      opcode: "ping" | "pong",
      data: Buffer,
      to: WebSocket,
    ): void {
      log.add(controlRecord(type, url, { opcode, data }));
      if (!cut && to.readyState === WebSocket.OPEN) {
        if (opcode === "ping") {
          to.ping(data);
        } else {
          to.pong(data);
        }
      }
    }

    /**
     * Records the close frame one side sent, with its code and reason: `ws` reports 1005 for a
     * close frame with no code and 1006 when no close frame came at all.
     */
    function closeFrame(
      type: "control-sent" | "control-received",
      code: number,
      reason: Buffer,
    ): void {
      if (code !== 1006) {
        const frame = code === 1005 ? {} : { code };
        log.add(controlRecord(type, url, { opcode: "close", ...frame, reason: reason.toString() }));
      }
    }

    /** Records the socket's end once both sides have closed, after both close frames. */
    function ended(): void {
      if (upClosed && downClosed) {
        log.add({ type: "websocket-close", time: now(), url });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    cert: certPath,
    async cut() {
      const pairs = [...live];
      if (pairs.length === 0) {
        throw new Error("No socket is open through the proxy to cut.");
      }
      lastCut = pairs;
      await Promise.all(pairs.map((pair) => pair.cut()));
    },
    serverClosedAt() {
      const times = lastCut.map((pair) => pair.serverClosedAt());
      if (times.length === 0 || times.some((time) => time === undefined)) {
        return undefined;
      }
      return Math.max(...(times as number[]));
    },
    async close() {
      for (const socket of sockets) {
        socket.terminate();
      }
      for (const socket of rawSockets) {
        socket.destroy();
      }
      agent.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** Passes one side's close on to the other, with its code and reason where the code may be sent. */
function pass(code: number, reason: Buffer, to: WebSocket): void {
  if (to.readyState !== WebSocket.OPEN && to.readyState !== WebSocket.CONNECTING) {
    return;
  }
  if (code === 1006 || to.readyState === WebSocket.CONNECTING) {
    to.terminate();
  } else if (code === 1005) {
    to.close();
  } else {
    to.close(code, reason);
  }
}

/** Answers a WebSocket upgrade with a bare HTTP status and ends the socket. */
function refuse(socket: Duplex, status: number): void {
  if (socket.destroyed) {
    return;
  }
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  // `end` flushes the status line first; destroy once it has, so nothing is left open.
  socket.once("finish", () => socket.destroy());
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  return Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
}

/** Node's headers as the records' flat map, repeated headers joined as browsers join them. */
function headersOf(headers: IncomingHttpHeaders): Headers {
  const flat: Headers = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) {
      flat[name] = Array.isArray(value) ? value.join(name === "set-cookie" ? "\n" : ", ") : value;
    }
  }
  return flat;
}

function forwardHeaders(headers: IncomingHttpHeaders, host: string): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !hopHeaders.has(name)) {
      out[name] = value;
    }
  }
  out.host = host;
  return out;
}

function responseHeaders(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !hopHeaders.has(name)) {
      out[name] = value;
    }
  }
  return out;
}
