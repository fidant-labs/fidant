import assert from "node:assert/strict";
import { test } from "node:test";
import type { Peer, PeerOptions } from "@fidant/transfer/peer";
import { parseTestHooks, testSeams } from "./test-hooks.ts";

test("no FIDANT_TEST_* variable sets no hook", () => {
  assert.deepEqual(parseTestHooks({ PATH: "/bin", FIDANT_E2E_LARGE: "1" }), {});
});

test("an unknown FIDANT_TEST_* name alone is ignored", () => {
  assert.deepEqual(parseTestHooks({ FIDANT_TEST_TYPO: "1", FIDANT_TEST_OTHER: "" }), {});
});

test("an unknown FIDANT_TEST_* name beside a known one is refused, naming it", () => {
  const result = parseTestHooks({ FIDANT_TEST_STALL_MS: "100", FIDANT_TEST_RELAY: "1" });
  assert.ok("problem" in result);
  assert.match(result.problem, /FIDANT_TEST_RELAY/);
});

test("a removed hook's name is now unknown", () => {
  // FID-591 removed the bind-address and drop-remote hooks; their names are refused beside a
  // known hook like any other unknown name.
  const result = parseTestHooks({
    FIDANT_TEST_STALL_MS: "100",
    FIDANT_TEST_BIND_ADDRESS: "127.0.0.1",
  });
  assert.ok("problem" in result);
  assert.match(result.problem, /FIDANT_TEST_BIND_ADDRESS is not a test setting/);
});

test("each hook takes its one accepted form", () => {
  assert.deepEqual(
    parseTestHooks({
      FIDANT_TEST_STALL_MS: "100",
      FIDANT_TEST_SETUP_TIMEOUT_MS: "60000",
    }),
    { stallMs: 100, setupTimeoutMs: 60000 },
  );
  assert.deepEqual(parseTestHooks({ FIDANT_TEST_STALL_MS: "50" }), { stallMs: 50 });
});

test("a bad value is refused, naming the variable", () => {
  for (const [name, value] of [
    ["FIDANT_TEST_STALL_MS", "49"],
    ["FIDANT_TEST_STALL_MS", "60001"],
    ["FIDANT_TEST_STALL_MS", "1e3"],
    ["FIDANT_TEST_STALL_MS", " 100"],
    ["FIDANT_TEST_STALL_MS", "100.5"],
    ["FIDANT_TEST_SETUP_TIMEOUT_MS", ""],
    ["FIDANT_TEST_SETUP_TIMEOUT_MS", "-100"],
    ["FIDANT_TEST_SETUP_TIMEOUT_MS", "9999999"],
  ] as const) {
    const result = parseTestHooks({ [name]: value });
    assert.ok("problem" in result, `${name}=${value}`);
    assert.match(result.problem, new RegExp(name), `${name}=${value}`);
  }
});

test("without hooks the seams are empty", () => {
  assert.deepEqual(testSeams({}), {});
});

test("the seams carry the stall delay to the peer and the setup timeout to the sender", () => {
  const given: PeerOptions[] = [];
  const peer = {} as Peer;
  const create = (options: PeerOptions) => {
    given.push(options);
    return peer;
  };
  const seams = testSeams({ stallMs: 100, setupTimeoutMs: 2000 }, create);
  assert.equal(seams.rtc, undefined);
  assert.equal(seams.setupTimeoutMs, 2000);
  const options = { linkId: "l", attempt: "a", iceServers: [] } as unknown as PeerOptions;
  assert.equal(seams.createPeer?.(options), peer);
  assert.deepEqual(given, [{ ...options, relayFallbackMs: 100 }]);
  assert.equal(testSeams({ setupTimeoutMs: 2000 }).createPeer, undefined);
});
