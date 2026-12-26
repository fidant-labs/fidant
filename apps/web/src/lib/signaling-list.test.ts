import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { connectSignaling } from "@fidant/transfer/signaling-client";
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
  const relays = readFileSync(new URL("../../../server/relays.json", import.meta.url), "utf8");
  const built = buildSignals(text, () => relays);
  assert.equal(built.url, "wss://sto.signal.fidant.se/signal");
  assert.deepEqual(JSON.parse(built.file ?? ""), JSON.parse(text));
  assert.deepEqual(built.relays, [
    "stun:sto.relay.fidant.se:3478",
    "turn:sto.relay.fidant.se:3478?transport=udp",
    "turns:sto.relay.fidant.se:443?transport=tcp",
  ]);
  assert.deepEqual(buildSignals(text, () => "[]").relays, [], "no relay: none is taken");
});

test("a page drops a STUN server its build doesn't name and keeps the named one", (t) => {
  const socket = new EventTarget();
  t.mock.method(globalThis, "WebSocket", function WebSocket() {
    return socket;
  });
  const signals = readFileSync(new URL("../../signals.json", import.meta.url), "utf8");
  const relays = readFileSync(new URL("../../../server/relays.json", import.meta.url), "utf8");
  const { url, relays: relayUrls } = buildSignals(signals, () => relays);
  const taken: unknown[] = [];
  connectSignaling({ url, relayUrls }).subscribe((message) => {
    taken.push(message.t === "joined" && message.iceServers);
  });
  const named = { urls: ["stun:sto.relay.fidant.se:3478"] };
  const iceServers = [{ urls: ["stun:evil.test:3478"] }, named];
  const id = "A".repeat(22);
  const data = JSON.stringify({ t: "joined", link: id, attempt: id, iceServers, turn: false });
  socket.dispatchEvent(Object.assign(new Event("message"), { data }));
  assert.deepEqual(taken, [[named]]);
});

test("a build without a list publishes none and uses the page's host", () => {
  const relays = () => assert.fail("the relay list is not read");
  assert.deepEqual(buildSignals(undefined, relays), {
    url: "",
    file: undefined,
    relays: undefined,
  });
});

test("a build refuses a list a page could not use, and publishes nothing", () => {
  assert.throws(() => buildSignals("[]", () => "[]"), /non-empty array/);
  assert.throws(
    () => buildSignals('[{"id":"sto","url":"ws://x/signal"}]', () => "[]"),
    /plain wss/,
  );
});
