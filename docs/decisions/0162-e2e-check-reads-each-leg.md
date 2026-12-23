# 0162: ci.yml's e2e check reads each leg from the run's jobs

- Status: Accepted
- Date: 2026-12-22
- Linear: FID-957
- Features: leaks

## Context

- `ci.yml`'s `e2e` job is the one check a pull request needs from the e2e jobs. It reads `join(needs.*.result, ' ')` over `e2e-group`, `e2e-networks` and `cli-compat`, and fails on any result other than `success`. `e2e-group` and `e2e-networks` are matrix jobs, and `needs` holds one result for all the legs of each.
- GitHub's contexts reference lists `success`, `failure`, `cancelled` and `skipped` for `needs.<job_id>.result` and says nothing about how a matrix job's legs combine into it. Past runs, read with the jobs API on 2026-12-21, show this:
  - A leg cancelled after a runner took it reads `cancelled`. In five `ci.yml` runs the only job that didn't pass was one cancelled leg, and `e2e` failed in each: 48584146644 (`e2e-trust`; the `e2e` log has `RESULTS: cancelled success success`), 49341359711 (`e2e-networks-recovery`; `RESULTS: success cancelled success`), 49366249656 and 49356274949 (`e2e-networks-paths`) and 48791459466 (`cli-compat`, not a matrix job).
  - A leg cancelled before any runner took it, which the jobs API shows with an empty `runner_name`, read neither `cancelled` nor `failure`. In nightly run 50257044088, `install (macos-latest)` was the only job that didn't pass, and `report`, whose condition then was `contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')`, was skipped (0159). So `needs.install.result` read `success` or `skipped`; nothing in the run shows which.
- Every e2e leg of `ci.yml` runs on `ubuntu-latest`, and every no-runner cancellation seen so far was on an Apple-silicon macOS runner. A leg that ends so still shows as its own check on the pull request, and agents merge only when every check passed or was skipped, but a person merging on the `e2e` check alone would not see it.

## Options considered

1. **Keep the check.** The gap needs a no-runner cancellation on `ubuntu-latest`, which hasn't been seen, but when one happens `e2e` passes with a leg that never ran.
2. **One job per leg.** Each leg's result then reaches `needs`, but the steps repeat for every leg, and `e2e-group`'s legs follow `src/groups.ts` through its matrix.
3. **Also read each leg from the run's jobs, as 0159's `report` does.** It costs one API call and `actions: read`.

## Decision

Option 3. After its `needs` check, the `e2e` job lists the run's jobs with `gh api --paginate repos/<repo>/actions/runs/<run id>/jobs` and fails on every job other than `check` and itself whose `conclusion` is not `success`, with an error `<name> ended with result <conclusion>` for each. It keeps the `needs` check, so a listing that misses a job can't pass it alone. The job has `actions: read` and nothing else.

## Consequences

- A leg cancelled before any runner took it turns `e2e` red, whatever `needs` reads for its matrix job.
- `check` and `e2e` are left out by name. A `name:` on either changes what the jobs API calls it, and `apps/e2e/src/workflows.test.ts` fails until the filter follows.
- A leg that `needs` already reports as failed or cancelled gets two error lines.
- When the jobs API fails or refuses the token, `gh` fails and so does `e2e`; re-running the job tries again.
