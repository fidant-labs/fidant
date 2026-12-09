# 0122: One memory ceiling for a tab's group links

- Status: Proposed
- Date: 2026-12-09
- Linear: FID-796

This record amends 0112 (`0112-several-request-links.md`), 0116 (`0116-group-links-collect-files.md`) and 0118 (`0118-concurrent-group-senders.md`): read the points of them that "Replacements" below lists with those replacements, from FID-796's merge. Every replacement is about group links only, so a one-person link keeps every rule it has. It changes nothing in what counts as a leak.

## Context

- A group link takes each submission's files into the tab's memory at the offer, without a click, up to 32 MiB of files per submission (`MAX_GROUP_FILES_BYTES`, 0116 point 2). The files stay there until the requester removes the card or the page starts over.
- Each link has its own caps today (`apps/web/src/request/group-full.ts`). It stops collecting at 100 submissions (`MAX_SUBMISSIONS`), or once its submissions' files hold more than 224 MiB (`GROUP_FULL_BYTES`). Its card pairs with up to 4 senders at once (`MAX_GROUP_PAIRINGS`), and parks one more join only while its files plus 32 MiB for each pairing, the parked one included, fit in 256 MiB (`MAX_GROUP_LINK_BYTES`). So one link holds at most 256 MiB (0118 points 4 and 5). The 32 MiB per pairing is charged for every form, a form without a file field included.
- The caps are per link, "since nothing one card does reaches another" (0112 point 2). The page has up to 8 waiting links, but a group link that has stopped or is full doesn't count toward the 8 (0112 point 4). Eight waiting group links can hold about 2 GiB (0116 "Consequences", as 0118 amends it), and a page that keeps adding group links has no bound at all.
- What memory costs: FID-7 measured about 1.1 GiB of extra memory per GiB held in a Blob in Chromium and WebKit, and 2.4 GiB in Firefox (`apps/web/src/lib/sink.ts`). So 512 MiB of files costs a tab about 1.1 to 1.3 GiB in Chromium and WebKit, and 1.7 to 2.1 GiB in Firefox.
- 256 MiB per link was borrowed from `BLOB_WARN_BYTES`, the size above which a page warns that a file is held in memory. Nobody measured it as a cap.
- Every link on the page shares one tab. A tab that runs out of memory crashes, and every link's submissions that the requester hasn't downloaded are lost. Requesters are mostly on desktops. Phones have less memory, and Firefox uses the most.

## Options considered

For each option: how much memory the tab's group links can hold, and what one link can take.

### A. Keep the per-link caps, and count a full link toward the 8

A group link that has stopped or is full keeps its place among the 8 links until it is removed.

| For                                                       | Against                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A small change, and no card needs to see another's files. | Eight links still hold about 2 GiB, which costs a tab about 4.2 GiB in Chromium and 6.8 GiB in Firefox. A full link holds no parked join, yet it takes one of the 8 places that follow the server's `parkedPerAddress`, so it keeps out one-person links too. One busy link still stops at 256 MiB while the others hold nothing. |

### B. One 512 MiB ceiling for all group links in the tab, counting what is in flight

The files of every group link on the page, plus a reservation for each pairing in flight and each parked join, never pass 512 MiB. A card parks one more join only when its reservation fits.

| For                                                                                                                                                                                                                       | Against                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A bound for the whole tab, however many group links it has: about 1.1 to 1.3 GiB in Chromium and WebKit, 1.7 to 2.1 GiB in Firefox. One busy link can take more than 256 MiB when the others are quiet. No server change. | Cards must see each other's files and reservations, so one card does reach another. One busy link can hold back the others, or stop them all. Room isn't shared fairly between links. |

### C. As B, with a 1 GiB ceiling

| For                  | Against                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Twice the room of B. | About 2.1 to 2.3 GiB in Chromium and WebKit, and 3.4 to 3.8 GiB in Firefox. That risks a crash on phones and in Firefox, which loses every link's submissions. |

### D. Reserve each offer's real size, and decline what doesn't fit

A pairing reserves nothing. At its offer the card reserves the bundle's size, and declines it when it doesn't fit in the ceiling.

| For                                                                   | Against                                                                                                                                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No 32 MiB reservation for a pairing whose files turn out to be small. | A sender learns only after Submit, once its offer is in, that the link has no room, and its submission is refused. Several offers that each fit alone can still arrive together. |

### E. A 512 MiB ceiling that counts only the files held

As B, but a pairing in flight reserves nothing.

| For                                                   | Against                                                                                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Simpler: no reservations, and no card waits for room. | Pairings in flight come on top: 8 links with 4 pairings of 32 MiB each add 1 GiB, so the tab can hold about 1.5 GiB, three times what it means to. |
