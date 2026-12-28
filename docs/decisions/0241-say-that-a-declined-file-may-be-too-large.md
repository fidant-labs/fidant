# 0241: Say that a declined file may be too large

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1038
- Features: request, cli

This record amends 0136 (`0136-cli-request-size-and-quarantine.md`) and 0222 (`0222-cli-group-limits.md`): read the points of theirs that "Replacements" below lists with those replacements, from the merge of FID-1038's pull request. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once a maintainer has agreed to it.

## Context

- `fidant request --max-size` for one person refuses files at two points. When the offer already shows that they are too large, it sends DECLINE at once. When only the manifest shows it, because they are over the limit by less than about 16 KiB (more with texts or choices), it sends DECLINE after ACCEPT (0222).
- After ACCEPT the sender's words name the size as a possible cause (0222 point 4). At the offer they didn't: `fidant submit` said "The recipient declined the file." and the submit page "The person who asked declined it." So the sender of a file far over the limit learned less than the sender of one just over it.
- A person who answers `n` in `fidant request`, or presses Decline on the request page, sends the same DECLINE. The frame is empty, so the sender can't tell which it was.
- `fidant request` for one person ends after either refusal, and its link with it. The request page can wait on the same link again. The submit page said only "If they wait for a submission on this link again, it is offered again."

## Options considered

| Option                                              | For                                                                                         | Against                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A reason in DECLINE                              | The sender knows which it was.                                                              | Released senders refuse a DECLINE with a body and read it as a lost connection (0222), so it needs a higher `MINIMUM_CLI`. It also tells the sender whether a person said no or a limit did. |
| B. Words that name both causes                      | True whichever it was. No frame changes, and it works with every released `fidant request`. | The sender has to ask which one it was.                                                                                                                                                      |
| C. Accept every offer, as `--group` does, then stop | One point of refusal, one text and one exit code.                                           | Up to about 6 MiB of a file that is clearly too large is sent for nothing. Without `-y`, the CLI asks its user about a file it is going to refuse. The text would still name two causes.     |

And the exit code of `fidant submit`:

| Option                                      | For                                                       | Against                                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| D. Keep 20 at the offer and 21 after ACCEPT | Each code keeps its meaning, and no script has to change. | Two codes for files over the same limit.                                                                                                |
| E. 21 for both                              | One code for "too large".                                 | A person's no would exit 21 too, because the sender can't tell them apart. 20 is there for that no: a choice that a retry won't change. |
| F. 20 for both                              | One code for "too large".                                 | After ACCEPT on a group link the usual cause is a stall (0125), which a retry can fix. 20 would say that somebody chose to refuse it.   |

## Decision

Options B and D.

1. **The words.** When a submission that holds a file is declined at its offer, `fidant submit` says: "The requester's side declined the submission: they said no, or the files are larger than they take. If the files may be too large, ask how much they take." The submit page says the same in its own words, in English and Swedish. A submission without a file, such as a secret or a choice, can't be too large, so its sender reads what it read before.
2. **What happens next.** After any decline the submit page says first that the request may have ended, so that a new link may be needed, and then that the submission is offered again if they wait on the link again.
3. **The exit codes stay.** 20 means that the requester's side declined the offer, before anything of the files was sent. 21 means that it stopped a submission it had accepted. Files over `--max-size` can end either way, and the words name the size both times.
4. **Send links don't change.** On a send link both refusals already read as the same decline, with 20 (0222 point 3).
5. **The leak model.** No exception is added or widened. DECLINE stays empty and encrypted, and nothing new is sent.
6. **Versions.** No frame, message or link changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. `fidant submit` of 0.29.0 or older says only that the recipient declined.

### Replacements

| Record | Where it says                                                                                               | Read                                                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 0136   | Point 3: "The sender learns that it was declined"                                                           | The sender learns that it was declined, or that the files are larger than the requester takes, but not which (0241 point 1). |
| 0222   | Point 4: "For a submission that holds a file they name both causes, since DECLINE doesn't tell them apart." | The same, and so do the words for one declined at its offer (0241 point 1).                                                  |

## Consequences

- A sender who got a plain no also reads that the files may be too large.
- A script that has to know whether the size was the reason can't learn it from the exit code. The requester's side does know: `fidant request` exits 21 for the size and 20 for a no.
- A send page, or `fidant send`, whose file `fidant receive --max-size` declines still says only that the recipient declined.
