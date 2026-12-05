// Hands one local file to Fidant's send page in the person's own browser.
//
// The CLI serves the file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The fragment never reaches Fidant's server. The page
// first trades that token for a session token (GET /session), then opens GET /hold with the
// session token, whose answer names the file and its size and lasts as long as the page holds the
// file. While the hold is open, the page reads the file range by range with GET /file and one
// `Range: bytes=a-b` (decision 0085). When the page lets go of the file, the hold's connection
// closes and the handoff ends as "handed". Nothing here talks to Fidant's servers.
//
// When the person picks another file, adds a link or starts a new send first, the page tells the
// command with GET /drop and the session token (decision 0052). The command then cuts an open
// hold and every range still on its way, answers an empty 204 and ends the handoff as "dropped".
//
// The token in the address works once (decision 0042): other users of the
// machine can read it in the process list. A second use of it means someone
// else traded it, so the command stops. A request is answered only with the
// page's origin, this server's own Host (against DNS rebinding) and the right
// token. The server stops after a few wrong or missing tokens.
//
// Once the hold's answer has begun, `Handoff.fileStarted` stays true: its headers carry the file's
// name and size, and every range comes after it. The command can then warn that whoever holds the
// session token may have part of the file when the handoff ends as dropped, refused, changed or
// failed (decisions 0078, 0085 and 0095).
//
// The command opens the file once and measures it then. Each range is read from that open file,
// and cut, ending the handoff as "changed", when the file changed in between.

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerOptions,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
  formatHandoffContentRange,
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_HOLD,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_SIZE_HEADER,
  HANDOFF_TOKEN_BYTES,
  parseHandoffRange,
} from "@fidant/protocol";
import { errorReason } from "./printable.ts";

/** Wrong or missing tokens the server answers before it gives up on the handoff. */
export const MAX_REFUSALS = 5;

/** How often the hold's answer gets one byte, so no browser or proxy times it out (decision 0085). */
const HEARTBEAT_MS = 30_000;

/** How many bytes of the file the handoff reads at a time. */
const PIECE = 64 * 1024;

/** The paths the command answers. */
const PATHS: readonly string[] = [HANDOFF_SESSION, HANDOFF_HOLD, HANDOFF_FILE, HANDOFF_DROP];

/** The answer headers the page reads, which no CORS rule lets it read otherwise. */
const EXPOSED = `content-range, ${HANDOFF_NAME_HEADER}, ${HANDOFF_SIZE_HEADER}`;

export interface HandoffOptions {
  /** The open file. The handoff reads only from it and closes it when it closes. */
  file: FileHandle;
  name: string;
  /** The file's size and modification time when the command opened it. */
  size: number;
  mtimeMs: number;
  /** The Fidant origin whose send page may take the file, like https://fidant.se. */
  origin: string;
  /** How often the hold gets a heartbeat byte; HEARTBEAT_MS unless a test sets it. */
  heartbeatMs?: number;
  /** Options for the HTTP server, for tests that lower its timeouts. */
  server?: ServerOptions;
}

/**
 * How a handoff ended: the page took the file and let go of it again, too many wrong or missing
 * tokens came, the address token was used a second time, which means someone else may have the
 * file, the file changed while a range of it was read, so that range was cut, reading the file or
 * the server itself failed (`Handoff.failure` says which and why), or the page said with the
 * session token that it took another file. The first end stays: no end replaces another. Every
 * end cuts an open hold and every range still on its way.
 */
export type HandoffEnd = "handed" | "refused" | "reused" | "changed" | "failed" | "dropped";

/** Why a handoff ended "failed": reading the file, or the server after it listened, and the error's code. */
export interface HandoffFailure {
  during: "read" | "server";
  reason: string;
}

export interface Handoff {
  port: number;
  /** The token in the address. It works for one GET /session only. */
  token: string;
  /**
   * Settles once a page opened the hold, which is when it took the file (decision 0085). Never
   * settles when the handoff ends before that.
   */
  taken: Promise<void>;
  /**
   * Settles once the hold closed after the page took the file ("handed"), after too many wrong or
   * missing tokens, on a reuse, a change, a failure or a drop.
   */
  done: Promise<HandoffEnd>;
  /** Set when the handoff ended "failed". */
  readonly failure: HandoffFailure | undefined;
  /**
   * True once a GET /hold with the session token got its 200, and never false again (decisions
   * 0078 and 0085). Its headers carry the file's name and size, and ranges of the file may have
   * followed. It settles `taken` at the same moment.
   */
  readonly fileStarted: boolean;
  close(): Promise<void>;
}

/** HANDOFF_TOKEN_BYTES random bytes as unpadded base64url: 43 characters. */
export function newToken(): string {
  return randomBytes(HANDOFF_TOKEN_BYTES).toString("base64url");
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function startHandoff(options: HandoffOptions): Promise<Handoff> {
  const token = newToken();
  // Made when the address token is traded, and never put in a URL.
  let session: string | undefined;
  let refusals = 0;
  let ended = false;
  // The open hold, while the page holds the file, and whether one was ever opened, which is
  // when the file started to go out (decisions 0078 and 0085).
  let hold: ServerResponse | undefined;
  let held = false;
  // The ranges on their way, which every end cuts.
  const ranges = new Set<ServerResponse>();
  let failure: HandoffFailure | undefined;
  let settle: (end: HandoffEnd) => void = () => {};
  const done = new Promise<HandoffEnd>((resolve) => {
    settle = resolve;
  });
  let markTaken: () => void = () => {};
  const taken = new Promise<void>((resolve) => {
    markTaken = resolve;
  });

  const server: Server = createServer(options.server ?? {}, (req, res) => handle(req, res));

  /** Cuts the hold and every range on its way, so the page never takes more of the file. */
  function cut() {
    hold?.destroy();
    for (const range of ranges) {
      range.destroy();
    }
  }

  /** Ends the handoff once: later requests get 403, and a later end changes nothing. */
  function end(how: HandoffEnd) {
    if (ended) {
      return;
    }
    ended = true;
    cut();
    settle(how);
  }

  function fail(during: HandoffFailure["during"], error: unknown) {
    if (!ended) {
      failure = { during, reason: errorReason(error) };
      end("failed");
    }
  }

  /** An empty answer that doesn't count toward the refusals. */
  function answer(res: ServerResponse, status: number, headers: Record<string, string> = {}) {
    res.writeHead(status, { "cache-control": "no-store", ...headers }).end();
  }

  /** An empty 403 for a wrong or missing token, which counts toward the refusals. */
  function refuse(res: ServerResponse) {
    answer(res, 403);
    refusals += 1;
    if (refusals >= MAX_REFUSALS) {
      end("refused");
    }
  }

  function bearer(req: IncomingMessage): string {
    const auth = req.headers.authorization ?? "";
    return auth.startsWith("Bearer ") ? auth.slice(7) : "";
  }

  // Only a wrong or missing token counts toward MAX_REFUSALS, since only a token can be
  // guessed. A wrong Host, path, Origin or method, a preflight, a request after the end, a second
  // hold, a range before the hold or with a wrong Range never do, and neither does a drop with the
  // session token, so a stray request from another page or program can't end the handoff.
  function handle(req: IncomingMessage, res: ServerResponse) {
    const { port } = server.address() as AddressInfo;
    // Only this server's own name: a page whose host name points at 127.0.0.1 is refused.
    if (req.headers.host !== `127.0.0.1:${port}`) {
      return answer(res, 421);
    }
    if (!PATHS.includes(req.url ?? "")) {
      return answer(res, 404);
    }
    if (req.headers.origin !== options.origin || ended) {
      return answer(res, 403);
    }
    const cors = {
      "access-control-allow-origin": options.origin,
      vary: "origin",
      "cache-control": "no-store",
    };
    if (req.method === "OPTIONS") {
      // The preflight for the Authorization and Range headers. It carries no token, so it never
      // counts.
      res
        .writeHead(204, {
          ...cors,
          "access-control-allow-methods": "GET",
          "access-control-allow-headers": "authorization, range",
          // Chrome's preflight for a public page reaching this device.
          "access-control-allow-private-network": "true",
          "access-control-max-age": "60",
        })
        .end();
      return;
    }
    if (req.method !== "GET") {
      // Before any token is read, so no other method trades the address token or uses it up.
      return answer(res, 405, { allow: "GET" });
    }
    const given = bearer(req);
    if (req.url === HANDOFF_SESSION) {
      if (!sameToken(given, token)) {
        return refuse(res);
      }
      if (session) {
        // The address token was traded before: by this page, which never trades twice, or by
        // someone who read it in the process list. Either way the file may not be safe, so the
        // command stops, cutting a hold and the ranges under way.
        answer(res, 403);
        return end("reused");
      }
      session = newToken();
      res.writeHead(200, { ...cors, "content-type": "text/plain; charset=utf-8" }).end(session);
      return;
    }
    if (!session || !sameToken(given, session)) {
      // Before any trade this includes the address token, on every path but /session.
      return refuse(res);
    }
    if (req.url === HANDOFF_DROP) {
      return drop(res, cors);
    }
    if (req.url === HANDOFF_HOLD) {
      return openHold(res, cors);
    }
    if (!hold) {
      // The right session token with no hold open: no guess, so it doesn't count.
      return answer(res, 403);
    }
    const range = parseHandoffRange(req.headers.range, options.size);
    if (!range) {
      // No Range, a malformed one, several, one out of bounds or over the cap: the page sends
      // none of these, and none is a guess.
      return answer(res, 416);
    }
    res.writeHead(206, {
      ...cors,
      "access-control-expose-headers": EXPOSED,
      "content-type": "application/octet-stream",
      "content-length": String(range.end - range.start + 1),
      "content-range": formatHandoffContentRange(range.start, range.end, options.size),
    });
    // At once, so a page whose file changed always sees this answer cut short, however small.
    res.flushHeaders();
    ranges.add(res);
    res.on("close", () => ranges.delete(res));
    // Only the file can make this fail: a page that breaks off a range just stops the loop.
    serve(res, range.start, range.end + 1).catch((error: unknown) => {
      res.destroy();
      fail("read", error);
    });
  }

  /**
   * The page took the file (decision 0085): the answer names it and its size and never ends while
   * the handoff lasts. Its connection closing means the page let go of the file.
   */
  function openHold(res: ServerResponse, cors: Record<string, string>) {
    if (held) {
      // A second hold with the right session token: no guess, so it doesn't count.
      return answer(res, 403);
    }
    held = true;
    hold = res;
    res.writeHead(200, {
      ...cors,
      "access-control-expose-headers": EXPOSED,
      "content-type": "application/octet-stream",
      [HANDOFF_NAME_HEADER]: encodeURIComponent(options.name),
      [HANDOFF_SIZE_HEADER]: String(options.size),
    });
    // The first byte goes with the headers: Firefox resolves the page's fetch only once a body
    // byte has come, so headers alone would leave the page waiting until the first heartbeat.
    res.write(" ");
    const heartbeat = setInterval(() => {
      if (!res.destroyed) {
        res.write(" ");
      }
    }, options.heartbeatMs ?? HEARTBEAT_MS);
    res.on("close", () => {
      clearInterval(heartbeat);
      hold = undefined;
      end("handed");
    });
    markTaken();
  }

  /**
   * The page took another file (decision 0052). The handoff ends at once, so later requests get
   * 403 and no other end can replace this one, and an open hold and every range on its way are
   * cut, so the page never takes them as the file. The end settles only once the 204 has gone
   * out, so closing the server after it can't cut the answer.
   */
  function drop(res: ServerResponse, cors: Record<string, string>) {
    ended = true;
    cut();
    const dropped = () => settle("dropped");
    res.once("finish", dropped);
    res.once("close", dropped);
    res.writeHead(204, cors).end();
  }

  /** Waits until the answer takes more bytes or closes. */
  function writable(res: ServerResponse): Promise<void> {
    return new Promise((resolve) => {
      const go = () => {
        res.off("drain", go);
        res.off("close", go);
        resolve();
      };
      res.on("drain", go);
      res.on("close", go);
    });
  }

  /**
   * Sends bytes `from` to `to` (exclusive), read from the file opened at the start. The last piece
   * waits until the file proved unchanged, so a changed file never reaches the page in full: the
   * answer is cut short instead, and the handoff ends as "changed". The read of each next piece
   * starts before the piece before it is written, so the disk and the page work at once. Reads
   * name their position, so ranges served at the same time never disturb each other.
   */
  async function serve(res: ServerResponse, from: number, to: number) {
    const { file } = options;
    // Not zero-filled: only the bytes a read reports go anywhere, never the rest of the buffer.
    // Each piece gets its own buffer, because the answer may hold one until it has been sent,
    // and none comes from Node's shared pool, so no piece of the file shares memory with other
    // buffers.
    const readAt = async (at: number) => {
      const piece = Buffer.allocUnsafeSlow(Math.min(PIECE, to - at));
      const { bytesRead } = await file.read(piece, 0, piece.length, at);
      return piece.subarray(0, bytesRead);
    };
    // A read runs while the answer waits to drain or the page breaks off, so nothing awaits it
    // then. The no-op handler keeps a failure in that time from being an unhandled rejection;
    // the failure still reaches the loop, which awaits the same promise and so rejects with it.
    const start = (at: number) => {
      const read = readAt(at);
      read.catch(() => {});
      return read;
    };
    let position = from;
    let last = Buffer.alloc(0);
    let next = from < to ? start(from) : undefined;
    while (next && !res.destroyed) {
      const read = await next;
      next = undefined;
      if (res.destroyed) {
        return; // The page broke off during the read: its answer already closed.
      }
      if (read.length === 0) {
        break; // The file shrank.
      }
      position += read.length;
      if (position === to) {
        last = read;
        break;
      }
      next = start(position);
      if (!res.write(read)) {
        await writable(res);
      }
    }
    if (res.destroyed) {
      return;
    }
    const now = await file.stat();
    if (res.destroyed) {
      return;
    }
    if (position !== to || now.size !== options.size || now.mtimeMs !== options.mtimeMs) {
      res.destroy();
      return end("changed");
    }
    res.end(last);
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      // From now on a server error ends the handoff instead of crashing the command.
      server.on("error", (error) => fail("server", error));
      const { port } = server.address() as AddressInfo;
      resolve({
        port,
        token,
        taken,
        done,
        get failure() {
          return failure;
        },
        get fileStarted() {
          return held;
        },
        close: async () => {
          await new Promise<void>((closed) => {
            // Closing is no end of its own: cutting the hold here doesn't make it "handed".
            ended = true;
            cut();
            server.closeAllConnections();
            server.close(() => closed());
          });
          await options.file.close();
        },
      });
    });
  });
}
