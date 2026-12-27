import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  constants,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
  X509Certificate,
} from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  get as httpGet,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type ServerResponse,
} from "node:http";
import { get as httpsGet, request as httpsRequest } from "node:https";
import { type AddressInfo, BlockList, connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { type TLSSocket, connect as tlsConnect } from "node:tls";
import { HANDOFF_PAGE, HANDOFF_PAGE_SV, parseServerMessage } from "@fidant/protocol";
import { WebSocket as WsClient } from "ws";
import { relaySecret } from "./relay-secret.ts";
import { type Relay, type Relays, startRelays } from "./relays.ts";
import { ensureCert, limitBodies, serveRelays, serveStatic, startServer } from "./server.ts";

const dir = mkdtempSync(join(tmpdir(), "fidant-server-"));
const root = join(dir, "dist");
mkdirSync(join(root, "assets"), { recursive: true });
writeFileSync(join(root, "index.html"), "<!doctype html><title>Fidant</title>");
for (const page of ["receive.en", "receive.sv", "submit.en", "submit.sv"]) {
  writeFileSync(join(root, `index.${page}.html`), `<!doctype html><title>${page}</title>`);
}
for (const page of [
  "index",
  "about/index",
  "how/index",
  "sv/index",
  "sv/om/index",
  "send/index",
  "send/file/index",
  "sv/skicka/index",
  "sv/skicka/fil/index",
  "sv/hur/spar/index",
  "apps/cli/index",
  "sv/appar/cli/index",
  "apps/slack/index",
  "apps/slack/installed/index",
  "apps/slack/not-installed/index",
  "sv/appar/slack/index",
  "sv/appar/slack/installerad/index",
  "sv/appar/slack/inte-installerad/index",
  "404",
  "sv/404",
]) {
  mkdirSync(join(root, "pages", page, ".."), { recursive: true });
  writeFileSync(join(root, "pages", `${page}.html`), `<!doctype html><title>${page}</title>`);
}
writeFileSync(join(root, "assets", "app.js"), "console.log(1)");
writeFileSync(join(root, "assets", "x-abc.js"), "console.log(2)");
writeFileSync(join(root, "favicon.svg"), "<svg></svg>");
writeFileSync(join(root, "robots.txt"), "User-agent: *");
writeFileSync(join(dir, "secret.txt"), "outside the web root");

const plain = createServer(serveStatic(root));
let base = "";
before(async () => {
  await new Promise<void>((done) => plain.listen(0, done));
  base = `http://localhost:${(plain.address() as AddressInfo).port}`;
});
after(() => plain.close());

function rawGet(
  path: string,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((done, fail) => {
    httpGet({ host: "localhost", port: (plain.address() as AddressInfo).port, path }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    }).on("error", fail);
  });
}

test("serves the front page with security headers", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  // data: images only for the tab's status icon, which must not ask the server for anything.
  assert.match(
    res.headers.get("content-security-policy") ?? "",
    /default-src 'self'; img-src 'self' data:;/,
  );
});

test("lets only the two handoff pages' answers reach 127.0.0.1, for the CLI", async () => {
  const loopback = "connect-src 'self' https://hooks.slack.com http://127.0.0.1:*";
  const csp = (headers: IncomingHttpHeaders) => String(headers["content-security-policy"]);
  for (const path of [
    HANDOFF_PAGE,
    HANDOFF_PAGE_SV,
    "/sv/skicka/fi%6C",
    "/send/fil%65",
    "/se%6Ed/file",
    "/send/./file",
    "/send/file?x=1",
  ]) {
    const res = await rawGet(path);
    assert.equal(res.status, 200, path);
    assert.ok(csp(res.headers).endsWith(loopback), path);
  }
  const head = await fetch(`${base}${HANDOFF_PAGE}`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.ok(head.headers.get("content-security-policy")?.endsWith(loopback));
  for (const [path, status] of [
    ["/send", 200],
    ["/sv/skicka", 200],
    ["/send/secret", 404],
    ["/", 200],
    ["/r/abc", 200],
    ["/assets/app.js", 200],
    ["/send/file/", 301],
    ["/send/file/x", 404],
    ["/send/file.html", 404],
    ["/send/fil%E0", 400],
    ["/assets/missing.js", 404],
  ] as const) {
    const res = await rawGet(path);
    assert.equal(res.status, status, path);
    assert.ok(!csp(res.headers).includes("127.0.0.1"), path);
  }
  const post = await fetch(`${base}${HANDOFF_PAGE}`, { method: "POST" });
  assert.equal(post.status, 405);
  assert.ok(!post.headers.get("content-security-policy")?.includes("127.0.0.1"));
});

test("only the send page's addresses may connect to https://hooks.slack.com", async () => {
  const csp =
    "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self'";
  for (const path of ["/send", "/send/file", "/sv/skicka", "/sv/skicka/fil", "/se%6Ed"]) {
    const res = await rawGet(path);
    assert.equal(res.status, 200, path);
    const handoff = path === HANDOFF_PAGE || path === HANDOFF_PAGE_SV ? " http://127.0.0.1:*" : "";
    assert.equal(
      res.headers["content-security-policy"],
      `${csp} https://hooks.slack.com${handoff}`,
      path,
    );
  }
  for (const path of [
    "/",
    "/about",
    "/how",
    "/sv",
    "/sv/om",
    "/send/",
    "/secret",
    "/send/secret",
    "/sv/skicka/hemlighet",
    "/send/secret/x",
    "/r/abc",
    "/nope",
    "/sv/nope",
    "/assets/app.js",
    "/favicon.svg",
  ]) {
    const res = await rawGet(path);
    assert.equal(res.headers["content-security-policy"], csp, path);
  }
});

test("serves assets with their content type", async () => {
  const res = await fetch(`${base}/assets/app.js`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/javascript; charset=utf-8");
});

test("serves .txt files as plain text", async () => {
  const res = await fetch(`${base}/robots.txt`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
});

/** A GET or HEAD that doesn't follow redirects. */
async function page(path: string, init: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, { redirect: "manual", ...init });
  return {
    status: res.status,
    body: await res.text(),
    headers: Object.fromEntries(res.headers),
  };
}

test("public pages get their own file, whatever the browser's language, with no Vary", async () => {
  for (const [path, file] of [
    ["/", "index"],
    ["/about", "about/index"],
    ["/how", "how/index"],
    ["/sv", "sv/index"],
    ["/sv/om", "sv/om/index"],
    ["/sv/hur/spar", "sv/hur/spar/index"],
  ] as const) {
    const res = await page(path, { headers: { "accept-language": "sv-SE,sv;q=0.9" } });
    assert.equal(res.status, 200, path);
    assert.equal(res.body, `<!doctype html><title>${file}</title>`, path);
    assert.equal(res.headers["content-type"], "text/html; charset=utf-8", path);
    assert.equal(res.headers.vary, undefined, path);
    assert.equal(res.headers["x-robots-tag"], undefined, path);
  }
});

test("receive paths get the receive copy, Vary and noindex, valid or not", async () => {
  const linkId = "AAAAAAAAAAAAAAAAAAAAAA";
  for (const [path, language, copy] of [
    [`/r/${linkId}`, "sv-SE,sv;q=0.9", "receive.sv"],
    [`/r/${linkId}/`, "en-US,sv;q=0.5", "receive.en"],
    [`/r/${linkId}`, "svx", "receive.en"],
    [`/r/${linkId}`, undefined, "receive.en"],
    ["/r/abc123", "sv", "receive.sv"],
    [`/r/${linkId}/more`, undefined, "receive.en"],
  ] as const) {
    const res = await page(path, language ? { headers: { "accept-language": language } } : {});
    assert.equal(res.status, 200, path);
    assert.equal(res.body, `<!doctype html><title>${copy}</title>`, `${path} ${language}`);
    assert.equal(res.headers.vary, "accept-language", path);
    assert.equal(res.headers["x-robots-tag"], "noindex", path);
  }
  const asset = await fetch(`${base}/assets/app.js`);
  assert.equal(asset.headers.get("vary"), null);
});

test("request link paths get the submit copy, Vary and noindex, valid or not", async () => {
  for (const [path, language, copy] of [
    ["/s/AAAAAAAAAAAAAAAAAAAAAA", "sv-SE,sv;q=0.9", "submit.sv"],
    ["/s/abc", "en-US,sv;q=0.5", "submit.en"],
    ["/s/abc", undefined, "submit.en"],
    ["/s/", undefined, "submit.en"],
    ["/s/a.b", "sv", "submit.sv"],
  ] as const) {
    const res = await page(path, language ? { headers: { "accept-language": language } } : {});
    assert.equal(res.status, 200, path);
    assert.equal(res.body, `<!doctype html><title>${copy}</title>`, `${path} ${language}`);
    assert.equal(res.headers.vary, "accept-language", path);
    assert.equal(res.headers["x-robots-tag"], "noindex", path);
  }
});

test("unknown paths get the not-found page in the path's language", async () => {
  for (const [path, file] of [
    ["/no-such-page", "404"],
    ["/nope", "404"],
    ["/About", "404"],
    ["/how/nope", "404"],
    ["/index", "404"],
    ["/svenska", "404"],
    ["/sv/nope", "sv/404"],
    ["/sv/how/nope", "sv/404"],
  ] as const) {
    for (const method of ["GET", "HEAD"]) {
      const res = await page(path, { method });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal(res.headers["content-type"], "text/html; charset=utf-8", path);
      assert.equal(res.body, method === "GET" ? `<!doctype html><title>${file}</title>` : "");
    }
  }
});

test("a trailing slash and the old addresses redirect to the page", async () => {
  for (const [path, location] of [
    ["/about/", "/about"],
    ["/sv/", "/sv"],
    ["/sv/om/?q=1", "/sv/om?q=1"],
    ["/sv/hur/spar/", "/sv/hur/spar"],
    ["/technical", "/how"],
    ["/technical/", "/how"],
    ["/cli", "/apps/cli"],
    ["/cli/?a=1", "/apps/cli?a=1"],
    ["/sv/cli", "/sv/appar/cli"],
    ["/sv/cli/", "/sv/appar/cli"],
    ["/apps/cli/", "/apps/cli"],
    ["/slack", "/apps/slack"],
    ["/slack/?a=1", "/apps/slack?a=1"],
    ["/slack/installed", "/apps/slack/installed"],
    ["/slack/not-installed/", "/apps/slack/not-installed"],
    ["/sv/slack", "/sv/appar/slack"],
    ["/sv/slack/installerad", "/sv/appar/slack/installerad"],
    ["/sv/slack/inte-installerad?a=1", "/sv/appar/slack/inte-installerad?a=1"],
    ["/apps/slack/", "/apps/slack"],
  ] as const) {
    const res = await page(path);
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.location, location, path);
  }
  assert.equal((await page("/nope/")).status, 404);
});

test("never redirects off the site", async () => {
  for (const path of ["//about/", "//evil.example/", "/%2f%2fevil.example/", "/sv//om/"]) {
    const res = await rawGet(path);
    assert.notEqual(res.status, 301, path);
    assert.equal(res.headers.location, undefined, path);
  }
});

test("caches hashed assets for a year and revalidates everything else", async () => {
  const hashed = await rawGet("/assets/x-abc.js");
  assert.equal(hashed.status, 200);
  assert.equal(hashed.headers["cache-control"], "public, max-age=31536000, immutable");
  for (const [path, status] of [
    ["/", 200],
    ["/r/abc", 200],
    ["/favicon.svg", 200],
    ["/assets/..%2findex.html", 404],
    ["/assets/nope", 404],
  ] as const) {
    const res = await rawGet(path);
    assert.equal(res.status, status, path);
    assert.equal(res.headers["cache-control"], "no-cache", path);
  }
  const missing = await rawGet("/assets/missing.js");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers["cache-control"], undefined);
});

test("never serves the build's own HTML files directly", async () => {
  for (const path of [
    "/index.html",
    "/index.HTML",
    "/index.receive.en.html",
    "/pages/about/index.html",
    "/pages/404.html",
    "/pages/404.HTML",
  ]) {
    const res = await rawGet(path);
    assert.equal(res.status, 404, path);
    assert.match(res.body, /<title>404<\/title>/, path);
  }
});

test("a receive link gets the receive copy even when its last segment has a dot", async () => {
  const res = await rawGet("/r/a.b");
  assert.equal(res.status, 200);
  assert.match(res.body, /receive\.en/);
  assert.equal(res.headers["x-robots-tag"], "noindex");
});

test("a target starting with // is a path, not a host", async () => {
  const res = await rawGet("//x/about");
  assert.equal(res.status, 404);
  assert.match(res.body, /<title>404<\/title>/);
  assert.equal(res.headers.location, undefined);
});

test("serves an absolute-form target by its path and refuses one that is not http(s)", async () => {
  const about = await rawGet("http://example.com/about");
  assert.equal(about.status, 200);
  const slashes = await rawGet("http://example.com//x/about");
  assert.equal(slashes.status, 404);
  assert.equal(slashes.headers.location, undefined);
  for (const target of ["ws://x/about", "file:///about", "*"]) {
    const res = await rawGet(target);
    assert.equal(res.status, 400, target);
    assert.ok(res.headers["content-security-policy"], target);
  }
});

test("refuses paths outside the web root", async () => {
  for (const path of ["/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt"]) {
    const res = await rawGet(path);
    assert.equal(res.status, 404, path);
    assert.notEqual(res.body, "outside the web root", path);
  }
});

test("rejects malformed paths and other methods", async () => {
  assert.equal((await rawGet("/%E0%A4%A")).status, 400);
  const status = await new Promise<number>((done, fail) => {
    request(`${base}/`, { method: "POST" }, (res) => done(res.statusCode ?? 0))
      .on("error", fail)
      .end();
  });
  assert.equal(status, 405);
});

test("serves over https with a generated certificate", async () => {
  const certDir = join(dir, "certs");
  const { server } = await startServer({
    port: 0,
    root,
    certDir,
    hosts: ["localhost", "127.0.0.1"],
  });
  try {
    const { port } = server.address() as AddressInfo;
    const ca = ensureCert(certDir, []).cert;
    const status = await new Promise<number>((done, fail) => {
      httpsGet({ host: "localhost", port, path: "/", ca }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      }).on("error", fail);
    });
    assert.equal(status, 200);
    const cert = new X509Certificate(ca);
    assert.match(cert.subjectAltName ?? "", /DNS:localhost/);
    assert.match(cert.subjectAltName ?? "", /IP Address:127\.0\.0\.1/);
    // 91 bytes name P-256; LibreSSL's default spells the curve out in 335, which browsers refuse.
    assert.equal(cert.publicKey.export({ type: "spki", format: "der" }).length, 91);
  } finally {
    server.close();
  }
});

/**
 * Opens a /signal socket on a TLS server and returns its raw text frames after the hello.
 * Adds the socket to `opened` before connecting, so a caller's `finally` can close it even
 * when this throws.
 */
async function rawSocket(
  port: number,
  ca: Buffer,
  opened: WsClient[],
  origin?: string,
): Promise<{ socket: WsClient; next(): Promise<string> }> {
  // Trusts only the server's own certificate, so TLS checks stay on.
  const socket = new WsClient(`wss://localhost:${port}/signal`, { ca, origin });
  opened.push(socket);
  const frames: string[] = [];
  const waiting: ((frame: string) => void)[] = [];
  socket.on("message", (data) => {
    const frame = String(data);
    const waiter = waiting.shift();
    if (waiter) {
      waiter(frame);
    } else {
      frames.push(frame);
    }
  });
  await new Promise((done, fail) => socket.once("open", done).once("error", fail));
  const next = (): Promise<string> => {
    const frame = frames.shift();
    return frame ? Promise.resolve(frame) : new Promise((done) => waiting.push(done));
  };
  assert.deepEqual(parseServerMessage(await next()), { t: "hello", mail: false });
  return { socket, next };
}

const stunCases = [
  { stun: undefined, allow: true, name: "no ICE servers" },
  { stun: ["stun:127.0.0.1:3478", "stun:[::1]:3478"], allow: true, name: "STUN_URLS" },
  { stun: ["stun:127.0.0.1:3478"], allow: false, name: "STUN_URLS to a send without the relay" },
];
for (const { stun, allow, name } of stunCases) {
  test(`without a relay list, hands ${name} in joined, with no credentials and no relay up`, async () => {
    const logs: string[] = [];
    const certDir = join(dir, "certs");
    const { server } = await startServer({
      port: 0,
      root,
      certDir,
      hosts: ["localhost"],
      stun,
      log: (event, fields) => logs.push(JSON.stringify({ event, fields })),
    });
    const opened: WsClient[] = [];
    try {
      const { port } = server.address() as AddressInfo;
      const ca = ensureCert(certDir, []).cert;
      const host = await rawSocket(port, ca, opened);
      const guest = await rawSocket(port, ca, opened);
      const link = "AAAAAAAAAAAAAAAAAAAAAA";
      const attempt = "ZZZZZZZZZZZZZZZZZZZZZZ";
      host.socket.send(JSON.stringify({ t: "host", links: [link], turn: allow }));
      // A round trip on the host's socket proves the link is registered.
      host.socket.send(JSON.stringify({ t: "relay", link: attempt, data: "x" }));
      await host.next();
      guest.socket.send(JSON.stringify({ t: "join", link, attempt }));
      for (const frame of [await guest.next(), await host.next()]) {
        assert.deepEqual(parseServerMessage(frame), {
          t: "joined",
          link,
          attempt,
          iceServers: stun ? [{ urls: stun }] : [],
          turn: allow,
        });
      }
      host.socket.send(JSON.stringify({ t: "relay", link: attempt, data: "x" }));
      guest.socket.send(JSON.stringify({ t: "relay", link: attempt, data: "x" }));
      for (const frame of [await guest.next(), await host.next()]) {
        assert.deepEqual(parseServerMessage(frame), { t: "error", code: "not-on-link" });
      }
      assert.ok(!logs.join().includes("turn-up"));
    } finally {
      for (const socket of opened) {
        socket.terminate();
      }
      server.close();
    }
  });
}

const relayKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const spkiOf = (key: KeyObject) => key.export({ type: "spki", format: "pem" }).toString();
const relayPub = spkiOf(relayKey.publicKey);
const relayMaster = "cd".repeat(32);
const relayAt = (id: string): Relay => ({
  id,
  urls: [`stun:${id}.test:3478`, `turn:${id}.test:3478?transport=udp`],
  host: `${id}.test`,
  port: 3478,
  tlsPort: 443,
});
/** A relay's certificate on `curve`, made by the openssl CLI: its key's file and its public key. */
function relayCert(name: string, curve: string): { keyFile: string; key: KeyObject } {
  const [keyFile, certFile] = [join(dir, `${name}.key`), join(dir, `${name}.crt`)];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", `ec_paramgen_curve:${curve}`, "-nodes"],
      ...["-days", "1", "-subj", `/CN=${name}.relay.test`, "-keyout", keyFile, "-out", certFile],
    ],
    { stdio: "ignore" },
  );
  return { keyFile, key: new X509Certificate(readFileSync(certFile)).publicKey };
}
const p256 = relayCert("p256", "P-256");
const p384 = relayCert("p384", "P-384");
const otherP256 = relayCert("other", "P-256");
/** The certificate key each relay's check read: `new` fails its allocation, `none` its read. */
const readKeys: Record<string, KeyObject> = {
  bad: p256.key,
  loc: p256.key,
  new: p256.key,
  big: p384.key,
};
const relays = startRelays(
  [relayAt("bad"), relayAt("loc"), relayAt("new"), relayAt("big"), relayAt("none")],
  relayMaster,
  () => undefined,
  {
    read: async ({ id }) => {
      const publicKey = readKeys[id];
      return publicKey && { publicKey, validToDate: new Date(Date.now() + 86_400_000) };
    },
    check: async ({ id }) => id === "loc" || id === "big",
  },
);
const relaySecrets = [
  relayMaster,
  ...["bad", "loc", "new", "big", "none"].map((id) => relaySecret(relayMaster, id)),
];
const withRelays = createServer(serveRelays(relays, serveStatic(root)));
let relayPort = 0;
before(async () => {
  await new Promise<void>((done) => withRelays.listen(0, done));
  relayPort = (withRelays.address() as AddressInfo).port;
});
after(() => {
  withRelays.close();
  relays.stop();
});

/** A relay's POST body, as fidant-relay-secret makes it: the statement signed with `keyFile`. */
function relayBody(keyFile: string, id: string, pem = relayPub): string {
  const statement = `fidant-relay-key v1\n${id}\n${pem}`;
  const signature = execFileSync("openssl", ["dgst", "-sha256", "-sign", keyFile], {
    input: statement,
  });
  return `${signature.toString("base64")}\n${pem}`;
}
/** An RSA public key with a `bits`-bit modulus and exponent `e` (base64url), in SPKI PEM. */
function rsaOf(bits: number, e = "AQAB"): string {
  const n = Buffer.alloc(Math.ceil(bits / 8), 0xff);
  n[0] = 0xff >> (n.length * 8 - bits);
  return spkiOf(
    createPublicKey({ key: { kty: "RSA", n: n.toString("base64url"), e }, format: "jwk" }),
  );
}

type Reply = { status: number; headers: IncomingHttpHeaders; body: string };

function call(
  port: number,
  path: string,
  {
    method = "GET",
    ca,
    body,
    headers,
  }: {
    method?: string;
    ca?: Buffer;
    body?: string | Buffer;
    headers?: Record<string, string>;
  } = {},
): Promise<Reply> {
  return new Promise((done, fail) => {
    const options = { host: "localhost", port, path, method, ca, headers };
    const onResponse = (res: IncomingMessage) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    };
    const req = ca ? httpsRequest(options, onResponse) : request(options, onResponse);
    req.on("error", fail).end(body);
  });
}

function assertRelayHeaders(res: Reply, path: string): void {
  assert.equal(res.headers["cache-control"], "no-store", path);
  assert.equal(res.headers["x-content-type-options"], "nosniff", path);
  assert.equal(res.headers["referrer-policy"], "no-referrer", path);
  assert.match(String(res.headers["content-security-policy"]), /default-src 'self'/, path);
}

test("reports each relay's state at /relay-status in list order", async () => {
  for (const path of ["/relay-status", "/relay-status?id=loc"]) {
    const res = await call(relayPort, path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers["content-type"], "application/json", path);
    assertRelayHeaders(res, path);
    assert.equal(
      res.body,
      '[{"id":"bad","up":false},{"id":"loc","up":true},{"id":"new","up":false},{"id":"big","up":true},{"id":"none","up":false}]',
      path,
    );
  }
  const head = await call(relayPort, "/relay-status", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers["content-type"], "application/json");
  assert.equal(head.body, "");
});

test("answers 404 to any other path under /relay-secret/ or /relay-status/, whatever the method", async () => {
  for (const method of ["GET", "POST"]) {
    for (const path of [
      "/relay-secret",
      "/relay-secret/",
      "/relay-secret/sto",
      "/relay-secret/loc/",
      "/relay-secret/loc/x",
      "/relay-secret/LOC",
      "/relay-secret/%6Coc",
      "/relay-secret/loc%2F",
      "/relay-secret/constructor",
      "/relay-secret/__proto__",
      ...(method === "GET" ? ["/relay-status/", "/relay-status/loc"] : []),
    ]) {
      const body = method === "POST" ? { body: relayBody(p256.keyFile, "loc") } : {};
      const res = await call(relayPort, path, { method, ...body });
      assert.equal(res.status, 404, `${method} ${path}`);
      assertRelayHeaders(res, path);
      assert.equal(res.body, "", path);
    }
  }
});

test("answers 405 with allow: POST to every other method on a relay, GET and HEAD included", async () => {
  for (const [method, path, allow] of [
    ["GET", "/relay-secret/loc", "POST"],
    ["HEAD", "/relay-secret/loc", "POST"],
    ["GET", "/relay-secret/new", "POST"],
    ["HEAD", "/relay-secret/none", "POST"],
    ["PUT", "/relay-secret/loc", "POST"],
    ["DELETE", "/relay-secret/bad", "POST"],
    ["OPTIONS", "/relay-secret/big", "POST"],
    ["POST", "/relay-status", "GET, HEAD"],
    ["PUT", "/relay-status", "GET, HEAD"],
    ["OPTIONS", "/relay-status/", "GET, HEAD"],
  ] as const) {
    const res = await call(relayPort, path, { method });
    assert.equal(res.status, 405, `${method} ${path}`);
    assert.equal(res.headers.allow, allow, `${method} ${path}`);
    assertRelayHeaders(res, `${method} ${path}`);
    assert.equal(res.body, "", `${method} ${path}`);
  }
});

/** Posts `body` to /relay-secret/<id>. */
const postRelay = (id: string, body: string | Buffer, headers?: Record<string, string>) =>
  call(relayPort, `/relay-secret/${id}`, { method: "POST", body, ...(headers ? { headers } : {}) });
const opens = (sealed: string, key: KeyObject) =>
  privateDecrypt(
    { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    Buffer.from(sealed, "base64"),
  ).toString();

test("a statement signed with the relay's P-256 or P-384 certificate key gets its secret sealed to the posted key", async () => {
  const posted = generateKeyPairSync("rsa", { modulusLength: 3072 });
  for (const [id, cert, headers] of [
    ["new", p256, { "content-type": "text/plain" }],
    ["big", p384, { "content-type": "application/json" }],
    ["loc", p256, undefined],
  ] as const) {
    const res = await postRelay(id, relayBody(cert.keyFile, id, spkiOf(posted.publicKey)), headers);
    assert.equal(res.status, 200, id);
    assert.equal(res.headers["content-type"], "text/plain; charset=utf-8", id);
    assertRelayHeaders(res, id);
    assert.match(res.body, /^[A-Za-z0-9+/]{512}\n$/, id);
    assert.equal(opens(res.body, posted.privateKey), relaySecret(relayMaster, id), id);
  }
  // new's allocation failed, so it is down, and its certificate key is still kept.
  assert.deepEqual(relays.status()[2], { id: "new", up: false });
});

test("a body over 4096 bytes gets 413 and a closed connection, and one of 4096 bytes is read", async () => {
  const body = relayBody(p256.keyFile, "new");
  const full = `${body.slice(0, -1)}${"A".repeat(4096 - body.length)}\n`;
  assert.equal(full.length, 4096);
  assert.equal((await postRelay("new", full)).status, 400);
  const res = await postRelay("new", `${full}x`);
  assert.equal(res.status, 413);
  assert.equal(res.headers.connection, "close");
  assertRelayHeaders(res, "413");
  assert.equal(res.body, "");
});

test("a body that stalls is cut off at the read deadline, with no answer", async (t) => {
  const quick = createServer(serveRelays(relays, serveStatic(root), 150));
  await new Promise<void>((done) => quick.listen(0, done));
  t.after(() => quick.close());
  const socket = connect((quick.address() as AddressInfo).port, "localhost");
  t.after(() => socket.destroy());
  let answer = "";
  socket.on("data", (chunk) => {
    answer += chunk;
  });
  socket.write("POST /relay-secret/new HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc");
  const started = Date.now();
  await once(socket, "close");
  assert.ok(Date.now() - started < 3000);
  assert.equal(answer, "");
});

test("a body that is not one line of padded base64 and an SPKI PEM gets 400", async () => {
  const body = relayBody(p256.keyFile, "new");
  const [signature = ""] = body.split("\n", 1);
  for (const [what, bad] of [
    ["an empty body", ""],
    ["no signature", relayPub],
    ["no PEM", `${signature}\n`],
    ["a signature cut short", body.slice(1)],
    ["a signature with a character outside base64", `-${body.slice(1)}`],
    ["padding inside the signature", `AB=C${body}`],
    ["a carriage return", `${signature}\r${body.slice(signature.length)}`],
    ["two signature lines", `${signature}\n${body}`],
    ["text after the PEM", `${body}x`],
    [
      "a PKCS#1 PEM",
      relayBody(
        p256.keyFile,
        "new",
        relayKey.publicKey.export({ type: "pkcs1", format: "pem" }).toString(),
      ),
    ],
    ["a byte outside ASCII", Buffer.from(body.replace("BEGIN", "BEGÏN"))],
  ] as const) {
    const res = await postRelay("new", bad);
    assert.equal(res.status, 400, what);
    assertRelayHeaders(res, what);
    assert.equal(res.body, "", what);
  }
});

test("a signed statement for a key that is not RSA of 2048 to 4096 bits with exponent 65537 gets 400", async () => {
  for (const [what, pem] of [
    ["an EC key", spkiOf(otherP256.key)],
    ["a 2047-bit key", rsaOf(2047)],
    ["a 4097-bit key", rsaOf(4097)],
    ["exponent 3", rsaOf(2048, "Aw")],
    ["an RSA-PSS key", spkiOf(generateKeyPairSync("rsa-pss", { modulusLength: 2048 }).publicKey)],
  ] as const) {
    const res = await postRelay("new", relayBody(p256.keyFile, "new", pem));
    assert.equal(res.status, 400, what);
    assert.equal(res.body, "", what);
  }
  assert.equal((await postRelay("new", relayBody(p256.keyFile, "new", rsaOf(4096)))).status, 200);
});

test("a statement gets 403 without a kept certificate key, or when it doesn't verify against it", async () => {
  const other = spkiOf(generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey);
  const swapped = `${relayBody(p256.keyFile, "new", other).split("\n", 1)[0]}\n${relayPub}`;
  for (const [what, id, body] of [
    ["a relay whose last read failed", "none", relayBody(p256.keyFile, "none")],
    ["another certificate's key", "new", relayBody(otherP256.keyFile, "new")],
    ["a P-384 key for a P-256 certificate", "new", relayBody(p384.keyFile, "new")],
    ["a statement for another relay", "new", relayBody(p256.keyFile, "loc")],
    ["a statement for another key", "new", swapped],
    ["a signature that is not DER", "new", `AAAA\n${relayPub}`],
  ] as const) {
    const res = await postRelay(id, body);
    assert.equal(res.status, 403, what);
    assertRelayHeaders(res, what);
    assert.equal(res.body, "", what);
  }
});

test("an error while verifying or sealing closes the connection with no answer", async (t) => {
  const failing: Relays = {
    ...relays,
    claim: () => {
      throw new Error("sealing failed");
    },
  };
  const server = createServer(serveRelays(failing, serveStatic(root)));
  await new Promise<void>((done) => server.listen(0, done));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  await assert.rejects(
    call(port, "/relay-secret/new", { method: "POST", body: relayBody(p256.keyFile, "new") }),
    { code: "ECONNRESET" },
  );
});

test("paths that only start like a relay route go to the static files", async () => {
  for (const path of ["/relay-statuses", "/relay-secrets/loc"]) {
    const res = await call(relayPort, path);
    assert.equal(res.status, 404, path);
    assert.equal(res.body, "<!doctype html><title>404</title>", path);
  }
});

test("no relay status, 400, 403, 404 or 405 holds the master or a derived secret", async () => {
  const replies = [
    await call(relayPort, "/relay-status"),
    await call(relayPort, "/relay-secret/sto"),
    await call(relayPort, "/relay-secret/loc", { method: "PUT" }),
    await postRelay("none", relayBody(p256.keyFile, "none")),
    await postRelay("new", `AAAA\n${relayPub}`),
    await call(relayPort, "/relay-secret/loc"),
  ];
  const text = JSON.stringify(replies);
  assert.equal(
    relaySecrets.some((secret) => text.includes(secret)),
    false,
  );
});

test("without a relay list, /relay-status is empty and no secret is handed out", async () => {
  const { server } = await startServer({
    port: 0,
    root,
    certDir: join(dir, "certs"),
    hosts: ["localhost"],
  });
  try {
    const { port } = server.address() as AddressInfo;
    const ca = ensureCert(join(dir, "certs"), []).cert;
    const status = await call(port, "/relay-status", { ca });
    assert.equal(status.status, 200);
    assert.equal(status.headers["content-type"], "application/json");
    assert.equal(status.body, "[]");
    assert.equal((await call(port, "/relay-secret/loc", { ca })).status, 404);
  } finally {
    server.close();
  }
});

test("hands the first relay up's ICE servers, with its own credentials, in joined", async () => {
  const logs: string[] = [];
  const { server } = await startServer({
    port: 0,
    root,
    certDir: join(dir, "certs"),
    hosts: ["localhost"],
    relays,
    stun: ["stun:other.test:3478"],
    log: (event, fields) => logs.push(JSON.stringify({ event, fields })),
  });
  const opened: WsClient[] = [];
  try {
    const { port } = server.address() as AddressInfo;
    const ca = ensureCert(join(dir, "certs"), []).cert;
    const host = await rawSocket(port, ca, opened);
    const guest = await rawSocket(port, ca, opened);
    const link = "AAAAAAAAAAAAAAAAAAAAAA";
    const attempt = "ZZZZZZZZZZZZZZZZZZZZZZ";
    host.socket.send(JSON.stringify({ t: "host", links: [link], turn: true }));
    host.socket.send(JSON.stringify({ t: "relay", link: attempt, data: "x" }));
    await host.next();
    guest.socket.send(JSON.stringify({ t: "join", link, attempt }));
    for (const frame of [await guest.next(), await host.next()]) {
      const message = parseServerMessage(frame);
      assert.ok(message?.t === "joined", frame);
      const [ice, ...rest] = message.iceServers;
      assert.deepEqual(rest, []);
      assert.ok(ice && "username" in ice, frame);
      assert.deepEqual(ice.urls, relayAt("loc").urls);
      const secret = relaySecret(relayMaster, "loc");
      assert.equal(
        ice.credential,
        createHmac("sha1", secret).update(ice.username).digest("base64"),
      );
      const expiry = Number(ice.username) - Date.now() / 1000;
      assert.ok(expiry > 5 * 60 - 60 && expiry <= 5 * 60, String(expiry));
      assert.equal(
        relaySecrets.some((secret) => frame.includes(secret) || logs.join().includes(secret)),
        false,
      );
      assert.ok(
        logs.some((line) => line.includes('"event":"joined"')),
        logs.join(),
      );
      for (const line of logs) {
        assert.ok(!line.includes(ice.username) && !line.includes(ice.credential), line);
      }
    }
  } finally {
    for (const socket of opened) {
      socket.terminate();
    }
    server.close();
  }
});

test("says a relay is up, with no credentials, when the list has one and the sender hasn't allowed it", async () => {
  const { server } = await startServer({
    port: 0,
    root,
    certDir: join(dir, "certs"),
    hosts: ["localhost"],
    relays,
    stun: ["stun:other.test:3478"],
  });
  const opened: WsClient[] = [];
  try {
    const { port } = server.address() as AddressInfo;
    const ca = ensureCert(join(dir, "certs"), []).cert;
    const host = await rawSocket(port, ca, opened);
    const guest = await rawSocket(port, ca, opened);
    const link = "AAAAAAAAAAAAAAAAAAAAAA";
    const attempt = "ZZZZZZZZZZZZZZZZZZZZZZ";
    host.socket.send(JSON.stringify({ t: "host", links: [link], turn: false }));
    host.socket.send(JSON.stringify({ t: "relay", link: attempt, data: "x" }));
    await host.next();
    guest.socket.send(JSON.stringify({ t: "join", link, attempt }));
    const joined = {
      t: "joined",
      link,
      attempt,
      iceServers: [{ urls: ["stun:loc.test:3478"] }],
      turn: false,
    };
    for (const page of [guest, host]) {
      assert.deepEqual(parseServerMessage(await page.next()), joined);
      assert.deepEqual(parseServerMessage(await page.next()), { t: "turn-up", link, attempt });
    }
  } finally {
    for (const socket of opened) {
      socket.terminate();
    }
    server.close();
  }
});

test("without a web root, serves the relay routes and 404 for every other path", async (t) => {
  const { server: bare } = await startServer({
    port: 0,
    root: undefined,
    certDir: join(dir, "bare-certs"),
    hosts: ["localhost"],
  });
  t.after(() => bare.close());
  const { port } = bare.address() as AddressInfo;
  const ca = ensureCert(join(dir, "bare-certs"), []).cert;
  const ask = (method: string, path: string) => call(port, path, { method, ca });
  const status = await ask("GET", "/relay-status");
  assert.equal(status.status, 200);
  assert.equal(status.body, "[]");
  const home = await ask("GET", "/");
  assert.equal(home.status, 404);
  assert.equal(home.body, "");
  assert.ok(home.headers["content-security-policy"]);
  for (const [method, path] of [
    ["GET", "/index.html"],
    ["GET", "/assets/app.js"],
    ["GET", "/r/anything"],
    ["HEAD", "/"],
    ["POST", "/"],
  ] as const) {
    assert.equal((await ask(method, path)).status, 404, `${method} ${path}`);
  }
  assert.equal((await ask("POST", "/relay-status")).status, 405);
  const opened: WsClient[] = [];
  t.after(() => {
    for (const socket of opened) {
      socket.terminate();
    }
  });
  await rawSocket(port, ca, opened);
});

test("startServer keeps Node's idle timeouts unless keepAliveMs is set", async (t) => {
  for (const [keepAliveMs, keepAlive, headers] of [
    [undefined, 5000, 60_000],
    [125_000, 125_000, 126_000],
  ] as const) {
    const { server } = await startServer({
      port: 0,
      root: undefined,
      certDir: join(dir, "certs"),
      hosts: ["localhost"],
      keepAliveMs,
    });
    t.after(() => server.close());
    assert.equal(server.keepAliveTimeout, keepAlive);
    assert.equal(server.headersTimeout, headers);
  }
});

test("startServer hands siteOrigin to signaling", async (t) => {
  const { server: site } = await startServer({
    port: 0,
    root: undefined,
    certDir: join(dir, "origin-certs"),
    hosts: ["localhost"],
    siteOrigin: "https://fidant.se",
  });
  t.after(() => site.close());
  const { port } = site.address() as AddressInfo;
  const ca = ensureCert(join(dir, "origin-certs"), []).cert;
  const opened: WsClient[] = [];
  t.after(() => {
    for (const socket of opened) {
      socket.terminate();
    }
  });
  await rawSocket(port, ca, opened, "https://fidant.se");
  await assert.rejects(
    rawSocket(port, ca, opened, "https://other.example"),
    /Unexpected server response: 403/,
  );
});

/** Starts the whole server and returns a way to write raw requests to it over TLS. */
async function rawServer(t: TestContext, proxies?: BlockList, host = "localhost") {
  const { server } = await startServer({
    port: 0,
    root,
    certDir: join(dir, "certs"),
    hosts: ["localhost"],
    relays,
    proxies,
  });
  const { port } = server.address() as AddressInfo;
  const ca = ensureCert(join(dir, "certs"), []).cert;
  const sockets: TLSSocket[] = [];
  const webSockets: WsClient[] = [];
  t.after(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    for (const socket of webSockets) {
      socket.terminate();
    }
    server.close();
  });
  const send = (text: string) => {
    const socket = tlsConnect({ host, servername: "localhost", port, ca });
    sockets.push(socket);
    const state = { answer: "", closed: false };
    socket.on("data", (chunk) => {
      state.answer += chunk;
    });
    socket.on("error", () => {});
    socket.once("close", () => {
      state.closed = true;
    });
    socket.write(text);
    return { socket, state };
  };
  /** Sends `text` on a new connection and resolves at the first bytes of the answer, or at its close. */
  const ask = async (text: string) => {
    const sent = send(text);
    await new Promise((done) => sent.socket.once("close", done).once("data", done));
    return sent;
  };
  /** Sends a request whose body misses its last byte, and resolves once the server has it. */
  const hold = async (from = "192.0.2.1") => {
    const arrived = once(server, "request");
    const sent = send(
      `POST /relay-secret/new HTTP/1.1\r\nhost: x\r\nx-forwarded-for: ${from}\r\ncontent-length: 4\r\n\r\nabc`,
    );
    await arrived;
    return sent;
  };
  const openWebSocket = () => rawSocket(port, ca, webSockets);
  return { server, ask, hold, openWebSocket };
}

test("a request whose body a route doesn't read is answered and its connection closed", {
  timeout: 10_000,
}, async (t) => {
  const { ask } = await rawServer(t);
  for (const [head, status] of [
    ["POST /nothing HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc", 405],
    ["POST /nothing HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n5\r\nab", 405],
    ["GET /relay-status HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc", 200],
    ["GET / HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\n", 200],
    ["POST / HTTP/1.1\r\nhost: x\r\nexpect: other\r\ncontent-length: 100\r\n\r\nabc", 417],
  ] as const) {
    const { socket, state } = await ask(head);
    if (!state.closed) {
      await once(socket, "close", { signal: AbortSignal.timeout(3000) });
    }
    assert.match(state.answer, new RegExp(`^HTTP/1.1 ${status} `), head);
    assert.match(state.answer, /\r\nconnection: close\r\n/i, head);
    assert.match(state.answer, /\r\nx-content-type-options: nosniff\r\n/i, head);
  }
});

test("a request without a body keeps its connection open for the next one", {
  timeout: 10_000,
}, async (t) => {
  const { ask } = await rawServer(t);
  for (const length of ["", "content-length: 0\r\n"]) {
    const { socket, state } = await ask(`GET /relay-status HTTP/1.1\r\nhost: x\r\n${length}\r\n`);
    socket.write("GET /relay-status HTTP/1.1\r\nhost: x\r\n\r\n");
    await once(socket, "data", { signal: AbortSignal.timeout(3000) });
    assert.equal(state.answer.match(/HTTP\/1.1 200 /g)?.length, 2);
    assert.equal(state.closed, false);
  }
});

test("a body past the limit of bodies gets 503, and room returns when one ends", {
  timeout: 10_000,
}, async (t) => {
  const waiting: ServerResponse[] = [];
  const limited = createServer(
    limitBodies(
      (req, res) => {
        if (req.method === "POST") {
          waiting.push(res);
        } else {
          res.end("ok");
        }
      },
      undefined,
      2,
    ),
  );
  await new Promise<void>((done) => limited.listen(0, done));
  t.after(() => {
    limited.close();
    limited.closeAllConnections();
  });
  const { port } = limited.address() as AddressInfo;
  const post = () => {
    const req = request({ host: "localhost", port, method: "POST" });
    req.on("error", () => {});
    req.write("a");
    return req;
  };
  const answer = async (req: ReturnType<typeof post>) =>
    ((await once(req, "response")) as [IncomingMessage])[0];
  const finishes = post();
  await once(limited, "request");
  const breaksOff = post();
  await once(limited, "request");
  const refused = await answer(post());
  assert.equal(refused.statusCode, 503);
  assert.equal(refused.headers.connection, "close");
  assert.equal(refused.headers["cache-control"], "no-store");
  assert.equal(refused.headers["x-content-type-options"], "nosniff");
  assert.equal(refused.headers["referrer-policy"], "no-referrer");
  assert.match(String(refused.headers["content-security-policy"]), /default-src/);
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);

  const ended = Promise.all(waiting.map((res) => once(res, "close")));
  const first = answer(finishes);
  waiting[0]?.end();
  assert.equal((await first).statusCode, 200);
  breaksOff.destroy();
  await ended;
  const again = [post(), post()].map(answer);
  while (waiting.length < 4) {
    await once(limited, "request");
  }
  waiting[2]?.end();
  waiting[3]?.end();
  for (const res of await Promise.all(again)) {
    assert.equal(res.statusCode, 200);
  }
});

test("startServer lets 200 requests with a body wait and still answers one without", {
  timeout: 10_000,
}, async (t) => {
  const { ask, hold } = await rawServer(t);
  const held = [];
  while (held.length < 200) {
    held.push(await hold(`192.0.2.${held.length % 10}`));
  }
  const post = "POST /relay-secret/new HTTP/1.1\r\nhost: x\r\ncontent-length: 4\r\n\r\nabcd";
  assert.match((await ask(post)).state.answer, /^HTTP\/1.1 503 /);
  const get = "GET /relay-status HTTP/1.1\r\nhost: x\r\n\r\n";
  assert.match((await ask(get)).state.answer, /^HTTP\/1.1 200 /);
  assert.ok(held.every(({ state }) => state.answer === "" && !state.closed));
});

test("an address with its share of waiting bodies gets 503, another is served, and its room returns", {
  timeout: 10_000,
}, async (t) => {
  const waiting: ServerResponse[] = [];
  const limited = createServer(limitBodies((_req, res) => waiting.push(res), undefined, 9, 2));
  await new Promise<void>((done) => limited.listen(0, done));
  t.after(() => {
    limited.close();
    limited.closeAllConnections();
  });
  const { port } = limited.address() as AddressInfo;
  const post = (from: string | string[]) => {
    const req = request({
      host: "localhost",
      port,
      method: "POST",
      headers: { "x-forwarded-for": from },
    });
    req.on("error", () => {});
    req.write("a");
    return req;
  };
  const status = async (req: ReturnType<typeof post>) =>
    ((await once(req, "response")) as [IncomingMessage])[0].statusCode;
  const hold = async (from: string) => {
    const req = post(from);
    await once(limited, "request");
    return req;
  };
  const finishes = await hold("198.51.100.1");
  const breaksOff = await hold("203.0.113.9, 198.51.100.1");
  assert.equal(await status(post("198.51.100.1")), 503);
  assert.equal(await status(post(["203.0.113.9", "198.51.100.2"])), 400);
  await hold("198.51.100.2");
  assert.equal(waiting.length, 3);

  const ended = Promise.all(waiting.slice(0, 2).map((res) => once(res, "close")));
  waiting[0]?.end();
  assert.equal(await status(finishes), 200);
  breaksOff.destroy();
  await ended;
  await hold("198.51.100.1");
  await hold("198.51.100.1");
  assert.equal(waiting.length, 5);
  assert.equal(await status(post("198.51.100.1")), 503);
});

test("startServer lets 32 requests with a body wait for one address and serves the next address", {
  timeout: 10_000,
}, async (t) => {
  const { ask, hold } = await rawServer(t);
  const held = [];
  while (held.length < 32) {
    held.push(await hold());
  }
  const post = (from: string) =>
    ask(
      `POST /nothing HTTP/1.1\r\nhost: x\r\nx-forwarded-for: ${from}\r\ncontent-length: 1\r\n\r\na`,
    );
  assert.match((await post("192.0.2.1")).state.answer, /^HTTP\/1.1 503 /);
  assert.match((await post("192.0.2.2")).state.answer, /^HTTP\/1.1 405 /);
  assert.ok(held.every(({ state }) => state.answer === "" && !state.closed));
});

test("a body's forwarded address counts only from a configured proxy", {
  timeout: 10_000,
}, async (t) => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === "IPv4" && !a.internal)?.address;
  if (!lan) {
    t.skip("no LAN address");
    return;
  }
  const proxies = new BlockList();
  proxies.addAddress(lan, "ipv4");
  const trusting = await rawServer(t, proxies, lan);
  const direct = await rawServer(t, undefined, lan);
  for (let i = 0; i < 32; i++) {
    await trusting.hold();
    await direct.hold();
  }
  const post = (forwarded: string) =>
    `POST /nothing HTTP/1.1\r\nhost: x\r\n${forwarded}content-length: 1\r\n\r\na`;
  const other = post("x-forwarded-for: 192.0.2.2\r\n");
  assert.match((await trusting.ask(other)).state.answer, /^HTTP\/1.1 405 /);
  assert.match((await direct.ask(other)).state.answer, /^HTTP\/1.1 503 /);
  const twoLines = post("x-forwarded-for: 192.0.2.2\r\nx-forwarded-for: 192.0.2.3\r\n");
  assert.match((await trusting.ask(twoLines)).state.answer, /^HTTP\/1.1 400 /);
});

test("at the connection limit a new connection is closed, an idle one makes room, and a WebSocket and an unfinished request stay", {
  timeout: 10_000,
}, async (t) => {
  const { server, ask, hold, openWebSocket } = await rawServer(t);
  assert.equal(server.maxConnections, 1500);
  server.maxConnections = 3;
  const { socket } = await openWebSocket();
  const held = await hold();
  const get = "GET /relay-status HTTP/1.1\r\nhost: x\r\n\r\n";
  const idle = await ask(get);
  assert.match(idle.state.answer, /^HTTP\/1.1 200 /);

  const refused = await ask(get);
  assert.equal(refused.state.answer, "");
  if (!idle.state.closed) {
    await once(idle.socket, "close", { signal: AbortSignal.timeout(3000) });
  }
  assert.match((await ask(get)).state.answer, /^HTTP\/1.1 200 /);
  assert.equal(socket.readyState, WsClient.OPEN);
  held.socket.write("d");
  await once(held.socket, "data", { signal: AbortSignal.timeout(3000) });
  assert.match(held.state.answer, /^HTTP\/1.1 400 /);
});
