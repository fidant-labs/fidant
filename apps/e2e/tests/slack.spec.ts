import { createHmac, createPrivateKey, createPublicKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "../src/fixtures.ts";
import { base32Token, canaryKey } from "../src/leaks/canary.ts";

const signingFile = process.env.FIDANT_E2E_SLACK_SIGNING_SECRET_FILE ?? "";
const keyFile = process.env.FIDANT_E2E_SLACK_TARGET_KEY_FILE ?? "";

const signed = (secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)) => ({
  "content-type": "application/x-www-form-urlencoded",
  "x-slack-request-timestamp": String(timestamp),
  "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
});

async function verifies(target: string): Promise<boolean> {
  const [version = "", payload = "", signature = ""] = target.split(".");
  const der = Buffer.from((await readFile(keyFile, "utf8")).trim(), "base64");
  const jwk = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({
    format: "jwk",
  });
  const key = await crypto.subtle.importKey(
    "raw",
    Buffer.from(jwk.x ?? "", "base64url"),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    { name: "Ed25519" },
    key,
    Buffer.from(signature, "base64url"),
    Buffer.from(`${version}.${payload}`),
  );
}

// Sent from the test runner, as Slack's servers send it: no browser, so nothing records it.
test("a signed Slack command gets its reply, and what was typed after it reaches no log or response", async ({
  request,
  leaks,
  canary,
  baseURL,
}) => {
  test.skip(!signingFile || !keyFile, "needs the stack's Slack secrets");
  const secret = (await readFile(signingFile, "utf8")).trim();
  const typed = base32Token(canary.fork("typed"), 40);
  leaks.watchContent("secret typed after the command", typed);
  const fileName = `payroll-${base32Token(canary.fork("file name"), 16)}.xlsx`;
  leaks.watchText("file name typed after the command", fileName);
  const key = canaryKey(canary.fork("key"));
  leaks.watchKey("key of a link pasted after the command", key);

  const body = new URLSearchParams({
    token: "x",
    team_id: "T0001",
    team_domain: "example",
    enterprise_id: "E0001",
    enterprise_name: "Example",
    channel_id: "C0001",
    channel_name: "general",
    user_id: "U0001",
    user_name: "anna",
    command: "/fidant",
    text: `${typed} ${fileName} ${baseURL}/r/abcdefgh#${key.text}`,
    response_url: "https://hooks.slack.com/commands/T0001/1/x",
    trigger_id: "1.2.3",
    api_app_id: "A0001",
  }).toString();

  const res = await request.post("/slack/command", { data: body, headers: signed(secret, body) });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/json");
  const text = await res.text();
  for (const canaryText of [typed, fileName, key.text]) {
    expect(text).not.toContain(canaryText);
  }
  const reply = JSON.parse(text);
  const address = `${baseURL}/send/secret`;
  const target = /#chat\.([\w.-]+)\|/.exec(reply.text)?.[1] ?? "";
  expect(reply).toEqual({
    response_type: "ephemeral",
    text: `Share a secret with Fidant:\n<${address}#chat.${target}|${address}>\n\nNever type a secret, a file name or a link after the command: Slack sends it to us.`,
    unfurl_links: false,
    unfurl_media: false,
  });
  expect(await verifies(target)).toBe(true);
  const [, payload = ""] = target.split(".");
  const [responseUrl, channel, team] = JSON.parse(Buffer.from(payload, "base64url").toString());
  expect([responseUrl, channel, team]).toEqual([
    "https://hooks.slack.com/commands/T0001/1/x",
    "general",
    "example",
  ]);

  const stale = Math.floor(Date.now() / 1000) - 600;
  for (const [label, headers] of [
    ["unsigned", { "content-type": "application/x-www-form-urlencoded" }],
    ["stale", signed(secret, body, stale)],
  ] as const) {
    const refused = await request.post("/slack/command", { data: body, headers });
    expect(refused.status(), label).toBe(401);
    expect(await refused.text(), label).toBe("");
  }
  const oversized = `${body}&pad=${"x".repeat(16 * 1024)}`;
  const tooBig = await request.post("/slack/command", {
    data: oversized,
    headers: signed(secret, oversized),
  });
  expect(tooBig.status()).toBe(413);
  expect(await tooBig.text()).toBe("");
  const get = await request.get("/slack/command");
  expect(get.status()).toBe(405);
  expect(get.headers().allow).toBe("POST");
});
