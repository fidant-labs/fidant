import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { MAX_GROUP_TAB_BYTES, MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import type { Submission } from "../receive/ReceivePage.tsx";
import { answering, groupFull, groupPages, pairingBytes, TAB_FULL_BYTES } from "./group-full.ts";

const MiB = 1024 * 1024;
const unit = MAX_GROUP_FILES_BYTES;
const text: Submission = { from: "", items: [{ label: "Dish", text: "Soup" }] };
const file = (size: number): Submission => ({
  from: "",
  items: [{ label: "Photo", name: "a.jpg", size, blob: new Blob() }],
});
const texts = (length: number) => Array.from({ length }, () => text);

test("a tab's group links share 512 MiB, and stop past 480 MiB of files", () => {
  assert.equal(MAX_GROUP_TAB_BYTES, 512 * MiB);
  assert.equal(TAB_FULL_BYTES, 480 * MiB);
});

test("a pairing reserves 32 MiB on a form with a file field, and none without", () => {
  assert.equal(
    pairingBytes([
      { kind: "text", label: "Dish" },
      { kind: "file", label: "Photo" },
    ]),
    32 * MiB,
  );
  assert.equal(
    pairingBytes([
      { kind: "text", label: "Dish" },
      { kind: "choice", label: "Day", multi: false, options: ["Mon"] },
    ]),
    0,
  );
});

test("a group link stops at its own limit or once the tab's files pass TAB_FULL_BYTES", () => {
  assert.equal(groupFull([], 0, MAX_SUBMISSIONS), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS - 1), TAB_FULL_BYTES, MAX_SUBMISSIONS), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS), 0, MAX_SUBMISSIONS), "count");
  assert.equal(groupFull(texts(7), 0, 8), "");
  assert.equal(groupFull(texts(8), 0, 8), "count");
  assert.equal(groupFull([], TAB_FULL_BYTES + 1, 8), "tab");
  // The count wins.
  assert.equal(groupFull(texts(8), TAB_FULL_BYTES + 1, 8), "count");
});

test("groupPages parks one page beside the paired ones while there is room, until a page failed", () => {
  const max = MAX_SUBMISSIONS;
  assert.deepEqual(groupPages([], [0, 1], 2, 0, unit, max), [0, 1, 2]);
  // No room in the tab: nothing parks, the paired ones stay.
  assert.deepEqual(groupPages([], [0, 1], 2, MAX_GROUP_TAB_BYTES - 2 * unit, unit, max), [0, 1]);
  // The card's own files count beside the other links'.
  const others = 100 * MiB;
  const room = MAX_GROUP_TAB_BYTES - others - 3 * unit;
  assert.deepEqual(groupPages([file(room)], [0, 1], 2, others, unit, max), [0, 1, 2]);
  assert.deepEqual(groupPages([file(room + 1)], [0, 1], 2, others, unit, max), [0, 1]);
  // Until the tab is full, it always has room for one pairing once none is in flight.
  assert.deepEqual(groupPages([file(TAB_FULL_BYTES - others)], [], 0, others, unit, max), [0]);
  // Page 1 paired, then failed: it stays to show its problem, and no page parks again.
  assert.deepEqual(groupPages([], [0], 2, 0, unit, max, 1), [0, 1]);
  assert.deepEqual(groupPages([], [], 2, 0, unit, max, 0), [0]);
  // The last of the link's own places: held while its pairing runs, free again if that one fails.
  assert.deepEqual(groupPages(texts(7), [0], 1, 0, 0, 8), [0]);
  assert.deepEqual(groupPages(texts(7), [], 1, 0, 0, 8), [1]);
  assert.deepEqual(groupPages(texts(8), [], 1, 0, 0, 8), []);
});

test("the two newest closed links answer late senders, and only in places the open links leave", () => {
  assert.deepEqual(answering([1, 2, 5], 0), [2, 5]);
  assert.deepEqual(answering([1], 0), [1]);
  assert.deepEqual(answering([1, 2, 5], 7), [5]);
  assert.deepEqual(answering([1, 2, 5], 8), []);
  assert.deepEqual(answering([], 0), []);
});
