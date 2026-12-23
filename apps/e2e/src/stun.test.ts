import assert from "node:assert/strict";
import { test } from "node:test";
import { stunOf, webkitIceServers } from "./stun.ts";

test("the stun: URL is the local relay's turn: UDP address, not its name or TCP", () => {
  const urls = [
    "turn:localhost:3478?transport=udp",
    "turn:127.0.0.1:3478?transport=tcp",
    "turn:127.0.0.1:3478?transport=udp",
    "turns:localhost:5349?transport=tcp",
  ];
  assert.equal(stunOf([{ urls: urls.slice(0, 1) }, { urls }]), "stun:127.0.0.1:3478");
  assert.equal(stunOf([{ urls: urls.slice(0, 2) }]), undefined);
});

test("WebKit gets the relay's turn: UDP URL by address only, and the stun: URL", (t) => {
  const given: (RTCConfiguration | undefined)[] = [];
  const g = globalThis as { RTCPeerConnection?: unknown };
  const before = g.RTCPeerConnection;
  t.after(() => {
    g.RTCPeerConnection = before;
  });
  g.RTCPeerConnection = class {
    constructor(config?: RTCConfiguration) {
      given.push(config);
    }
    setConfiguration(config?: RTCConfiguration) {
      given.push(config);
    }
  };
  webkitIceServers("stun:127.0.0.1:3478");
  const kept = [
    "turn:127.0.0.1:3478?transport=udp",
    "turn:127.0.0.1:3478?transport=tcp",
    "turns:localhost:5349?transport=tcp",
  ];
  const login = { username: "u", credential: "c" };
  const named = "turn:localhost:3478?transport=udp";
  const pc = new RTCPeerConnection({ iceServers: [{ urls: [named, ...kept], ...login }] });
  pc.setConfiguration({ iceServers: [{ urls: named, ...login }] });
  const stun = { urls: "stun:127.0.0.1:3478" };
  assert.deepEqual(given, [
    { iceServers: [{ urls: kept, ...login }, stun] },
    { iceServers: [stun] },
  ]);
});
