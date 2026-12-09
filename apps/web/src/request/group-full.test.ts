import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import type { Submission } from "../receive/ReceivePage.tsx";
import {
  groupFull,
  groupPages,
  groupWaits,
  MAX_GROUP_PAIRINGS,
  MAX_GROUP_TAB_BYTES,
  MAX_SUBMISSIONS,
  pairingBytes,
  TAB_FULL_BYTES,
} from "./group-full.ts";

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

test("a group link stops at MAX_SUBMISSIONS submissions or once the tab's files pass TAB_FULL_BYTES", () => {
  assert.equal(groupFull([], 0), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS - 1), TAB_FULL_BYTES), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS), 0), "count");
  assert.equal(groupFull([], TAB_FULL_BYTES + 1), "tab");
  // The count wins.
  assert.equal(groupFull(texts(MAX_SUBMISSIONS), TAB_FULL_BYTES + 1), "count");
});

test("a group card parks one more join only while the tab has room for it", () => {
  assert.equal(groupWaits([], 0, 0, unit), true);
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS - 1, 0, unit), true);
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS, 0, unit), false);
  assert.equal(groupWaits(texts(MAX_SUBMISSIONS - 3), 2, 0, unit), true);
  assert.equal(groupWaits(texts(MAX_SUBMISSIONS - 2), 2, 0, unit), false);
  // The others, its own files and every pairing, the parked one included, fit in 512 MiB.
  const others = 100 * MiB;
  const room = MAX_GROUP_TAB_BYTES - others - 3 * unit;
  assert.equal(groupWaits([file(room)], 2, others, unit), true);
  assert.equal(groupWaits([file(room + 1)], 2, others, unit), false);
  // A link with more than 256 MiB of its own keeps collecting.
  assert.equal(groupWaits([file(300 * MiB)], 0, 0, unit), true);
  // Until the tab is full, it always has room for one pairing once none is in flight.
  assert.equal(groupWaits([file(TAB_FULL_BYTES - others)], 0, others, unit), true);
  assert.equal(groupFull([file(TAB_FULL_BYTES - others)], TAB_FULL_BYTES), "");
  // A form without a file field is held only by its pairings and submissions.
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS - 1, MAX_GROUP_TAB_BYTES, 0), true);
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS, 0, 0), false);
  assert.equal(groupWaits(texts(MAX_SUBMISSIONS - 1), 1, 0, 0), false);
});

test("groupPages parks one page beside the paired ones while there is room, until a page failed", () => {
  assert.deepEqual(groupPages([], [0, 1], 2, 0, unit), [0, 1, 2]);
  // No room in the tab: nothing parks, the paired ones stay.
  assert.deepEqual(groupPages([], [0, 1], 2, MAX_GROUP_TAB_BYTES - 2 * unit, unit), [0, 1]);
  // Page 1 paired, then failed: it stays to show its problem, and no page parks again.
  assert.deepEqual(groupPages([], [0], 2, 0, unit, 1), [0, 1]);
  assert.deepEqual(groupPages([], [], 2, 0, unit, 0), [0]);
});
