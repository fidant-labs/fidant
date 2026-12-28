import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en } from "../../i18n/site-transfer-en.ts";
import { transfer as sv } from "../../i18n/site-transfer-sv.ts";
import {
  barOf,
  type DoneItem,
  doneTitle,
  losesOnLeave,
  secretsAlone,
  unreadableView,
  unsavedFiles,
} from "./view.ts";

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
  blob: undefined as Blob | undefined,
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

test("the page says that files aren't saved until each one it holds is downloaded", () => {
  const blob = new Blob();
  const held = { ...item("file"), blob };
  const downloaded = { ...held, saved: true as const };
  const secret = { ...item("text"), blob };
  const says = (view: ReturnType<typeof done>) => [
    unsavedFiles(view),
    barOf(en, view).main,
    barOf(sv, view).main,
    barOf(en, view).sub,
    barOf(en, view).done,
  ];
  const unsaved = ["Received but not saved yet", "Mottaget men inte sparat än"];
  const complete = ["Download complete", "Nedladdningen är klar", "Checked, exactly as sent", true];
  assert.deepEqual(says(done(false, [held, held, secret])), [
    2,
    ...unsaved,
    "Press Download for each file",
    false,
  ]);
  assert.deepEqual(says(done(false, [downloaded, held])), [
    1,
    ...unsaved,
    "Press Download to save the file",
    false,
  ]);
  assert.deepEqual(says(done(false, [downloaded, downloaded, secret])), [0, ...complete]);
  // Files that went into a folder, and a lone file the browser saves by itself.
  assert.deepEqual(says(done(false, [item("file"), item("file")])), [0, ...complete]);
  assert.deepEqual(says({ ...done(false), blob }), [0, ...complete]);
  assert.equal(unsavedFiles({ s: "connecting" }), 0);
});

test("closing the tab asks while a file is held, and on a request while its link waits", () => {
  const blob = new Blob();
  const held = done(false, [{ ...item("file"), blob }]);
  const downloaded = done(false, [{ ...item("file"), blob, saved: true }]);
  const { offer } = held;
  const cases = [
    [{ s: "connecting" }, false, true],
    [{ s: "offer", offer }, false, true],
    [{ s: "receiving", offer, bytes: 0 }, true, true],
    [{ s: "save", offer }, true, true],
    [held, true, true],
    [downloaded, false, false],
    [done(false, [item("file"), { ...item("text"), blob }]), false, false],
    [{ ...done(false), blob }, false, false],
    [{ s: "declined" }, false, false],
  ] as const;
  for (const [view, link, request] of cases) {
    assert.equal(losesOnLeave(view, false), link, view.s);
    assert.equal(losesOnLeave(view, true), request, view.s);
  }
});
