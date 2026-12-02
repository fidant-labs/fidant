import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HANDOFF_TOKEN_BYTES,
  HANDOFF_TOKEN_PATTERN,
  handoffUrl,
  parseHandoffFragment,
} from "./handoff.ts";

const TOKEN = `${"a".repeat(42)}_`;

test("a token of HANDOFF_TOKEN_BYTES bytes matches the pattern", () => {
  const bytes = new Uint8Array(HANDOFF_TOKEN_BYTES).fill(0xff);
  assert.match(Buffer.from(bytes).toString("base64url"), HANDOFF_TOKEN_PATTERN);
  assert.match(TOKEN, HANDOFF_TOKEN_PATTERN);
  for (const token of [
    "",
    TOKEN.slice(1),
    `${TOKEN}a`,
    `${TOKEN.slice(1)}=`,
    `${TOKEN.slice(1)}+`,
  ]) {
    assert.doesNotMatch(token, HANDOFF_TOKEN_PATTERN, token);
  }
});

test("the address puts the port and token in the fragment only", () => {
  assert.equal(
    handoffUrl("https://fidant.se", 4321, "t"),
    "https://fidant.se/send/file#local=4321.t",
  );
});

test("reads the port and token from the fragment", () => {
  assert.deepEqual(parseHandoffFragment(`#local=4321.${TOKEN}`), { port: 4321, token: TOKEN });
  assert.deepEqual(parseHandoffFragment(new URL(handoffUrl("https://x.test", 65535, TOKEN)).hash), {
    port: 65535,
    token: TOKEN,
  });
});

test("ignores any other fragment", () => {
  for (const hash of [
    "",
    "#",
    `#local=0.${TOKEN}`,
    `#local=01.${TOKEN}`,
    `#local=65536.${TOKEN}`,
    `#local=4321.${TOKEN}x`,
    `#local=4321.${TOKEN.slice(1)}`,
    `#local=4321.${TOKEN}&x=1`,
    `#other=4321.${TOKEN}`,
  ]) {
    assert.equal(parseHandoffFragment(hash), undefined, hash);
  }
});
