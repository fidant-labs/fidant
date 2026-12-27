import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { type BlockList, isIP } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import {
  HANDOFF_PAGES,
  SLACK_INSTALLED_PAGE,
  SLACK_NOT_INSTALLED_PAGE,
  SLACK_OAUTH_PATH,
} from "@fidant/protocol";
import type { Mailer } from "./mail.ts";
import type { Relays } from "./relays.ts";
import { attachSignaling, LIMITS, type Logger, requestAddress } from "./signaling.ts";
import { finishInstall, type Slack, slackAnswer, slackBodyCap } from "./slack.ts";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

const csp =
  "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self'";

const securityHeaders = {
  "content-security-policy": csp,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/** The send page posts a link through Slack's response_url (decision 0032, "The post"); HANDOFF_PAGES get it too. */
const sendPages = new Set(["/send", "/sv/skicka"]);
const sendPageHeaders = {
  ...securityHeaders,
  "content-security-policy": `${securityHeaders["content-security-policy"]} https://hooks.slack.com`,
};
/** The handoff pages, in English and Swedish, alone may also reach 127.0.0.1, for a file the CLI hands it (apps/cli). */
const handoffPageHeaders = {
  ...sendPageHeaders,
  "content-security-policy": `${sendPageHeaders["content-security-policy"]} http://127.0.0.1:*`,
};

/** A link's page by the path's first three characters: a receive link, a request link. */
const LINK_PAGES: Readonly<Record<string, string>> = { "/r/": "receive", "/s/": "submit" };
/** Lowercase segments only, so a redirect built from it can never name another host. */
const pagePath = /^(?:\/[a-z]+(?:-[a-z]+)*)*\/?$/;
export const moved: Readonly<Record<string, string>> = {
  "/technical": "/how",
  "/cli": "/apps/cli",
  "/sv/cli": "/sv/appar/cli",
  "/slack": "/apps/slack",
  "/slack/installed": "/apps/slack/installed",
  "/slack/not-installed": "/apps/slack/not-installed",
  "/sv/slack": "/sv/appar/slack",
  "/sv/slack/installerad": "/sv/appar/slack/installerad",
  "/sv/slack/inte-installerad": "/sv/appar/slack/inte-installerad",
  "/sv/sa-fungerar-det": "/sv/hur",
  "/sv/sa-fungerar-det/filen": "/sv/hur/filen",
  "/sv/sa-fungerar-det/kryptering": "/sv/hur/kryptering",
  "/sv/sa-fungerar-det/lanken": "/sv/hur/lanken",
  "/sv/sa-fungerar-det/anslutning": "/sv/hur/anslutning",
  "/sv/sa-fungerar-det/direkt": "/sv/hur/direkt",
  "/sv/sa-fungerar-det/relaet": "/sv/hur/relaet",
  "/sv/sa-fungerar-det/overforing": "/sv/hur/overforing",
  "/sv/sa-fungerar-det/kontroll": "/sv/hur/kontroll",
  "/sv/sa-fungerar-det/maskering": "/sv/hur/maskering",
  "/sv/sa-fungerar-det/lamnas-kvar": "/sv/hur/spar",
  "/sv/sa-fungerar-det/skydd": "/sv/hur/skydd",
  "/sv/sa-fungerar-det/ordlista": "/sv/hur/ordlista",
};

/** Where the build puts a page: pages/index.html for /, pages/<path>/index.html for the rest. */
function pageFile(path: string): string {
  return path === "/" ? "pages/index.html" : `pages${path}/index.html`;
}

function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}

export function serveStatic(root: string) {
  const base = resolve(root);
  const assets = join(base, "assets") + sep;
  const send = async (
    res: ServerResponse,
    status: number,
    file: string,
    headers: Record<string, string> = {},
    security: Record<string, string> = securityHeaders,
  ): Promise<void> => {
    try {
      const body = await readFile(file);
      res.writeHead(status, {
        "content-type": contentTypes[extname(file)] ?? "application/octet-stream",
        "cache-control": file.startsWith(assets)
          ? "public, max-age=31536000, immutable"
          : "no-cache",
        ...headers,
        ...security,
      });
      res.end(body);
    } catch {
      res.writeHead(404, securityHeaders).end();
    }
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD", ...securityHeaders }).end();
      return;
    }
    let url: URL;
    let pathname: string;
    try {
      const target = req.url ?? "/";
      const parsed = target.startsWith("/")
        ? new URL(`https://localhost${target}`)
        : new URL(target);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("not an http target");
      }
      url = parsed;
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, securityHeaders).end();
      return;
    }
    const file = resolve(base, `.${pathname}`);
    if (file !== base && !file.startsWith(base + sep)) {
      res.writeHead(404, securityHeaders).end();
      return;
    }
    const linkPage = pathname.slice(0, 3);
    if (Object.hasOwn(LINK_PAGES, linkPage)) {
      // Malformed link IDs get the link's page too, which says the link is broken.
      const lang = /^sv\b/i.test(req.headers["accept-language"] ?? "") ? "sv" : "en";
      await send(res, 200, join(base, `index.${LINK_PAGES[linkPage]}.${lang}.html`), {
        vary: "accept-language",
        "x-robots-tag": "noindex",
      });
      return;
    }
    const ext = extname(file).toLowerCase();
    if (ext && ext !== ".html") {
      await send(res, 200, file);
      return;
    }
    if (pagePath.test(pathname)) {
      const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
      const target = moved[path] ?? path;
      if (await isFile(join(base, pageFile(target)))) {
        if (target === pathname) {
          const security = HANDOFF_PAGES.includes(target)
            ? handoffPageHeaders
            : sendPages.has(target)
              ? sendPageHeaders
              : securityHeaders;
          await send(res, 200, join(base, pageFile(target)), {}, security);
        } else {
          res.writeHead(301, { location: target + url.search, ...securityHeaders }).end();
        }
        return;
      }
    }
    const sv = /^\/sv(?:\/|$)/.test(pathname);
    await send(res, 404, join(base, sv ? "pages/sv/404.html" : "pages/404.html"));
  };
}

const notFound: RequestListener = (_req, res) => {
  res.writeHead(404, securityHeaders).end();
};

const relayRoute = /^\/relay-(status|secret)(\/.*)?$/;
const relayId = /^\/([a-z][a-z0-9]{1,15})$/;

const relayBodyCap = 4096;

/**
 * Answers /relay-status, /relay-secret/<id> and 404 below either, and passes the rest to `next`.
 * /relay-secret/<id> answers as "What the server answers" in docs/decisions/0139-relay-proves-its-name.md.
 */
export function serveRelays(
  relays: Relays | undefined,
  next: RequestListener,
  readMs = 10_000,
): RequestListener {
  return (req, res) => {
    const pathname = URL.parse(req.url ?? "/", "https://localhost")?.pathname ?? "";
    const [, route, rest] = relayRoute.exec(pathname) ?? [];
    if (route === undefined) {
      next(req, res);
      return;
    }
    const headers = { "cache-control": "no-store", ...securityHeaders };
    const get = req.method === "GET" || req.method === "HEAD";
    if (route === "status") {
      if (!get) {
        res.writeHead(405, { allow: "GET, HEAD", ...headers }).end();
      } else if (rest === undefined) {
        res.writeHead(200, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(relays?.status() ?? []));
      } else {
        res.writeHead(404, headers).end();
      }
      return;
    }
    const id = relayId.exec(rest ?? "")?.[1];
    if (id === undefined || relays === undefined || !relays.listed(id)) {
      res.writeHead(404, headers).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST", ...headers }).end();
      return;
    }
    readCapped(req, relayBodyCap, readMs)
      .then((body) => {
        if (body === undefined) {
          res.writeHead(413, { connection: "close", ...headers }).end();
          return;
        }
        const answer = relays.claim(id, body);
        if (typeof answer === "number") {
          res.writeHead(answer, headers).end();
          return;
        }
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", ...headers });
        res.end(`${answer}\n`);
      })
      .catch(() => res.destroy());
  };
}

function readCapped(req: IncomingMessage, cap: number, ms: number): Promise<Buffer | undefined> {
  return new Promise((finish) => {
    const timer = setTimeout(() => {
      req.destroy();
      done(undefined);
    }, ms);
    const done = (body: Buffer | undefined) => {
      clearTimeout(timer);
      finish(body);
    };
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > cap) {
        req.off("data", onData);
        done(undefined);
        return;
      }
      chunks.push(chunk);
    };
    req.on("data", onData);
    req.once("end", () => done(Buffer.concat(chunks)));
    req.once("error", () => done(undefined));
  });
}

/** Answers POST /slack/command while both Slack secrets and PUBLIC_ORIGIN are set, and passes the rest to `next`. */
export function serveSlack(
  slack: Slack | undefined,
  origin: string | undefined,
  next: RequestListener,
  readMs = 10_000,
): RequestListener {
  if (slack === undefined || origin === undefined) {
    return next;
  }
  return (req, res) => {
    if (URL.parse(req.url ?? "/", "https://localhost")?.pathname !== "/slack/command") {
      next(req, res);
      return;
    }
    const headers = { "cache-control": "no-store", ...securityHeaders };
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST", ...headers }).end();
      return;
    }
    readCapped(req, slackBodyCap, readMs)
      .then((body) => {
        if (body === undefined) {
          res.writeHead(413, { connection: "close", ...headers }).end();
          return;
        }
        const { status, json } = slackAnswer(slack, req.headers, body, origin, Date.now());
        res.writeHead(status, json ? { "content-type": "application/json", ...headers } : headers);
        res.end(json);
      })
      .catch(() => res.destroy());
  };
}

const maxSlackExchanges = 4;

/** Answers GET /slack/oauth while the client secret and PUBLIC_ORIGIN are set, and passes the rest to `next`. */
export function serveSlackInstall(
  clientSecret: string | undefined,
  origin: string | undefined,
  api: string,
  log: Logger,
  next: RequestListener,
): RequestListener {
  if (clientSecret === undefined || origin === undefined) {
    return next;
  }
  let inFlight = 0;
  return (req, res) => {
    const url = URL.parse(req.url ?? "/", "https://localhost");
    if (url?.pathname !== SLACK_OAUTH_PATH) {
      next(req, res);
      return;
    }
    const headers = { "cache-control": "no-store", ...securityHeaders };
    if (req.method !== "GET") {
      res.writeHead(405, { allow: "GET", ...headers }).end();
      return;
    }
    const land = (ok: boolean) => {
      log(ok ? "slack-installed" : "slack-not-installed");
      const page = ok ? SLACK_INSTALLED_PAGE : SLACK_NOT_INSTALLED_PAGE;
      res.writeHead(302, { location: `${origin}${page}`, ...headers }).end();
    };
    if (inFlight >= maxSlackExchanges) {
      land(false);
      return;
    }
    inFlight++;
    finishInstall(url.searchParams, clientSecret, api)
      .finally(() => {
        inFlight--;
      })
      .then(land);
  };
}

/** Connections beside the WebSockets' `LIMITS.sockets` (decision 0206). */
const spareConnections = 500;

/** Closes a request's connection after the answer if it has a body, read or not, and answers 503 while `max` such requests, or `maxPerAddress` of its client address, wait for theirs. */
export function limitBodies(
  next: RequestListener,
  proxies?: BlockList,
  max = 200,
  maxPerAddress = LIMITS.socketsPerAddress,
): RequestListener {
  let open = 0;
  const perAddress = new Map<string, number>();
  return (req, res) => {
    const length = req.headers["content-length"] ?? "0";
    if (length === "0" && req.headers["transfer-encoding"] === undefined) {
      next(req, res);
      return;
    }
    res.setHeader("connection", "close");
    const refuse = (status: number) =>
      res.writeHead(status, { "cache-control": "no-store", ...securityHeaders }).end();
    const address = requestAddress(req, proxies);
    if (address === undefined) {
      refuse(400);
      return;
    }
    const waiting = perAddress.get(address) ?? 0;
    if (open >= max || waiting >= maxPerAddress) {
      refuse(503);
      return;
    }
    open++;
    perAddress.set(address, waiting + 1);
    res.once("close", () => {
      open--;
      const left = (perAddress.get(address) ?? 1) - 1;
      if (left > 0) {
        perAddress.set(address, left);
      } else {
        perAddress.delete(address);
      }
    });
    next(req, res);
  };
}

export function ensureCert(dir: string, hosts: string[]): { key: Buffer; cert: Buffer } {
  const keyPath = join(dir, "key.pem");
  const certPath = join(dir, "cert.pem");
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    mkdirSync(dir, { recursive: true });
    const san = hosts.map((host) => (isIP(host) ? `IP:${host}` : `DNS:${host}`)).join(",");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-pkeyopt",
        "ec_param_enc:named_curve",
        "-nodes",
        "-days",
        "825",
        "-subj",
        "/CN=Fidant local",
        "-addext",
        `subjectAltName=${san}`,
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdio: "ignore" },
    );
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

export function startServer(options: {
  port: number;
  root: string | undefined;
  certDir: string;
  hosts: string[];
  stun?: string[] | undefined;
  relays?: Relays | undefined;
  log?: Logger;
  mail?: { send: Mailer; origin: string } | undefined;
  siteOrigin?: string | undefined;
  proxies?: BlockList | undefined;
  startingMs?: number | undefined;
  keepAliveMs?: number | undefined;
  slack?: Slack | undefined;
  slackClientSecret?: string | undefined;
  /** Where Slack's Web API is: https://slack.com, or a test's stub. */
  slackApi?: string | undefined;
}): Promise<{ server: Server; signaling: { close(): void } }> {
  const ms = options.keepAliveMs;
  const server = createServer(
    {
      ...ensureCert(options.certDir, options.hosts),
      ...(ms === undefined ? {} : { keepAliveTimeout: ms, headersTimeout: ms + 1000 }),
    },
    limitBodies(
      serveSlackInstall(
        options.slackClientSecret,
        options.siteOrigin,
        options.slackApi ?? "https://slack.com",
        options.log ?? (() => {}),
        serveSlack(
          options.slack,
          options.siteOrigin,
          serveRelays(
            options.relays,
            options.root === undefined ? notFound : serveStatic(options.root),
          ),
        ),
      ),
      options.proxies,
    ),
  );
  server.maxConnections = LIMITS.sockets + spareConnections;
  // Makes room for the next one; it can also cut an answer still on its way to a slow reader (0206).
  server.on("drop", () => server.closeIdleConnections());
  // Node hands these requests to this event instead of the listener above.
  server.on("checkExpectation", (_req, res) => {
    res.writeHead(417, { connection: "close", ...securityHeaders }).end();
  });
  const stunServers = options.stun?.length ? [{ urls: options.stun }] : [];
  const signaling = attachSignaling(server, {
    log: options.log ?? (() => {}),
    iceServers: (turn) => (options.relays ? options.relays.ice(turn) : stunServers),
    relayUp: () => options.relays?.up() ?? false,
    mail: options.mail,
    siteOrigin: options.siteOrigin,
    proxies: options.proxies,
    startingMs: options.startingMs,
  });
  server.on("close", () => signaling.close());
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(options.port, () => done({ server, signaling }));
  });
}
