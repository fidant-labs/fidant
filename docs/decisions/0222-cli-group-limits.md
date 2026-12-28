# 0222: Limits a group request in the CLI can set

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-831, FID-843
- Features: request, cli

This record amends 0111 (`0111-every-send-a-bundle.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0125 (`0125-group-pairing-time-limit.md`), 0128 (`0128-cli-group-request.md`), 0134 (`0134-cli-request-file-fields.md`), 0136 (`0136-cli-request-size-and-quarantine.md`) and 0138 (`0138-group-link-submission-limit.md`): read the points of theirs that "Replacements" below lists with those replacements, from this record's merge. It changes nothing in what counts as a leak (point 7).

## Context

- `fidant request --group` takes up to 32 MiB of files per submission, 100 submissions and 512 MiB in all (0128 point 12). The request page lets its user pick how many submissions a link takes (0138), and `fidant request` for one person takes `--max-size` (0136). `--group` has neither.
- Only a bundle's manifest gives its files' sizes, and it comes after ACCEPT. A bundle just over the limit is therefore refused after the accept, by a plain close. The sender reads that as a lost connection, stays on the link and sends the same files again. Measured for 0136: 13 times in 75 s, with a second sender kept out the whole time.
- A sender declined at its offer stays on the link too. The submit page offers again when a requester's `join` comes (0127 stops it after 5 connections), and a group link always parks another.
- A sender that gets DECLINE after ACCEPT fails and lets go of the link (0125 point 5). Every CLI that the floor lets start, 0.28.0 or later, does that, and so does every submit page.
- DECLINE is empty. A released sender refuses one with a body as a bad frame and ends as after a lost connection, so a reason in it would bring the loop back for that sender.

## Options considered

### How a group's sender is refused for its size

| Option                                   | For                                                                     | Against                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A. Always after ACCEPT, with DECLINE     | One way out, after which every sender in use lets go. No frame changes. | The first pieces of a file that is clearly too large are sent and dropped, at most the credit window. The sender's fingerprint is shown. |
| B. At the offer when it shows, else as A | A clearly too large file costs nothing.                                 | A submit page declined at the offer stays on the link and offers again, up to 5 times, unless the sender changes too.                    |
| C. A DECLINE with a reason               | The sender knows why.                                                   | Released senders refuse the frame and loop. It needs a higher `MINIMUM_CLI`.                                                             |

### What the sender says

| Option                                                  | For                                             | Against                                                                       |
| ------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------- |
| D. Both causes in one message                           | True whichever it was.                          | The sender has to ask, or think, which one it was.                            |
| E. Guess from the time since ACCEPT, 60 s being a stall | One cause. A size refusal comes within seconds. | A guess, and wrong on a connection so slow that the manifest takes that long. |

## Decision

Options A and D.

1. **`--max-size` with `--group`** limits the files of each submission together, written as 0136 point 1 says. It can be at most 33.5MB, because a group link takes at most 32 MiB for each submission: more stops the CLI with exit 2 before any request.
2. **The refusal.** The CLI accepts every offer that a group link takes. When the manifest shows files over the limit, it makes no file, sends DECLINE, keeps the connection up as after any DECLINE, and keeps the pairing's socket until the sender lets go of the link, for at most 5 s, as 0125 point 4 says of a stalled sender. Only that submission ends. stderr says "The sender offered more than --max-size, so the CLI declined it." after its number.
3. **For one person too.** `fidant request --max-size` without `--group` keeps its check at the offer, and also sends DECLINE when only the manifest shows files over the limit. The run ends with exit 21 as before.
4. **The sender's words.** They name both causes, since DECLINE doesn't tell them apart. `fidant submit` says: "The requester's side stopped the submission before all of it had arrived: it took too long, or the files are larger than they take. If they may be too large, ask how much they take. Otherwise, run fidant submit again to retry." It exits 21. The submit page says the same in English and Swedish, with Remove as the way to try again.
5. **`--stop-after <number>`**, a whole number from 1 to 100 and only with `--group`, is the limit that the page calls "Stop after … submissions" (0138). 100 without it. At that number the run ends as it does at 100, with exit 0, and the line names the number: "The link is full: it takes at most 8 files, and 512 MiB in all."
6. **Secrets don't count** towards `--max-size` in any command, because a refusal would tell their length. A request asks for files or for a secret, never both, so `fidant request --secret` refuses the option, with `--group` too. `--stop-after` works with `--secret`.
7. **The leak model.** No exception is added or widened. DECLINE stays empty and encrypted. The two numbers stay in the CLI: they are not in the request link, FORM or any signaling message. The server sees a refused submission end as it sees a stalled one end.
8. **Versions.** No frame, message or link changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. The options reach users with the next release of the CLI.

### Replacements

| Record | Where it says                                                                                                                                                                                                            | Read                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 0111   | Point 6, as 0125 reads it: DECLINE answers the offer, "and on a group link it also stops a submission that stalls"                                                                                                       | Also, from `fidant request`, one whose files are over `--max-size` (points 2 and 3).                                                           |
| 0114   | "Context", as 0125 reads it: once a receiver has accepted it can't decline, "except that a group link's card sends DECLINE after ACCEPT to a submission that stalls"                                                     | `fidant request` does so too for files over `--max-size` (points 2 and 3).                                                                     |
| 0125   | Point 5: "On a request link it fails as "took too long"", and the words of the submit page and `fidant submit`                                                                                                           | It fails as stopped by the requester's side, with the words of point 4.                                                                        |
| 0125   | Point 7: "A one-person request, a recipient link and `fidant request` have neither limit"                                                                                                                                | The same. DECLINE after ACCEPT can still come from `fidant request` for one person, for the size (point 3).                                    |
| 0128   | Point 12, as 0134 and 0136 read it: "Nothing parks while the saved submissions and the pairings in flight number 100", 32 MiB for each pairing, and "`--max-size` is for one-person runs only, and `--group` refuses it" | The number is `--stop-after`'s, 100 without it, each pairing counts as `--max-size` when it is given, and `--group` takes it (points 1 and 5). |
| 0134   | Point 8: "The link takes 100 submissions and 512 MiB, as before."                                                                                                                                                        | Or the fewer submissions `--stop-after` says (point 5).                                                                                        |
| 0136   | Point 1: `fidant request` with `--group` refuses the option                                                                                                                                                              | It takes it (point 1).                                                                                                                         |
| 0136   | Point 3: "A bundle larger than the limit plus 16,388 bytes gets DECLINE" at the offer                                                                                                                                    | The same without `--group`. With it, the offer is accepted and point 2 here follows.                                                           |
| 0136   | Point 4: "the sender only sees the connection end, as with a text in place of a file"                                                                                                                                    | The sender gets DECLINE after ACCEPT (point 3).                                                                                                |
| 0136   | Point 5: "Either refusal ends the run with exit 21"                                                                                                                                                                      | The same without `--group`. With it, only the submission ends (point 2).                                                                       |
| 0136   | Point 6: `fidant request --group --max-size <size>` stops with exit 2                                                                                                                                                    | Only for more than 33.5MB (point 1).                                                                                                           |
| 0136   | "Consequences": a sender over the limit by up to about 16 KiB "sees a lost connection instead of a decline", and "A requester can't set a limit for a group link"                                                        | It learns that the requester's side stopped the submission (point 4), and a requester can (point 1).                                           |
| 0138   | "Replacements", row for 0128 point 12, and "Consequences": `fidant request --group` always takes up to 100                                                                                                               | Unless `--stop-after` says fewer (point 5).                                                                                                    |

## Consequences

- A file over the limit ends its own submission once, and the next sender gets in.
- A submit page opened before this record's release, or a released `fidant submit`, lets go of the link as well, but still says that it most likely took too long. Its user may try again and be refused again.
- With `--group`, up to about 6 MiB of a file that is clearly too large can be sent before the refusal. It is never written to disk.
- With a `--stop-after` as low as the senders already connected, no other sender gets in until one of them has ended.
- Anyone with the link can use up a low `--stop-after` and so keep others out, as on the page (0138).
- A changed sender can still ignore DECLINE and come back, as after a stall (0125).
- A text sent to a group run that asks for files is still refused with a plain close. `fidant submit` and the submit page follow the form, so only a changed sender does that.
