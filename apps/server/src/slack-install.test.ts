import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { get as httpsGet } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { SLACK_CLIENT_ID, SLACK_REDIRECT_URI } from "@fidant/protocol";
import { ensureCert, serveSlackInstall, startServer } from "./server.ts";
import { finishInstall, loadSlackClient } from "./slack.ts";

const dir = mkdtempSync(join(tmpdir(), "fidant-slack-install-"));
const clientSecret = randomBytes(16).toString("hex");
const code = `${Date.now()}.${randomBytes(8).toString("hex")}`;
const token = `test-token-${randomBytes(12).toString("hex")}`;
const origin = "https://fidant.example";

type Answer = (body: URLSearchParams, res: Parameters<RequestListener>[1]) => void;
const okAnswer: Answer = (_body, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, access_token: token, team: { id: "T0001" } }));
};
let answer = okAnswer;
const calls: { path: string | undefined; auth: string | undefined; body: URLSearchParams }[] = [];
const logged: unknown[][] = [];

const listen = (server: Server) =>
  new Promise<string>((done) =>
    server.listen(0, "127.0.0.1", () =>
      done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

const slack = createServer((req, res) => {
  let text = "";
  req.on("data", (chunk) => {
    text += chunk;
  });
  req.on("end", () => {
    const body = new URLSearchParams(text);
    calls.push({ path: req.url, auth: req.headers.authorization, body });
    answer(body, res);
  });
});
const site = createServer();
let api = "";
let base = "";
before(async () => {
  api = await listen(slack);
  site.on(
    "request",
    serveSlackInstall(
      clientSecret,
      origin,
      api,
      (...line) => logged.push(line),
      (_req, res) => {
        res.writeHead(418).end();
      },
    ),
  );
  base = await listen(site);
});
after(() => {
  slack.closeAllConnections();
  slack.close();
  site.close();
});
beforeEach(() => {
  answer = okAnswer;
  calls.length = 0;
  logged.length = 0;
});

const visit = (query: string, method = "GET") =>
  fetch(`${base}/slack/oauth${query}`, { method, redirect: "manual" });

async function landsOn(query: string, page: string) {
  const res = await visit(query);
  assert.equal(res.status, 302, query);
  assert.equal(res.headers.get("location"), `${origin}${page}`, query);
  assert.equal(res.headers.get("cache-control"), "no-store", query);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer", query);
  assert.equal(await res.text(), "", query);
}

test("loadSlackClient takes the client secret from its file, and anything less turns the route off", () => {
  const file = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  assert.equal(
    loadSlackClient({ SLACK_CLIENT_SECRET_FILE: file("client", `${clientSecret}\n`) }),
    clientSecret,
  );
  for (const broken of [
    {},
    { SLACK_CLIENT_SECRET_FILE: file("placeholder", '{"unset":true,"placeholder":"AbCd0123"}\n') },
    { SLACK_CLIENT_SECRET_FILE: file("empty", "\n") },
    { SLACK_CLIENT_SECRET_FILE: join(dir, "missing") },
  ]) {
    assert.equal(loadSlackClient(broken), undefined, JSON.stringify(broken));
  }
});

test("without the client secret or PUBLIC_ORIGIN, /slack/oauth is a path like any other", () => {
  const next: RequestListener = () => {};
  assert.equal(
    serveSlackInstall(undefined, origin, api, () => {}, next),
    next,
  );
  assert.equal(
    serveSlackInstall(clientSecret, undefined, api, () => {}, next),
    next,
  );
});

test("a code Slack takes lands on /apps/slack/installed, after one call with Basic auth, the code and the redirect", async () => {
  await landsOn(`?code=${code}&state=anything`, "/apps/slack/installed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.path, "/api/oauth.v2.access");
  assert.equal(
    calls[0]?.auth,
    `Basic ${Buffer.from(`${SLACK_CLIENT_ID}:${clientSecret}`).toString("base64")}`,
  );
  assert.deepEqual(Object.fromEntries(calls[0]?.body ?? []), {
    code,
    redirect_uri: SLACK_REDIRECT_URI,
  });
  assert.deepEqual(logged, [["slack-installed"]]);
});

test("an error, or a code that is missing, doubled or not a short token, lands on /apps/slack/not-installed without calling Slack", async () => {
  for (const query of [
    "",
    "?state=x",
    "?error=access_denied",
    `?error=access_denied&code=${code}`,
    "?code=",
    `?code=${code}&code=${code}`,
    `?code=${"a".repeat(256)}`,
    "?code=a%20b",
    "?code=a%2Fb",
    "?code=%3Cscript%3E",
  ]) {
    await landsOn(query, "/apps/slack/not-installed");
  }
  assert.equal(calls.length, 0);
  assert.ok(logged.every((line) => line.length === 1 && line[0] === "slack-not-installed"));
});

test("every way the exchange can fail lands on /apps/slack/not-installed", async () => {
  const failures: [string, Answer][] = [
    ["ok false", (_b, res) => res.writeHead(200).end('{"ok":false,"error":"invalid_code"}')],
    ["ok not true", (_b, res) => res.writeHead(200).end('{"ok":"true"}')],
    ["500", (_b, res) => res.writeHead(500).end('{"ok":true}')],
    ["not JSON", (_b, res) => res.writeHead(200).end("<html>")],
    ["null", (_b, res) => res.writeHead(200).end("null")],
    ["redirect", (_b, res) => res.writeHead(302, { location: `${api}/elsewhere` }).end()],
    ["cut off", (_b, res) => res.socket?.destroy()],
  ];
  for (const [label, failing] of failures) {
    answer = failing;
    await landsOn(`?code=${code}`, "/apps/slack/not-installed");
    assert.ok(calls.length > 0, label);
  }
  const closed = createServer();
  const gone = await listen(closed);
  await new Promise((done) => closed.close(done));
  assert.equal(await finishInstall(new URLSearchParams({ code }), clientSecret, gone), false);
  // Not the shared stub: a timed-out request can still reach it once the next test runs.
  const silent = createServer();
  const hung = await listen(silent);
  assert.equal(await finishInstall(new URLSearchParams({ code }), clientSecret, hung, 100), false);
  silent.closeAllConnections();
  silent.close();
});

test("at most 4 exchanges run at once; the rest land on /apps/slack/not-installed without calling Slack", async () => {
  const held: Parameters<RequestListener>[1][] = [];
  answer = (_b, res) => {
    held.push(res);
  };
  const pending = [1, 2, 3, 4].map(() => visit(`?code=${code}`));
  while (held.length < 4) {
    await new Promise((done) => setTimeout(done, 5));
  }
  await landsOn(`?code=${code}`, "/apps/slack/not-installed");
  assert.equal(calls.length, 4);
  assert.deepEqual(logged, [["slack-not-installed"]]);
  for (const res of held) {
    okAnswer(new URLSearchParams(), res);
  }
  for (const res of await Promise.all(pending)) {
    assert.equal(res.headers.get("location"), `${origin}/apps/slack/installed`);
  }
  answer = okAnswer;
  await landsOn(`?code=${code}`, "/apps/slack/installed");
  assert.equal(calls.length, 5);
});

test("only GET on the exact path, and every other path is passed on", async () => {
  for (const method of ["POST", "HEAD", "PUT"]) {
    const res = await visit(`?code=${code}`, method);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("allow"), "GET", method);
  }
  for (const path of ["/slack/oauth/", "/slack/oauthx", "/slack", "/"]) {
    assert.equal((await fetch(`${base}${path}?code=${code}`)).status, 418, path);
  }
  assert.equal(calls.length, 0);
});

test("the code, the token and the client secret never reach a log line or the answer", async () => {
  await landsOn(`?code=${code}`, "/apps/slack/installed");
  answer = (_b, res) => res.writeHead(200).end(`{"ok":false,"error":"${token}"}`);
  await landsOn(`?code=${code}`, "/apps/slack/not-installed");
  const lines = JSON.stringify(logged);
  for (const secret of [code, token, clientSecret]) {
    assert.ok(!lines.includes(secret));
  }
  assert.deepEqual(logged, [["slack-installed"], ["slack-not-installed"]]);
});

test("SIGNALING_ONLY's server answers /slack/oauth only with the client secret and PUBLIC_ORIGIN", async (t) => {
  const certDir = join(dir, "certs");
  const ca = ensureCert(certDir, ["localhost"]).cert;
  for (const options of [
    {},
    { slackClientSecret: clientSecret },
    { slackClientSecret: clientSecret, siteOrigin: origin },
  ]) {
    const { server, signaling } = await startServer({
      port: 0,
      root: undefined,
      certDir,
      hosts: ["localhost"],
      slackApi: api,
      ...options,
    });
    t.after(() => {
      server.close();
      signaling.close();
    });
    const { port } = server.address() as AddressInfo;
    const res = await new Promise<{ status: number; location: string | undefined }>(
      (done, fail) => {
        httpsGet({ host: "localhost", port, path: `/slack/oauth?code=${code}`, ca }, (reply) => {
          reply.resume();
          done({ status: reply.statusCode ?? 0, location: reply.headers.location });
        }).on("error", fail);
      },
    );
    if ("siteOrigin" in options) {
      assert.deepEqual(res, { status: 302, location: `${origin}/apps/slack/installed` });
    } else {
      assert.deepEqual(res, { status: 404, location: undefined });
    }
  }
});
