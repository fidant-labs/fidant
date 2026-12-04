// Hands one local file to Fidant's send page in the person's own browser.
//
// The CLI serves the file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The fragment never reaches Fidant's server. The page
// first trades that token for a session token (GET /session), then fetches
// GET /file from 127.0.0.1 with the session token, takes the response as the
// chosen file and sends it as usual. Nothing here talks to Fidant's servers.
//
// When the person picks another file, adds a link or starts a new send first, the page tells the
// command with GET /drop and the session token (decision 0052). The command then cuts a GET /file
// answer still on its way, answers an empty 204 and ends the handoff as "dropped".
//
// The token in the address works once (decision 0042): other users of the
// machine can read it in the process list. A second use of it means someone
// else traded it, so the command stops. A request is answered only with the
// page's origin, this server's own Host (against DNS rebinding) and the right
// token. The server hands the file over once and stops after a few wrong or
// missing tokens.
//
// Once a GET /file answer with the session token has begun, `Handoff.fileStarted` stays true, so
// the command can warn that whoever holds the session token may have part of the file when the
// handoff then ends as dropped or refused, or no page takes it within --wait (decision 0077).
//
// The command opens the file once and measures it then. The page gets exactly that many bytes,
// read from that open file, or a cut answer when the file changed in between.

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_TOKEN_BYTES,
} from "@fidant/protocol";
import { errorReason } from "./printable.ts";

/** Wrong or missing tokens the server answers before it gives up on the handoff. */
export const MAX_REFUSALS = 5;

/** How many bytes of the file the handoff reads at a time. */
const PIECE = 64 * 1024;

export interface HandoffOptions {
  /** The open file. The handoff reads only from it and closes it when it closes. */
  file: FileHandle;
  name: string;
  /** The file's size and modification time when the command opened it. */
  size: number;
  mtimeMs: number;
  /** The Fidant origin whose send page may take the file, like https://fidant.se. */
  origin: string;
}

/**
 * How a handoff ended: the file was handed over in full, too many wrong or missing tokens came, the
 * address token was used a second time, which means someone else may have the file, the file
 * changed while it was read, so the page got a cut answer instead of it, reading the file or the
 * server itself failed (`Handoff.failure` says which and why), or the page said with the session
 * token that it took another file. The first end stays: no end replaces another.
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
  /** Settles once the file was handed over in full, after too many wrong or missing tokens, on a reuse, a change, a failure or a drop. */
  done: Promise<HandoffEnd>;
  /** Set when the handoff ended "failed". */
  readonly failure: HandoffFailure | undefined;
  /**
   * True once a GET /file with the session token got its 200, and never false again. Its headers
   * carry the file's name and size, and bytes may have followed.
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
  let handed = false;
  let ended = false;
  // The GET /file answer on its way, which a drop cuts.
  let fileAnswer: ServerResponse | undefined;
  let failure: HandoffFailure | undefined;
  // Set once the first GET /file answer begins, never reset (decision 0077).
  let fileStarted = false;
  let settle: (end: HandoffEnd) => void = () => {};
  const done = new Promise<HandoffEnd>((resolve) => {
    settle = resolve;
  });

  const server: Server = createServer((req, res) => handle(req, res));

  /** Ends the handoff once: later requests get 403, and a later end changes nothing. */
  function end(how: HandoffEnd) {
    if (ended) {
      return;
    }
    ended = true;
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
  // guessed. A wrong Host, path, Origin or method, a preflight, a request after the end and a
  // second fetch while the file is on its way never do, and neither does a drop with the session
  // token, so a stray request from another page or program can't end the handoff before its own
  // page takes the file.
  function handle(req: IncomingMessage, res: ServerResponse) {
    const { port } = server.address() as AddressInfo;
    // Only this server's own name: a page whose host name points at 127.0.0.1 is refused.
    if (req.headers.host !== `127.0.0.1:${port}`) {
      return answer(res, 421);
    }
    if (req.url !== HANDOFF_SESSION && req.url !== HANDOFF_FILE && req.url !== HANDOFF_DROP) {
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
      // The preflight for the Authorization header. It carries no token, so it never counts.
      res
        .writeHead(204, {
          ...cors,
          "access-control-allow-methods": "GET",
          "access-control-allow-headers": "authorization",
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
        // command stops, also while a download is under way (closing the server cuts it).
        answer(res, 403);
        return end("reused");
      }
      session = newToken();
      res.writeHead(200, { ...cors, "content-type": "text/plain; charset=utf-8" }).end(session);
      return;
    }
    if (!session || !sameToken(given, session)) {
      // Before any trade this includes the address token, on /file and /drop alike.
      return refuse(res);
    }
    if (req.url === HANDOFF_DROP) {
      return drop(res, cors);
    }
    if (handed) {
      // The right session token while the file is on its way: the page asked again. Not a guess.
      return answer(res, 403);
    }
    handed = true;
    fileStarted = true;
    res.writeHead(200, {
      ...cors,
      "access-control-expose-headers": HANDOFF_NAME_HEADER,
      "content-type": "application/octet-stream",
      "content-length": String(options.size),
      [HANDOFF_NAME_HEADER]: encodeURIComponent(options.name),
    });
    // At once, so a page whose file changed always sees this answer cut short, however small.
    res.flushHeaders();
    fileAnswer = res;
    res.on("close", () => {
      fileAnswer = undefined;
      if (res.writableFinished) {
        end("handed");
      } else {
        // The download broke off, or the file changed: the holder of the session token may ask
        // again, unless the handoff has ended.
        handed = false;
      }
    });
    // Only the file can make this fail: a page that breaks off the download just stops the loop.
    serve(res).catch((error: unknown) => {
      res.destroy();
      fail("read", error);
    });
  }

  /**
   * The page took another file (decision 0052). The handoff ends at once, so later requests get
   * 403 and no other end can replace this one, and a GET /file answer still on its way is cut, so
   * the page never takes it as the file. The end settles only once the 204 has gone out, so closing
   * the server after it can't cut the answer.
   */
  function drop(res: ServerResponse, cors: Record<string, string>) {
    ended = true;
    fileAnswer?.destroy();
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
   * Sends exactly the bytes measured at the start, read from the file opened then. The last piece
   * waits until the file proved unchanged, so a changed file never reaches the page in full: the
   * answer is cut short instead, and the page never takes it as the file. The read of each next
   * piece starts before the piece before it is written, so the disk and the page work at once.
   */
  async function serve(res: ServerResponse) {
    const { file, size } = options;
    // Not zero-filled: only the bytes a read reports go anywhere, never the rest of the buffer.
    // Each piece gets its own buffer, because the answer may hold one until it has been sent,
    // and none comes from Node's shared pool, so no piece of the file shares memory with other
    // buffers.
    const readAt = async (at: number) => {
      const piece = Buffer.allocUnsafeSlow(Math.min(PIECE, size - at));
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
    let position = 0;
    let last = Buffer.alloc(0);
    let next = size > 0 ? start(0) : undefined;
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
      if (position === size) {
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
    if (position !== size || now.size !== size || now.mtimeMs !== options.mtimeMs) {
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
        done,
        get failure() {
          return failure;
        },
        get fileStarted() {
          return fileStarted;
        },
        close: async () => {
          await new Promise<void>((closed) => {
            server.closeAllConnections();
            server.close(() => closed());
          });
          await options.file.close();
        },
      });
    });
  });
}
