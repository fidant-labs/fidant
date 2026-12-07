import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { HANDOFF_PAGES } from "@fidant/protocol";
// ponytail: relative import, not a workspace dependency on the server, for two functions and its redirects.
import { moved, serveRelays, serveStatic } from "../../server/src/server.ts";
import {
  type EdgeAnswer,
  edgeAnswer,
  edgeMoved,
  edgePages,
  edgeSendPages,
  viewerRequest,
} from "./edge.ts";

const root = mkdtempSync(join(tmpdir(), "fidant-edge-"));
const files: Record<string, string> = {
  "index.html": "shell",
  "index.receive.en.html": "receive en",
  "index.receive.sv.html": "receive sv",
  "index.submit.en.html": "submit en",
  "index.submit.sv.html": "submit sv",
  "pages/404.html": "404 en",
  "pages/sv/404.html": "404 sv",
  "assets/app.js": "console.log(1)",
  "favicon.svg": "<svg></svg>",
  "robots.txt": "User-agent: *",
  "assets/app.css": "a{}",
  "data.json": "{}",
  "cli.json": '{"minimum":"0.1.0","current":"0.1.0"}\n',
  "preview.png": "png",
  "og/apps-slack-en.png": "png",
  "favicon.ico": "ico",
  "assets/font.woff2": "woff2",
  "sitemap.xml": "<urlset/>",
  ...Object.fromEntries(
    edgePages.map((page) => [page === "/" ? "pages/index.html" : `pages${page}/index.html`, page]),
  ),
};
for (const [path, content] of Object.entries(files)) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

const server = createServer(serveStatic(root));
before(() => new Promise<void>((done) => server.listen(0, done)));
after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

function fromServer(target: string, headers: Record<string, string>): Promise<EdgeAnswer> {
  const port = (server.address() as AddressInfo).port;
  return new Promise((done, fail) => {
    get({ host: "localhost", port, path: target, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const kept = Object.entries(res.headers).filter(([name]) => !transport.has(name));
        done({
          status: res.statusCode ?? 0,
          headers: Object.fromEntries(kept.map(([name, value]) => [name, String(value)])),
          body: Buffer.concat(chunks),
        });
      });
    }).on("error", fail);
  });
}

const transport = new Set([
  "date",
  "connection",
  "keep-alive",
  "content-length",
  "transfer-encoding",
]);
const signals = JSON.parse(
  readFileSync(new URL("../../web/signals.json", import.meta.url), "utf8"),
) as { url: string }[];
const signalOrigin = new URL(signals[0]?.url ?? "").origin;

const cases: [string, Record<string, string>?][] = [
  ["/"],
  ["/send"],
  ["/send/"],
  ["/Send"],
  ["/send.html"],
  ["/SEND.HTML"],
  ["/index.html"],
  ["/index.HTML"],
  ["/index.receive.en.html"],
  ["/index.submit.en.html"],
  ["/pages/about/index.html"],
  ["/pages/404.HTML"],
  ["/technical"],
  ["/technical/?a=1&b=x%2Fy"],
  ["/secret"],
  ["/secret/?a=1"],
  ["/sv/hemlighet"],
  ["/send/file"],
  ["/send/fil%65"],
  ["/se%6Ed/file"],
  ["/send/./file"],
  ["/send/file/"],
  ["/send/file/x"],
  ["/send/file.html"],
  ["/send/file?x=1"],
  ["/send/secret"],
  ["/send/secret/"],
  ["/send?mode=secret"],
  ["/sv/skicka/fil"],
  ["/sv/skicka/hemlighet"],
  ["/send?"],
  ["/sv"],
  ["/sv/"],
  ["/sv/skicka"],
  ["/sv/nope"],
  ["/sv//om/"],
  ["/nope"],
  ["/relay-status"],
  ["/signal"],
  ["/r/abc", { "accept-language": "en-US" }],
  ["/r/abc", { "accept-language": "sv-SE,sv;q=0.9" }],
  ["/r/abc"],
  ["/r/"],
  ["/r/a.b"],
  ["/s/abc", { "accept-language": "en-US" }],
  ["/s/abc", { "accept-language": "sv-SE,sv;q=0.9" }],
  ["/s/abc"],
  ["/s/"],
  ["/s/a.b"],
  ["/assets/app.js"],
  ["/assets//app.js"],
  ["/assets/missing.js"],
  ["/assets/nope"],
  ["/assets/"],
  ["/assets/..%2findex.html"],
  ["/favicon.svg"],
  ["/favicon.svg/"],
  ["/FAVICON.SVG"],
  ["/a/..%2ffavicon.svg"],
  ["/robots.txt"],
  ["/assets/app.css"],
  ["/data.json"],
  ["/cli.json"],
  ["/cli.json?x=1"],
  ["/preview.png"],
  ["/og/apps-slack-en.png"],
  ["/favicon.ico"],
  ["/assets/font.woff2"],
  ["/sitemap.xml"],
  ["/%E0"],
  ["/%E0%A4%A"],
  ["/a%20b"],
  ["/se%6Ed"],
  ["/send/."],
  ["/a/../about"],
  ["/x/..%2fabout"],
  ["//about/"],
  ["//"],
  ["///"],
  ["/send//"],
  ["/technical//"],
  ["/sv-x"],
  ["/svx"],
  ["/r/abc", { "accept-language": "SV" }],
  ["/r/abc", { "accept-language": "sv_SE" }],
  ["/r/abc", { "accept-language": "sv1" }],
  ["/r/abc", { "accept-language": "svenska" }],
  ["/r/abc", { "accept-language": "sv-" }],
  ["//evil.example/"],
  ["/%2f%2fevil.example/"],
  ["//x/about"],
  ["/..%2fsecret.txt"],
  ["/%2e%2e/secret.txt"],
  ["/%2e%2e/favicon.svg"],
  ["/a/%2E%2e/favicon.svg"],
  ["/..%2ffavicon.svg"],
  ["/a\\..\\favicon.svg"],
  ["/.env"],
  ["/a"],
  ["/a/"],
  ["/a/?x=1"],
  ["/A"],
  ["/a/abc"],
  ["/sv/a"],
  ["/sv/a/"],
  ["/sv/a/abc"],
  ["/request/"],
  ["/sv/be-om/"],
  ...edgePages.map((page): [string] => [page]),
  ...Object.keys(edgeMoved).flatMap((path): [string][] => [[path], [`${path}/?a=1`]]),
];

// The send-a-file page, in both languages, alone may reach the CLI on 127.0.0.1 (decision 0040).
const loopback = " http://127.0.0.1:*";
const sendPage = new Set([
  "/send/file",
  "/send/fil%65",
  "/se%6Ed/file",
  "/send/./file",
  "/send/file?x=1",
  "/sv/skicka/fil",
]);

test("the function's send pages are the pages the CLI's address can reach", () => {
  assert.deepEqual(edgeSendPages, HANDOFF_PAGES);
});

test("the edge function answers every case as serveStatic does, but for its one CSP source", async () => {
  for (const [target, headers = {}] of cases) {
    const expected = await fromServer(target, headers);
    assert.equal(
      expected.headers["content-security-policy"]?.endsWith(loopback),
      sendPage.has(target),
      `${target} serveStatic`,
    );
    for (const sees of ["rewritten", "viewer"] as const) {
      const what = `${target} ${JSON.stringify(headers)} (${sees})`;
      const got = await edgeAnswer(
        root,
        { method: "GET", host: "fidant.se", target, headers },
        sees,
      );
      if (Object.keys(got.headers).length === 0) {
        // A missing file is S3's own 404, without the headers (decision 0023).
        assert.equal(got.status, 404, what);
        assert.equal(expected.status, 404, what);
        assert.equal(expected.body.length, 0, what);
        continue;
      }
      const { "strict-transport-security": hsts, ...shared } = got.headers;
      assert.ok(hsts, what);
      assert.deepEqual(
        { ...shared, "content-security-policy": undefined },
        { ...expected.headers, "content-security-policy": undefined },
        what,
      );
      assert.equal(
        shared["content-security-policy"],
        expected.headers["content-security-policy"]?.replace(
          "connect-src 'self'",
          `connect-src 'self' ${signalOrigin}`,
        ),
        what,
      );
      assert.equal(got.status, expected.status, what);
      assert.equal(got.body.toString(), expected.body.toString(), what);
      assert.equal(
        shared["content-security-policy"]?.endsWith(loopback),
        sendPage.has(target),
        what,
      );
    }
  }
});

test("other methods get CloudFront's 403, where the server answers 405", async () => {
  const got = await edgeAnswer(root, { method: "POST", host: "fidant.se", target: "/" });
  assert.equal(got.status, 403);
});

test("the function passes /relay-secret/ exactly when the server hands out a secret", async () => {
  const relays = { handOut: (id: string) => `sealed-${id}`, status: () => [] };
  const listener = serveRelays(relays as never, (_req, res) => res.writeHead(418).end());
  const server = createServer(listener);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const status = (path: string) =>
    new Promise<string>((done, fail) =>
      get({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => done(`${res.statusCode} ${body}`));
      }).on("error", fail),
    );
  const normalised = [
    "//relay-secret/sto",
    "/./relay-secret/sto",
    "/a/../relay-secret/sto",
    "/%72elay-secret/sto",
  ];
  try {
    for (const target of [
      "/relay-secret/sto",
      `/relay-secret/${"a".repeat(16)}`,
      "/relay-secret/a",
      `/relay-secret/${"a".repeat(17)}`,
      "/relay-secret/STO",
      "/relay-secret/1sto",
      "/relay-secret/-sto",
      "/relay-secret/sTo",
      "/relay-secret/s-o",
      "/relay-secret%5csto",
      "/relay-secret/sto/x",
      "/relay-secret/%2e%2e/relay-status",
      "/relay-secret/",
      "//relay-secret/sto",
      "/./relay-secret/sto",
      "/a/../relay-secret/sto",
      "/a/../relay-secret/x.js",
      "/%72elay-secret/sto",
    ]) {
      const got = viewerRequest({ method: "GET", host: "fidant.se", target });
      const passed = !("statusCode" in got);
      if (!passed) {
        assert.equal(got.statusCode, 404, target);
        assert.equal(Object.keys(got.headers).length, 4, target);
        for (const name of [
          "content-security-policy",
          "referrer-policy",
          "x-content-type-options",
        ]) {
          assert.ok(got.headers[name], `${target} ${name}`);
        }
      }
      const served = (await status(target)).startsWith("200 sealed-");
      assert.equal(passed, served && !normalised.includes(target), target);
    }
  } finally {
    server.close();
  }
});

// The cases above compare each moved path's answer on both sides; this keeps the two lists equal,
// and every target a page, which both sides need before they redirect.
test("the function and the server redirect the same paths, each to a page", () => {
  assert.ok(Object.keys(edgeMoved).length > 0);
  assert.deepEqual(moved, edgeMoved);
  for (const target of Object.values(edgeMoved)) {
    assert.ok(edgePages.includes(target), target);
  }
});
