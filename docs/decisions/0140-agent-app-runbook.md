# 0140: The agent App's key steps live in a runbook

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-816
- Features: agents

This record amends 0088 (`0088-agents-act-as-a-github-app.md`), which stays Accepted: read the places of it that "Replacements" below lists with those replacements. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- 0088 holds three procedures that a maintainer runs by hand: setting up a laptop's key, what to do if a key leaks, and taking the App back. The last two are prose inside Consequences bullets. Other procedures live in `docs/runbooks/`, one file each.
- The review of #479 found four gaps in 0088's leak response:
  - It suspends the App in the organization's settings, but doesn't warn against the API. A suspension through the API is signed with a key of the App, so whoever holds the leaked key could undo it.
  - It reads branches, pull requests and runs, but not the OIDC subject template or the audit log, though the App can change the template, turn workflows off and delete runs.
  - It doesn't say where a replacement key goes, such as when the laptop itself is no longer trusted.
  - It unsuspends an hour after the key was deleted. A token lasts up to an hour, and a revoked one still worked about 20 seconds later (0088), so exactly an hour leaves no margin.
- An accepted and merged record is never rewritten (`docs/decisions/README.md`), so the steps can't be corrected in 0088.

## Options considered

| Option                                                             | For                                                                                              | Against                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| A runbook, and a new record that amends 0088 (chosen)              | Follows the rule for accepted records. The steps are in one file that can be corrected in place. | 0088 still shows the old steps, with nothing in it that points here.                                                              |
| Edit 0088 once, and add an exception to `docs/decisions/README.md` | Nobody finds old steps in 0088.                                                                  | Weakens the rule that lets a reader trust an accepted record, for one record's sake. The next stale runbook would ask for it too. |
| Leave the procedures in 0088, and correct them in a record         | No step moves. The README lets a record keep its own runbook.                                    | During a leak, a maintainer must piece the steps together from two records. Each later correction needs one more.                 |

## Decision

`docs/runbooks/agent-app.md` holds the three procedures. They change there, without a new record. The rest of 0088's runbook, steps 1, 3, 4 and 5, stays in 0088: it made the App and ran once.

The leak response makes these choices:

1. **Suspend in the web settings, never through the API.** GitHub has an App unsuspended the same way it was suspended, so the leaked key can't undo a suspension made there.
2. **Make the replacement key before deleting the leaked one, in every case.** 0088 deletes first when another key remains. GitHub won't delete an App's only key, so one order that always works is easier to follow in a hurry. Deleting it a little later is safe: the suspension already stops the leaked key.
3. **Unsuspend no sooner than 65 minutes after the deletion.** That is the hour a token can last, and five minutes of margin.
4. **Turn GitHub Actions off right after suspending, until nothing unexplained is left.** A workflow run's token belongs to GitHub's Actions App, not to `fidant-agent`, so the suspension doesn't stop it, and a run can start the next one. Closing an attacker's pull request can start one too, under the maintainer's name. Cancelling runs one by one can't be shown to end that; the switch does, and neither the App nor a run's token has the permission to turn it back. What such a run did is recorded as `github-actions[bot]`, so the reads cover that actor too. Actions goes on again as soon as the leftovers are gone, before the slower checks, because a bad merge is live until its revert is released.
5. **When an unexplained commit reached `main`, revoke the credentials of the `promote` and `tap` environments before Actions goes on, and replace them after the revert.** Both environments deploy from `main`, so a workflow in such a commit could have read them, and they work while `fidant-agent` is suspended. New ones stored while that commit is still on `main` could be read the same way. Until they are replaced, a maintainer promotes by hand. These two aren't all that such a commit can reach: AWS sessions and the server's secrets outlast the revert too, however the commit got in, and FID-878 covers them. Secrets that no environment holds are replaced after any unexplained workflow push or run, because a workflow on any branch can read those.

### Replacements

| Where 0088 says                                                                                                                          | Read                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The private key: "a lost or leaked key is deleted on that page without touching the other"                                               | True of a lost key. For a leaked key, follow "If a key leaks" in `docs/runbooks/agent-app.md`, which stops every laptop's sessions until the App is unsuspended. |
| Consequences, "Whoever holds a key", from "If a key leaks, first suspend the installation" to "until an hour after the key was deleted." | "If a key leaks" in `docs/runbooks/agent-app.md`.                                                                                                                |
| Consequences, the whole bullet that starts "To take this back, uninstall and delete the App"                                             | "Taking the App back" in `docs/runbooks/agent-app.md`.                                                                                                           |
| Runbook: "Step 2 runs on each maintainer's laptop, and the others run once."                                                             | Steps 1, 3, 4 and 5 run once. Between steps 1 and 3, each maintainer runs "Setting up a laptop's key" in `docs/runbooks/agent-app.md`.                           |
| Runbook, the whole of step 2, which starts "On each maintainer's laptop: on the App's page", and "check step 2's fingerprint" in step 4  | "Setting up a laptop's key" in `docs/runbooks/agent-app.md`, whose step 3 checks the fingerprint.                                                                |

## Consequences

- A reader of 0088 alone sees the old steps. `git grep -l 0088 docs/decisions/`, which `AGENTS.md` asks for before relying on a record, finds this one. `CLAUDE.md` and the errors of `.claude/scripts/fidant-agent.ts` name the runbook.
- Some of the leak response has not been tried: the suspension, turning Actions off and on, cancelling runs, revoking the `promote` and `tap` credentials, closing the `production` environment to `main`, resetting the OIDC template, the audit log searches, and minting a token after unsuspending. The runbook says so, and whoever runs them first corrects it.
- While Actions is off, no merge is tested, released or deployed, a maintainer's own included, and an unexplained merge to `main` stays live until its revert ships. Nothing takes the pages down sooner, and a revert leaves the files that merge added (FID-872).
- While the App is suspended, sessions on every laptop that holds a key lose their GitHub access, for at least 65 minutes after the leaked key is deleted.
- The take-back is a new pull request and not a revert of #479, because #479 set 0088 Accepted and a newer record, this one, amends it (`docs/decisions/README.md`).
- A change to the runbook still needs the other maintainer's approval, because `docs/runbooks/**` is a sensitive path (`AGENTS.md`, Merging).
