import assert from "node:assert/strict";
import { test } from "node:test";
import { LINK_CLOSED, type Recipient } from "@fidant/transfer/sender-state";
import type { Messages } from "../../i18n/site-en.ts";
import { transfer } from "../../i18n/site-transfer-en.ts";
import { countText } from "./count-text.ts";

const t = transfer as unknown as Messages;
const link = (fields: Partial<Recipient>) => fields as Recipient;
const plain = (recipients: Recipient[]) => countText(t, recipients).replaceAll("\u00a0", " ");

test("the bar counts receipts, and apart from them the links that may have arrived", () => {
  const waiting = link({ status: "waiting" });
  const delivered = link({ status: "delivered", unconfirmed: true });
  const now = link({ status: "waiting", unconfirmed: true });
  const earlier = link({ status: "receiving", unconfirmed: true, retried: true });
  assert.equal(plain([waiting]), "0 of 1 delivered");
  assert.equal(plain([waiting, delivered]), "1 of 2 delivered");
  assert.equal(plain([waiting, delivered, now, earlier]), "1 of 4 delivered, 2 may have arrived");
  assert.equal(plain([link({ ...now, error: LINK_CLOSED })]), "0 of 1 delivered");
  assert.equal(countText(t, [now]).split(" ").length, 2, "breaks only before the addition");
});
