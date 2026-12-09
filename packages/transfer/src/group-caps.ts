// The caps a group link collects under, on the request page and in the CLI (decisions 0108 point 3,
// 0118 point 4, 0122 and 0124 point 12).

/** A group link stops collecting at this many submissions. */
export const MAX_SUBMISSIONS = 100;
/** A group link pairs with at most this many senders at once. */
export const MAX_GROUP_PAIRINGS = 4;
/**
 * The files of every group link in the tab, or of the CLI's one link, plus what each pairing in
 * flight and each parked join reserves, never pass this (decisions 0122 point 1 and 0124 point 12).
 */
export const MAX_GROUP_TAB_BYTES = 512 * 1024 * 1024;

/**
 * Whether a group link with `count` submissions and `paired` pairings in flight keeps one more join
 * parked: while fewer than MAX_GROUP_PAIRINGS are paired, the submissions and pairings number fewer
 * than MAX_SUBMISSIONS, and `held` (the link's own files, plus any other group links' files and
 * reservations) plus `unit`, what one pairing reserves, for each pairing, the parked one included,
 * fit in MAX_GROUP_TAB_BYTES.
 */
export function groupWaits(count: number, paired: number, held: number, unit: number): boolean {
  return (
    paired < MAX_GROUP_PAIRINGS &&
    count + paired < MAX_SUBMISSIONS &&
    held + (paired + 1) * unit <= MAX_GROUP_TAB_BYTES
  );
}
