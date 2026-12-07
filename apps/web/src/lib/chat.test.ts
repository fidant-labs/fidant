import assert from "node:assert/strict";
import { test } from "node:test";
import { chatMarker, nextChannelCard, sendFragment } from "./chat.ts";

test("#chat alone or with a target after a dot is the marker, kept as it is", () => {
  for (const hash of ["#chat", "#chat.x", "#chat.a.b#c%20d"]) {
    assert.equal(chatMarker(hash), hash);
  }
});

test("anything else is no marker", () => {
  for (const hash of [
    "",
    "#",
    "#chat.",
    "#chatty",
    "#Chat",
    "#chat/x",
    "#xchat",
    "chat",
    "chat.x",
  ]) {
    assert.equal(chatMarker(hash), "");
  }
});

test("a send fragment names the item before & and hands the rest on as the marker", () => {
  for (const [hash, item, chat] of [
    ["#secret", "secret", ""],
    ["#file", "file", ""],
    ["#secret&chat.2.a.b", "secret", "#chat.2.a.b"],
    ["#file&chat", "file", "#chat"],
    ["#file&chatty", "file", ""],
    ["#secret&", "secret", ""],
    ["#chat.x", undefined, "#chat.x"],
    ["#secrets", undefined, ""],
    ["#Secret", undefined, ""],
    ["#local=1.t", undefined, ""],
    ["", undefined, ""],
  ] as const) {
    assert.deepEqual(sendFragment(hash), { item, chat }, hash);
  }
});

test("a channel's cards are named #general, then the lowest free number from 2", () => {
  assert.equal(nextChannelCard("#general", []), "#general");
  assert.equal(nextChannelCard("#general", ["#general"]), "#general (2)");
  assert.equal(nextChannelCard("#general", ["#general", "#general (2)"]), "#general (3)");
  assert.equal(nextChannelCard("#general", ["#general (2)"]), "#general");
  assert.equal(nextChannelCard("#general", ["#general", "#general (3)"]), "#general (2)");
  assert.equal(nextChannelCard("#general", ["#general (2)", "Anna"]), "#general");
});
