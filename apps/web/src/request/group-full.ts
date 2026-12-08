// When a group link stops collecting (decisions 0108 point 3 and 0116 point 4). No Preact here, so
// tests can run it in Node.

import { BLOB_WARN_BYTES } from "../lib/sink.ts";
import type { Submission } from "../receive/ReceivePage.tsx";

/** A group link stops collecting at this many submissions. */
export const MAX_SUBMISSIONS = 100;
/** Or once its submissions' files, held in the tab's memory, reach this many bytes. */
export const MAX_GROUP_LINK_BYTES = BLOB_WARN_BYTES;

/** The bytes of files a submission holds in memory. Its texts are small enough to leave out. */
export function filesBytes(submission: Submission): number {
  return submission.items.reduce((sum, item) => sum + ("blob" in item ? item.size : 0), 0);
}

/** Why a link with these submissions stops collecting, or "" while it collects. */
export function groupFull(submissions: readonly Submission[]): "" | "count" | "bytes" {
  return submissions.length >= MAX_SUBMISSIONS
    ? "count"
    : submissions.reduce((sum, s) => sum + filesBytes(s), 0) >= MAX_GROUP_LINK_BYTES
      ? "bytes"
      : "";
}
