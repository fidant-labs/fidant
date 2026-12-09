// When a group link stops collecting, and when its card waits for one more sender (decisions 0108
// point 3, 0116 point 4, 0118 points 4 and 5, and 0122). All group links in a tab share one memory
// ceiling, MAX_GROUP_TAB_BYTES. No Preact here, so tests can run it in Node.

import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import type { Submission } from "../receive/ReceivePage.tsx";

/** A group link stops collecting at this many submissions. */
export const MAX_SUBMISSIONS = 100;
/** A group link's card pairs with at most this many senders at once. */
export const MAX_GROUP_PAIRINGS = 4;
/**
 * The files of every group link in the tab, plus pairingBytes for each pairing in flight and each
 * parked join, never pass this (decision 0122 point 1).
 */
export const MAX_GROUP_TAB_BYTES = 512 * 1024 * 1024;
/** Every group link in the tab stops once their files pass this: one more pairing no longer fits. */
export const TAB_FULL_BYTES = MAX_GROUP_TAB_BYTES - MAX_GROUP_FILES_BYTES;

/** The memory a pairing on a form with these fields reserves: none on a form without a file field. */
export function pairingBytes(fields: readonly Field[]): number {
  return fields.some((field) => field.kind === "file") ? MAX_GROUP_FILES_BYTES : 0;
}

/** The bytes of files submissions hold in memory. Their texts are small enough to leave out. */
export function filesBytes(submissions: readonly Submission[]): number {
  let sum = 0;
  for (const submission of submissions) {
    for (const item of submission.items) {
      sum += "blob" in item ? item.size : 0;
    }
  }
  return sum;
}

/**
 * Why a link with these submissions stops collecting, or "" while it collects: its own
 * MAX_SUBMISSIONS, or the tab's group links holding `tabFiles` bytes of files, more than
 * TAB_FULL_BYTES.
 */
export function groupFull(
  submissions: readonly Submission[],
  tabFiles: number,
): "" | "count" | "tab" {
  return submissions.length >= MAX_SUBMISSIONS ? "count" : tabFiles > TAB_FULL_BYTES ? "tab" : "";
}

/**
 * Whether a card with these submissions and `paired` pairings in flight keeps one more join
 * parked: while fewer than MAX_GROUP_PAIRINGS are paired, the submissions and pairings number fewer
 * than MAX_SUBMISSIONS, and `others` (the other group links' files and reservations) plus its own
 * files plus `unit` (pairingBytes) for each pairing, the parked one included, fit in
 * MAX_GROUP_TAB_BYTES.
 */
export function groupWaits(
  submissions: readonly Submission[],
  paired: number,
  others: number,
  unit: number,
): boolean {
  return (
    paired < MAX_GROUP_PAIRINGS &&
    submissions.length + paired < MAX_SUBMISSIONS &&
    others + filesBytes(submissions) + (paired + 1) * unit <= MAX_GROUP_TAB_BYTES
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
  others: number,
  unit: number,
  failed?: number,
): number[] {
  return failed !== undefined
    ? [...paired, failed]
    : groupWaits(submissions, paired.length, others, unit)
      ? [...paired, parkedKey]
      : [...paired];
}
