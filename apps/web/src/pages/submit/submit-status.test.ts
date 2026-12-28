import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECK_ATTEMPTS,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  LINK_CLOSED,
  type Recipient,
  type RecipientError,
  type SenderAction,
  type SenderState,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
  update,
} from "@fidant/transfer/sender-state";
import { transfer } from "../../i18n/site-transfer-en.ts";
import { arrivalOf, problemOf, statusOf } from "./submit-status.ts";

const t = transfer.submit;
const base = { name: "x", linkId: "l", secret: "s", url: "u", bytesSent: 0 };
const failed = (error: RecipientError): Recipient => ({
  ...base,
  status: "failed",
  error,
  locked: true,
});
const declined: Recipient = { ...base, status: "declined" };

const cases = [
  ["declined", (u: boolean) => statusOf(declined, t, u)],
  ["failed", (u: boolean) => problemOf(failed(CHECKSUM_MISMATCH), t, u)],
  ["unsendable", (u: boolean) => problemOf(failed(TOO_SMALL_FOR_TEXT), t, u)],
  ["tooSlow", (u: boolean) => problemOf(failed(TOO_SLOW), t, u)],
  ["tooSlowOrBig", (u: boolean) => problemOf(failed(TOO_SLOW), t, u, true)],
] as const;

for (const [key, said] of cases) {
  test(`${key} keeps its retry sentence unless the link is used up`, () => {
    // Its advice about the files' size starts a line of its own.
    const nothing = key.startsWith("tooSlow") ? ` ${t.status.nothingDelivered}` : "";
    const ended = `${t.status[key]}${nothing}${key === "tooSlowOrBig" ? "\n" : " "}`;
    assert.equal(said(false), `${ended}${t.status.next[key]}`);
    assert.equal(said(true), `${ended}${t.status.usedUp(CHECK_ATTEMPTS)}`);
  });
}

const linkId = "l";
const joined = (attempt: string, turn = true): SenderAction => ({
  type: "joined",
  linkId,
  attempt,
  iceServers: [],
  turn,
  allowRelay: turn,
});
const link = { linkId, secret: "s", url: "u" };
const add: SenderAction = { type: "add", link, name: "x", jobKey: "key" };
const on = (type: "channel-open" | "end-sent" | "dropped" | "declined" | "stalled" | "left") =>
  ({ type, linkId }) as SenderAction;
const sending = [on("channel-open"), { type: "accepted", linkId } as const];
const after = (state: SenderState, ...actions: SenderAction[]) =>
  actions.reduce((now, action) => update(now, action).state, state);
const hosted = after({ recipients: [] }, add);
const lost = after(hosted, joined("A"), ...sending, on("end-sent"), on("dropped"));

const left = { type: "timeout", linkId } as const;
const used = { type: "used-up", linkId } as const;
const later: [when: string, actions: SenderAction[], says: "unconfirmed" | "earlier"][] = [
  ["it is interrupted", [], "unconfirmed"],
  ["the link is used up by that try", [used], "unconfirmed"],
  ["it connects again", [joined("B")], "earlier"],
  ["it waits after that", [joined("B"), left], "earlier"],
  ["it is connected again", [joined("B"), on("channel-open")], "earlier"],
  ["it is sent again", [joined("B"), ...sending], "earlier"],
  ["it is cut again", [joined("B"), ...sending, on("end-sent"), on("dropped")], "earlier"],
  ["the next try is declined", [joined("B"), on("channel-open"), on("declined")], "earlier"],
  ["the next try takes too long", [joined("B"), ...sending, on("declined")], "earlier"],
  ["a later try uses up the link", [joined("B"), left, used], "earlier"],
];
for (const [when, actions, says] of later) {
  test(`once all of it went out without a receipt, it may have arrived while ${when}`, () => {
    assert.equal(arrivalOf(after(lost, ...actions).recipients[0], t), t.status[says]);
  });
}

test("the relay question and a stopped try don't say that nothing was delivered when it may have been", () => {
  const [asking] = after(
    lost,
    joined("B", false),
    { type: "turn-up", linkId, attempt: "B" },
    on("stalled"),
  ).recipients;
  assert.notEqual(asking?.ask, undefined);
  assert.equal(problemOf(asking, t, false), t.status.askAgain);
  const [slow] = after(lost, joined("B"), ...sending, on("declined")).recipients;
  assert.equal(problemOf(slow, t, false), `${t.status.tooSlow} ${t.status.next.tooSlow}`);
});

test("a used-up link asks for a new submission only if the last one didn't arrive, when it may have", () => {
  const { usedUp, usedUpUnconfirmed, declined: refused } = t.status;
  const [none] = after(hosted, joined("A"), left, used).recipients;
  assert.equal(problemOf(none, t, true), usedUp(CHECK_ATTEMPTS));
  const [maybe] = after(lost, joined("B"), left, used).recipients;
  assert.equal(problemOf(maybe, t, true), usedUpUnconfirmed(CHECK_ATTEMPTS));
  const again = { ...declined, unconfirmed: true } as const;
  assert.equal(statusOf(again, t, true), `${refused} ${usedUpUnconfirmed(CHECK_ATTEMPTS)}`);
});

test("nothing says that it may have arrived before all of it went out, once it was delivered or for a new answer", () => {
  const cut = after(hosted, joined("A"), ...sending, on("dropped"));
  assert.equal(problemOf(cut.recipients[0], t, false), t.status.interrupted);
  const receipt = { type: "receipt", linkId, match: true } as const;
  const removed = after(lost, joined("B"), { type: "remove", linkId });
  for (const state of [
    hosted,
    cut,
    after(lost, joined("B"), ...sending, receipt),
    removed,
    after(removed, add),
    after(removed, add, joined("C")),
  ]) {
    assert.equal(arrivalOf(state.recipients[0], t), undefined);
  }
  // Its own sentence says that it wasn't confirmed.
  assert.equal(arrivalOf({ ...failed(LINK_CLOSED), unconfirmed: true }, t), undefined);
});

test("a check limit says the link is used up, alone", () => {
  assert.equal(problemOf(failed(CHECK_LIMIT), t, true), t.status.usedUp(CHECK_ATTEMPTS));
});

test("a closed link says so and promises no retry", () => {
  assert.equal(
    problemOf(failed(LINK_CLOSED), t, false),
    `${t.status.closed} ${t.status.closedNext}`,
  );
});
