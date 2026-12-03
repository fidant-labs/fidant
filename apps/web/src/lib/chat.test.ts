import assert from "node:assert/strict";
import { test } from "node:test";
import { chatMarker, isChannelCard, nextChannelCard } from "./chat.ts";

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

test("a channel's cards are named #general, then the lowest free number from 2", () => {
  assert.equal(nextChannelCard("#general", []), "#general");
  assert.equal(nextChannelCard("#general", ["#general"]), "#general (2)");
  assert.equal(nextChannelCard("#general", ["#general", "#general (2)"]), "#general (3)");
  assert.equal(nextChannelCard("#general", ["#general (2)"]), "#general");
  assert.equal(nextChannelCard("#general", ["#general", "#general (3)"]), "#general (2)");
  assert.equal(nextChannelCard("#general", ["#general (2)", "Anna"]), "#general");
});

test("only the names nextChannelCard gives are the channel's cards", () => {
  for (const name of ["#general", "#general (2)", "#general (10)", "#general (19)"]) {
    assert.equal(isChannelCard(name, "#general"), true, name);
  }
  for (const name of ["Anna", "#general (1)", "#general (02)", "#general 2", "#generalx", "#gen"]) {
    assert.equal(isChannelCard(name, "#general"), false, name);
  }
});
