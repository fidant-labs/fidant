# 0219: A size limit in fidant receive

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-888
- Features: send, cli

This record amends 0136 (`0136-cli-request-size-and-quarantine.md`) and 0146 (`0146-cli-receive.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-888's merge. It changes nothing in what counts as a leak.

## Context

- `fidant receive` takes files of any size. In a terminal it shows the offer's size and asks first. With `-y`, or when the link comes from a pipe or a file, it saves at once, so an offer can fill the disk before a write fails and the files are removed (0146, Consequences).
- `fidant request --max-size` has a limit for this, with its rules in 0136 points 1 to 5. 0146 point 4 left it out of `fidant receive`.
- `fidant request` never has a secret under a limit: `--secret` refuses the option, because refusing a secret by its size would tell its length (0136 point 6). A send link can hold up to 10 items, any of them a secret of at most 32 KiB (0189), and the CLI learns which only from the manifest, after ACCEPT. It prints neither a secret's name nor its size (0146 point 6).

## Options considered

| Option                                                              | For                                                                                 | Against                                                                                                                                                           |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. The limit is on the files, and the offer has room for 10 secrets | A refusal says something only about files, whose sizes the CLI prints anyway.       | Secrets can take 320 KiB beyond the limit. Files over it by less than 344,068 bytes are refused only after ACCEPT, so their sender sees a lost connection.        |
| B. The limit is on files and secrets together                       | One number for all that reaches the disk. The offer needs room only for the header. | A refusal in a job's log or an agent's transcript tells that a secret is longer than the limit, which would widen an exception in `docs/invariant-exceptions.md`. |

## Decision

Option A. `fidant receive --max-size <size>` refuses files that are together larger than that. What 0136 points 1 to 5 say of how the size is written, of the two checks, of an offer after a drop and of the end holds here too: exit 2 for a size it can't read, before any request, and exit 21 with "The sender offered more than --max-size, so the CLI declined it." The differences:

1. **Secrets don't count**, whether the CLI shows them or saves them.
2. **At the offer**, a bundle larger than the limit plus 344,068 bytes gets DECLINE: a header of at most 16,388 bytes and 10 secrets of 32 KiB. So no secret can make the CLI refuse an offer.
3. **No usage error shows the value**, because it can be a broken link (0146 point 2).
4. **Versions.** No message, frame or link changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. The option reaches users with the next release of the CLI.

### Replacements

| Record | Where it says                                                                                         | Read                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 0136   | Point 1: "Every other command, and `fidant request` with `--group` or `--secret`, refuses the option" | The same, except that `fidant receive` takes it.                                                                    |
| 0146   | Point 4: "Every other option stops it with exit 2, `--max-size` included."                            | `--max-size` is one of its options. Every other option still stops it with exit 2.                                  |
| 0146   | Point 5: a run that gets its link through a pipe or a file "never asks, and saves at once"            | The same, unless the files are over `--max-size`. Such an offer is never asked about when point 2 here declines it. |
| 0146   | Consequences: "Without a terminal nothing limits the size"                                            | The same without `--max-size`.                                                                                      |

## Consequences

- A script, a CI job or an AI agent can bound what a send link writes to its disk: the limit, and at most 320 KiB of secrets.
- Without `--max-size`, `fidant receive` still takes any size.
- After a refusal at the manifest, the sender sees a lost connection, not a decline, as in 0136 point 4.
- A CLI released before this record stops with exit 2 when it is given the option, before any request.
