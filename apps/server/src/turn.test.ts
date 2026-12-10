import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIceServers } from "@fidant/protocol";
import { iceServersFor, turnCredentials } from "./turn.ts";

const ipv6Stun = "stun:[2a05:d016:1f3:8a00:1234:5678:9abc:def0]:3478";
const relayUrls = [
  "stun:relay.test:3478",
  "turn:relay.test:3478?transport=udp",
  "turns:relay.test:443?transport=tcp",
  ipv6Stun,
];

test("mints coturn REST credentials that expire in 5 minutes", () => {
  // printf 1700000300 | openssl dgst -sha1 -hmac test-secret -binary | base64
  const fromOpenssl = "vfUuvOythRV/eOwOeQIRXFA7Gn0=";
  assert.deepEqual(turnCredentials("test-secret", 1_700_000_000_123), {
    username: "1700000300",
    credential: fromOpenssl,
  });
});

test("adds a label to the username, which coturn checks with the rest of it", () => {
  // printf 1700000300:probe | openssl dgst -sha1 -hmac test-secret -binary | base64
  const fromOpenssl = "ubv0JVKpypWCxEDBRu/bsN7A+10=";
  assert.deepEqual(turnCredentials("test-secret", 1_700_000_000_123, "probe"), {
    username: "1700000300:probe",
    credential: fromOpenssl,
  });
});

test("hands a relay's URLs with fresh credentials when the sender allows it", () => {
  const ice = { urls: relayUrls, secret: "test-secret" };
  assert.deepEqual(iceServersFor(ice, 1_700_000_000_123, true), [
    { urls: relayUrls, ...turnCredentials("test-secret", 1_700_000_000_123) },
  ]);
});

test("hands only a relay's STUN URLs, with no credentials, when the sender refuses TURN", () => {
  const servers = iceServersFor({ urls: relayUrls, secret: "test-secret" }, 0, false);
  assert.deepEqual(servers, [{ urls: ["stun:relay.test:3478", ipv6Stun] }]);
  assert.deepEqual(parseIceServers(JSON.parse(JSON.stringify(servers))), servers);
});

test("hands no ICE servers when the sender refuses TURN and there is no STUN URL", () => {
  const ice = { urls: ["turn:a:3478?transport=udp", "turns:a:5349"], secret: "test-secret" };
  assert.deepEqual(iceServersFor(ice, 0, false), []);
});
