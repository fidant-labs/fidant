# 0086: Agents stop at the merge to main

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-682
- Features: hosting, agents

This record amends 0026 (`0026-auto-promote.md`), which stays Accepted. Read it with the replacement under "Replacements to 0026" below. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- After a merge, an agent polled until `production` held the merge, every minute for up to 10 minutes, reported a `Promoted:` row, and asked a maintainer to promote by hand when it never did (AGENTS.md, Agent workflow, "Checks after a merge", and Merging, "Whoever merges a pull request runs the check in Releasing").
- An agent's work on a pull request is done when it is merged to `main`.
- FID-331 removes `promote.yml`, and promotion then becomes a hand step done less often (FID-656). The wait would run its full 10 minutes after every merge and report "not yet" for something expected.

## Options considered

| Option                                                           | For                                                             | Against                                                                   |
| ---------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Keep the check for every merger                                  | A failed promotion is noticed within minutes                    | Every agent merge waits up to 10 minutes, and "not yet" becomes the norm  |
| Drop it for agents, keep it for a maintainer who merges (chosen) | Agents stop at the merge. The check stays where it matters most | A failed run after an agent's merge waits for a maintainer to look        |
| Drop it for everyone                                             | Nothing to run                                                  | A maintainer-only merge, such as one that removes a relay, goes unchecked |

## Decision

An agent's work on a pull request ends at its merge to `main`: it doesn't wait for, check or report the promotion. A maintainer who merges a pull request runs the check in AGENTS.md, Releasing, and promotes the merge by hand when the check prints nothing after a few minutes and the merge's `promote.yml` run failed. That keeps the check where it matters most, for example at the maintainer-only merge of a pull request that removes a relay.

## Consequences

- A failed `promote.yml` run after an agent's merge leaves that merge off fidant.se until the next merge's run promotes it along with that merge, or until a maintainer looks. A failure with a cause that lasts, such as a missing `production` branch or deploy key, fails every later run too. `promote.yml` and `release.yml` open no issue when they fail. FID-706 adds that alert.
- Agents still never push to `production` or promote by hand (AGENTS.md, Merging).

### Replacements to 0026

| Where it says                                                                                                                              | Read                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0026, Replacements to 0020: "Whoever merges a pull request whose `promote.yml` run fails asks a maintainer to promote that merge by hand." | A maintainer who merges a pull request runs the check in AGENTS.md, Releasing, and promotes that merge by hand when the check prints nothing after a few minutes and its `promote.yml` run failed. An agent that merges one doesn't check its promotion (0086). |
