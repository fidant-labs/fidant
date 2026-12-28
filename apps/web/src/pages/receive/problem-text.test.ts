import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en } from "../../i18n/site-transfer-en.ts";
import { transfer as sv } from "../../i18n/site-transfer-sv.ts";
import { problemText } from "./problem-text.ts";
import type { ProblemKey } from "./view.ts";

const connect = "Connect to the internet, then try again.";

test("an offline device explains only the problems that a network can cause", () => {
  for (const t of [en, sv]) {
    const keys = Object.keys(t.receive.problems) as ProblemKey[];
    assert.deepEqual(keys.filter((problem) => problemText(t, { problem }, false).offline).sort(), [
      "connect",
      "lost",
      "lostReceiving",
      "noRelay",
      "offline",
      "offlineReceiving",
      "server",
      "unconfirmed",
      "unconfirmedReceiving",
    ]);
  }
});

test("the words for an offline device keep what the words they replace say of the file or secret", () => {
  const offline = (view: Parameters<typeof problemText>[1]) => problemText(en, view, false).offline;
  assert.equal(offline({ problem: "server" }), connect);
  assert.equal(offline({ problem: "lost" }), `Nothing was saved. ${connect}`);
  assert.equal(offline({ problem: "lost", bundle: true }), `Nothing was received. ${connect}`);
  for (const problem of ["lost", "lostReceiving", "offlineReceiving"] as const) {
    assert.equal(offline({ problem, text: true }), `The secret wasn't shown. ${connect}`);
  }
});

test("a request, whose link is the page's own, doesn't wonder if the link still works", () => {
  for (const [t, words] of [
    [en, /link still works/],
    [sv, /länken fortfarande fungerar/],
  ] as const) {
    const { body, offline = "" } = problemText(t, { problem: "lostReceiving" }, false);
    assert.match(body, words);
    assert.match(offline, words);
    const own = problemText(t, { problem: "lostReceiving", bundle: true }, true);
    assert.doesNotMatch(`${own.body} ${own.offline}`, words);
  }
});
