# 0169: A failed promote or release run opens an issue

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-706
- Features: hosting

This record amends 0023 (`0023-hosting-off-the-box.md`) and 0086 (`0086-agents-stop-at-the-merge.md`), which both stay Accepted. Read them with the replacements under Decision.

## Context

- Since 0086 no agent checks that a merge reached fidant.se, and `promote.yml` and `release.yml` say nothing when they fail. A merged security fix can stay off fidant.se and nobody hears of it.
- `nightly.yml` and `lighthouse.yml` have a job `report` that comments on one open issue of the Actions bot, or opens it (0027, 0159).
- The job in `promote.yml` holds the deploy key, and the release job in `release-jobs.yml` can take an AWS role. A called workflow gets at most the permissions its caller's job passes, so a job in `release-jobs.yml` that writes issues would need `issues: write` on the call that also passes `id-token: write`.
- Some runs end red or cancelled on purpose:
  - `promote.yml`'s concurrency group keeps one waiting run, and a newer one cancels it. GitHub gives such a run no jobs, so no job of it can report, `always()` or not. Its documentation doesn't say so. It was seen on 2026-12-23 in four cancelled runs of a public workflow with the same settings (`vercel/next.js`, `storm-snapshots.yml`, for example run 51171144155): each had 0 jobs in the jobs API, and that one's page said `Canceling since a higher priority waiting request for ... exists`.
  - `release.yml`'s group has `queue: max`, so no waiting run is replaced until 100 wait. Instead, each run that starts after `production` has moved on refuses at its tip check and ends in `failure`, which is usual when several merges land during one release.

## Options considered

1. **A `report` job in `release-jobs.yml`.** The call would pass `issues: write` next to `id-token: write`.
2. **One shared workflow or action that all four reports call.** It needs a second workflow with `workflow_call`, which `apps/e2e/src/workflows.test.ts` allows only for `release-jobs.yml`, or a checkout in each report job. The shared part is ten lines.
3. **A `report` job in `promote.yml` and one in `release.yml` (chosen).** Each has its own token with `issues: write` only, and repeats the step of `lighthouse.yml`.

For the refused releases:

1. **Report them too.** Most comments would then be about nothing, and the one that matters gets missed.
2. **Say nothing when `production` is past the run's commit.** That also hides a release that failed halfway while a newer merge was promoted, and the newer run can pass without repairing it (`could not move live back` in `docs/runbooks/release-failures.md`).
3. **The tip check says that it refused (chosen).** The step sets the output `superseded`, `release-jobs.yml` hands it to `release.yml`, and `report` stays quiet only on that. If GitHub ever drops the output of a failed job, the run comments when it needn't, never the other way around.

## Decision

- A job `report` in `promote.yml` and in `release.yml` runs when the workflow's other job failed or was cancelled, a timeout included, except for a release that refused because `production` had moved on. It comments on the open issue titled "Promote failed" or "Release failed" that the Actions bot opened, or opens it. The text is the run's link, its commit and a link to `docs/runbooks/release-failures.md`, nothing from the log, because the repository is public.
- Each `report` job has `issues: write` and nothing else: no secret, no environment, no checkout and no action. No other job of the two workflows gets `issues: write`. `apps/e2e/src/workflows.test.ts` checks this for every workflow.
- Whoever fixes the failure closes the issue, as for the nightly.

### Replacement to 0023

- In the bullet that starts "`.github/workflows/release.yml` runs on a push to the `production` branch", read "and only calls `.github/workflows/release-jobs.yml`" as "and calls `.github/workflows/release-jobs.yml`, and its only other job, `report`, opens an issue when that call fails or is cancelled (0169)". In that bullet and wherever 0023 says that the jobs come from `main`, "the jobs" are the jobs of `release-jobs.yml`: `report` comes from the pushed commit's own `release.yml`.

### Replacement to 0086

- In Consequences, read "`promote.yml` and `release.yml` open no issue when they fail. FID-706 adds that alert." as "`promote.yml` and `release.yml` open an issue when they fail or are cancelled, except for the runs 0169 lists."

## Consequences

- GitHub notifies whoever watches the repository's issues, as for "Nightly failed". A maintainer who doesn't watch them gets nothing.
- These runs comment nothing: a run cancelled while it waits, by hand, by a newer promote run or by a full queue, because it has no jobs; a run that is force-cancelled, which skips `always()` jobs too; a run GitHub can't start, for example with an invalid workflow file; a release that refused because `production` had moved on; and a failure whose `report` job fails or gets no runner.
- A push to `production` that starts no run at all opens no issue either. The promote check in `AGENTS.md`, Releasing, and the last check in `docs/runbooks/promote-by-hand.md` still show it.
- `report` runs inside its workflow's concurrency group, so after a failure the next run waits for it, at most the 5 minutes of its timeout once it has a runner.
- Nothing has shown the two jobs on GitHub yet: the tests run their step with a stand-in for `gh`. The first failed run is the first real try, and the first refused release shows whether the output arrives.
