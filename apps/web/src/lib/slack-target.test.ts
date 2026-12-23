import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { afterEach, test } from "node:test";
// ponytail: relative import of the server's signer, so the page checks exactly what the server makes.
import { postTarget } from "../../../server/src/slack.ts";
import { postToSlack, slackPostText, slackTarget, TARGET_LIFE_MS } from "./slack-target.ts";

const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, publicKey: publicKey.export({ format: "jwk" }).x ?? "" };
};
const signer = pair();
const other = pair();
const url = "https://hooks.slack.com/commands/T0001/1/x";
const now = Date.UTC(2026, 11, 1, 12);
const fields = [url, "general", "acme"];

const marker = (at = now, key: KeyObject = signer.privateKey, values = fields, user?: string) =>
  `#chat.${postTarget(key, values, at, user)}`;

/** A marker whose payload is `json`, signed over `<version>.<payload>`. */
const crafted = (json: string | Buffer, version = "1", key: KeyObject = signer.privateKey) => {
  const payload = Buffer.from(json).toString("base64url");
  const sig = sign(null, Buffer.from(`${version}.${payload}`), key).toString("base64url");
  return `#chat.${version}.${payload}.${sig}`;
};

const check = (hash: string, keys = [signer.publicKey], at = now) => slackTarget(hash, keys, at);

test("a target the server signed names where it posts, until 30 minutes after it was made", async () => {
  assert.deepEqual(await check(marker()), {
    responseUrl: url,
    channel: "general",
    team: "acme",
    until: now + TARGET_LIFE_MS,
  });
  assert.ok(await check(marker(), [signer.publicKey], now + TARGET_LIFE_MS - 1000));
});

test("a version 2 target carries the user its post mentions, and a version 1 target none", async () => {
  assert.deepEqual(await check(marker(now, signer.privateKey, fields, "U0001")), {
    responseUrl: url,
    channel: "general",
    team: "acme",
    until: now + TARGET_LIFE_MS,
    user: "U0001",
  });
  assert.equal((await check(marker()))?.user, undefined);
});

test("only a version 2 target's post mentions its user, before the lead, on a line of its own", () => {
  const target = { responseUrl: url, channel: "general", team: "acme", until: now };
  const lead = "shared something through Fidant:";
  assert.equal(slackPostText(target, lead, "line\nlink"), "line\nlink");
  assert.equal(
    slackPostText({ ...target, user: "U0001" }, lead, "line\nlink"),
    "<@U0001> shared something through Fidant:\nline\nlink",
  );
});

test("a second key in the list verifies too, so a new key can join before the old one goes", async () => {
  assert.ok(await check(marker(), [other.publicKey, signer.publicKey]));
  assert.ok(await check(marker(now, other.privateKey), [signer.publicKey, other.publicKey]));
});

test("a target is refused when tampered with, signed by another key or with no trusted key", async () => {
  const good = marker();
  const [, version, payload = "", sig = ""] = good.split(".");
  const swapped = Buffer.from(
    JSON.stringify(["https://hooks.slack.com/x", "general", "acme", now / 1000]),
  );
  const flipped = `${sig.slice(0, -2)}${sig.at(-2) === "A" ? "B" : "A"}${sig.at(-1)}`;
  for (const [what, hash, keys] of [
    ["payload swapped", `#chat.${version}.${swapped.toString("base64url")}.${sig}`, undefined],
    ["signature changed", `#chat.${version}.${payload}.${flipped}`, undefined],
    ["wrong key", marker(now, other.privateKey), undefined],
    ["no keys", good, []],
    ["a key that isn't 32 bytes", good, [signer.publicKey.slice(0, 40)]],
  ] as const) {
    assert.equal(await check(hash, keys ? [...keys] : undefined), undefined, what);
  }
});

test("a target 30 minutes old or more than five minutes ahead of the clock is refused", async () => {
  assert.equal(await check(marker(now - TARGET_LIFE_MS)), undefined);
  assert.equal(await check(marker(now - TARGET_LIFE_MS - 60_000)), undefined);
  assert.ok(await check(marker(now + 4 * 60_000)));
  assert.equal(await check(marker(now + 6 * 60_000)), undefined);
});

test("a target that posts anywhere but https://hooks.slack.com is refused", async () => {
  for (const responseUrl of [
    "http://hooks.slack.com/commands/x",
    "https://hooks.slack.com.evil.example/x",
    "https://hooks.slack.com@evil.example/x",
    "https://evil.example/https://hooks.slack.com/x",
    "https://slack.com/x",
    "https://hooks.slack.com:8443/x",
    "https://a:b@hooks.slack.com/commands/x",
    "https://a@hooks.slack.com/commands/x",
    "hooks.slack.com/x",
    "blob:https://hooks.slack.com/commands/x",
    "blob:https://a@hooks.slack.com/commands/x",
    "https:hooks.slack.com/commands/x",
    "https:/hooks.slack.com/commands/x",
    "https:\\hooks.slack.com/commands/x",
    "https://:b@hooks.slack.com/commands/x",
    "HTTPS://HOOKS.SLACK.COM/commands/x",
    "https://hooks.slack.com:443/commands/x",
    "",
  ]) {
    assert.equal(
      await check(marker(now, signer.privateKey, [responseUrl, "general", "acme"])),
      undefined,
      responseUrl,
    );
  }
});

test("a malformed or unknown target is refused, even when signed", async () => {
  const seconds = now / 1000;
  const good = marker();
  for (const [what, hash] of [
    ["no target", "#chat"],
    ["another version", crafted(JSON.stringify([url, "general", "acme", seconds]), "3")],
    ["version 2 without a user", crafted(JSON.stringify([url, "general", "acme", seconds]), "2")],
    ["version 1 with a user", crafted(JSON.stringify([url, "general", "acme", seconds, "U0001"]))],
    [
      "version 2 with a user unlike Slack's",
      crafted(JSON.stringify([url, "general", "acme", seconds, "<!channel>"]), "2"),
    ],
    [
      "version 2 with a number for the user",
      crafted(JSON.stringify([url, "general", "acme", seconds, 1]), "2"),
    ],
    [
      "version 2 with six fields",
      crafted(JSON.stringify([url, "general", "acme", seconds, "U0001", 1]), "2"),
    ],
    ["version 1 signed as 2", good.replace("#chat.1.", "#chat.2.")],
    ["an extra part", `${good}.x`],
    ["a missing signature", good.split(".").slice(0, 3).join(".")],
    ["not base64url", good.replace("#chat.1.", "#chat.1.*")],
    ["not the chat marker", good.replace("#chat", "#chit")],
    ["not JSON", crafted("[")],
    ["not an array", crafted(JSON.stringify({ url }))],
    ["three fields", crafted(JSON.stringify([url, "general", seconds]))],
    ["five fields", crafted(JSON.stringify([url, "general", "acme", seconds, 1]))],
    ["an empty channel", crafted(JSON.stringify([url, "", "acme", seconds]))],
    ["an empty team", crafted(JSON.stringify([url, "general", "", seconds]))],
    ["a number for the channel", crafted(JSON.stringify([url, 1, "acme", seconds]))],
    ["the time as text", crafted(JSON.stringify([url, "general", "acme", String(seconds)]))],
    ["a fractional time", crafted(JSON.stringify([url, "general", "acme", seconds + 0.5]))],
    ["not UTF-8", crafted(Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d]))],
  ] as const) {
    assert.equal(await check(hash), undefined, what);
  }
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("the post sends Slack the text as text/plain JSON, and only a 200 counts as posted", async () => {
  const target = { responseUrl: url, channel: "general", team: "acme", until: now };
  const seen: [string, RequestInit | undefined][] = [];
  for (const [answer, posted] of [
    [200, true],
    [201, false],
    [404, false],
    ["network error", false],
  ] as const) {
    globalThis.fetch = async (input, init) => {
      seen.push([String(input), init]);
      if (answer === "network error") {
        throw new TypeError("Failed to fetch");
      }
      return new Response(null, { status: answer });
    };
    assert.equal(await postToSlack(target, "line\nlink"), posted, String(answer));
  }
  const [[to, init]] = seen as [[string, RequestInit]];
  assert.equal(to, url);
  assert.equal(init.method, "POST");
  assert.deepEqual(init.headers, { "content-type": "text/plain" });
  assert.equal(init.redirect, "error");
  assert.equal(
    init.body,
    '{"response_type":"in_channel","replace_original":false,"unfurl_links":false,"unfurl_media":false,"text":"line\\nlink"}',
  );
});

test("a target whose channel names no conversation is refused, a group message is not", async () => {
  for (const channel of ["directmessage", "privategroup"]) {
    assert.equal(
      await check(marker(now, signer.privateKey, [url, channel, "acme"])),
      undefined,
      channel,
    );
  }
  for (const channel of ["mpdm-a--b-1", "general"]) {
    assert.ok(await check(marker(now, signer.privateKey, [url, channel, "acme"])), channel);
  }
});

test("a post Slack never answers fails once the timeout passes", { timeout: 2000 }, async () => {
  const target = { responseUrl: url, channel: "general", team: "acme", until: now };
  globalThis.fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  // AbortSignal.timeout's timer doesn't hold the event loop, and nothing else here does, so the
  // runner could cancel the test before it fires. This one holds the loop until the post ends.
  const hold = setInterval(() => {}, 1000);
  try {
    assert.equal(await postToSlack(target, "x", 20), false);
  } finally {
    clearInterval(hold);
  }
});
