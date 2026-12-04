import assert from "node:assert/strict";
import { test } from "node:test";
import { termParts } from "./terms.ts";

type Opts = { skip?: string; here?: string };
const links = (text: string, opts?: Opts) =>
  termParts(text, opts).flatMap((part) =>
    typeof part === "string" ? [] : [[part.word, part.href]],
  );

test("relay links to the relay step, also at a sentence start", () => {
  assert.deepEqual(links("It goes through a relay."), [["relay", "/how/relay"]]);
  assert.deepEqual(links("Relay is the fallback."), [["Relay", "/how/relay"]]);
});

test("an address and a plural stay plain", () => {
  assert.deepEqual(links("Mail limit@relay.fidant.se"), []);
  assert.deepEqual(links("Two relays"), []);
  assert.deepEqual(links("see relay.fidant.se"), []);
});

test("the Swedish words link as themselves, not as a part of a longer word", () => {
  assert.deepEqual(links("ett relä"), [["relä", "/how/relay"]]);
  assert.deepEqual(links("Reläet tar"), [["Reläet", "/how/relay"]]);
  assert.deepEqual(links("via reläet"), [["reläet", "/how/relay"]]);
  assert.deepEqual(links("reläets nyckel"), []);
  assert.deepEqual(links("flera reläer"), []);
});

test("only the first mention links", () => {
  assert.deepEqual(links("a relay and another relay, and a Relay"), [["relay", "/how/relay"]]);
});

test("no link to the page shown", () => {
  assert.deepEqual(links("a relay", { here: "/how/relay" }), []);
});

test("glossary words link, on /how/tech too, unless skipped", () => {
  assert.deepEqual(links("STUN helps", { here: "/how/tech" }), [["STUN", "/how/tech#stun"]]);
  assert.deepEqual(links("STUN and TURN", { skip: "stun" }), [["TURN", "/how/tech#turn"]]);
});

test("the pieces join back to the text", () => {
  const text = "A relay uses STUN, then relay again.";
  const joined = termParts(text)
    .map((p) => (typeof p === "string" ? p : p.word))
    .join("");
  assert.equal(joined, text);
});
