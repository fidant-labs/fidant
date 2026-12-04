import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../i18n/en.ts";
import { sv } from "../i18n/sv.ts";
import { CHOICES, type Choice, holds, tracesFor } from "./traces.ts";

const choices: Choice[] = CHOICES.what.flatMap((what) =>
  CHOICES.link.flatMap((link) => CHOICES.route.map((route) => ({ what, link, route }))),
);
const places = en.technical.explorer.places;

test("holds reads alternatives split by commas and options split by spaces", () => {
  const choice: Choice = { what: "secret", link: "email", route: "relay" };
  assert.ok(holds("", choice));
  assert.ok(holds("email relay", choice));
  assert.ok(holds("direct,relay", choice));
  assert.ok(!holds("email direct", choice));
  assert.ok(!holds("file", choice));
});

test("every when names only real options, the same in Swedish", () => {
  const options = new Set<string>(Object.values(CHOICES).flat());
  for (const [id, place] of Object.entries(places)) {
    const whens = place.lines.map(([when]) => when);
    for (const option of whens.flatMap((when) => when.split(/[ ,]/)).filter(Boolean)) {
      assert.ok(options.has(option), `${id}: ${option}`);
    }
    const swedish = sv.technical.explorer.places[id as keyof typeof places];
    assert.deepEqual(
      swedish.lines.map(([when]) => when),
      whens,
      id,
    );
  }
});

test("each path shows exactly the places it uses", () => {
  for (const choice of choices) {
    const used = (id: keyof typeof places) => tracesFor(places[id].lines, choice).length > 0;
    const path = JSON.stringify(choice);
    // Every path touches both browsers, our server, the CDN, the load balancer, the server log, the STUN relay, the traffic count and the networks.
    for (const id of [
      "sender",
      "recipient",
      "server",
      "cdn",
      "balancer",
      "log",
      "relay",
      "relayCap",
      "networks",
    ] as const) {
      assert.ok(used(id), `${path}: ${id}`);
    }
    assert.equal(used("channel"), choice.link === "self", `${path}: channel`);
    for (const chat of ["slack", "mattermost"] as const) {
      const self = tracesFor(places[chat].lines, { ...choice, link: "self" }).length;
      assert.equal(
        tracesFor(places[chat].lines, choice).length > self,
        choice.link === chat,
        `${path}: ${chat}`,
      );
    }
  }
});

test("a posted path says the post mentions the sender, and the server's line that it reads their Slack user ID", () => {
  const posted: Choice = { what: "secret", link: "slack", route: "direct" };
  for (const [texts, mentions, userId] of [
    [en, "a line that mentions you", "your Slack user ID"],
    [sv, "en rad som nämner dig", "ditt användar-id i Slack"],
  ] as const) {
    const { places: at } = texts.technical.explorer;
    for (const place of ["sender", "slack"] as const) {
      const lines = tracesFor(at[place].lines, posted).filter((text) => text.includes(mentions));
      assert.equal(lines.length, 1, `${place}: ${mentions}`);
    }
    const server = tracesFor(at.server.lines, posted).filter((text) => text.includes(userId));
    assert.equal(server.length, 1, `server: ${userId}`);
  }
});

test("a path posted into Mattermost says the key is in the plugin tab's address, and adds no Slack line", () => {
  const posted: Choice = { what: "file", link: "mattermost", route: "relay" };
  for (const [texts, address] of [
    [en, "The new tab's address holds the key"],
    [sv, "Den nya flikens adress innehåller nyckeln"],
  ] as const) {
    const { places: at } = texts.technical.explorer;
    assert.equal(
      tracesFor(at.sender.lines, posted).filter((text) => text.includes(address)).length,
      1,
    );
    assert.equal(
      tracesFor(at.slack.lines, posted).length,
      tracesFor(at.slack.lines, { ...posted, link: "self" }).length,
    );
  }
});
