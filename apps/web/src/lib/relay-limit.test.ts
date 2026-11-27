import assert from "node:assert/strict";
import { test } from "node:test";
import { liftMailto, RELAY_MAX_BYTES, relayFits } from "./relay-limit.ts";

const copy = {
  subject: "Relay limit",
  body: (address: string | undefined, reason: "size" | "share") =>
    `Why: ${reason}\n${address === undefined ? "" : `Network address: ${address}\n`}`,
};

test("relayFits allows up to the limit and anything when exempt", () => {
  assert.equal(RELAY_MAX_BYTES, 10_000_000_000);
  assert.equal(relayFits(10_000_000_000, false), true);
  assert.equal(relayFits(10_000_000_001, false), false);
  assert.equal(relayFits(10 ** 12, true), true);
});

test("liftMailto encodes the subject and body and carries the address", () => {
  const url = liftMailto("203.0.113.7", "size", copy);
  assert.ok(url.startsWith("mailto:relay@fidant.se?subject="));
  assert.equal(
    url,
    `mailto:relay@fidant.se?subject=${encodeURIComponent(copy.subject)}&body=${encodeURIComponent(copy.body("203.0.113.7", "size"))}`,
  );
  const body = new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("body") ?? "";
  assert.match(body, /203\.0\.113\.7/);
});

test("liftMailto without an address leaves it out", () => {
  const url = liftMailto(undefined, "share", copy);
  const body = new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("body") ?? "";
  assert.ok(!body.includes("undefined"));
});
