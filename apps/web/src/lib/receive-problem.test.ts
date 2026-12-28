import assert from "node:assert/strict";
import { test } from "node:test";
import { networkProblem, peerLostProblem, refusedProblem } from "./receive-problem.ts";

test("peerLostProblem says couldn't connect until the channel opened", () => {
  const relayRefused = false;
  assert.equal(peerLostProblem({ channelOpen: false, receiving: false, relayRefused }), "connect");
  assert.equal(peerLostProblem({ channelOpen: true, receiving: false, relayRefused }), "lost");
  assert.equal(
    peerLostProblem({ channelOpen: true, receiving: true, relayRefused }),
    "lostReceiving",
  );
});

test("peerLostProblem blames a refused relay only after a stall, while the channel never opened", () => {
  const relayRefused = true;
  assert.equal(peerLostProblem({ channelOpen: false, receiving: false, relayRefused }), "connect");
  assert.equal(
    peerLostProblem({ channelOpen: false, receiving: false, relayRefused, stalled: true }),
    "noRelay",
  );
  assert.equal(
    peerLostProblem({ channelOpen: false, receiving: false, relayRefused: false, stalled: true }),
    "connect",
  );
  assert.equal(peerLostProblem({ channelOpen: true, receiving: false, relayRefused }), "lost");
  assert.equal(
    peerLostProblem({ channelOpen: true, receiving: true, relayRefused }),
    "lostReceiving",
  );
});

test("peerLostProblem says Try again continues while the attempt holds a kept part", () => {
  const relayRefused = false;
  assert.equal(
    peerLostProblem({ channelOpen: true, receiving: false, resuming: true, relayRefused }),
    "lostReceiving",
  );
  assert.equal(
    peerLostProblem({ channelOpen: false, receiving: false, resuming: true, relayRefused }),
    "connect",
  );
  assert.equal(
    peerLostProblem({
      channelOpen: false,
      receiving: false,
      resuming: true,
      relayRefused: true,
      stalled: true,
    }),
    "noRelay",
  );
});

test("refusedProblem offers Try again for a busy link only while a part is kept", () => {
  assert.deepEqual(refusedProblem("busy", true), { s: "failed", problem: "senderBusy" });
  assert.deepEqual(refusedProblem("busy", false), { s: "refused", problem: "busy" });
  assert.deepEqual(refusedProblem("used", true), { s: "refused", problem: "used" });
});

test("refusedProblem offers Try again for an unknown link, whose sender may be back soon", () => {
  assert.deepEqual(refusedProblem("unknown", false), { s: "failed", problem: "unknown" });
  assert.deepEqual(refusedProblem("unknown", true), { s: "failed", problem: "unknown" });
});

test("peerLostProblem says the numbers differed once the recipient said so", () => {
  const attempt = { channelOpen: true, receiving: false, resuming: true, relayRefused: false };
  assert.equal(peerLostProblem({ ...attempt, saidDiffers: true }), "differed");
  assert.equal(peerLostProblem({ ...attempt, saidDiffers: false }), "lostReceiving");
});

test("an offline device explains only the problems that a network can cause", () => {
  for (const problem of ["connect", "noRelay", "server", "lost", "offline"] as const) {
    assert.equal(networkProblem(problem), "offline", problem);
  }
  assert.equal(networkProblem("lostReceiving"), "receiving");
  assert.equal(networkProblem("offlineReceiving"), "receiving");
  // Someone answered, or the page itself failed.
  for (const problem of [
    "unknown",
    "used",
    "senderBusy",
    "differed",
    "save",
    "checksum",
  ] as const) {
    assert.equal(networkProblem(problem), undefined, problem);
  }
});
