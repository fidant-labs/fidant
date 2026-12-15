import assert from "node:assert/strict";
import { test } from "node:test";
import { stunOf } from "./stun.ts";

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
