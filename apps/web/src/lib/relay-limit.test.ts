import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../i18n/en.ts";
import { sv } from "../i18n/sv.ts";
import { MAX_PADDABLE_SIZE, paddedLength } from "./frames.ts";
import { liftMailto, RELAY_MAX_BYTES, relayFits, relayTickable } from "./relay-limit.ts";

const bodyOf = (url: string) =>
  (new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("body") ?? "").replaceAll("\r\n", "\n");

test("relayFits compares padded sizes, so the edge is paddedLength of the limit", () => {
  assert.equal(RELAY_MAX_BYTES, 10_000_000_000);
  assert.equal(relayFits(10_066_329_600, false), true);
  assert.equal(relayFits(10_066_329_601, false), false);
  assert.equal(relayFits(10_000_000_001, false), true);
  assert.equal(relayFits(MAX_PADDABLE_SIZE + 1, false), false);
  assert.equal(relayFits(Number.MAX_SAFE_INTEGER, false), false);
  assert.equal(relayFits(10 ** 12, true), true);
  assert.equal(relayFits(MAX_PADDABLE_SIZE + 1, true), true);
});

test("relayTickable allows a secret always, and a file only once chosen and while it fits", () => {
  assert.equal(relayTickable(true, undefined, false), true);
  assert.equal(relayTickable(false, undefined, false), false);
  assert.equal(relayTickable(false, undefined, true), false);
  assert.equal(relayTickable(false, 10_066_329_600, false), true);
  assert.equal(relayTickable(false, 10_066_329_601, false), false);
  assert.equal(relayTickable(false, 10_066_329_601, true), true);
});

test("liftMailto writes to limit@relay.fidant.se and encodes the subject and body", () => {
  const copy = en.send.liftMail;
  const url = liftMailto("203.0.113.7", copy);
  assert.equal(
    url,
    "mailto:limit@relay.fidant.se?subject=Relay%20limit&body=Please%20lift%20the%20relay%20limit%20for%20my%20network.%0D%0A%0D%0AFidant%20network%3A%20203.0.113.7%0D%0A%0D%0AWho%20we%20are%20and%20what%20we%20send%3A%0D%0A",
  );
  assert.ok(!/%0A/.test(url.replaceAll("%0D%0A", "")));
  assert.equal(
    liftMailto(undefined, copy),
    "mailto:limit@relay.fidant.se?subject=Relay%20limit&body=Please%20lift%20the%20relay%20limit%20for%20my%20network.%0D%0A%0D%0AWho%20we%20are%20and%20what%20we%20send%3A%0D%0A",
  );
});

// The lift reads exactly one such line, whatever the language (decision 0039).
test("the mail body names the network on one line and gives no reason, in both languages", () => {
  for (const { send } of [en, sv]) {
    const lines = bodyOf(liftMailto("203.0.113.7", send.liftMail)).split("\n");
    assert.deepEqual(
      lines.filter((line) => line.includes("Fidant network")),
      ["Fidant network: 203.0.113.7"],
    );
    assert.equal(lines.length, 6);
    assert.equal(lines[1], "");
    assert.equal(lines[3], "");
    const without = bodyOf(liftMailto(undefined, send.liftMail));
    assert.ok(!without.includes("Fidant network"));
    assert.ok(!without.includes("undefined"));
    for (const body of [lines.join("\n"), without]) {
      assert.ok(!/Why|Varför|10 GB|30-day|30 dagar/.test(body));
    }
  }
});

test("the technical text states the relay edge, paddedLength of the limit", () => {
  const edge = paddedLength(RELAY_MAX_BYTES);
  assert.ok(JSON.stringify(en.technical).includes(edge.toLocaleString("en-US")));
  assert.ok(JSON.stringify(sv.technical).includes(String(edge).replace(/\B(?=(\d{3})+$)/g, " ")));
});
