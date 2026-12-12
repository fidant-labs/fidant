// When a group link stops collecting, and when its card waits for one more sender (decisions 0108
// point 3, 0116 point 4, 0118 points 4 and 5, 0122 and 0138), under the caps in group-caps.ts of
// @fidant/transfer. All group links in a tab share one memory ceiling, MAX_GROUP_TAB_BYTES. No
// Preact here, so tests can run it in Node.

import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import type { Field } from "@fidant/transfer/form";
import { groupWaits, MAX_GROUP_TAB_BYTES } from "@fidant/transfer/group-caps";
import type { Submission } from "../receive/ReceivePage.tsx";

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
 * Why a link with these submissions stops collecting, or "" while it collects: its own limit of
 * `max` submissions, or the tab's group links holding `tabFiles` bytes of files, more than
 * TAB_FULL_BYTES.
 */
export function groupFull(
  submissions: readonly Submission[],
  tabFiles: number,
  max: number,
): "" | "count" | "tab" {
  return submissions.length >= max ? "count" : tabFiles > TAB_FULL_BYTES ? "tab" : "";
}

/**
 * A group card's receive pages by key: each pairing in flight, then the parked one while
 * groupWaits allows under the link's limit of `max` submissions, with `others` the other group links' files and reservations. Once a page
 * `failed` with a problem every later pairing would meet (endsGroup in receiver-controller.ts), it stays, showing the
 * problem, and nothing parks again.
 */
export function groupPages(
  submissions: readonly Submission[],
  paired: readonly number[],
  parkedKey: number,
  others: number,
  unit: number,
  max: number,
  failed?: number,
): number[] {
  return failed !== undefined
    ? [...paired, failed]
    : groupWaits(submissions.length, paired.length, others + filesBytes(submissions), unit, max)
      ? [...paired, parkedKey]
      : [...paired];
}
