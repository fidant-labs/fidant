# 0128: Collecting a group's files with the CLI

- Status: Accepted
- Date: 2026-12-09
- Linear: FID-771
- Features: request, cli

This record amends 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`), 0108 (`0108-group-requests.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0116 (`0116-group-links-collect-files.md`), 0118 (`0118-concurrent-group-senders.md`), 0122 (`0122-tab-memory-budget-for-group-links.md`) and 0125 (`0125-group-pairing-time-limit.md`): read the points of them that "Replacements" below lists with those replacements, from FID-771's merge. Every replacement but the one that says where the caps are defined is about a link that `fidant request --group` makes, so a one-person request, the request page and every sender keep the rules they have. It changes nothing in what counts as a leak (see point 16).

## Context

- A group link (0108) lets anyone with it submit, as often as they like. The request page can make one. `fidant request` can't: it takes one file from one sender and ends its run (0106). An agent that collects from a group needs one run per person, each with its own link.
- Earlier records settle much of the CLI's group mode. It takes a submission without a prompt and saves its files into its folder (0116 point 7). It pins each sender's key only for that sender's own submission (0108 point 3). It keeps one parked `join` with `group`, and has up to 4 pairings at once (0118 point 7). It takes up to 32 MiB of files per submission and 100 submissions, and its link holds at most 512 MiB, counting 32 MiB for each pairing in flight and for the parked join (0122 point 8). After RECEIPT it keeps that pairing's socket until the sender lets go of the link, or for 5 s, so that the server doesn't give the next parked `join` to the sender that just delivered (0124 point 6).
- The server already takes `group` on a parked `join` from any client (0118 point 1), so nothing changes on the wire.
- `receiveRequest` (`apps/cli/src/receiver.ts`) is one run: it parks, pairs, pins one key at the accept, saves one file, and removes a partial file on every other end. After the accept, every end ends the run.
- `fidant request` asks for one file, with a fixed form. Receiving a text is FID-755, and composing the form is FID-759. So a group mode built now collects one file per submission.
- `--wait` times only the wait until a sender is accepted, 10 minutes by default, and never cuts off a transfer. The run has one result, so one exit code says it: 0 saved, 21 for a failed file, 124 when nobody came. stdout has at most two lines, the link and the saved path (0106, as 0114 amends it).
- With a group, some submissions can be saved while others fail. Anyone with the link can cause a failure. A sender that stalls is cut by two time limits, which the group mode has to follow (0125 points 1, 2 and 8).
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

## Decision

`fidant request --group [<folder>]` collects files from many senders on one link. A supervisor runs one receiver per submission (option A). `--wait` bounds the collecting, and accepted transfers then get up to 5 more minutes (option B). The run exits 0 when it saved at least one file (option A), and keeps the page's caps (option A). Without `--group`, `fidant request` keeps every rule it has, except that a name that can't be saved gets its own message (point 6).

1. **The option.** `--group` takes no value. Every other command refuses it with exit 2. `--wait` keeps its default of 10 minutes, so whoever collects from a large group passes a longer one.
2. **One receiver per submission.** `receiveRequest` gains a `group` flag, with which it handles exactly one pairing. The supervisor, `collectRequest` in `apps/cli/src/collector.ts`, parks a new receiver once the last one is paired, which is when the sender's key arrives and works (0118 point 4). Up to 4 receivers run at once, the parked one included. A receiver that declined an offer or found a wrong checksum ends once its sender closes the channel, or after 5 s, so it keeps its place until then. A receiver that ends before it is paired is replaced after 5 s, one that ends after it at once, if none is parked already. A receiver whose file is saved counts as ended at that moment, and its path is printed then. It keeps its socket until `host-gone`, until the socket drops, or for 5 s, whichever comes first, and keeps nothing if `host-gone` or the drop came before (0124 point 6). So a run uses at most 4 sockets, plus one for each delivered sender for up to 5 s. A sender cut after its accept keeps its place until then too (point 14). The run exits once every socket is closed, with 1000 unless it dropped.
3. **The wire.** Each `join` carries `wait` and `group`, and FORM says the request is a group's. The form stays one file field. A text is still refused (FID-755), and composing the form is still FID-759. Each receiver pins its own sender's key at the accept, so the next submission may bring any key.
4. **What `--wait` bounds.** The time spent collecting, from when the link is printed. When it runs out, the parked receiver stops, and so does every pairing whose file isn't accepted. Accepted transfers get up to 5 minutes to finish, enough for 32 MiB at about 0.9 Mbit/s. Whatever is left then stops, and its partial file is removed.
5. **A failed submission ends alone.** That covers a wrong checksum, invalid data, a text, an offer over the cap, a lost connection, a sender that takes too long (point 14), a bad key, the safety number on, a name that can't be saved, and a version too old on either side. Its partial file is removed, the saved files stay, and the run goes on. This departs from the page, where a version newer than its own (`outdated`) ends the link. The sender states that version, so one bad sender could end an agent's whole collection. The CLI prints how to upgrade and goes on.
6. **What ends the run early.** A server too old to hold a request, and a folder or disk that can't take a file: full, gone or not writable. The run then stops as when `--wait` runs out, and exits 1. Today "no free name after `(99)`" counts as such a save failure too, and senders control it, since they choose the name. It becomes a problem of its own, `name`, with every other name the file system refuses, and in a group it fails one submission only.
7. **Exit codes.** A failed submission never decides the code, because a stranger can cause one. 20 and 21 are never used with `--group`.

   | Ending                                                                                     | Code          |
   | ------------------------------------------------------------------------------------------ | ------------- |
   | `--wait` ran out or the link is full, with at least one file saved                         | 0             |
   | `--wait` ran out with no file saved, even if some submissions failed                       | 124           |
   | SIGHUP, SIGINT or SIGTERM, whether or not files were saved                                 | 129, 130, 143 |
   | An old server, a folder or disk that can't take a file, or a start that fails as 0106 says | 1             |
   | A usage error                                                                              | 2             |

8. **stdout.** Line 1 is the link. Then one line per saved file, its absolute path, printed only once its checksum matched. A name can't forge a line: control characters and line separators are refused (`FORBIDDEN_CHARACTERS`), and `safeName` replaces `/`.
9. **stderr.** Submissions are numbered at the accept, and each line about one then starts with `Submission <n>: `. Before the accept, the CLI prints only the wait for the relay and the failures that tell the requester something, such as an offer over the cap, without a number. A pairing lost before its offer prints nothing: every submit page pairs once just to read the form. A server that refuses the link is reported once per run. Every line still goes through `printable()`.
10. **A signal.** It stops every receiver at once. Partial files are removed, and saved files stay. A file whose checksum already matched still counts as saved, and its path is printed. A socket held after a saved file closes as point 2 says, so the exit can wait for it for up to 5 s.
11. **The relay.** A `refused` with `turn` starts a new attempt in the same receiver, which still counts as paired. The server keeps the freed sender for that attempt for up to 30 s, and doesn't give it to the parked `join` (0118 point 2). If the new attempt gets `busy`, or its socket drops while it waits, the receiver ends instead of parking beside the supervisor's parked one. If the sender left before that attempt's `join`, the server parks it and says nothing, so the receiver ends after the 30 s connect timeout.
12. **The caps.** The CLI writes to disk, so they protect the disk instead of memory, and a group link takes the same wherever it was made.
    - An offer over `maxGroupBundleBytes(REQUEST_FORM)`, which is 32 MiB of files and a little room for the manifest (about 48 KiB, so a hostile sender's files can pass 32 MiB by that much), is declined before any file is made. `fidant submit` and the submit page already refuse it before they send.
    - 100 saved submissions. Nothing parks while the saved files and the pairings in flight number 100.
    - 512 MiB for the link, counting 32 MiB for each pairing in flight and for the parked join. So nothing more parks once the saved files pass 480 MiB.
    - Once nothing is in flight and nothing can park, the run says that the link is full and ends with exit 0.
    - The caps move to `packages/transfer`, which the page and the CLI share. `--max-size` (FID-756) stays open for one-person runs.
13. **The same name twice.** `createFileSink` doesn't change. It opens each name with `wx`, so two senders who submit `a.pdf` at once get `a.pdf` and `a (1).pdf`.
14. **A stalled sender.** A group's receiver has both limits of 0125, as its point 8 says. From each key, the sender has 120 s (`GROUP_OFFER_MS`) to make its offer, the wait for it to allow our relay included, and then each 60 s must bring 1 MiB or the end (`receiveFile`, `GROUP_STALL_MS`). A receiver that waits again after `refused` with `turn` waits at most the 30 s of point 11 to be paired again. A sender that is too slow ends only its own submission, as `too-slow`, and the CLI says so. Cut before its offer, its socket closes at once. Cut after the accept, it gets DECLINE, and the receiver keeps its socket until `host-gone`, or for 5 s, as after a saved file. `--wait` and point 4's extra time can end it sooner. A sender that hosts the link and never sends its key has no such limit, because the limit starts at the key: the only waiting receiver stays unpaired, so no group join is parked, the server answers every other sender `already-hosted`, and after the 30 s connect timeout and the 5 s pause the next join pairs with the same sender again. So one such sender keeps everyone out until `--wait` ends. We accept this here, and the page has it too. 0118 point 8 counts a stalled sender as holding one pairing and not the link, which is true only once its key has arrived (0118 point 4). FID-822 covers it, for the page and the CLI.
15. **Versions.** `apps/cli` goes to 0.17.0. `MINIMUM_CLI` stays 0.14.0, since no form a released CLI uses changes. The server already takes `group` from any client. FID-771 leaves `OTHER_GAPS` in `apps/cli/src/parity.ts`.
16. **The leak model.** No exception is added or widened. Keys, content, names, sizes and senders' names stay where 0106 puts them for one file: in the CLI's memory, in its own output and in the chosen folder. Each submission has its own derived secret. The server sees the `join` it gets from the page's group card, and logs the same lines.

### Replacements

From FID-771's merge, read these points with these replacements. Those of 0106, 0107 and 0114 hold only with `--group`. The row for 0122 point 1, about where the caps are defined, holds for every link.

| Record | Where it says                                                                                                                                                                                                  | Read                                                                                                                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0106   | Decision: "waits for one sender, receives one file", and "ends the run on a lost connection"                                                                                                                   | It collects files from many senders, up to 4 at once. A lost connection ends only its own submission (0128 points 2 and 5).                                                                                                                                          |
| 0106   | "stdout": "Two lines at most", and "Line 2, only after a checked file is saved, is the saved file's absolute path"                                                                                             | Line 1 is the link, and each saved file adds one line, its path, once it is checked (0128 point 8).                                                                                                                                                                  |
| 0106   | "Waiting": `--wait` "times only the wait until a file starts arriving. It never cuts off a transfer under way"                                                                                                 | It times the whole collecting. An accepted transfer gets up to 5 more minutes, and is then cut off (0128 point 4).                                                                                                                                                   |
| 0106   | "Waiting": "`host-gone` before the file starts arriving park it again on a new attempt"                                                                                                                        | Once paired, the receiver ends, and the supervisor's parked one takes the next sender (0128 point 2).                                                                                                                                                                |
| 0106   | "The sender's key": "A bad key, or the CLI's own, ends the run", and "An offer with the safety number on" "ends the run with exit 1"                                                                           | It ends only that submission (0128 point 5).                                                                                                                                                                                                                         |
| 0106   | "The relay": "A `restart-offer` that arrives anyway, from a sender's page that stalled for 3 s or recovers a drop, fails in libdatachannel and ends the run with exit 1"                                       | It ends only that submission (0128 point 5).                                                                                                                                                                                                                         |
| 0106   | "Waiting": "`busy` joins again after 5 s", and "a socket that drops while it waits" parks again                                                                                                                | The same until the receiver is paired. After that, both end the receiver (0128 point 11).                                                                                                                                                                            |
| 0114   | Point 2: `fidant request` "says the sender's page or CLI is older and exits 21"; point 7: "A bundle of more than one item fails as invalid, exit 21"                                                           | Each ends only that submission and never decides the exit code (0128 points 5 and 7).                                                                                                                                                                                |
| 0122   | Point 1: `MAX_GROUP_TAB_BYTES` (512 MiB, "in `apps/web/src/request/group-full.ts`")                                                                                                                            | It, `MAX_SUBMISSIONS`, `MAX_GROUP_PAIRINGS` and `groupWaits` are in `packages/transfer/src/group-caps.ts`, which the page and the CLI share.                                                                                                                         |
| 0106   | "After the file": "Once the run ends, saved or not, the CLI closes its socket and never joins again"                                                                                                           | The same for each receiver once it has paired and ended, except that one that saved its file keeps its socket for up to 5 s. The run goes on joining until `--wait` runs out, the link is full, a signal comes, or point 6 ends it (0128 points 2, 4, 6, 10 and 12). |
| 0106   | "Never replacing a file": "up to `name (99).ext`, then ends the run with exit 1"                                                                                                                               | It ends only that submission (0128 point 6).                                                                                                                                                                                                                         |
| 0106   | "Exit codes", as 0114 replaces its 20 and 21                                                                                                                                                                   | Point 7's table.                                                                                                                                                                                                                                                     |
| 0106   | Security review point 3: "the CLI takes what the page would. A write that fails ends the run and removes the file"                                                                                             | The CLI takes up to 32 MiB of files per submission, 100 submissions and 512 MiB for the link. A write that fails removes its file and ends the run with exit 1, once the accepted transfers ended (0128 points 6 and 12).                                            |
| 0107   | Its replacement of 0106's "The sender's key": "From the pin on, any other key ends the run"                                                                                                                    | The pin holds only for its own submission, and the next one may bring any key (0128 point 3).                                                                                                                                                                        |
| 0107   | Its replacement of 0106's point 8: "Every sender that pairs before the CLI accepts a file learns the requester's network addresses from its ICE candidates"                                                    | Every sender that pairs while the run collects learns them (0128 point 2).                                                                                                                                                                                           |
| 0114   | Point 7: "A text item ends as `mismatch` before any file is made: no RECEIPT, exit 21", and "`--wait` stops at the accept"                                                                                     | A text ends only that submission, with no effect on the exit code, and `--wait` goes on after an accept (0128 points 4, 5 and 7).                                                                                                                                    |
| 0108   | Point 7: "It needs the CLI to receive text, which FID-755 adds first. Until then the CLI makes only one-to-one requests"; and "Consequences": "FID-771 adds group requests to `fidant request`, after FID-755" | The CLI's group requests come before FID-755, since a group link takes files too (0116). They ask for one file, and a text is refused until FID-755 (0128 point 3).                                                                                                  |
| 0116   | Point 7: "it takes a submission without a prompt, up to the same caps, and saves its files into its folder", as 0122 replaces its caps                                                                         | The same, with one file per submission until FID-759 (0128 points 3 and 12).                                                                                                                                                                                         |
| 0118   | Point 1: "Only a group link's card sends it. A one-person request, `fidant request` and a `/r/` join never carry it"                                                                                           | A group link's card and `fidant request --group` send it. A one-person request, `fidant request` without `--group` and a `/r/` join never carry it (0128 point 3).                                                                                                   |
| 0118   | Point 7: "only the page sends it"; and "one parked join with `group`, up to 4 pairings and the same caps", as 0122 replaces its caps and 0124 adds the held socket                                             | The page and `fidant request --group` send it. The caps are 0128 point 12's, and the held socket is point 2's.                                                                                                                                                       |
| 0122   | Point 5, as point 8 applies it to the CLI: "every group link on the page stops for good"                                                                                                                       | The run has one link, so only that link stops, once its own files pass 480 MiB. The run then ends with exit 0 (0128 point 12).                                                                                                                                       |
| 0122   | Point 8: "FID-771's group mode holds that link to the same 512 MiB, counted as points 3 to 5 say"                                                                                                              | The same, counting the files saved on disk instead of files in memory (0128 point 12).                                                                                                                                                                               |
| 0125   | Point 1, as point 8 applies it to the CLI: after a `turn` refusal, the new attempt "waits for its sender for at most 120 s too"                                                                                | It waits at most 30 s to be paired again, the connect timeout (0128 points 11 and 14).                                                                                                                                                                               |
| 0125   | Point 4, as point 8 applies it to the CLI: it "frees the pairing and what it reserved" when it cuts a sender                                                                                                   | The same, except that a receiver that cut its sender after the accept keeps its place until `host-gone`, or for 5 s (0128 points 2 and 14).                                                                                                                          |
| 0125   | Point 7: "`fidant request` have neither limit"                                                                                                                                                                 | `fidant request` without `--group` has neither limit. With it, both hold (0128 point 14).                                                                                                                                                                            |

## Consequences

- An agent or a script collects from a group with one link and one run, and reads each file's path from stdout as it is saved.
- A script can't tell from the exit code that some submissions failed. stdout lists what was saved, and stderr says what failed.
- A run can outlast `--wait` by up to about 5 minutes.
- Anyone with the link can write about 512 MiB into the chosen folder, in up to 100 files, or use up the 100 submissions. Each submission shows its sender's key fingerprint, but nothing asks before saving. A requester who needs to know who sent a file uses a one-person request.
- One sender that hosts the link and never sends its key keeps everyone else out until the run ends (point 14, FID-822). Four that send their keys and stall are cut, but can pair again at once (0125, "Consequences").
- A group of more than 100 people, or files of more than 480 MiB in all, can need a second run with a new link.
- A one-person run also tells a name that can't be saved from a folder that can't be written. Its exit code stays 1.
- A file still can't be continued after a dropped connection (FID-753). In a group, its sender submits again on the same link.
- FID-771's pull request updates `docs/how-fidant-works.md`, `docs/features.md` and the `/how/cli` text. `docs/invariant-exceptions.md` doesn't change, since what it says of the requester's machine holds for each file.
