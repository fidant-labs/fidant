import assert from "node:assert/strict";
import { test } from "node:test";
import { BUNDLE_NAME, BUNDLE_TYPE, MAX_GROUP_FILES_BYTES, maxTextBundleBytes } from "./bundle.ts";
import { PeerError } from "./peer.ts";
import {
  certificateProblem,
  createRestartWatch,
  endsAttempt,
  endsGroup,
  errorProblem,
  hostGoneAction,
  joinedAction,
  joinsAgain,
  keepsDeadPeer,
  keepsPart,
  onSocketClose,
  onSocketOpen,
  relayFromStart,
  relayRoute,
  resumeAction,
  retriesRefusal,
  takesGate,
  takesOffer,
  takesRefusal,
  turnRefused,
  waitsForRelay,
} from "./receive-guards.ts";
import { MAX_TEXT_BYTES, TEXT_NAME, TEXT_TYPE } from "./text-secret.ts";

test("joinsAgain joins again only for a live attempt the sender's socket still holds", () => {
  assert.equal(joinsAgain({ current: true, hostGone: false, aborted: false }), true);
  assert.equal(joinsAgain({ current: false, hostGone: false, aborted: false }), false);
  assert.equal(joinsAgain({ current: true, hostGone: true, aborted: false }), false);
  assert.equal(joinsAgain({ current: true, hostGone: false, aborted: true }), false);
});

test("takesGate takes a gate for this link only before the channel opens", () => {
  assert.equal(takesGate({ current: true, ourLink: true, channelOpen: false }), true);
  assert.equal(takesGate({ current: true, ourLink: true, channelOpen: true }), false);
  assert.equal(takesGate({ current: false, ourLink: true, channelOpen: false }), false);
  assert.equal(takesGate({ current: true, ourLink: false, channelOpen: false }), false);
});

test("takesRefusal ignores busy, and any refusal after host-gone, once the channel is open", () => {
  const open = { channelOpen: true, hostGone: false };
  assert.equal(takesRefusal(open, "busy"), false);
  for (const reason of ["busy", "drop", "used", "starting"] as const) {
    assert.equal(takesRefusal({ channelOpen: true, hostGone: true }, reason), false, reason);
  }
});

test("takesRefusal still ends the attempt on drop or used after the channel opened", () => {
  const open = { channelOpen: true, hostGone: false };
  assert.equal(takesRefusal(open, "drop"), true);
  assert.equal(takesRefusal(open, "used"), true);
});

test("takesRefusal takes every refusal before the channel opens, busy included", () => {
  for (const hostGone of [false, true]) {
    for (const reason of ["busy", "drop", "used", "starting"] as const) {
      assert.equal(takesRefusal({ channelOpen: false, hostGone }, reason), true, reason);
    }
  }
});

test("joinedAction pairs, hands a repeat to the peer, or ignores another or an ended attempt", () => {
  assert.equal(joinedAction({ current: true, ours: true, hasPeer: false }), "pair");
  assert.equal(joinedAction({ current: true, ours: true, hasPeer: true }), "rejoin");
  assert.equal(joinedAction({ current: true, ours: false, hasPeer: true }), "ignore");
  assert.equal(joinedAction({ current: false, ours: true, hasPeer: true }), "ignore");
  assert.equal(joinedAction({ current: false, ours: true, hasPeer: false }), "ignore");
});

test("onSocketClose takes the attempt back while an unsent token is held", () => {
  for (const channelOpen of [false, true]) {
    for (const answered of [false, true]) {
      assert.equal(
        onSocketClose({ channelOpen, aborted: false, answered, hasToken: true }),
        "resume",
      );
    }
  }
});

test("onSocketClose goes on as before 0033 without a token", () => {
  const open = { channelOpen: true, answered: true, hasToken: false };
  assert.equal(onSocketClose({ ...open, aborted: false }), "close");
  assert.equal(onSocketClose({ ...open, aborted: true }), "lost");
  const before = { channelOpen: false, aborted: false, hasToken: false };
  assert.equal(onSocketClose({ ...before, answered: true }), "lost");
  assert.equal(onSocketClose({ ...before, answered: false }), "restart");
});

test("onSocketClose ends an open attempt whose peer already dropped, token or not", () => {
  assert.equal(
    onSocketClose({ channelOpen: true, aborted: true, answered: true, hasToken: true }),
    "lost",
  );
});

test("onSocketOpen sends resume with a token, and never gate or join after the channel opened", () => {
  assert.equal(onSocketOpen({ channelOpen: true, hasToken: true }), "resume");
  assert.equal(onSocketOpen({ channelOpen: false, hasToken: true }), "resume");
  assert.equal(onSocketOpen({ channelOpen: true, hasToken: false }), "none");
  assert.equal(onSocketOpen({ channelOpen: false, hasToken: false }), "ask");
});

test("resumeAction keeps each token, and joins again only while a stall's restart is pending", () => {
  const ours = { current: true, ours: true, token: true };
  assert.equal(resumeAction({ ...ours, waiting: false, restartPending: false }), "keep");
  assert.equal(resumeAction({ ...ours, waiting: true, restartPending: false }), "keep");
  assert.equal(resumeAction({ ...ours, waiting: true, restartPending: true }), "keep-and-join");
  // The stall came before the socket's close: its `join` went onto the dead socket, and the
  // restart is still pending when the resume answer arrives.
  assert.equal(resumeAction({ ...ours, waiting: false, restartPending: true }), "keep");
});

test("a stall before its socket's close still joins again once the resume answers", () => {
  const watch = createRestartWatch();
  // The connection stalls while the page does not know its socket died: the join goes out at once.
  assert.equal(watch.stalled(false), true);
  // The close arrives, the page waits, and the server answers the new socket's `resume`.
  const ours = { current: true, ours: true, token: true };
  assert.equal(
    resumeAction({ ...ours, waiting: true, restartPending: watch.pending }),
    "keep-and-join",
  );
  // A stall while waiting joins only after the answer; connected ends the wait for a restart.
  assert.equal(watch.stalled(true), false);
  watch.connected();
  assert.equal(watch.pending, false);
  assert.equal(resumeAction({ ...ours, waiting: true, restartPending: watch.pending }), "keep");
});

test("resumeAction takes a refusal only as the answer to this page's resume", () => {
  const refused = { current: true, ours: true, token: false, restartPending: true };
  assert.equal(resumeAction({ ...refused, waiting: true }), "refused");
  assert.equal(resumeAction({ ...refused, waiting: false }), "ignore");
});

test("resumeAction ignores another link or attempt, and an ended attempt", () => {
  for (const token of [false, true]) {
    const base = { token, waiting: true, restartPending: true };
    assert.equal(resumeAction({ ...base, current: true, ours: false }), "ignore");
    assert.equal(resumeAction({ ...base, current: false, ours: true }), "ignore");
  }
});

test("takesRefusal ignores every refusal while joining again, a drop after the turn included", () => {
  for (const reason of ["busy", "drop", "used", "starting", "turn"] as const) {
    assert.equal(
      takesRefusal({ channelOpen: true, hostGone: false, rejoining: true }, reason),
      false,
      reason,
    );
  }
  assert.equal(
    takesRefusal({ channelOpen: true, hostGone: false, rejoining: false }, "drop"),
    true,
  );
});

test("endsAttempt holds back the grace timer and a lost socket only while joining again", () => {
  assert.equal(endsAttempt({ rejoining: true }), false);
  assert.equal(endsAttempt({ rejoining: false }), true);
  assert.equal(endsAttempt({}), true);
});

test("onSocketClose parks a request's join again on a new socket, unless the page answered", () => {
  const parked = { channelOpen: false, aborted: false, answered: false, hasToken: false };
  assert.equal(onSocketClose({ ...parked, parked: true }), "repark");
  assert.equal(onSocketClose({ ...parked, parked: false }), "restart");
  assert.equal(onSocketClose({ ...parked, answered: true, parked: true }), "lost");
});

test("retriesRefusal joins again after starting, and after busy only while parked", () => {
  assert.equal(retriesRefusal({}, "starting"), true);
  assert.equal(retriesRefusal({ parked: true }, "busy"), true);
  assert.equal(retriesRefusal({ parked: false }, "busy"), false);
  for (const reason of ["unknown", "used", "drop"] as const) {
    assert.equal(retriesRefusal({ parked: true }, reason), false, reason);
  }
});

test("errorProblem reads bad-message to a parked join as a server from before 0074", () => {
  assert.equal(errorProblem({ parked: true, channelOpen: false }, "bad-message"), "oldServer");
  assert.equal(errorProblem({ parked: true, channelOpen: false }, "already-joined"), "server");
  assert.equal(errorProblem({ parked: false, channelOpen: false }, "bad-message"), "server");
  assert.equal(errorProblem({ channelOpen: true }, "bad-message"), undefined);
});

test("hostGoneAction parks an attempt that waits again until the file arrives, and ends any other", () => {
  const before = { receiving: false, aborted: false };
  assert.equal(hostGoneAction({ ...before, waits: true }), "repark");
  assert.equal(hostGoneAction({ ...before, waits: false }), "end");
  for (const waits of [true, false]) {
    assert.equal(hostGoneAction({ receiving: true, aborted: false, waits }), "remember");
    assert.equal(hostGoneAction({ receiving: true, aborted: true, waits }), "end");
  }
});

test("relayRoute reads the first relay of a pairing as the key and queues the rest until the peer", () => {
  assert.equal(relayRoute({ awaitingKey: true, pairing: false }), "key");
  assert.equal(relayRoute({ awaitingKey: false, pairing: true }), "queue");
  assert.equal(relayRoute({ awaitingKey: false, pairing: false }), "peer");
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

test("certificateProblem says the browser can't connect only when it lacks what a connection needs", () => {
  assert.equal(certificateProblem(new PeerError("unsupported", "no RTCPeerConnection")), "browser");
  assert.equal(certificateProblem(new PeerError("setup-failed", "createOffer")), "certificate");
  assert.equal(certificateProblem(new DOMException("busy", "OperationError")), "certificate");
  assert.equal(certificateProblem(undefined), "certificate");
});

test("endsGroup ends collecting only on an end every later pairing would meet", () => {
  for (const end of [
    { type: "error", problem: "old-server" },
    { type: "error", problem: "browser" },
    { type: "failed", reason: "outdated" },
  ] as const) {
    assert.equal(endsGroup(end), true);
  }
  for (const end of [
    { type: "error", problem: "server" },
    { type: "error", problem: "lost" },
    { type: "error", problem: "certificate" },
    { type: "error", problem: "save" },
    { type: "failed", reason: "too-slow" },
    { type: "failed", reason: "peer-outdated" },
    { type: "failed", reason: "mismatch" },
    { type: "declined" },
    { type: "received" },
  ] as const) {
    assert.equal(endsGroup(end), false);
  }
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

test("keepsPart keeps a part only on an end whose Try again continues it", () => {
  for (const end of [
    { type: "stopped" },
    { type: "failed", reason: "checksum" },
    { type: "failed", reason: "mismatch" },
    { type: "failed", reason: "too-big" },
    { type: "error", problem: "lost" },
    { type: "error", problem: "left" },
    { type: "error", problem: "unknown" },
    { type: "error", problem: "bad-key" },
    { type: "error", problem: "busy" },
    { type: "error", problem: "server" },
    { type: "error", problem: "taken" },
    { type: "error", problem: "certificate" },
    { type: "error", problem: "save" },
  ] as const) {
    assert.equal(keepsPart(end, false), true, JSON.stringify(end));
    assert.equal(keepsPart(end, true), end.type !== "error" || end.problem !== "left");
  }
  for (const end of [
    { type: "received" },
    { type: "declined" },
    { type: "failed", reason: "outdated" },
    { type: "failed", reason: "peer-outdated" },
    { type: "error", problem: "browser" },
    { type: "error", problem: "differs" },
    { type: "error", problem: "no-number" },
    { type: "error", problem: "used" },
    { type: "error", problem: "check" },
    { type: "error", problem: "unbound" },
    { type: "error", problem: "old-server" },
    { type: "error", problem: "connect" },
  ] as const) {
    assert.equal(keepsPart(end, false), false, JSON.stringify(end));
    assert.equal(keepsPart(end, true), false, JSON.stringify(end));
  }
});
