import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { signalingUrlFrom } from "@fidant/transfer/signaling-list";
import { signalingUrl } from "./signaling-list.ts";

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
