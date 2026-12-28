import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECK_ATTEMPTS,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  INTERRUPTED,
  LINK_CLOSED,
  type Recipient,
  type RecipientError,
  TOO_SLOW,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import { transfer } from "../../i18n/site-transfer-en.ts";
import { problemOf, statusOf } from "./submit-status.ts";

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
  ["declinedOrBig", (u: boolean) => statusOf(declined, t, u, true)],
  ["failed", (u: boolean) => problemOf(failed(CHECKSUM_MISMATCH), t, u)],
  ["unsendable", (u: boolean) => problemOf(failed(TOO_SMALL_FOR_TEXT), t, u)],
  ["tooSlow", (u: boolean) => problemOf(failed(TOO_SLOW), t, u)],
  ["tooSlowOrBig", (u: boolean) => problemOf(failed(TOO_SLOW), t, u, true)],
] as const;

for (const [key, said] of cases) {
  test(`${key} keeps its retry sentence unless the link is used up`, () => {
    // Its advice about the files' size starts a line of its own.
    const ended = `${t.status[key]}${key.endsWith("OrBig") ? "\n" : " "}`;
    assert.equal(said(false), `${ended}${t.status.next[key]}`);
    assert.equal(said(true), `${ended}${t.status.usedUp(CHECK_ATTEMPTS)}`);
  });
}

test("an interrupted submission may have arrived only when all of it had gone out", () => {
  const dropped: Recipient = { ...base, status: "waiting", error: INTERRUPTED };
  assert.equal(problemOf(dropped, t, false), t.status.interrupted);
  assert.equal(problemOf({ ...dropped, unconfirmed: true }, t, false), t.status.unconfirmed);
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
