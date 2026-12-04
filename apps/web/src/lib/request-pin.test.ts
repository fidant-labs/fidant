import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRequestKeyPair,
  encodePublicKey,
  FINGERPRINT_LENGTH,
  keyFingerprint,
} from "@fidant/transfer/request";
import { fingerprintResult, holdsFile, pinDecision } from "./request-pin.ts";

async function newKey(): Promise<string> {
  return encodePublicKey(await createRequestKeyPair());
}

test("pinDecision pins the first key, accepts it again and refuses any other", async () => {
  const first = await newKey();
  const second = await newKey();
  assert.equal(pinDecision(undefined, first), "pin");
  assert.equal(pinDecision(first, first), "accept");
  assert.equal(pinDecision(first, second), "refuse");
  // Clearing the pin (undefined again) lets a new sender in, such as a CI re-run.
  assert.equal(pinDecision(undefined, second), "pin");
});

test("fingerprintResult matches only the whole fingerprint", async () => {
  const actual = await keyFingerprint(await newKey());
  const other = await keyFingerprint(await newKey());
  assert.equal(actual.length, FINGERPRINT_LENGTH);

  assert.equal(fingerprintResult(actual, actual), "match");
  assert.equal(fingerprintResult(`  ${actual}\n`, actual), "match");
  assert.equal(fingerprintResult(`${actual.slice(0, 11)}\n${actual.slice(11)}`, actual), "match");

  assert.equal(fingerprintResult(other, actual), "no-match");
  assert.equal(fingerprintResult(`${actual}A`, actual), "no-match");
  // Case matters in base64url: one letter in the other case is no match.
  const letter = actual.search(/[A-Za-z]/);
  const char = actual[letter] as string;
  const swapped = char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase();
  const recased = actual.slice(0, letter) + swapped + actual.slice(letter + 1);
  assert.equal(fingerprintResult(recased, actual), "no-match");
  assert.equal(fingerprintResult(`${actual.slice(0, 21)}!`, actual), "no-match");
  assert.equal(fingerprintResult(actual.slice(1), actual), "no-match");
});

test("fingerprintResult never takes a shortened fingerprint as a match", async () => {
  const actual = await keyFingerprint(await newKey());
  for (let length = 1; length < actual.length; length++) {
    const result = fingerprintResult(actual.slice(0, length), actual);
    assert.equal(result, "incomplete", `prefix of ${length}`);
    assert.ok(holdsFile(result));
  }
});

test("fingerprintResult says empty for an empty field and no-sender before a key", async () => {
  const actual = await keyFingerprint(await newKey());
  assert.equal(fingerprintResult("", actual), "empty");
  assert.equal(fingerprintResult(" \n\t", actual), "empty");
  assert.equal(fingerprintResult("", undefined), "empty");
  assert.equal(fingerprintResult(actual, undefined), "no-sender");
  assert.throws(() => fingerprintResult(actual, actual.slice(1)), /fingerprint/);
});

test("holdsFile holds the file back unless the field is empty or matches", () => {
  assert.equal(holdsFile("empty"), false);
  assert.equal(holdsFile("no-sender"), false);
  assert.equal(holdsFile("match"), false);
  assert.equal(holdsFile("incomplete"), true);
  assert.equal(holdsFile("no-match"), true);
});
