# Decision records

A decision record captures one decision that shapes more than one issue: the context, the options we weighed, what we chose and what follows from it.

- Name files `NNNN-slug.md`, numbered in order, for example `0001-e2e-tests-and-leak-model.md`, with a number that no record on `main`, in an open pull request or in a local worktree has: `.claude/scripts/next-decision-number.sh` prints the next one. Check it again just before the pull request merges: `apps/e2e/src/decisions.test.ts` fails when two records share a number, but two pull requests that merge close together each pass it against a `main` without the other.
- Start each record with a title and a four-item list:
  - `Status:` Proposed, Accepted, or Superseded by NNNN.
  - `Date:` the day of the last status change, as `YYYY-MM-DD`.
  - `Linear:` the issue key, for example `FID-38`.
  - `Features:` the ids of the features it decides, from the table in `docs/features.md`, comma-separated, for example `send, cli`. Only 0028 and 0067, superseded before the list had this item, lack it.
- Sections, in order: Context, Options considered, Decision, Consequences.
- A record counts as accepted when its pull request merges, unless it merges as Proposed (see below). Until its pull request merges, it may change, even if its status already reads Accepted, and another pull request can take its number.
- A Proposed record may change freely, within the limit below once it has merged. Once Accepted and merged, a record is never rewritten. To change a decision, write a new record and set the old one's status to Superseded by the new number. That status line is the only edit allowed, apart from the one rename 0029 made in every record, the `Features:` line FID-793 added to every record that was not superseded, a change to that line when `docs/features.md` renames, splits or merges a feature, and a renumbering after a clash. When merged records share a number, the one code cites keeps it, else the one more tracked files outside `docs/decisions/` cite, else the one more records cite, else the one that merged first. The others move to free numbers, in their filenames and title lines, and the same pull request changes every citation of them and drops words that only told the clashing records apart, as FID-596 did. A new record may instead amend part of an older one, which stays Accepted: the new record says it amends it and lists the replacements to read it with, as 0003, 0004 and 0012 do for 0001 and 0002. A revert of the whole pull request that set a record Accepted is not an edit: it undoes the acceptance, and the record is again as it was before that pull request, its Date included, and Proposed, within the limit below. That holds only while no later pull request has changed the record and no newer record amends or supersedes it.
- A record may merge as Proposed when the decision is made but most of what it describes is not built yet. It then counts as accepted only when a later pull request sets its status to Accepted. Until then it may change, with one limit: what it says about code that is on `main`, and any amendment it says holds from its merge, changes only in a pull request that changes that code.

## Runbooks

Runbooks live in `docs/runbooks/`, one file per procedure, and in the accepted records that hold their own. A record that points at a place in `AGENTS.md` or `CLAUDE.md` (Commands, a stack's bullet, Releasing, Layout or a plugin or hook procedure) means the file that `docs/runbooks/README.md` maps that place to. Its table maps moved text to whichever file now holds it, not only to runbooks. These rules apply to every runbook:

- A check proves only what its output can contradict. A script that exits 0 on failure passes every check built on its exit status, so each check states the exact output that means success, the way 0007 says `stat -c '%a %U:%G' /etc/turnserver.conf` must print `640 root:turnserver`.
- A restart or delete that a check gates comes after that check, and the command itself enforces the gate, for example `[ "$(...)" = 1 ] && systemctl restart x`. Prose after a command doesn't stop someone who pastes the block.
- A timer on the box can run between two steps, so each step holds whether or not it has run.
- A resource that CDK doesn't name gets a deployed name with generated parts, for example `FidantApp-RelayCapSchedule<hash>`, so a command that names it uses the deployed name, not the construct ID. Every `aws` command except `aws sso login` names its `--profile`, and a command for a regional service also names its `--region`.
- In `a | b`, what `a` has already done when `b` fails stays done: `aws iam create-access-key` has created the key before it prints it.
