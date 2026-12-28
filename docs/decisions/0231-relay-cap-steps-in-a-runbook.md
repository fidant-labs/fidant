# 0231: The relay cap's pause and restore steps live in a runbook

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-150
- Features: relay

This record amends 0011 (`0011-relay-monthly-cap.md`), which stays Accepted: read it with the replacements below. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- 0011's "Pause the cap" says to restore the relay's ports by hand, but gives no command. 0015, 0021, 0044 and 0089 each amend that sentence, so a maintainer has to read five records to know which ports to open.
- It disables the schedule before it restores the ports, but doesn't say why: while the cap is active, the next run closes them again, within 5 minutes.
- An accepted and merged record is never rewritten (`docs/decisions/README.md`).

## Options considered

| Option                                                | For                                                     | Against                                      |
| ----------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| A runbook, and this record that amends 0011 (chosen)  | One file has every step, and can be corrected in place. | 0011 still shows the old steps.              |
| The command in a record that amends 0011 a fifth time | No step moves.                                          | The next change to the ports needs one more. |

## Decision

`docs/runbooks/relay-cap.md` holds the steps: pause the schedule, open the ports, check them, resume. They change there, without a new record. The command takes the ports from the cap's own settings, so it names none that can go stale.

### Replacements

| Where it says                                                                                                              | Read                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 0011, the whole of "Pause the cap", with what 0015, 0021, 0044 and 0089 put in its place                                   | "Change the relay's ports by hand" in `docs/runbooks/relay-cap.md`. |
| 0011, State: "Deleting it forgets that the cap closed the ports, so if the cap was active, restore the ports by hand too." | The same, with the steps in `docs/runbooks/relay-cap.md`.           |

## Consequences

- A reader of 0011 alone sees the old steps. `git grep -l 0011 docs/decisions/` finds this record.
- The steps have not been run against AWS. Whoever runs them first corrects the runbook.
