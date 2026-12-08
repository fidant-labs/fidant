import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import type { Submission } from "../receive/ReceivePage.tsx";
import {
  GROUP_FULL_BYTES,
  groupFull,
  groupPages,
  groupWaits,
  MAX_GROUP_LINK_BYTES,
  MAX_GROUP_PAIRINGS,
  MAX_SUBMISSIONS,
} from "./group-full.ts";

const text: Submission = { from: "", items: [{ label: "Dish", text: "Soup" }] };
const file = (size: number): Submission => ({
  from: "",
  items: [{ label: "Photo", name: "a.jpg", size, blob: new Blob() }],
});
const texts = (length: number) => Array.from({ length }, () => text);

test("a group link stops at MAX_SUBMISSIONS submissions or past GROUP_FULL_BYTES of files", () => {
  assert.equal(GROUP_FULL_BYTES, 224 * 1024 * 1024);
  assert.equal(groupFull([]), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS - 1)), "");
  assert.equal(groupFull(texts(MAX_SUBMISSIONS)), "count");
  const half = GROUP_FULL_BYTES / 2;
  assert.equal(groupFull([file(half), text, file(half)]), "");
  assert.equal(groupFull([file(half), text, file(half + 1)]), "bytes");
});

test("a group card parks one more join only while a pairing fits", () => {
  assert.equal(groupWaits([], 0), true);
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS - 1), true);
  assert.equal(groupWaits([], MAX_GROUP_PAIRINGS), false);
  assert.equal(groupWaits(texts(MAX_SUBMISSIONS - 3), 2), true);
  assert.equal(groupWaits(texts(MAX_SUBMISSIONS - 2), 2), false);
  // The files and every pairing, the parked one included, at MAX_GROUP_FILES_BYTES fit in 256 MiB.
  const room = MAX_GROUP_LINK_BYTES - 3 * MAX_GROUP_FILES_BYTES;
  assert.equal(groupWaits([file(room)], 2), true);
  assert.equal(groupWaits([file(room + 1)], 2), false);
  // A link that isn't full always has room for one pairing once none is in flight.
  assert.equal(groupWaits([file(GROUP_FULL_BYTES)], 0), true);
  assert.equal(groupFull([file(GROUP_FULL_BYTES)]), "");
});

test("groupPages parks one page beside the paired ones until a page failed with an endsGroup problem", () => {
  assert.deepEqual(groupPages([], [0, 1], 2), [0, 1, 2]);
  // Page 1 paired, then failed: it stays to show its problem, and no page parks again.
  assert.deepEqual(groupPages([], [0], 2, 1), [0, 1]);
  assert.deepEqual(groupPages([], [], 2, 0), [0]);
});
