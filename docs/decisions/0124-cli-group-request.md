# 0124: Collecting a group's files with the CLI

- Status: Proposed
- Date: 2026-12-09
- Linear: FID-771
- Features: request, cli

## Context

- A group link (0108) lets anyone with it submit, as often as they like. The request page can make one. `fidant request` can't: it takes one file from one sender and ends its run (0106). An agent that collects from a group needs one run per person, each with its own link.
- Earlier records settle much of the CLI's group mode. It takes a submission without a prompt and saves its files into its folder (0116 point 7). It pins each sender's key only for that sender's own submission (0108 point 3). It keeps one parked `join` with `group`, and has up to 4 pairings at once (0118 point 7). It takes up to 32 MiB of files per submission and 100 submissions, and its link holds at most 512 MiB, counting 32 MiB for each pairing in flight and for the parked join (0122 point 8).
- The server already takes `group` on a parked `join` from any client (0118 point 1), so nothing changes on the wire.
- `receiveRequest` (`apps/cli/src/receiver.ts`) is one run: it parks, pairs, pins one key at the accept, saves one file, and removes a partial file on every other end. After the accept, every end ends the run.
- `fidant request` asks for one file, with a fixed form. Receiving a text is FID-755, and composing the form is FID-759. So a group mode built now collects one file per submission.
- `--wait` times only the wait until a sender is accepted, 10 minutes by default, and never cuts off a transfer. The run has one result, so one exit code says it: 0 saved, 20 or 21 for a declined or failed file, 124 when nobody came. stdout has at most two lines, the link and the saved path (0106).
- With a group, some submissions can be saved while others fail. Anyone with the link can cause a failure, or stall a transfer for as long as they like. A time limit on each pairing is FID-790, not built yet.
- The page's 512 MiB is a memory ceiling (0122). The CLI writes each file to disk as it arrives, so its memory isn't at stake, but whoever has the link can fill the disk. `--max-size`, a cap the requester sets, is FID-756.

## Options considered

### How one run takes several submissions

#### A. A supervisor over receivers that each take one submission

`receiveRequest` keeps handling one pairing. A small supervisor parks a new receiver each time the last one is paired, up to 4 at once.

| For                                                                                                                                                                                                                                         | Against                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| The pin, the partial file and the cleanup stay inside one receiver, so one submission's failure can't reach another's. It is the page's shape: one attempt on its own socket per pairing (0118 point 4). The one-person run barely changes. | A new module, which must count submissions and bytes across receivers and decide which ends stop the whole run. |

#### B. One receiver that holds several pairings

`receiver.ts` keeps a list of attempts, each with its own pin, file and result.

| For                          | Against                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| One module holds everything. | It rewrites the code that every one-person run uses, where each end now ends the run. A mistake there mixes up two senders' keys or files. |

#### C. One submission at a time

The run parks again only after each submission ends.

| For                                                 | Against                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The least to build: a loop around `receiveRequest`. | Senders wait in line, and one that stalls holds everyone up. 0118 ended this on the page. |

### What `--wait` bounds

#### A. The whole run

Everything stops when `--wait` runs out, a transfer under way included.

| For                                                   | Against                                     |
| ----------------------------------------------------- | ------------------------------------------- |
| One simple limit. The caller knows when the run ends. | It cuts off a sender who submitted in time. |

#### B. The collecting, then a bounded time for transfers under way

When `--wait` runs out, the run takes no new submission. Those already accepted get a fixed extra time to finish.

| For                                                                                               | Against                                         |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| A sender who submitted in time gets through, and a stalled one can't keep the run alive for good. | The run can outlast `--wait` by the extra time. |

#### C. The wait for the next submission

The timer starts again after each submission.

| For                                                                           | Against                                                                                                                                         |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| The run ends soon after the last sender, without the caller guessing a total. | Anyone with the link can keep the run alive by submitting again. It also ends during a quiet hour while some of the group haven't answered yet. |

### The exit code when some submissions failed

#### A. 0 when at least one file was saved, 124 when none was

A failed submission is only reported on stderr.

| For                                                                                                            | Against                                                     |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| A stranger with the link can't turn a good run into a failed one. stdout already lists exactly what was saved. | A script can't tell from the code that a submission failed. |

#### B. 21 when any submission failed

| For                             | Against                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A script notices every failure. | Anyone with the link can make every run fail. A sender who failed and then submitted again still leaves the run marked as failed. |

### What limits the disk one run can fill

#### A. The page's caps

32 MiB of files per submission, 100 submissions and 512 MiB for the link, as 0122 point 8 says.

| For                                                                                                                                             | Against                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| A bound on what a stranger can write. A group link takes the same wherever it was made, and the senders' side already refuses more than 32 MiB. | 512 MiB was chosen for a tab's memory, so it is lower than most disks need. A bigger group needs a second run. |

#### B. No cap on the link, only 32 MiB per submission

| For                                                               | Against                                                                                                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| The disk has room, and a long run never stops because it is full. | Anyone with the link can fill the disk for as long as the run waits. It departs from 0122, and the requester can't set a limit until FID-756. |
