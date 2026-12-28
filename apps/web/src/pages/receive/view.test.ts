import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en } from "../../i18n/site-transfer-en.ts";
import { transfer as sv } from "../../i18n/site-transfer-sv.ts";
import { type DoneItem, doneTitle, secretsAlone, unreadableView } from "./view.ts";

const item = (kind: "file" | "text", label = ""): DoneItem => ({
  label,
  kind,
  name: "x",
  type: "",
  size: 1,
});

const done = (text: boolean, items?: DoneItem[]) => ({
  s: "done" as const,
  offer: { from: "", name: "x", type: "", size: 1, text },
  blob: undefined,
  sha256: "",
  ...(items && { items }),
});

test("a secret the browser can't read offers Try again only while its link still works", () => {
  assert.equal(unreadableView(undefined).s, "refused");
  assert.equal(unreadableView(true).s, "failed");
});

test("the page says that something was downloaded only when a file arrived", () => {
  const cases = [
    [done(true), 1, "Here's the secret", "Här är hemligheten"],
    [done(false, [item("text")]), 1, "Here's the secret", "Här är hemligheten"],
    [done(false, [item("text"), item("text")]), 2, "Here are the secrets", "Här är hemligheterna"],
    [done(false), 0, "Download complete", "Nedladdningen är klar"],
    [
      done(false, [item("text", "Size"), item("text", "Date")]),
      2,
      "Here are the answers",
      "Här är svaren",
    ],
    [
      done(false, [item("file"), item("text"), item("text")]),
      0,
      "Download complete",
      "Nedladdningen är klar",
    ],
  ] as const;
  for (const [view, secrets, english, swedish] of cases) {
    assert.equal(secretsAlone(view), secrets);
    assert.equal(doneTitle(en, view), english);
    assert.equal(doneTitle(sv, view), swedish);
  }
});
