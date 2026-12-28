import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECK_ATTEMPTS,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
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
  ["failed", (u: boolean) => problemOf(failed(CHECKSUM_MISMATCH), t, u)],
  ["unsendable", (u: boolean) => problemOf(failed(TOO_SMALL_FOR_TEXT), t, u)],
  ["tooSlow", (u: boolean) => problemOf(failed(TOO_SLOW), t, u)],
  ["tooSlowOrBig", (u: boolean) => problemOf(failed(TOO_SLOW), t, u, true)],
] as const;

for (const [key, said] of cases) {
  test(`${key} keeps its retry sentence unless the link is used up`, () => {
    // Its advice about the files' size starts a line of its own.
    const ended = `${t.status[key]}${key === "tooSlowOrBig" ? "\n" : " "}`;
    assert.equal(said(false), `${ended}${t.status.next[key]}`);
    assert.equal(said(true), `${ended}${t.status.usedUp(CHECK_ATTEMPTS)}`);
  });
}

test("a check limit says the link is used up, alone", () => {
  assert.equal(problemOf(failed(CHECK_LIMIT), t, true), t.status.usedUp(CHECK_ATTEMPTS));
});
