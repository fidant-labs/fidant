# 0073: The command takes an attempt back on a new socket

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-659
- Features: recovery, cli

This record amends 0041 (`0041-send-from-the-command-line.md`) in one place: in its Consequences, the list of gaps the command has no longer holds "no resume tokens (FID-534)". It changes nothing in what counts as a leak (0001 and the records that amend it) and nothing in the security model: FID-534's pull request (#358) built the takeover and updated `docs/how-fidant-works.md` and the `cli` text, and this record only brings 0041's list in line with that code.

## Context

- 0041 listed the gaps the `fidant` command had against the send page, each with its issue. Later records removed or replaced entries as their issues closed: 0050 the FID-533 entry, which now names FID-564; 0069 the FID-535 entry; 0054 the FID-536 entry; and 0046 the FID-537 entry.
- FID-534 merged in #358 without a record. Since then the command takes an attempt back on a new signaling socket as the page does (0033): it keeps each link's resume token for its attempt in memory only and never logs or prints it, and its new socket sends `resume` for each before `host` (`apps/cli/src/sender.ts`). One step differs from the page: a `joined` for the same attempt after the takeover ends that attempt with `turn`, and the recipient's page joins again as a new attempt, where the page would answer with an ICE restart (FID-564). 0041's "no resume tokens (FID-534)" has been untrue since that merge.
- 0041 is Accepted and merged, so it is not rewritten (`docs/decisions/README.md`).

## Options considered

| Option                     | For                                     | Against                                                                         |
| -------------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| Leave 0041 as it is        | Nothing to write.                       | 0041 lists a gap that the code on `main` doesn't have.                          |
| Supersede 0041             | One record to read.                     | The decision is unchanged. A new record would repeat all of 0041 for one entry. |
| Amend 0041's list (chosen) | One entry changes; 0041 stays Accepted. | One more record to read with 0041.                                              |

## Decision

### Replacements to 0041

| Where 0041 says                                  | Read                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consequences, gaps: "no resume tokens (FID-534)" | Removed: the command takes an attempt back on a new signaling socket as the page does (0033, FID-534), except that a `joined` after the takeover starts a new attempt instead of an ICE restart (FID-564). |

Read with 0046, 0050, 0054, 0069 and this record, 0041's list of gaps now holds two entries: a relay fallback that takes a new join instead of an ICE restart and is one-sided, so a recipient that can reach the relay only over TCP or TLS can't connect (FID-564), and no safety number (FID-517). Both are in `apps/cli/src/parity.ts`, the list `parity.test.ts` checks against the code.

## Consequences

- No code changes. `apps/cli/src/parity.ts` and the header of `apps/cli/src/sender.ts` already say what the command does after FID-534.
- 0041 stays Accepted.
