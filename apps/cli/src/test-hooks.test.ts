import assert from "node:assert/strict";
import { test } from "node:test";
import type { Peer, PeerOptions } from "@fidant/transfer/peer";
import { parseTestHooks, testRtc, testSeams } from "./test-hooks.ts";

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

test("each hook takes its one accepted form", () => {
  assert.deepEqual(
    parseTestHooks({
      FIDANT_TEST_BIND_ADDRESS: "127.0.0.1",
      FIDANT_TEST_DROP_REMOTE: "direct",
      FIDANT_TEST_STALL_MS: "100",
      FIDANT_TEST_SETUP_TIMEOUT_MS: "60000",
    }),
    { bindAddress: "127.0.0.1", dropRemote: "direct", stallMs: 100, setupTimeoutMs: 60000 },
  );
  assert.deepEqual(parseTestHooks({ FIDANT_TEST_STALL_MS: "50" }), { stallMs: 50 });
});

test("a bad value is refused, naming the variable", () => {
  for (const [name, value] of [
    ["FIDANT_TEST_BIND_ADDRESS", "0.0.0.0"],
    ["FIDANT_TEST_BIND_ADDRESS", "192.168.1.2"],
    ["FIDANT_TEST_BIND_ADDRESS", ""],
    ["FIDANT_TEST_DROP_REMOTE", "all"],
    ["FIDANT_TEST_DROP_REMOTE", ""],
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

type Added = Array<RTCIceCandidateInit | undefined>;

/** A stand-in for node-datachannel's class that records its config and the candidates it took. */
function fakeBase() {
  const configs: RTCConfiguration[] = [];
  const added: Added = [];
  class Base {
    constructor(config: RTCConfiguration = {}) {
      configs.push(config);
    }
    async addIceCandidate(candidate?: RTCIceCandidateInit) {
      added.push(candidate);
    }
  }
  const base = Object.assign(Base, {
    generateCertificate: async () => ({}) as RTCCertificate,
  }) as unknown as typeof RTCPeerConnection;
  return { base, configs, added };
}

const host = { candidate: "candidate:1 1 UDP 2122317823 192.168.1.2 50000 typ host", sdpMid: "0" };
const srflx = {
  candidate: "candidate:2 1 UDP 1686109951 127.0.0.1 50001 typ srflx raddr 0.0.0.0 rport 0",
  sdpMid: "0",
};
const relay = {
  candidate: "candidate:3 1 UDP 41885439 127.0.0.1 50002 typ relay raddr 0.0.0.0 rport 0",
  sdpMid: "0",
};
const stun = [{ urls: ["stun:127.0.0.1:3478"] }];
const turn = [
  { urls: ["stun:127.0.0.1:3478"] },
  { urls: ["turn:127.0.0.1:3478?transport=udp"], username: "u", credential: "c" },
];

async function addAll(pc: RTCPeerConnection) {
  for (const candidate of [host, srflx, relay]) {
    await pc.addIceCandidate(candidate);
  }
  await pc.addIceCandidate(null);
}

test("without hooks the class is the one it was given", () => {
  const { base } = fakeBase();
  assert.equal(testRtc(base, {}), base);
  assert.deepEqual(testSeams({}, base), {});
});

test("dropping direct candidates ignores all of them without TURN and only srflx with it", async () => {
  const { base, added } = fakeBase();
  const Rtc = testRtc(base, { dropRemote: "direct" });
  assert.equal(Rtc.generateCertificate, base.generateCertificate);

  await addAll(new Rtc({ iceServers: stun }));
  assert.deepEqual(added, [undefined], "only the end of candidates goes through");

  added.length = 0;
  await addAll(new Rtc({ iceServers: turn }));
  assert.deepEqual(added, [host, relay, undefined]);
});

test("the bind address goes into the config, which keeps everything else", async () => {
  const { base, configs, added } = fakeBase();
  const Rtc = testRtc(base, { bindAddress: "127.0.0.1" });
  const pc = new Rtc({ iceServers: stun, iceTransportPolicy: "all" });
  assert.deepEqual(configs, [
    { iceServers: stun, iceTransportPolicy: "all", bindAddress: "127.0.0.1" },
  ]);
  await addAll(pc);
  assert.deepEqual(added, [host, srflx, relay, undefined], "no candidate dropped without the hook");
});

test("the seams carry the stall delay to the peer and the setup timeout to the sender", () => {
  const { base } = fakeBase();
  const given: PeerOptions[] = [];
  const peer = {} as Peer;
  const create = (options: PeerOptions) => {
    given.push(options);
    return peer;
  };
  const seams = testSeams({ stallMs: 100, setupTimeoutMs: 2000 }, base, create);
  assert.equal(seams.rtc, undefined);
  assert.equal(seams.setupTimeoutMs, 2000);
  const options = { linkId: "l", attempt: "a", iceServers: [] } as unknown as PeerOptions;
  assert.equal(seams.createPeer?.(options), peer);
  assert.deepEqual(given, [{ ...options, relayFallbackMs: 100 }]);
  assert.equal(testSeams({ dropRemote: "direct" }, base).createPeer, undefined);
  assert.ok(testSeams({ dropRemote: "direct" }, base).rtc);
});
