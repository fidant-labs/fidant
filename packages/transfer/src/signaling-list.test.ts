import assert from "node:assert/strict";
import { test } from "node:test";
import { isSignalingUrl, signalingUrlFrom } from "./signaling-list.ts";

test("takes the first entry of a usable list", () => {
  assert.equal(
    signalingUrlFrom(
      '[{"id":"sto","url":"wss://sto.signal.fidant.se/signal"},{"id":"fra","url":"wss://fra.signal.fidant.se/signal"}]',
    ),
    "wss://sto.signal.fidant.se/signal",
  );
});

test("refuses a list that a page could not use", () => {
  const entry = (url: string, id = "sto") => JSON.stringify([{ id, url }]);
  for (const text of [
    "",
    "{}",
    "[]",
    '[{"id":"sto"}]',
    '[{"id":"sto","url":"wss://sto.signal.fidant.se/signal","more":1}]',
    entry("ws://sto.signal.fidant.se/signal"),
    entry("https://sto.signal.fidant.se/signal"),
    entry("wss://sto.signal.fidant.se/"),
    entry("wss://sto.signal.fidant.se/signal?x=1"),
    entry("wss://user@sto.signal.fidant.se/signal"),
    entry("wss://sto.signal.fidant.se:443/signal"),
    entry("wss://STO.signal.fidant.se/signal"),
    entry("wss://sto.signal.fidant.se/signal", "STO"),
    '[{"id":"sto","url":"wss://a.example/signal"},{"id":"sto","url":"wss://b.example/signal"}]',
  ]) {
    assert.throws(() => signalingUrlFrom(text), /^Error: The signaling list /, text);
  }
});

test("accepts only a plain wss://<host>/signal address", () => {
  for (const url of [
    "wss://sto.signal.fidant.se/signal",
    "wss://localhost:8443/signal",
    "wss://127.0.0.1:8443/signal",
  ]) {
    assert.equal(isSignalingUrl(url), true, url);
  }
  for (const url of [
    "",
    "sto.signal.fidant.se",
    "ws://sto.signal.fidant.se/signal",
    "https://sto.signal.fidant.se/signal",
    "wss://sto.signal.fidant.se",
    "wss://sto.signal.fidant.se/",
    "wss://sto.signal.fidant.se/signal/",
    "wss://sto.signal.fidant.se/other",
    "wss://sto.signal.fidant.se/signal?x=1",
    "wss://sto.signal.fidant.se/signal#x",
    "wss://user@sto.signal.fidant.se/signal",
    "wss://user:pass@sto.signal.fidant.se/signal",
    "wss://sto.signal.fidant.se:443/signal",
    "wss://STO.signal.fidant.se/signal",
    " wss://sto.signal.fidant.se/signal",
  ]) {
    assert.equal(isSignalingUrl(url), false, url);
  }
  assert.equal(isSignalingUrl(undefined), false);
  assert.equal(isSignalingUrl(42), false);
});
