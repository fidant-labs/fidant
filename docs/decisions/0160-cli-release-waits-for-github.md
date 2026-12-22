# 0160: The CLI release waits for GitHub to serve its file, and cli-compat for its formula

- Status: Accepted
- Date: 2026-12-21
- Linear: FID-876
- Features: cli-release

This record amends 0075 (`0075-release-the-command-from-ci.md`) and 0076 (`0076-run-released-commands-against-pull-requests.md`), which stay Accepted. Read them with the replacements at the end of this record.

## Context

- On 2026-12-10, the release run of CLI 0.24.0 published its release, then the `publish` step "Check the public download" in `.github/workflows/cli-release.yml` got a 404 for the new file on all 6 tries of `curl --retry 5 --retry-all-errors`, over about 31 seconds. About two minutes later the same URL served the file, with the expected digest. The run stopped before it committed the formula, and a re-run of its failed jobs recovered it, as 0075 says.
- While the tap was in that state, `cli-compat` failed on pull requests with "no formula commit on fidant-labs/homebrew-tap's main names fidant 0.24.0's file", on one that changed only `README.md` too. The same state lasts a few seconds in every release that works, because `publish` commits the formula only after it has published the release and downloaded its file. A longer download wait makes it last longer.
- That order stays: a formula that names a file GitHub doesn't serve yet breaks `brew install` and `brew upgrade` for everyone.
- `publish` has a 15-minute limit, so its formula commit comes at most 15 minutes after it publishes the release, or the job has failed.
- The release API gives each published release a `published_at` time (https://docs.github.com/en/rest/releases/releases).

## Options considered

| Question                                     | Option                                                                                                        | For                                                                                          | Against                                                                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How long `publish` waits for the public file | curl's 5 retries with its own backoff, about 31 seconds                                                       | No change                                                                                    | Too short on 2026-12-10                                                                                                                                                                                  |
|                                              | A try every 10 seconds, none started after 10 minutes, each at most 60 seconds, then an `::error::` (chosen)  | Five times the delay seen, and still inside the 15-minute limit with a message of its own    | A file GitHub never serves takes 10 minutes to fail                                                                                                                                                      |
|                                              | Wait until the job's limit                                                                                    | Longest wait                                                                                 | The timeout ends the job with no message saying why                                                                                                                                                      |
| What `cli-compat` does meanwhile             | Fail, as before                                                                                               | A missing formula is never let through                                                       | Every pull request goes red during every release, for minutes with the longer wait                                                                                                                       |
|                                              | Leave out a release that no formula commit names yet and that was published less than 30 minutes ago (chosen) | Excuses only the state `publish` leaves while it runs; after twice its limit, it fails again | For up to 30 minutes a release whose publish failed doesn't block merges, and pull requests aren't run against it                                                                                        |
|                                              | Leave out every release published less than 30 minutes ago                                                    | Simpler                                                                                      | Also leaves out a new release whose formula is there, so a change that breaks it goes untested for that time                                                                                             |
|                                              | Leave out the newest release while no formula commit names it                                                 | No clock                                                                                     | A release whose publish failed is let through until the next one                                                                                                                                         |
|                                              | Leave out a release while a `cli-release.yml` run on `main` is in progress                                    | Exact, no clock                                                                              | Needs `actions: read`, ties `cli-compat` to how release runs queue, re-run and cancel and to which version a run publishes, and still turns every pull request red after a failed publish until a re-run |

## Decision

- `publish`'s "Check the public download" runs `curl -fsSL --retry 60 --retry-delay 10 --retry-max-time 600 --retry-all-errors --max-time 60`: a try every 10 seconds, none started after 10 minutes, each at most 60 seconds. When none gets the file, the step fails with an `::error::` that names the URL, the 10 minutes and the re-run. The sha256 check after it is unchanged, and the job's limit stays 15 minutes.
- `cli-compat`'s plan leaves out a release at or above the floor when no formula commit on the tap's `main` names its file and its `published_at` is less than 30 minutes from the runner's clock, either way, so a clock a little behind GitHub's still counts. Each one it leaves out gets a `::notice::`, and the others run. When it leaves out every one, nothing runs and the job ends `success`. A release published 30 or more minutes ago, or with no `published_at` that parses, fails as before, and so does a formula commit whose sha256 differs from the release's, at any age.
- Unit tests keep the 30 minutes longer than `publish`'s limit, and the 10 minutes plus one try at least 2 minutes shorter than it.

## Consequences

- A release whose file GitHub serves within 10 minutes completes without a re-run. One that GitHub serves later still stops before the formula and says to re-run the failed jobs.
- Pull requests stay green while a release is being published. For up to 30 minutes after a release is published without its formula commit, `cli-compat` doesn't run it, so a pull request that breaks it can merge in that time; the next pull request's run after the formula commit catches it.
- A release whose `publish` failed after publishing shows in `cli-compat` 30 minutes later, not at once. The release run is red from the start.
- The same 30 minutes delay `cli-compat`'s tamper alarm (0076) on a release that someone publishes in the tap outside `cli-release.yml` with no formula commit. Homebrew can't install such a release, since no formula names it, and a formula commit whose sha256 differs from a release still fails at any age.
- While a release waits for its formula commit, the plan reads every formula commit on the tap's `main`, one request each, as it already did when one was missing.
- A rise of `publish`'s limit to 30 minutes or more fails a unit test until the wait in `apps/cli/scripts/cli-compat.ts` rises with it.

### Replacements to 0075

| 0075 says                                                                                 | Read instead                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs, `publish`: "It downloads the public URL without a sign-in and compares the sha256." | "It downloads the public URL without a sign-in, trying every 10 seconds for up to 10 minutes while GitHub doesn't serve it yet, and compares the sha256 (0160)." |

### Replacements to 0076

| 0076 says                                                                                                                     | Read instead                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which releases run, 3: "Otherwise every published release at or above the floor runs. When none is, a notice, and `success`." | "Otherwise every published release at or above the floor runs, except one that no formula commit on the tap's `main` names yet and that was published less than 30 minutes ago, which gets a notice (0160). When none is left, a notice, and `success`." |
