# 0239: Whether a group submission may hold more than 32 MiB of files

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-802
- Features: request, cli

Proposed: leave the cap at 32 MiB, since nobody has asked for more and a larger file already has a way. When someone does ask, raise it to 64 MiB and let the request tell its senders the number.

## Context

- A group link takes up to 32 MiB of files per submission (`MAX_GROUP_FILES_BYTES`, 0116). Since 0118 up to 4 senders send to one link at once, so the cap no longer sets how long a sender waits for the one before.
- FID-802 describes a limit of 256 MiB per link. That is gone. Since 0122 all group links in a tab share 512 MiB. On a form with a file field, each pairing reserves the full cap, whatever its files weigh. `fidant request --group` has the same 512 MiB for its one link (0128), reserves less with a lower `--max-size` (0222), and writes the files to disk.
- A larger file has a way already: a request link for one person, which has no such cap and asks the requester for a click. The page and the CLI tell the sender so. At most 8 such links wait at a time (0112).
- We know of nobody who has asked for more.
- **Memory.** A full tab costs the same at every cap: about 0.7 GiB in Chromium and 1.1 to 1.3 GiB in Firefox. Phones and Safari were not measured. The numbers, how they were measured and what others say of phones are in a comment on FID-802.
- **Older versions.** An older sender goes on refusing more than 32 MiB before it sends. A newer sender with an older requester is worse: it is declined several times and told to try again. What each one says is in the same comment.

What a higher cap costs is places, for links that ask for a file, also when every file is small:

| Cap     | Places for senders in an empty tab, over all its group links | One link pairs with 4 at once until the tab holds | Every link stops above | Full-size submissions that fill the tab |
| ------- | ------------------------------------------------------------ | ------------------------------------------------- | ---------------------- | --------------------------------------- |
| 32 MiB  | 16                                                           | 384 MiB                                           | 480 MiB                | 16                                      |
| 64 MiB  | 8                                                            | 256 MiB                                           | 448 MiB                | 8                                       |
| 128 MiB | 4                                                            | anything at all                                   | 384 MiB                | 4                                       |

## Options considered

| Option                | For                                                                                                                                                                                    | Against                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it at 32 MiB | Nothing to build. The most places, and the most submissions before the tab is full. The sender of a larger file is told what to do.                                                    | Someone who collects larger files from many people makes a link for each, 8 at a time.                                           |
| B. 64 MiB             | Twice the size, with 4 senders at once until the tab holds 256 MiB. No more memory in the worst case, if links for one person, which use the same number (0121), get one of their own. | Half the places. A newer sender with an older requester, as above, unless the request tells the number (D).                      |
| C. 128 MiB            | Four times the size.                                                                                                                                                                   | As B, and one link's 4 senders take the whole tab, so its other group links wait. Four submissions, junk included, fill the tab. |

- **D. The requester picks the cap, and FORM tells the sender.** This ends the bad case above, and when the key doesn't fit in FORM, the sender uses 32 MiB (0226), but the page still needs a highest number, so only the CLI, which writes to disk, gets rid of the question.
- **E. Files go to disk as they arrive.** This needs a folder picked beforehand, which only some browsers have, and puts a stranger's files on the disk unseen (0116), or the browser's own storage, where an unencrypted copy can stay after a crash (0174).

## Decision

Option A, proposed. The cap stays at 32 MiB of files per submission, and nothing in the code changes.

1. **Why.** Memory is not what speaks against more. A higher cap costs places, also for groups whose files are small, and lets fewer senders fill the tab. Every group link that asks for a file would pay that, for a need that nobody has reported.
2. **What would change this.** One requester who needs larger files from a group, and for whom links for one person don't do. What to build then, B with D's key, is in the comment on FID-802.

## Consequences

- Someone who collects files over 32 MiB from many people still makes a link for each person, and presses Receive for each.
- No text, test, version or record changes, and nothing in what counts as a leak.
- A sender still learns of a `--max-size` under 32 MiB only by being refused (0222).
