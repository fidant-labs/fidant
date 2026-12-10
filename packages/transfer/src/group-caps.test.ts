import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GROUP_FILES_BYTES } from "./bundle.ts";
import {
  groupWaits,
  MAX_GROUP_PAIRINGS,
  MAX_GROUP_TAB_BYTES,
  MAX_SUBMISSIONS,
} from "./group-caps.ts";

const unit = MAX_GROUP_FILES_BYTES;

test("a group link parks one more join only while there is room for it", () => {
  assert.equal(groupWaits(0, 0, 0, unit), true);
  assert.equal(groupWaits(0, MAX_GROUP_PAIRINGS - 1, 0, unit), true);
  assert.equal(groupWaits(0, MAX_GROUP_PAIRINGS, 0, unit), false);
  assert.equal(groupWaits(MAX_SUBMISSIONS - 3, 2, 0, unit), true);
  assert.equal(groupWaits(MAX_SUBMISSIONS - 2, 2, 0, unit), false);
  // The files held and every pairing, the parked one included, fit in 512 MiB.
  const room = MAX_GROUP_TAB_BYTES - 3 * unit;
  assert.equal(groupWaits(1, 2, room, unit), true);
  assert.equal(groupWaits(1, 2, room + 1, unit), false);
  // A link with more than 256 MiB of files keeps collecting.
  assert.equal(groupWaits(1, 0, 300 * 1024 * 1024, unit), true);
  // A form without a file field is held only by its pairings and submissions.
  assert.equal(groupWaits(0, MAX_GROUP_PAIRINGS - 1, MAX_GROUP_TAB_BYTES, 0), true);
  assert.equal(groupWaits(0, MAX_GROUP_PAIRINGS, 0, 0), false);
  assert.equal(groupWaits(MAX_SUBMISSIONS - 1, 1, 0, 0), false);
  // A link with its own limit: a pairing in flight holds one of its places (decision 0138).
  assert.equal(groupWaits(6, 1, 0, 0, 8), true);
  assert.equal(groupWaits(7, 1, 0, 0, 8), false);
  assert.equal(groupWaits(7, 0, 0, 0, 8), true);
  assert.equal(groupWaits(8, 0, 0, 0, 8), false);
  assert.equal(groupWaits(0, 0, 0, 0, 1), true);
});
