import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, type KeyObject, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { request as httpsRequest } from "node:https";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SLACK_REDIRECT_URI } from "@fidant/protocol";
import { ensureCert, serveSlack, startServer } from "./server.ts";
import { loadSlack, postTarget, type Slack, slackAnswer, slackBodyCap } from "./slack.ts";

const dir = mkdtempSync(join(tmpdir(), "fidant-slack-"));
const signingSecret = randomBytes(16).toString("hex");
const { privateKey: targetKey, publicKey } = generateKeyPairSync("ed25519");
const slack: Slack = { signingSecret, targetKey };
const pkcs8 = targetKey.export({ type: "pkcs8", format: "der" }).toString("base64");

const now = () => Math.floor(Date.now() / 1000);
const signed = (body: string, timestamp = now(), secret = signingSecret) => ({
  "x-slack-request-timestamp": String(timestamp),
  "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
});

const command = (name: string, text = "") =>
  new URLSearchParams({
    token: "x",
    team_id: "T0001",
    team_domain: "example",
    channel_id: "C0001",
    channel_name: "general",
    user_id: "U0001",
    user_name: "anna",
    command: name,
    text,
    response_url: "https://hooks.slack.com/commands/T0001/1/abc",
    trigger_id: "1.2.3",
    api_app_id: "A0001",
  }).toString();

async function verifies(target: string, key: KeyObject): Promise<boolean> {
  const [version = "", payload = "", signature = ""] = target.split(".");
  const raw = Buffer.from(key.export({ format: "jwk" }).x ?? "", "base64url");
  const imported = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, [
    "verify",
  ]);
  return crypto.subtle.verify(
    { name: "Ed25519" },
    imported,
    Buffer.from(signature, "base64url"),
    Buffer.from(`${version}.${payload}`),
  );
}

const server = createServer(
  serveSlack(slack, "https://fidant.example", (_req, res) => {
    res.writeHead(418).end();
  }),
);
let base = "";
before(async () => {
  await new Promise<void>((done) => server.listen(0, done));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (
  body: string,
  headers: Record<string, string> = signed(body),
  path = "/slack/command",
) =>
  fetch(`${base}${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
  });

test("loadSlack takes both secrets from their files, and anything less turns the route off", () => {
  const file = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  const env = {
    SLACK_SIGNING_SECRET_FILE: file("signing", `${signingSecret}\n`),
    SLACK_TARGET_KEY_FILE: file("key", `${pkcs8}\n`),
  };
  const loaded = loadSlack(env);
  assert.equal(loaded?.signingSecret, signingSecret);
  assert.equal(loaded?.targetKey.asymmetricKeyType, "ed25519");

  const placeholder = file("placeholder", '{"unset":true,"placeholder":"AbCdEf0123456789"}\n');
  const ecKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  for (const broken of [
    {},
    { SLACK_SIGNING_SECRET_FILE: env.SLACK_SIGNING_SECRET_FILE },
    { SLACK_TARGET_KEY_FILE: env.SLACK_TARGET_KEY_FILE },
    { ...env, SLACK_SIGNING_SECRET_FILE: placeholder },
    { ...env, SLACK_TARGET_KEY_FILE: placeholder },
    { ...env, SLACK_SIGNING_SECRET_FILE: file("empty", "\n") },
    { ...env, SLACK_SIGNING_SECRET_FILE: join(dir, "missing") },
    { ...env, SLACK_TARGET_KEY_FILE: file("garbage", "bm90IGEga2V5") },
    {
      ...env,
      SLACK_TARGET_KEY_FILE: file(
        "ec",
        ecKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
      ),
    },
  ]) {
    assert.equal(loadSlack(broken), undefined, JSON.stringify(broken));
  }
});

test("a post target verifies with WebCrypto's Ed25519 against the public key, and a changed one fails", async () => {
  const at = Date.UTC(2026, 11, 1, 12);
  const fields = ["https://hooks.slack.com/commands/T0001/1/abc", "general", "example"];
  const target = postTarget(targetKey, fields, at + 999);
  assert.match(target, /^1\.[\w-]+\.[\w-]{86}$/);
  assert.ok(await verifies(target, publicKey));
  const [, payload = ""] = target.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url").toString()), [
    ...fields,
    at / 1000,
  ]);

  const other = postTarget(targetKey, [fields[0] ?? "", "random", "example"], at);
  const swapped = `${other.split(".").slice(0, 2).join(".")}.${target.split(".")[2]}`;
  const flipped = target.slice(0, 5) + (target[5] === "A" ? "B" : "A") + target.slice(6);
  for (const tampered of [swapped, flipped, `2${target.slice(1)}`]) {
    assert.equal(await verifies(tampered, publicKey), false, tampered);
  }
  assert.equal(await verifies(target, generateKeyPairSync("ed25519").publicKey), false);
});

test("a signed command gets an ephemeral, unpreviewed reply with the page and its signed target", async () => {
  for (const [name, lead, item] of [
    ["/fidant", "Share a secret with Fidant:", "secret"],
    ["/fidant-secret", "Share a secret with Fidant:", "secret"],
    ["/fidant-file", "Send a file with Fidant:", "file"],
  ] as const) {
    const res = await post(command(name, "hunter2 report.pdf https://fidant.se/r/abc#key"));
    assert.equal(res.status, 200, name);
    assert.equal(res.headers.get("content-type"), "application/json", name);
    assert.equal(res.headers.get("cache-control"), "no-store", name);
    assert.equal(res.headers.get("referrer-policy"), "no-referrer", name);
    const body = await res.text();
    for (const typed of ["hunter2", "report.pdf", "#key", "anna", "T0001", "C0001"]) {
      assert.ok(!body.includes(typed), `${name} echoes ${typed}`);
    }
    const reply = JSON.parse(body);
    assert.deepEqual(Object.keys(reply), ["response_type", "text", "unfurl_links", "unfurl_media"]);
    assert.equal(reply.response_type, "ephemeral");
    assert.equal(reply.unfurl_links, false);
    assert.equal(reply.unfurl_media, false);
    const address = "https://fidant.example/send";
    const match = /^<([^|>]+)\|([^>]+)>$/.exec(reply.text.split("\n")[1]);
    assert.equal(match?.[2], address, name);
    const [link = "", target = ""] = (match?.[1] ?? "").split(`#${item}&chat.`);
    assert.equal(link, address, name);
    assert.ok(target.startsWith("2."), name);
    assert.ok(await verifies(target, publicKey), name);
    const decoded = JSON.parse(Buffer.from(target.split(".")[1] ?? "", "base64url").toString());
    assert.deepEqual(decoded, [
      "https://hooks.slack.com/commands/T0001/1/abc",
      "general",
      "example",
      decoded[3],
      "U0001",
    ]);
    assert.ok(Math.abs(decoded[3] - now()) <= 5, name);
    assert.equal(
      reply.text,
      `${lead}\n<${address}#${item}&chat.${target}|${address}>\n\nNever type a secret, a file name or a link after the command: Slack sends it to us.`,
    );
  }
});

test("a post target with a user is version 2, verifies like version 1, and appends the user after the time", async () => {
  const at = Date.UTC(2026, 11, 1, 12);
  const fields = ["https://hooks.slack.com/commands/T0001/1/abc", "general", "example"];
  for (const [user, version, tail] of [
    [undefined, "1", []],
    ["U0001", "2", ["U0001"]],
  ] as const) {
    const target = postTarget(targetKey, fields, at, user);
    assert.equal(target.split(".")[0], version);
    assert.ok(await verifies(target, publicKey), version);
    const [, payload = ""] = target.split(".");
    assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url").toString()), [
      ...fields,
      at / 1000,
      ...tail,
    ]);
  }
});

test("a command's user_id goes into a version 2 target only when it looks like Slack's, and else the reply is version 1", async () => {
  for (const [user, kept] of [
    ["U0001", true],
    ["W0ABCDEF12", true],
    ["U12", true],
    [`U${"A".repeat(31)}`, true],
    [`U${"A".repeat(32)}`, false],
    ["U1", false],
    ["u0001", false],
    ["B0001", false],
    ["U00-1", false],
    ["U0001 ", false],
    ["<@U0001>", false],
    ["", false],
  ] as const) {
    const form = new URLSearchParams(command("/fidant"));
    form.set("user_id", user);
    const res = await post(form.toString());
    assert.equal(res.status, 200, user);
    const target = /#secret&chat\.([\w.-]+)\|/.exec(JSON.parse(await res.text()).text)?.[1] ?? "";
    assert.ok(await verifies(target, publicKey), user);
    const decoded = JSON.parse(Buffer.from(target.split(".")[1] ?? "", "base64url").toString());
    assert.equal(target.split(".")[0], kept ? "2" : "1", user);
    assert.equal(decoded.length, kept ? 5 : 4, user);
    assert.equal(decoded[4], kept ? user : undefined, user);
  }
  const form = new URLSearchParams(command("/fidant"));
  form.delete("user_id");
  const res = await post(form.toString());
  assert.match(JSON.parse(await res.text()).text, /#secret&chat\.1\./);
});

test("a command's answer reads only command, response_url, channel_name, team_domain and user_id, after ssl_check", (t) => {
  const read: string[] = [];
  const get = URLSearchParams.prototype.get;
  t.mock.method(URLSearchParams.prototype, "get", function (this: URLSearchParams, name: string) {
    read.push(name);
    return get.call(this, name);
  });
  const body = command("/fidant", "hunter2");
  const answer = slackAnswer(
    slack,
    signed(body),
    Buffer.from(body),
    "https://fidant.example",
    Date.now(),
  );
  assert.equal(answer.status, 200);
  assert.deepEqual(read.sort(), [
    "channel_name",
    "command",
    "response_url",
    "ssl_check",
    "team_domain",
    "user_id",
  ]);
});

test("an unsigned, wrongly signed or stale request gets 401 and nothing else", async () => {
  const body = command("/fidant");
  const headers = signed(body);
  for (const [label, sent] of [
    ["unsigned", {}],
    ["no timestamp", { "x-slack-signature": headers["x-slack-signature"] }],
    ["another secret", signed(body, now(), randomBytes(16).toString("hex"))],
    ["six minutes old", signed(body, now() - 360)],
    ["six minutes ahead", signed(body, now() + 360)],
    ["not a number", { ...headers, "x-slack-request-timestamp": "1e9" }],
    ["short", { ...headers, "x-slack-signature": headers["x-slack-signature"].slice(0, -1) }],
    ["v1", { ...headers, "x-slack-signature": headers["x-slack-signature"].replace("v0=", "v1=") }],
  ] as const) {
    const res = await post(body, sent);
    assert.equal(res.status, 401, label);
    assert.equal(res.headers.get("content-type"), null, label);
    assert.equal(await res.text(), "", label);
  }
  const res = await post(`${body}&x=1`, headers);
  assert.equal(res.status, 401, "a body that isn't the one signed");
});

test("a signed command missing or with an empty response_url, channel_name or team_domain gets 400", async () => {
  for (const field of ["response_url", "channel_name", "team_domain"]) {
    for (const drop of [true, false]) {
      const form = new URLSearchParams(command("/fidant"));
      if (drop) {
        form.delete(field);
      } else {
        form.set(field, "");
      }
      const res = await post(form.toString());
      assert.equal(res.status, 400, `${field} ${drop ? "missing" : "empty"}`);
      assert.equal(await res.text(), "");
    }
  }
});

test("a body that stalls is cut off at the read deadline", async (t) => {
  const quick = createServer(serveSlack(slack, "https://fidant.example", () => {}, 150));
  await new Promise<void>((done) => quick.listen(0, done));
  t.after(() => quick.close());
  const socket = connect((quick.address() as AddressInfo).port, "localhost");
  t.after(() => socket.destroy());
  socket.write("POST /slack/command HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nabc");
  const started = Date.now();
  await new Promise((done) => socket.once("close", done));
  assert.ok(Date.now() - started < 3000);
});

test("a signed request with another command gets 400, and a signed ssl_check an empty 200", async () => {
  for (const body of [
    command("/secret"),
    command("/send-secret"),
    command("/send-file"),
    command(""),
    "text=hello",
  ]) {
    const res = await post(body);
    assert.equal(res.status, 400, body);
    assert.equal(await res.text(), "", body);
  }
  const check = await post("ssl_check=1&token=x");
  assert.equal(check.status, 200);
  assert.equal(check.headers.get("content-type"), null);
  assert.equal(await check.text(), "");
  assert.equal((await post("ssl_check=1&token=x", {})).status, 401);
});

test("a body over 16 KB gets 413 before its signature is checked, and one at the cap is read", async () => {
  const at = command("/fidant");
  const full = `${at}&pad=${"x".repeat(slackBodyCap - at.length - 5)}`;
  assert.equal(full.length, slackBodyCap);
  assert.equal((await post(full)).status, 200);
  const over = `${full}x`;
  for (const headers of [signed(over), {}]) {
    const res = await post(over, headers);
    assert.equal(res.status, 413);
    assert.equal(res.headers.get("connection"), "close");
    assert.equal(await res.text(), "");
  }
});

test("the route takes only POST, on its own path, and passes every other path on", async () => {
  for (const method of ["GET", "HEAD", "PUT", "OPTIONS"]) {
    const res = await fetch(`${base}/slack/command`, { method });
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("allow"), "POST", method);
  }
  const body = command("/fidant");
  assert.equal((await post(body, signed(body), "/slack/command?x=1")).status, 200);
  for (const path of ["/slack/command/", "/slack/commands", "/slack", "/"]) {
    assert.equal((await post(body, signed(body), path)).status, 418, path);
  }
});

test("without both secrets and PUBLIC_ORIGIN, /slack/command is a path like any other, and SIGNALING_ONLY answers it", async (t) => {
  const next = () => {};
  assert.equal(serveSlack(undefined, undefined, next), next);
  const certDir = join(dir, "certs");
  const ca = ensureCert(certDir, ["localhost"]).cert;
  for (const options of [{}, { slack }, { slack, siteOrigin: "https://fidant.example" }]) {
    const { server: bare } = await startServer({
      port: 0,
      root: undefined,
      certDir,
      hosts: ["localhost"],
      ...options,
    });
    t.after(() => bare.close());
    const { port } = bare.address() as AddressInfo;
    const body = command("/fidant-file");
    const res = await new Promise<{ status: number; body: string }>((done, fail) => {
      const req = httpsRequest(
        {
          host: "localhost",
          port,
          path: "/slack/command",
          method: "POST",
          ca,
          headers: { "content-type": "application/x-www-form-urlencoded", ...signed(body) },
        },
        (reply) => {
          let text = "";
          reply.on("data", (chunk) => {
            text += chunk;
          });
          reply.on("end", () => done({ status: reply.statusCode ?? 0, body: text }));
        },
      );
      req.on("error", fail).end(body);
    });
    if ("siteOrigin" in options) {
      assert.equal(res.status, 200);
      assert.ok(res.body.includes("<https://fidant.example/send#file&chat.2."));
    } else {
      assert.equal(res.status, 404);
      assert.equal(res.body, "");
    }
  }
});

test("the Slack app asks for the commands scope only, sends installs back to the server and has nothing on 0032's never list", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../slack-manifest.json", import.meta.url), "utf8"),
  );
  const never = [
    manifest.features?.unfurl_domains,
    manifest.features?.shortcuts,
    manifest.settings?.event_subscriptions,
    manifest.settings?.interactivity,
    manifest.oauth_config?.scopes?.user,
    ...(manifest.features?.slash_commands ?? []).map(
      (slash: { usage_hint?: string }) => slash.usage_hint,
    ),
  ];
  assert.ok(never.every((value) => value === undefined));
  const slash = (name: string, description: string) => ({
    command: name,
    url: "https://sto.signal.fidant.se/slack/command",
    description,
    should_escape: false,
  });
  assert.deepEqual(manifest, {
    display_information: {
      name: "Fidant",
      description: "Share a secret or send a file through Fidant instead of pasting it into Slack.",
    },
    features: {
      app_home: {
        home_tab_enabled: false,
        messages_tab_enabled: false,
        messages_tab_read_only_enabled: true,
      },
      bot_user: { display_name: "Fidant", always_online: false },
      slash_commands: [
        slash("/fidant", "Share a secret through Fidant"),
        slash("/fidant-secret", "Share a secret through Fidant"),
        slash("/fidant-file", "Send a file through Fidant"),
      ],
    },
    oauth_config: { redirect_urls: [SLACK_REDIRECT_URI], scopes: { bot: ["commands"] } },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  });
});
