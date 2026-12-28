import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en } from "../../i18n/site-transfer-en.ts";
import { transfer as sv } from "../../i18n/site-transfer-sv.ts";
import { barOf, type ProblemKey } from "./view.ts";

const says = (s: "refused" | "failed", problem: ProblemKey) =>
  [en, sv].map((t) => barOf(t, { s, problem }).main);

test("the bar doesn't claim that nothing was received when the link itself can't be used", () => {
  const link = ["The link can't be used", "Länken går inte att använda"];
  assert.deepEqual(says("refused", "used"), link);
  assert.deepEqual(says("refused", "busy"), link);
  assert.deepEqual(says("refused", "unbound"), link);
  assert.deepEqual(says("refused", "badLink"), link);
  assert.deepEqual(says("failed", "unknown"), link);
  assert.deepEqual(says("failed", "lostReceiving"), ["Not received", "Inte mottaget"]);
  assert.deepEqual(says("refused", "outdated"), ["Not received", "Inte mottaget"]);
});
