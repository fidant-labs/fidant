import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { en } from "../i18n/site-en.ts";
import { sv } from "../i18n/site-sv.ts";
import { mattermostPostUrl, mattermostTarget } from "./mattermost-target.ts";
import { slackTarget, TARGET_LIFE_MS } from "./slack-target.ts";

const now = Date.UTC(2026, 11, 1, 12);
const site = "https://chat.example.com";
const token = "A".repeat(26);
const linkId = "Q".repeat(22);
const secret = "E".repeat(43);

const crafted = (json: string | Buffer, version = "m1") =>
  `#chat.${version}.${Buffer.from(json).toString("base64url")}`;
const marker = (fields: unknown[] = [site, token, now / 1000, "town-square"]) =>
  crafted(JSON.stringify(fields));

test("a target names the site to open, its host and the channel, until 30 minutes after it was made", () => {
  assert.deepEqual(mattermostTarget(marker(), now), {
    service: "mattermost",
    site,
    host: "chat.example.com",
    token,
    channel: "town-square",
    until: now + TARGET_LIFE_MS,
  });
  assert.ok(mattermostTarget(marker(), now + TARGET_LIFE_MS - 1000));
});

test("the host keeps a port and a path stays in the site", () => {
  const at = (s: string) => mattermostTarget(marker([s, token, now / 1000, "x"]), now);
  assert.equal(at("https://chat.example.com:8065")?.host, "chat.example.com:8065");
  assert.equal(at("https://example.com/mattermost")?.site, "https://example.com/mattermost");
  assert.equal(at("https://xn--bcher-kva.example")?.host, "xn--bcher-kva.example");
});

test("a target 30 minutes old or more than five minutes ahead of the clock is refused", () => {
  const made = (at: number) => marker([site, token, at / 1000, "town-square"]);
  assert.equal(mattermostTarget(made(now - TARGET_LIFE_MS), now), undefined);
  assert.equal(mattermostTarget(made(now - TARGET_LIFE_MS - 60_000), now), undefined);
  assert.ok(mattermostTarget(made(now + 4 * 60_000), now));
  assert.equal(mattermostTarget(made(now + 6 * 60_000), now), undefined);
});

test("a site that isn't exactly an https: origin and path is refused", () => {
  for (const bad of [
    "http://chat.example.com",
    "https://user@chat.example.com",
    "https://user:pass@chat.example.com",
    "https://chat.example.com?x=1",
    "https://chat.example.com#x",
    "https://chat.example.com/",
    "https://example.com/mattermost/",
    "https://chat.example.com:443",
    "HTTPS://CHAT.EXAMPLE.COM",
    "https://bücher.example",
    "https://example.com/a/../b",
    "javascript:alert(1)",
    "chat.example.com",
    "",
  ]) {
    assert.equal(mattermostTarget(marker([bad, token, now / 1000, "x"]), now), undefined, bad);
  }
});

test("a malformed or unknown target is refused", () => {
  const seconds = now / 1000;
  for (const [what, hash] of [
    ["no target", "#chat"],
    ["m2", crafted(JSON.stringify([site, token, seconds, "x"]), "m2")],
    ["Slack's version 1", crafted(JSON.stringify([site, token, seconds, "x"]), "1")],
    ["an extra part", `${marker()}.x`],
    ["not base64url", marker().replace("#chat.m1.", "#chat.m1.*")],
    ["not the chat marker", marker().replace("#chat", "#chit")],
    ["not JSON", crafted("[")],
    ["not an array", crafted(JSON.stringify({ site }))],
    ["three fields", crafted(JSON.stringify([site, token, seconds]))],
    ["five fields", crafted(JSON.stringify([site, token, seconds, "x", ""]))],
    ["a short token", crafted(JSON.stringify([site, "A".repeat(25), seconds, "x"]))],
    ["a lowercase token", crafted(JSON.stringify([site, "a".repeat(26), seconds, "x"]))],
    ["a token with 1", crafted(JSON.stringify([site, `${"A".repeat(25)}1`, seconds, "x"]))],
    ["a channel with a capital", crafted(JSON.stringify([site, token, seconds, "Town"]))],
    ["a channel with a space", crafted(JSON.stringify([site, token, seconds, "a b"]))],
    ["a channel with a dot", crafted(JSON.stringify([site, token, seconds, "a.b"]))],
    ["a channel of 65", crafted(JSON.stringify([site, token, seconds, "a".repeat(65)]))],
    ["a number for the channel", crafted(JSON.stringify([site, token, seconds, 1]))],
    ["the time as text", crafted(JSON.stringify([site, token, String(seconds), "x"]))],
    ["a fractional time", crafted(JSON.stringify([site, token, seconds + 0.5, "x"]))],
    ["not UTF-8", crafted(Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d]))],
  ] as const) {
    assert.equal(mattermostTarget(hash, now), undefined, what);
  }
  assert.ok(mattermostTarget(marker([site, token, now / 1000, "a".repeat(64)]), now));
});

test("a direct or group message, whose channel is empty, gets no target", () => {
  assert.equal(mattermostTarget(marker([site, token, now / 1000, ""]), now), undefined);
});

test("Slack's parser refuses a Mattermost target", async () => {
  assert.equal(await slackTarget(marker(), [], now), undefined);
});

test("the plugin page gets the token, the language and the link's ID and secret after #", () => {
  const target = mattermostTarget(marker(), now);
  assert.ok(target);
  assert.equal(
    mattermostPostUrl(target, "sv", `https://fidant.se/r/${linkId}#${secret}`),
    `${site}/plugins/se.fidant/post#${token}.sv.${linkId}.${secret}`,
  );
});

test("an emailed or malformed link opens no plugin page", () => {
  const target = mattermostTarget(marker(), now);
  assert.ok(target);
  for (const link of [
    `https://fidant.se/r/${linkId}#e.${"g".repeat(22)}.${secret}`,
    `https://fidant.se/r/${linkId}`,
    `https://fidant.se/r/${linkId}#${secret.slice(1)}`,
    `https://fidant.se/x/${linkId}#${secret}`,
    "not a link",
  ]) {
    assert.equal(mattermostPostUrl(target, "en", link), undefined, link);
  }
});

type Vector = {
  site: string;
  token: string;
  seconds: number;
  channel: string;
  target: string;
  lang: "en" | "sv";
  link: string;
  fragment: string;
  message: string;
};
const vectors: Record<string, Vector> = JSON.parse(
  readFileSync(new URL("../../../mattermost/testdata/m1.json", import.meta.url), "utf8"),
);

test("the plugin's m1 vector parses, and its fragment and line are what the page sends and copies", () => {
  for (const [name, v] of Object.entries(vectors)) {
    const at = v.seconds * 1000;
    const expected = {
      service: "mattermost" as const,
      site: v.site,
      host: new URL(v.site).host,
      token: v.token,
      channel: v.channel,
      until: at + TARGET_LIFE_MS,
    };
    assert.deepEqual(
      mattermostTarget(`#chat.${v.target}`, at),
      v.channel === "" ? undefined : expected,
      name,
    );
    assert.equal(
      mattermostPostUrl(expected, v.lang, v.link),
      `${v.site}/plugins/se.fidant/post#${v.fragment}`,
      name,
    );
    assert.equal(`${{ en, sv }[v.lang].send.chatLine}\n${v.link}`, v.message, name);
  }
});
