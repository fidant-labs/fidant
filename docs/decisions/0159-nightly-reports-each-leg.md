# 0159: The nightly report reads each job, and the install leg names its macOS image

- Status: Accepted
- Date: 2026-12-21
- Linear: FID-954
- Features: leaks, cli-release

This record amends 0027 (`0027-nightly-large-files-and-egress-block.md`) and 0056 (`0056-install-the-command-with-npm-ci.md`), which both stay Accepted. Read them with the replacements under Decision.

## Context

- The nightly's `install (macos-latest)` leg was cancelled on 2026-12-17 (run 50011657941) and 2026-12-18 (run 50257044088) without starting. The jobs API shows each with `conclusion` `cancelled` and an empty `runner_name`, cancelled 15 minutes after it was created. `cli-release.yml`'s `brew (dry run)` on `macos-26` was cancelled the same way three times on 2026-12-14 and 2026-12-15. `timeout-minutes` counts only once a runner has the job, so it plays no part.
- In run 50257044088 every other job passed, and `report` was skipped: its condition, `contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')`, saw neither. A matrix job's `needs.<id>.result` is one value for all its legs, and here it hid the cancelled leg. A leg past its `timeout-minutes` can end cancelled too, so 0027's promise that a night that runs out of time comments holds only when the leg's siblings did not all pass.
- The `report` comment names the run and its branch only, so a night with no macOS runner would read like any other failed night.
- `macos-latest` is a label GitHub moves to a new image on its own schedule. `cli-release.yml` already names `macos-26`.

## Options considered

1. **Keep the condition, list the legs in the comment.** The comment tells a missing runner apart, but a night whose only cancelled leg had passing siblings still reports nothing.
2. **Split each matrix into one job per leg.** Each leg's result then reaches `needs`, but the workflow repeats its steps per leg, and the comment still needs the jobs API to tell a missing runner apart.
3. **Run `report` after every night not for a pull request, and let the jobs API decide.** It reads the run's jobs, says nothing when all passed, and otherwise lists each job that did not pass. It costs a short job on a night that passed and needs `actions: read`.

## Decision

Option 3, and the `install` matrix names `macos-26` instead of `macos-latest`.

### Replacements to 0027

- In "A failed night", read the first bullet as: A job `report` runs after every night that is not for a pull request and lists the run's jobs from the Actions API. When a job did not pass, it comments on the open issue titled "Nightly failed" that the Actions bot opened. If there is none, it opens one. A job past its `timeout-minutes` can end cancelled, not failed, so a night that runs out of time comments too, and so does a run cancelled by hand or by a later run on the same branch. The comment names the run's URL, its branch and each job that did not pass with its conclusion, except that a job cancelled with an empty `runner_name`, which no runner took, reads `no runner`. The job has `actions: read` and `issues: write` and nothing else; the workflow keeps `contents: read`.
- In "Dispatch the nightly by hand", read the check as: once the status is `completed`, `gh run view <ID> --json jobs --jq '.jobs[] | [.name, .conclusion] | @tsv'` must print `e2e (chromium)`, `e2e (firefox)`, `e2e (webkit)`, `install (ubuntu-latest)`, `install (macos-26)` and `report`, each with a tab and `success`. Any other output means the night failed.

### Replacement to 0056

- In Decision, read "on `ubuntu-latest` and `macos-latest`" in the bullet on the nightly `install` job as "on `ubuntu-latest` and `macos-26`".

## Consequences

- A night with no macOS runner comments `install (macos-26): no runner`, which a maintainer re-runs instead of reading it as a broken install. If it keeps happening, the question goes to GitHub support; no workflow change asks it.
- Moving the nightly to a newer macOS image takes a pull request that changes the label.
- A job of the night that ends `skipped` is not reported, as before. None has a condition today.
