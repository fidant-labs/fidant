// When a group link stops collecting, and when its card waits for one more sender (decisions 0108
// point 3, 0116 point 4 and 0118 points 4 and 5). No Preact here, so tests can run it in Node.

import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { BLOB_WARN_BYTES } from "../lib/sink.ts";
import type { Submission } from "../receive/ReceivePage.tsx";

/** A group link stops collecting at this many submissions. */
export const MAX_SUBMISSIONS = 100;
/** Its submissions' files, plus MAX_GROUP_FILES_BYTES for each pairing in flight, never pass this. */
export const MAX_GROUP_LINK_BYTES = BLOB_WARN_BYTES;
/** A link stops collecting once its submissions' files pass this: one more pairing no longer fits. */
export const GROUP_FULL_BYTES = MAX_GROUP_LINK_BYTES - MAX_GROUP_FILES_BYTES;
/** A group link's card pairs with at most this many senders at once. */
export const MAX_GROUP_PAIRINGS = 4;

/** The bytes of files submissions hold in memory. Their texts are small enough to leave out. */
function filesBytes(submissions: readonly Submission[]): number {
  let sum = 0;
  for (const submission of submissions) {
    for (const item of submission.items) {
      sum += "blob" in item ? item.size : 0;
    }
  }
  return sum;
}

/** Why a link with these submissions stops collecting, or "" while it collects. */
export function groupFull(submissions: readonly Submission[]): "" | "count" | "bytes" {
  return submissions.length >= MAX_SUBMISSIONS
    ? "count"
    : filesBytes(submissions) > GROUP_FULL_BYTES
      ? "bytes"
      : "";
}

/**
 * Whether a card with these submissions and `paired` pairings in flight keeps one more join
 * parked: while fewer than MAX_GROUP_PAIRINGS are paired, the submissions and pairings number fewer
 * than MAX_SUBMISSIONS, and the files plus MAX_GROUP_FILES_BYTES for each pairing, the parked one
 * included, fit in MAX_GROUP_LINK_BYTES.
 */
export function groupWaits(submissions: readonly Submission[], paired: number): boolean {
  return (
    paired < MAX_GROUP_PAIRINGS &&
    submissions.length + paired < MAX_SUBMISSIONS &&
    filesBytes(submissions) + (paired + 1) * MAX_GROUP_FILES_BYTES <= MAX_GROUP_LINK_BYTES
  );
}

/**
 * A group card's receive pages by key: each pairing in flight, then the parked one while
 * groupWaits allows. Once a page `failed` with a problem every later pairing would meet (endsGroup),
 * it stays, showing the problem, and nothing parks again.
 */
export function groupPages(
  submissions: readonly Submission[],
  paired: readonly number[],
  parkedKey: number,
  failed?: number,
): number[] {
  return failed !== undefined
    ? [...paired, failed]
    : groupWaits(submissions, paired.length)
      ? [...paired, parkedKey]
      : [...paired];
}
