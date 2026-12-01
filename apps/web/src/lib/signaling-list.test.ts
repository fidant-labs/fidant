import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { signalingUrlFrom } from "@fidant/transfer/signaling-list";
import { buildSignals, signalingUrl } from "./signaling-list.ts";

test("the committed list names the Stockholm signaling server", () => {
  const text = readFileSync(new URL("../../signals.json", import.meta.url), "utf8");
  assert.deepEqual(JSON.parse(text), [{ id: "sto", url: "wss://sto.signal.fidant.se/signal" }]);
  assert.equal(signalingUrlFrom(text), "wss://sto.signal.fidant.se/signal");
});

test("a page uses its own host unless the build named a server", () => {
  assert.equal(signalingUrl("", "localhost:8443"), "wss://localhost:8443/signal");
  assert.equal(signalingUrl("", "fidant.se"), "wss://fidant.se/signal");
  assert.equal(
    signalingUrl("wss://sto.signal.fidant.se/signal", "fidant.se"),
    "wss://sto.signal.fidant.se/signal",
  );
});

test("a build with a list publishes it and takes its first address", () => {
  const text = readFileSync(new URL("../../signals.json", import.meta.url), "utf8");
  const built = buildSignals(text);
  assert.equal(built.url, "wss://sto.signal.fidant.se/signal");
  assert.deepEqual(JSON.parse(built.file ?? ""), JSON.parse(text));
});

test("a build without a list publishes none and uses the page's host", () => {
  assert.deepEqual(buildSignals(undefined), { url: "", file: undefined });
});

test("a build refuses a list a page could not use, and publishes nothing", () => {
  assert.throws(() => buildSignals("[]"), /non-empty array/);
  assert.throws(() => buildSignals('[{"id":"sto","url":"ws://x/signal"}]'), /plain wss/);
});
