import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRequestKeyPair,
  encodePublicKey,
  FINGERPRINT_LENGTH,
  keyFingerprint,
} from "./request.ts";
import {
  answerCheck,
  askAnew,
  fingerprintResult,
  holdsFile,
  type NumberCheck,
  numberCheck,
  numberMatched,
  takesSender,
} from "./request-pin.ts";

async function newKey(): Promise<string> {
  return encodePublicKey(await createRequestKeyPair());
}

test("takesSender takes any key before the pin, and only the pinned one after", async () => {
  const first = await newKey();
  const second = await newKey();
  // No pin yet: a submit page that comes and goes leaves nothing behind.
  assert.equal(takesSender(undefined, first), true);
  assert.equal(takesSender(undefined, second), true);
  assert.equal(takesSender(first, first), true);
  assert.equal(takesSender(first, second), false);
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

test("holdsFile holds a Safety-number link's file until it matches, unless the fingerprint does", () => {
  for (const result of ["empty", "no-sender", "incomplete", "no-match"] as const) {
    assert.equal(holdsFile(result, { check: undefined, key: undefined }), true);
  }
  // A whole matching fingerprint lets it through without the number.
  assert.equal(holdsFile("match", { check: undefined, key: undefined }), false);
  // "It matches" doesn't lift a wrong or partial fingerprint's hold.
  const check: NumberCheck = { key: "A", number: "123 456", said: true, later: false };
  assert.equal(holdsFile("no-match", { check, key: "A" }), true);
  assert.equal(holdsFile("incomplete", { check, key: "A" }), true);
  assert.equal(holdsFile("empty", { check, key: "A" }), false);
  assert.equal(holdsFile("empty", { check, key: "B" }), true, "another sender's number");
});

test("a number that differed holds the file with a matching fingerprint too, until one matches", () => {
  const holds = (check: NumberCheck | undefined) => holdsFile("match", { check, key: check?.key });
  const asked = numberCheck(undefined, "A", "123 456");
  assert.equal(holds(asked), false, "not compared yet");
  assert.equal(holds(numberCheck(asked, "A", undefined)), false, "cut off");
  const differed = answerCheck(asked, "123 456", false);
  assert.equal(holds(differed), true);
  assert.equal(holds({ ...(differed as NumberCheck), said: undefined }), true, "Compare number");
  const again = numberCheck(differed, "A", "222 333");
  assert.equal(holds(again), true, "it connected again");
  assert.equal(holds(numberCheck(differed, "B", "654 321")), true, "another sender connected");
  assert.equal(holds(answerCheck(again, "123 456", false)), true, "about a replaced number");
  assert.equal(holds(answerCheck(again, "222 333", true)), false);
});

test("askAnew drops a differs once the pin is cleared, but not the hold, and keeps a match", () => {
  const asked = numberCheck(undefined, "A", "123 456");
  const differed = numberCheck(answerCheck(asked, "123 456", false), "A", undefined);
  const again = numberCheck(askAnew(differed), "A", "222 333");
  assert.equal(again?.said, undefined, "the same sender is asked about again");
  assert.equal(again?.later, false);
  assert.equal(holdsFile("match", { check: again, key: "A" }), true, "and held until one matches");
  const matched = answerCheck(asked, "123 456", true);
  assert.equal(askAnew(matched), matched);
  assert.equal(askAnew(asked), asked);
  assert.equal(askAnew(undefined), undefined);
});

test("numberCheck keeps a verdict for its sender key and asks again for another", () => {
  let check = numberCheck(undefined, "A", "123 456");
  assert.deepEqual(check, { key: "A", number: "123 456", said: undefined, later: false });
  check = { ...(check as NumberCheck), said: true };
  assert.equal(numberMatched(check, "A"), true);
  assert.equal(numberMatched(check, "B"), false);
  assert.equal(numberMatched(check, undefined), false);
  // The connection ends: its number goes, the verdict stays.
  check = numberCheck(check, "A", undefined);
  assert.deepEqual(check, { key: "A", number: undefined, said: true, later: false });
  // A later connection with the same key keeps the verdict.
  check = numberCheck(check, "A", "654 321");
  assert.deepEqual(check, { key: "A", number: "654 321", said: true, later: false });
  // Another key asks again.
  check = numberCheck(check, "B", "111 222");
  assert.deepEqual(check, { key: "B", number: "111 222", said: undefined, later: false });
  assert.equal(numberMatched(check, "B"), false);
  // An old key's connection ending changes nothing.
  assert.equal(numberCheck(check, "A", undefined), check);
  assert.equal(numberCheck(undefined, "A", undefined), undefined);
});

test("numberCheck asks again for a new number that was put off, and keeps a differs", () => {
  const later: NumberCheck = { key: "A", number: "123 456", said: undefined, later: true };
  assert.equal(numberCheck(later, "A", "654 321")?.later, false);
  const differs: NumberCheck = { key: "A", number: "123 456", said: false, later: false };
  assert.equal(numberCheck(differs, "A", "654 321")?.said, false);
});

test("answerCheck takes an answer only about the number the dialog showed", () => {
  const a: NumberCheck = { key: "A", number: "123 456", said: undefined, later: true };
  assert.deepEqual(answerCheck(a, "123 456", true), { ...a, said: true, later: false });
  assert.equal(numberMatched(answerCheck(a, "123 456", true), "A"), true);
  // The sender changed while the requester compared: the click was about A's number, not B's.
  const b = numberCheck(a, "B", "654 321");
  assert.equal(answerCheck(b, "123 456", true), b);
  assert.equal(numberMatched(answerCheck(b, "123 456", true), "B"), false);
  assert.equal(answerCheck(undefined, "123 456", true), undefined);
});

test("a number that differed stays noted, for another sender too, until one matches", () => {
  const asked = numberCheck(undefined, "A", "123 456");
  assert.equal(asked?.lastCheck, undefined);
  const differed = answerCheck(asked, "123 456", false);
  assert.equal(differed?.lastCheck, "differed");
  assert.equal(
    numberCheck(differed, "A", undefined)?.lastCheck,
    "differed",
    "its connection ended",
  );
  assert.equal(numberCheck(differed, "A", "222 333")?.lastCheck, "differed", "it connected again");
  const other = numberCheck(differed, "B", "654 321");
  assert.equal(other?.said, undefined);
  assert.equal(other?.lastCheck, "differed", "another sender connected");
  assert.equal(numberCheck(other, "B", undefined)?.lastCheck, "differed", "and left");
  const matched = answerCheck(other, "654 321", true);
  assert.equal(matched !== undefined && "lastCheck" in matched, false);
});

test("a differs about a number that was just replaced is noted, and the new number is still asked about", () => {
  const b = numberCheck(numberCheck(undefined, "A", "123 456"), "B", "654 321");
  assert.deepEqual(answerCheck(b, "123 456", false), { ...b, lastCheck: "differed" });
});

test("a number whose connection ended before an answer stays noted until one is answered", () => {
  const asked = numberCheck(undefined, "A", "123 456");
  const cut = numberCheck(asked, "A", undefined);
  assert.equal(cut?.lastCheck, "cut");
  assert.equal(numberCheck(asked, "B", "654 321")?.lastCheck, "cut", "another sender replaced it");
  const again = numberCheck(cut, "A", "222 333");
  assert.equal(again?.lastCheck, "cut");
  const matched = answerCheck(again, "222 333", true);
  assert.equal(matched !== undefined && "lastCheck" in matched, false);
  assert.equal(numberCheck(matched, "A", undefined)?.lastCheck, undefined, "it was answered");
  const differed = answerCheck(again, "222 333", false);
  assert.equal(differed?.lastCheck, "differed");
  const reopened = { ...(differed as NumberCheck), said: undefined };
  assert.equal(numberCheck(reopened, "A", undefined)?.lastCheck, "differed", "the stronger one");
});
