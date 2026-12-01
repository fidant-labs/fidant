// Hands one local file to Fidant's send page in the person's own browser.
//
// The CLI serves the file on 127.0.0.1 and opens the send page with
// `#local=<port>.<token>`. The fragment never reaches Fidant's server. The page
// fetches GET /file from 127.0.0.1 with the token, takes the response as the
// chosen file and sends it as usual. Nothing here talks to Fidant's servers.
//
// A request gets the file only with the page's origin, this server's own Host
// (against DNS rebinding) and the token. The server hands the file over once
// and stops after a few wrong requests.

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
  token?: string;
}

export type HandoffEnd = "handed" | "refused";

export interface Handoff {
  port: number;
  token: string;
  /** Settles once the file was handed over in full, or after too many wrong requests. */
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
  const token = options.token ?? newToken();
  let refusals = 0;
  let handed = false;
  let settle: (end: HandoffEnd) => void = () => {};
  const done = new Promise<HandoffEnd>((resolve) => {
    settle = resolve;
  });

  const server: Server = createServer((req, res) => handle(req, res));

  function refuse(res: ServerResponse, status: number) {
    res.writeHead(status, { "cache-control": "no-store" }).end();
    refusals += 1;
    if (refusals >= MAX_REFUSALS) {
      settle("refused");
    }
  }

  function handle(req: IncomingMessage, res: ServerResponse) {
    const { port } = server.address() as AddressInfo;
    // Only this server's own name: a page whose host name points at 127.0.0.1 is refused.
    if (req.headers.host !== `127.0.0.1:${port}`) {
      return refuse(res, 421);
    }
    if (req.url !== "/file" || req.headers.origin !== options.origin || handed) {
      return refuse(res, req.url === "/file" ? 403 : 404);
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
    const auth = req.headers.authorization ?? "";
    if (req.method !== "GET" || !auth.startsWith("Bearer ") || !sameToken(auth.slice(7), token)) {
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
        settle("handed");
      } else {
        // The page went away mid-way: it may ask again.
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
