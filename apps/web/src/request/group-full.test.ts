import assert from "node:assert/strict";
import { test } from "node:test";
import type { Submission } from "../receive/ReceivePage.tsx";
import { groupFull, MAX_GROUP_LINK_BYTES, MAX_SUBMISSIONS } from "./group-full.ts";

const text: Submission = { from: "", items: [{ label: "Dish", text: "Soup" }] };
const file = (size: number): Submission => ({
  from: "",
  items: [{ label: "Photo", name: "a.jpg", size, blob: new Blob() }],
});

test("a group link stops at MAX_SUBMISSIONS submissions or MAX_GROUP_LINK_BYTES of files", () => {
  assert.equal(groupFull([]), "");
  assert.equal(groupFull(Array.from({ length: MAX_SUBMISSIONS - 1 }, () => text)), "");
  assert.equal(groupFull(Array.from({ length: MAX_SUBMISSIONS }, () => text)), "count");
  const half = MAX_GROUP_LINK_BYTES / 2;
  assert.equal(groupFull([file(half), text, file(half - 1)]), "");
  assert.equal(groupFull([file(half), text, file(half)]), "bytes");
});
