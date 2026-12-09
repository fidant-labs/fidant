import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUNDLE_NAME,
  BUNDLE_TYPE,
  MAX_GROUP_FILES_BYTES,
  maxTextBundleBytes,
} from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { PeerError } from "@fidant/transfer/peer";
import { MAX_TEXT_BYTES, TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import {
  answersChoices,
  certificateProblem,
  endsGroup,
  keepsDeadPeer,
  keepsPart,
  peerLostProblem,
  refusedProblem,
  relayFromStart,
  takesOffer,
  turnRefused,
  waitsForRelay,
} from "./receive-problem.ts";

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
  assert.deepEqual(refusedProblem("unknown", true), { s: "refused", problem: "unknown" });
});

test("keepsPart keeps a part until the attempt ends, then only on a failure Try again continues", () => {
  const ended = true;
  assert.equal(keepsPart({ ended: false }), true);
  assert.equal(keepsPart({ ended, ending: { s: "failed", problem: "lostReceiving" } }), true);
  assert.equal(keepsPart({ ended, ending: { s: "failed", problem: "senderBusy" } }), true);
  assert.equal(keepsPart({ ended, ending: { s: "failed", problem: "browser" } }), false);
  assert.equal(keepsPart({ ended, ending: { s: "failed", problem: "differed" } }), false);
  assert.equal(keepsPart({ ended, ending: { s: "refused", problem: "used" } }), false);
  assert.equal(keepsPart({ ended, ending: { s: "declined" } }), false);
  assert.equal(keepsPart({ ended }), false);
});

test("keepsPart keeps nothing once the recipient said the numbers differ", () => {
  assert.equal(keepsPart({ ended: false, saidDiffers: true }), false);
  const lost = { s: "failed", problem: "lostReceiving" } as const;
  assert.equal(keepsPart({ ended: true, saidDiffers: true, ending: lost }), false);
});

test("keepsPart keeps nothing once a bundle's manifest shows a text", () => {
  const lost = { s: "failed", problem: "lostReceiving" } as const;
  assert.equal(keepsPart({ ended: false, text: true }), false);
  assert.equal(keepsPart({ ended: true, text: true, ending: lost }), false);
  assert.equal(keepsPart({ ended: true, text: false, ending: lost }), true);
});

test("peerLostProblem says the numbers differed once the recipient said so", () => {
  const attempt = { channelOpen: true, receiving: false, resuming: true, relayRefused: false };
  assert.equal(peerLostProblem({ ...attempt, saidDiffers: true }), "differed");
  assert.equal(peerLostProblem({ ...attempt, saidDiffers: false }), "lostReceiving");
});

test("certificateProblem says the browser can't connect only when it lacks what a connection needs", () => {
  assert.equal(certificateProblem(new PeerError("unsupported", "no RTCPeerConnection")), "browser");
  assert.equal(certificateProblem(new PeerError("setup-failed", "createOffer")), "connect");
  assert.equal(certificateProblem(new DOMException("busy", "OperationError")), "connect");
  assert.equal(certificateProblem(undefined), "connect");
});

test("waitsForRelay only when a relay is up and the channel never opened", () => {
  assert.equal(waitsForRelay({ relayUp: true, channelOpen: false }), true);
  assert.equal(waitsForRelay({ relayUp: true, channelOpen: true }), false);
  assert.equal(waitsForRelay({ channelOpen: false }), false);
});

test("turnRefused restarts a bounded number of times before the channel opens", () => {
  for (const restarts of [0, 3]) {
    assert.equal(turnRefused({ channelOpen: false }, restarts, 4), "restart");
  }
  assert.equal(turnRefused({ channelOpen: false }, 4, 4), "fail");
  // The safety number doesn't change it before the channel opens.
  assert.equal(turnRefused({ channelOpen: false, check: true }, 0, 4), "restart");
});

test("turnRefused joins again once the channel is open, within the same bound", () => {
  for (const restarts of [0, 3]) {
    assert.equal(turnRefused({ channelOpen: true }, restarts, 4), "rejoin");
    assert.equal(turnRefused({ channelOpen: true, check: false }, restarts, 4), "rejoin");
  }
  assert.equal(turnRefused({ channelOpen: true }, 4, 4), "fail");
});

test("turnRefused never joins again with the safety number on or while already joining again", () => {
  for (const restarts of [0, 4]) {
    assert.equal(turnRefused({ channelOpen: true, check: true }, restarts, 4), "ignore");
    assert.equal(turnRefused({ channelOpen: true, rejoining: true }, restarts, 4), "ignore");
  }
});

test("keepsDeadPeer holds only while asking and the channel never opened", () => {
  assert.equal(keepsDeadPeer({ asking: true, channelOpen: false }), true);
  assert.equal(keepsDeadPeer({ asking: true, channelOpen: true }), false);
  assert.equal(keepsDeadPeer({ channelOpen: false }), false);
});

test("relayFromStart only after a grant, on this attempt or earlier on the page", () => {
  assert.equal(relayFromStart({ turn: true, turnRestarts: 0, granted: false }), false);
  assert.equal(relayFromStart({ turn: true, turnRestarts: 1, granted: false }), true);
  assert.equal(relayFromStart({ turn: true, turnRestarts: 0, granted: true }), true);
  assert.equal(relayFromStart({ turn: false, turnRestarts: 1, granted: true }), false);
});

test("takesOffer takes only a bundle no larger than its texts and files can be", () => {
  const one = [{ kind: "text" as const, label: "Dish" }];
  const two = [...one, { kind: "text" as const, label: "Drink" }];
  const bundle = { name: BUNDLE_NAME, type: BUNDLE_TYPE };
  // A plain text answer no longer counts (decision 0114 point 5).
  assert.equal(takesOffer(one, { name: TEXT_NAME, type: TEXT_TYPE, size: 10 }), false);
  assert.equal(takesOffer(one, { ...bundle, size: maxTextBundleBytes(1) }), true);
  assert.equal(takesOffer(one, { ...bundle, size: maxTextBundleBytes(1) + 1 }), false);
  assert.equal(takesOffer(two, { ...bundle, size: 2 * MAX_TEXT_BYTES }), true);
  assert.equal(takesOffer(two, { ...bundle, size: 2 ** 30 }), false);
  // A file field adds MAX_GROUP_FILES_BYTES (decision 0116 point 2).
  const photo = [...one, { kind: "file" as const, label: "Photo" }];
  const most = maxTextBundleBytes(2) + MAX_GROUP_FILES_BYTES;
  assert.equal(takesOffer(photo, { ...bundle, size: most }), true);
  assert.equal(takesOffer(photo, { ...bundle, size: most + 1 }), false);
  // A one-person form of one file field takes the same cap (decision 0121 point 1).
  const file = [{ kind: "file" as const, label: "Contract" }];
  const cap = maxTextBundleBytes(1) + MAX_GROUP_FILES_BYTES;
  assert.equal(takesOffer(file, { ...bundle, size: cap }), true);
  assert.equal(takesOffer(file, { ...bundle, size: cap + 1 }), false);
});

test("endsGroup ends collecting only on a problem every later pairing would meet", () => {
  for (const problem of ["oldServer", "browser", "outdated"] as const) {
    assert.equal(endsGroup(problem), true);
  }
  for (const problem of ["used", "busy", "offline", "lost", "mismatch", "server"] as const) {
    assert.equal(endsGroup(problem), false);
  }
});

test("answersChoices refuses a choice answer its field doesn't allow, and checks only choices", async () => {
  const one: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M", "L"] };
  const several: Field = { ...one, label: "Extras", multi: true };
  const note: Field = { kind: "text", label: "Note" };
  const text = (s: string) => new Blob([s]);
  assert.equal(await answersChoices([one], [text("M")]), true);
  assert.equal(await answersChoices([one], [text("S\nM")]), false);
  assert.equal(await answersChoices([one], [text("XL")]), false);
  assert.equal(await answersChoices([one], [text("")]), false);
  assert.equal(await answersChoices([one], []), false);
  assert.equal(await answersChoices([note, several], [text("anything"), text("S\nL")]), true);
  assert.equal(await answersChoices([note, several], [text("anything"), text("L\nS")]), false);
  assert.equal(await answersChoices([note], [text("S\nS\nS")]), true);
});
