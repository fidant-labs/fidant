# 0180: cli-compat runs the request link and `fidant receive` tests too, in two legs that share the releases

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-897
- Features: cli-release

This record amends 0076 (`0076-run-released-commands-against-pull-requests.md`), which stays Accepted. Read it with 0092 and 0160, which also amend it, and with the replacements at the end of this record. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- `ci.yml`'s `cli-compat` job runs every supported release through `cli-send.spec.ts`, `cli-handoff.spec.ts` and `cli-relay.spec.ts`. None of them starts `fidant submit`, `fidant request` or `fidant receive`, so a pull request that broke request links, or receiving from a send link, for installed CLIs stayed green. With `REQUEST_INFO` in `packages/transfer/src/request.ts` changed, all three specs pass on 0.14.0.
- `request.spec.ts` holds 24 tests that start the CLI, in one describe, and 44 that use only pages, as Playwright lists them.
- 13 releases are supported on 2026-12-26, 0.14.0 to 0.27.0. 0076 says that with more than about four, a new record weighs a matrix again.
- In the last 14 green runs of `ci.yml` up to 2026-12-25, `cli-compat` took 406 to 492 seconds, 459 on average: about 70 to install the releases, 344 to run them and 45 for the rest. It is nearly always the slowest job, so what it gains, every pull request waits for.
- The 24 tests take 11 seconds on 0.14.0, which skips 18 of them, and 34 to 49 on the releases from 0.22.0, which skip few or none: 347 seconds over the 13 releases, one run each on a laptop. On the checkout's CLI, the same 24 take 29 seconds in CI's `e2e-transfer` job, and 31 on that laptop with 0.27.0.
- `cli-receive.spec.ts` holds 4 tests, all of which start `fidant receive`, which came after 0.26.0. So only 0.27.0 runs them, in 8 and 12 seconds in two runs on that laptop, and older releases skip them.

## Options considered

| Question            | Option                                                      | For                                                                                       | Against                                                                                           |
| ------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| How the job fits it | One job, as before                                          | No change to the job                                                                      | About 350 seconds more on every pull request                                                      |
|                     | Two legs that share the releases (chosen)                   | About as long as before. Each leg installs only its own releases. More legs, same script  | One more runner per pull request                                                                  |
|                     | Two legs that share the specs                               | No change to the plan                                                                     | Both legs install every release, and the request leg grows faster than the other                  |
|                     | One leg per release                                         | Fastest                                                                                   | 13 runners per pull request, each with its own setup and build, and a plan job                    |
|                     | The request tests on the oldest and the newest release only | One job, about a minute more                                                              | A change can break a release in between, for example what 0.19.0 to 0.22.0 answer, and stay green |
| How it picks tests  | `--grep '\bCLI\b'` over the five specs (chosen)             | One line. A unit test fails when a top-level test or describe that starts a CLI misses it | Rests on titles and file names                                                                    |
|                     | Move the 24 tests to a spec of their own                    | No `--grep`                                                                               | Moves about 1400 lines and the helpers both halves share                                          |

## Decision

- `cli-compat` also runs `cli-receive.spec.ts` and the tests of `request.spec.ts` that start the CLI. `cliCompatSpecs` in `apps/e2e/src/groups.ts` lists the five specs, and `cliCompatGrep` there is the job's `--grep`, which Playwright matches against each test's file name and titles.
- The job is a matrix of two legs, `cli-compat-1` and `cli-compat-2`. The plan takes `<part>/<parts>`, the leg and how many there are, and keeps the releases whose version's three numbers, added up and divided by `<parts>`, leave `<part>` minus one: with two legs, 0.14.0 runs in `cli-compat-1` and 0.15.0 in `cli-compat-2`. So each leg gets old releases and new ones, which skip fewer tests. The version alone decides, not the release's place in the list, because each leg reads the tap itself: a release published between the two reads would otherwise move the others, and one could run in no leg. Each leg's plan still checks every supported release against the formula. A leg left with no release ends `success` with a notice.
- `fail-fast` is off, so one leg's failure doesn't hide the other's.
- Each leak assertion in the tests the job picks takes its message from `leakFailed`, so a retry clears none of them.

## Consequences

- On that laptop the job's own step took 622 seconds for the 13 releases without `cli-receive.spec.ts`, one run each, with no test retried. With that spec, the first leg's six releases take about 285 and the second's seven about 345, 0.27.0 among them. With CI's setup and half the installs, that puts the slower leg at about 430 seconds, against the 459 the one job takes now. No CI run has measured it yet.
- The legs are even only while versions go up by one number at a time. A run of releases that all fall to one leg, such as every second minor version, makes that leg slower, but no release is skipped.
- Each new supported release adds about 60 seconds to one leg, so about 30 to a pull request's wait on average. When that makes `cli-compat` too slow, a longer `part` list in `ci.yml` splits the releases further, with no other change, or the floor rises (0055).
- `cli-compat-1` and `cli-compat-2` replace `cli-compat` among a pull request's checks. No rule names it: the ruleset requires `check`, and `e2e` reads every leg (0162).
- A new CLI test in `request.spec.ts` runs with every supported release, and one in `cli-receive.spec.ts` with every release after 0.26.0, so one of something new needs `needsCliAfter`.
- `cli-menu.spec.ts` still runs only with the checkout's CLI.

### Replacements to 0076

| 0076 says                                                                                                                                                  | Read instead                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The job: "`command-compat` in `ci.yml`, Chromium only, no path filter, `timeout-minutes: 25`, listed in `e2e`'s `needs`."                                  | "`cli-compat` in `ci.yml`, a matrix of two legs with `fail-fast` off, Chromium only, no path filter, `timeout-minutes: 25`, listed in `e2e`'s `needs`."                                                                                                            |
| Which releases run, 3, as 0160 has it: "Otherwise every published release at or above the floor runs"                                                      | "Otherwise every published release at or above the floor runs, each in one of the legs"                                                                                                                                                                            |
| Running the specs: "Playwright runs `commandCompatSpecs` from `apps/e2e/src/groups.ts`, `cli-send.spec.ts`, `cli-handoff.spec.ts` and `cli-relay.spec.ts`" | "Playwright runs the tests that `cliCompatGrep` picks from `cliCompatSpecs`, both in `apps/e2e/src/groups.ts`: all of `cli-send.spec.ts`, `cli-handoff.spec.ts`, `cli-relay.spec.ts` and `cli-receive.spec.ts`, and those of `request.spec.ts` that start the CLI" |
| Running the specs: "as `e2e-observations-command-compat`, mail left out"                                                                                   | "as `e2e-observations-cli-compat-<leg>`, mail left out"                                                                                                                                                                                                            |
| Consequences: "and one run of three specs, a few minutes"                                                                                                  | "and one run of the five specs' CLI tests, 38 to 60 seconds"                                                                                                                                                                                                       |
| Consequences: "If more than about four releases are supported at once, a new record weighs a matrix again."                                                | This record weighed it.                                                                                                                                                                                                                                            |
