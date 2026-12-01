import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../i18n/en.ts";
import { sv } from "../i18n/sv.ts";
import { liftMailto, RELAY_MAX_BYTES, relayFits, relayTickable } from "./relay-limit.ts";

const bodyOf = (url: string) =>
  new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("body") ?? "";

test("relayFits allows up to the limit and anything when exempt", () => {
  assert.equal(RELAY_MAX_BYTES, 10_000_000_000);
  assert.equal(relayFits(10_000_000_000, false), true);
  assert.equal(relayFits(10_000_000_001, false), false);
  assert.equal(relayFits(10 ** 12, true), true);
});

test("relayTickable allows a secret always, and a file only once chosen and while it fits", () => {
  assert.equal(relayTickable(true, undefined, false), true);
  assert.equal(relayTickable(false, undefined, false), false);
  assert.equal(relayTickable(false, undefined, true), false);
  assert.equal(relayTickable(false, 10_000_000_000, false), true);
  assert.equal(relayTickable(false, 10_000_000_001, false), false);
  assert.equal(relayTickable(false, 10_000_000_001, true), true);
});

test("liftMailto writes to limit@relay.fidant.se and encodes the subject and body", () => {
  const copy = en.send.liftMail;
  const url = liftMailto("203.0.113.7", "size", copy);
  assert.equal(
    url,
    `mailto:limit@relay.fidant.se?subject=${encodeURIComponent(copy.subject)}&body=${encodeURIComponent(copy.body("203.0.113.7", "size"))}`,
  );
});

// The lift reads exactly one such line, whatever the language (decision 0039).
test("the mail body names the network on one line, the same in both languages", () => {
  for (const { send } of [en, sv]) {
    for (const reason of ["size", "share"] as const) {
      const lines = bodyOf(liftMailto("203.0.113.7", reason, send.liftMail)).split("\n");
      assert.deepEqual(
        lines.filter((line) => line.includes("Fidant network")),
        ["Fidant network: 203.0.113.7"],
      );
      const without = bodyOf(liftMailto(undefined, reason, send.liftMail));
      assert.ok(!without.includes("Fidant network"));
      assert.ok(!without.includes("undefined"));
    }
  }
});
