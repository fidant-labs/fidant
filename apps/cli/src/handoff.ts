// Hands one local file to Fidant's send page in the person's own browser.
//
// The CLI serves the file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The fragment never reaches Fidant's server. The page
// first trades that token for a session token (GET /session), then fetches
// GET /file from 127.0.0.1 with the session token, takes the response as the
// chosen file and sends it as usual. Nothing here talks to Fidant's servers.
//
// The token in the address works once (decision 0042): other users of the
// machine can read it in the process list. A second use of it means someone
// else traded it, so the command stops. A request is answered only with the
// page's origin, this server's own Host (against DNS rebinding) and the right
// token. The server hands the file over once and stops after a few wrong
// requests.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Wrong requests the server answers before it gives up on the handoff. */
export const MAX_REFUSALS = 5;

export interface HandoffOptions {
  path: string;
  name: string;
  size: number;
  /** The Fidant origin whose send page may take the file, like https://fidant.se. */
  origin: string;
}

/**
 * How a handoff ended: the file was handed over in full, too many wrong requests came, or the
 * address token was used a second time, which means someone else may have the file.
 */
export type HandoffEnd = "handed" | "refused" | "reused";

export interface Handoff {
  port: number;
  /** The token in the address. It works for one GET /session only. */
  token: string;
  /** Settles once the file was handed over in full, after too many wrong requests, or on a reuse. */
  done: Promise<HandoffEnd>;
  close(): Promise<void>;
}

/** 32 random bytes as unpadded base64url: 43 characters. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The send page's address with the handoff in its fragment. */
export function handoffUrl(origin: string, port: number, token: string): string {
  return `${origin}/send/file#local=${port}.${token}`;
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
  let settle: (end: HandoffEnd) => void = () => {};
  const done = new Promise<HandoffEnd>((resolve) => {
    settle = resolve;
  });

  const server: Server = createServer((req, res) => handle(req, res));

  function end(how: HandoffEnd) {
    ended = true;
    settle(how);
  }

  function refuse(res: ServerResponse, status: number) {
    res.writeHead(status, { "cache-control": "no-store" }).end();
    refusals += 1;
    if (refusals >= MAX_REFUSALS) {
      end("refused");
    }
  }

  function bearer(req: IncomingMessage): string {
    const auth = req.headers.authorization ?? "";
    return auth.startsWith("Bearer ") ? auth.slice(7) : "";
  }

  function handle(req: IncomingMessage, res: ServerResponse) {
    const { port } = server.address() as AddressInfo;
    // Only this server's own name: a page whose host name points at 127.0.0.1 is refused.
    if (req.headers.host !== `127.0.0.1:${port}`) {
      return refuse(res, 421);
    }
    const known = req.url === "/session" || req.url === "/file";
    if (!known || req.headers.origin !== options.origin || ended) {
      return refuse(res, known ? 403 : 404);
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
    const given = bearer(req);
    if (req.url === "/session") {
      if (req.method !== "GET" || !sameToken(given, token)) {
        return refuse(res, 403);
      }
      if (session) {
        // The address token was traded before: by this page, which never trades twice, or by
        // someone who read it in the process list. Either way the file may not be safe, so the
        // command stops, also while a download is under way (closing the server cuts it).
        res.writeHead(403, { "cache-control": "no-store" }).end();
        return end("reused");
      }
      session = newToken();
      res.writeHead(200, { ...cors, "content-type": "text/plain; charset=utf-8" }).end(session);
      return;
    }
    if (req.method !== "GET" || handed || !session || !sameToken(given, session)) {
      return refuse(res, 403);
    }
    handed = true;
    res.writeHead(200, {
      ...cors,
      "access-control-expose-headers": "x-fidant-name",
      "content-type": "application/octet-stream",
      "content-length": String(options.size),
      "x-fidant-name": encodeURIComponent(options.name),
    });
    const file = createReadStream(options.path);
    file.on("error", () => res.destroy());
    res.on("close", () => {
      if (res.writableFinished) {
        end("handed");
      } else {
        // The download broke off: the holder of the session token may ask again.
        handed = false;
        file.destroy();
      }
    });
    file.pipe(res);
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        port,
        token,
        done,
        close: () =>
          new Promise<void>((closed) => {
            server.closeAllConnections();
            server.close(() => closed());
          }),
      });
    });
  });
}
