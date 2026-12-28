# 0239: Whether a group submission may hold more than 32 MiB of files

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-802
- Features: request, cli

Proposed: leave the cap at 32 MiB, since nobody has asked for more and a larger file already has a way. When someone does ask, raise it to 64 MiB and let the request tell its senders the number.

## Context

- A group link takes up to 32 MiB of files per submission (`MAX_GROUP_FILES_BYTES`, 0116). Since 0118 up to 4 senders send to one link at once, so the cap no longer sets how long a sender waits for the one before.
- FID-802 describes a limit of 256 MiB per link. That is gone. Since 0122 all group links in a tab share 512 MiB, and each pairing reserves the full cap, whatever its files weigh. `fidant request --group` has the same 512 MiB for its one link (0128), but writes the files to disk.
- A larger file has a way already: a request link for one person, which has no such cap and asks the requester for a click. The page and the CLI tell the sender so. At most 8 such links wait at a time (0112).
- We know of nobody who has asked for more.

### What the cap does to the tab

The requester's browser, how much it grew in MiB. Median of 3 runs, with the lowest and highest in brackets.

| Senders at once, and size each | Chromium, peak | Chromium, files waiting | Firefox, peak       | Firefox, files waiting |
| ------------------------------ | -------------- | ----------------------- | ------------------- | ---------------------- |
| 1 of 32 MiB                    | 145 (144–146)  | 130 (130–135)           | 151 (150–153)       | 150 (146–151)          |
| 1 of 64 MiB                    | 189 (185–190)  | 175 (153–176)           | 268 (243–277)       | 242 (227–242)          |
| 1 of 128 MiB                   | 258 (255–262)  | 224 (224–229)           | 408 (396–421)       | 309 (295–395)          |
| 4 of 32 MiB                    | 307 (298–312)  | 272 (260–274)           | 517 (450–523)       | 416 (348–518)          |
| 4 of 64 MiB                    | 444 (442–469)  | 402 (396–409)           | 725 (709–743)       | 711 (703–724)          |
| 4 of 128 MiB, a full tab       | 723 (720–761)  | 674 (674–698)           | 1,279 (1,277–1,283) | 1,138 (1,138–1,278)    |
| 16 of 32 MiB, a full tab today | 753 (734–759)  | 685 (675–688)           | 1,279 (1,251–1,291) | 1,157 (1,154–1,198)    |

A full tab costs about the same at either cap: about 0.7 GiB in Chromium and 1.1 to 1.3 GiB in Firefox. The 512 MiB bound the memory, not the 32.

How it was measured: on 2026-12-28, on a Mac with 64 GB, in headless Chromium and Firefox from Playwright 1.66.1, against a local server, with random bytes as files. The cap was 128 MiB in a scratch copy, and 32 MiB for the last row, where 4 of the 16 senders at a time were paired. The number is the resident memory of all the browser's processes, every 100 ms, less what it was with the empty link open. "Waiting" is 20 s after the last file came. No run was more than 13 % from the median in Chromium, or 28 % in Firefox, which frees memory when it likes. Memory that two processes share counts twice; macOS's own count, which leaves some shared memory out, gave 509 MiB instead of 674 for Chromium with 4 of 128 MiB waiting. One run with a normal profile on disk instead of a private one gave 658. Safari, phones, a tab in the background and the moment of saving were not measured.

### What a phone can take

Nobody has run this on a phone, so we don't know where one fails. What others say:

- **iPhone.** A WebKit engineer: a page's process has "a "soft" limit of around 1.5GB", "somewhat lower on iPhone models with less RAM", above which iOS may end it ([WebKit bug 277848](https://bugs.webkit.org/show_bug.cgi?id=277848), 2024). Apple publishes no number that we found.
- **Android.** Chrome keeps Blobs in memory up to 1 % of the phone's RAM and may put the rest on disk, up to 6 % of its size ([Chromium's `blob_memory_controller.cc`](https://chromium.googlesource.com/chromium/src/+/HEAD/storage/browser/blob/blob_memory_controller.cc), read 2026-12-28). What the page needs beside its Blobs isn't in that limit.

0122 estimated 1.1 to 1.3 GiB for a full tab in WebKit. That is under the iPhone's 1.5 GB, but not by much. It argues against more than 512 MiB in a tab, and is the same at every cap.

### What a higher cap costs in places

Each pairing reserves the cap, so a higher one leaves fewer places, also when every file is small. Worked out with `groupWaits`:

| Cap     | Places for senders in an empty tab, over all its group links | One link pairs with 4 at once until the tab holds | Every link stops above | Full-size submissions that fill the tab |
| ------- | ------------------------------------------------------------ | ------------------------------------------------- | ---------------------- | --------------------------------------- |
| 32 MiB  | 16                                                           | 384 MiB                                           | 480 MiB                | 16                                      |
| 64 MiB  | 8                                                            | 256 MiB                                           | 448 MiB                | 8                                       |
| 128 MiB | 4                                                            | anything at all                                   | 384 MiB                | 4                                       |

The slowest sender that is let go on, 1 MiB a minute (0125), can hold a place for 32, 64 or 128 minutes.

The same constant also says what a link for one person takes into memory without a click (0121). Those links don't count towards the 512 MiB. With 8 of them, that goes from 256 MiB to 512 MiB or 1 GiB, unless the two get a constant each.

### What an older sender or requester does

Tried once each with 40 MiB, with the raised copy on one side and, on the other, the pages and the CLI built from the commit that made the CLI 0.28.0 (01686332).

| Sender                    | Requester                               | What happens                                                                                                                                                                                                                                   |
| ------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fidant submit` 0.28.0    | Raised page                             | Refuses before it sends: "takes up to 32 MiB of files, and this is more". Exit 21.                                                                                                                                                             |
| Submit page opened before | Raised page                             | Refuses before it sends, with the same number. 32 MiB still goes through.                                                                                                                                                                      |
| Raised submit page        | Page opened before, or 0.28.0 `--group` | Worse. It is declined at the offer, connects again by itself, and is declined 4 times within seconds. It then says that the requester declined it, that the connection ended 5 times, and to reload and submit again, which would do the same. |
| Raised `fidant submit`    | Page opened before                      | "The recipient declined the file." Exit 20, and nothing about the size.                                                                                                                                                                        |

So nothing is lost or half sent. An older sender only refuses what would now be allowed. The bad case is a newer sender with an older requester, because the sender uses its own number and nobody tells it the requester's. A page can stay open for days, and `MINIMUM_CLI` reaches only the CLI.

## Options considered

| Option                                                    | For                                                                                                                                                                                                                           | Against                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave it at 32 MiB                                     | Nothing to build. The most places, and the most submissions before the tab is full. The sender of a larger file is told what to do.                                                                                           | Someone who collects larger files from many people makes a link for each, 8 at a time.                                                                                                                                                                                                                                                                        |
| B. 64 MiB                                                 | Twice the size, with 4 senders at once until the tab holds 256 MiB. No more memory in the worst case.                                                                                                                         | Half the places. The bad case above, unless D's key comes with it. The number stands in about 30 files, both languages included.                                                                                                                                                                                                                              |
| C. 128 MiB                                                | Four times the size.                                                                                                                                                                                                          | As B, and one link's 4 senders take the whole tab, so its other group links wait. After any file at all, only 3 can send at once. Four submissions, junk included, fill the tab.                                                                                                                                                                              |
| D. The requester picks the cap, and FORM tells the sender | Solves the bad case for good: a sender uses the requester's number, and 32 MiB when there is none. Released senders ignore a key they don't know (0226). It also lets a sender learn of a lower `--max-size` before it sends. | A new key in FORM, one more choice in step 2, `--max-size` above 33.5MB, both senders, both languages and the docs. The page's 512 MiB still need a highest number, so on the page the question stays. In the CLI, whose files go to disk, it goes away. Released senders go on refusing over 32 MiB.                                                         |
| E. Files go to disk as they arrive                        | No memory limit for those files.                                                                                                                                                                                              | A folder picked beforehand works only in [some browsers](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker), so the others keep a cap, and a stranger's files land on the disk unseen (0116). The browser's own storage writes every file twice, and an unencrypted copy can stay after a crash (0174). Senders still need D's key. |

## Decision

Option A, proposed. The cap stays at 32 MiB of files per submission, and nothing in the code changes.

1. **Why.** Memory is not what speaks against more: a full tab costs the same at every cap. A higher cap costs places, also for groups whose files are small, and lets fewer senders fill the tab. That is a price for every group link, for a need that nobody has reported.
2. **What would change this.** One requester who needs larger files from a group, and for whom links for one person don't do.
3. **What to build then.** B with D's key, in one pull request, but not a choice of cap in step 2:
   - 64 MiB, not 128 MiB, so that one link's 4 senders reserve at most half of the tab.
   - The cap as a key beside `fields` in FORM. A sender uses it, and 32 MiB when it is missing. `MINIMUM_CLI` and `FRAME_VERSION` then stay, because neither side meets a number it doesn't expect.
   - A constant of its own for what a link for one person takes without a click, which stays at 32 MiB.
   - The 512 MiB for the tab stay.
4. **Not proposed.** Files straight to disk on the page (E). It is a decision of its own, about a stranger's files on the requester's disk, and the browsers without a folder picker would keep a cap.

## Consequences

- Someone who collects files over 32 MiB from many people still makes a link for each person, and presses Receive for each.
- No text, test, version or record changes. The records that name 32 MiB stay true.
- A sender still learns of a `--max-size` under 32 MiB only by being refused (0222).
- Nothing changes in what counts as a leak. With point 3, the cap would reach only the sender, inside the encrypted FORM.
