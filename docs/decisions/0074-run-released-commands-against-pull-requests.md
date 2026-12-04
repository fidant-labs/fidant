# 0074: CI runs every supported release of the command against each pull request

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-608

This record builds the compat job that 0055 (`0055-installed-command-version-skew.md`), under "How CI checks it", left to FID-608. Read it with 0055, 0068 (`0068-command-releases-in-the-tap.md`) and FID-530's record, `0072-release-the-command-from-ci.md` on this branch, which lands with FID-530 and may take another number when it merges.

## Context

- 0055 makes no compatibility promise while the command is 0.x. A pull request that breaks a form a released command uses bumps `apps/cli/package.json`'s version and raises the floor, `MINIMUM_COMMAND` in `packages/transfer/src/command-floor.ts`, which the pages publish at `/command.json`. Its unit tests catch a change of `FRAME_VERSION` without a floor raise, but not a change of a signaling message, the link format, the handoff or `/signals.json`. 0055 asks for a job that runs every published release at or above the floor through the command's e2e specs against the pull request's stack.
- 0068 puts each version in a release `v<version>` of `fidant-labs/homebrew-tap`, with `fidant-<version>.tgz` as its one file and `Formula/fidant.rb` naming its URL and sha256, and says the formula's history is the record of what was offered. FID-608's text calls that record 0050; it means 0068.
- FID-530's `.github/workflows/command-release.yml` publishes a release when `main` changes the version, signs build provenance for the file with `actions/attest`, and moves the formula in a commit `fidant V` by its GitHub App (0072).
- On 2026-12-04 the tap had no release (`gh api repos/fidant-labs/homebrew-tap/releases --jq length` printed `0`) and release immutability on. Its formula had two commits, `f49d37be` and `c17d940b` on 2026-12-02, both made by hand by a maintainer and both naming `v0.1.0/fidant-0.1.0.tgz` with sha256 `bfe39a61…`. So 0.1.0, when CI publishes it, follows formula commits that no workflow made.
- `apps/e2e/src/command.ts` runs the command that `FIDANT_E2E_CLI` names instead of `apps/cli/src/main.ts`. `cli-send.spec.ts`, `cli-relay.spec.ts` and `cli-floor.spec.ts` use it. `cli-handoff.spec.ts` starts `main.ts` itself. No CI workflow sets the variable.
- `.github/workflows/ci.yml` runs on every pull request and push to `main`, cancels a pull request's older runs, and ends in the job `e2e`, which needs every job but `check` and is the one check a pull request needs from them.

## Options considered

| Question                     | Option                                                                            | For                                                                         | Against                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Where the job runs           | A job `command-compat` in `ci.yml`, in `e2e`'s `needs` (chosen)                   | Required through `e2e` with no ruleset change. Same triggers and cancelling | Every pull request pays for it                                                                                        |
|                              | A workflow of its own                                                             | Can filter by path                                                          | A new required check needs a ruleset change. A path filter misses a server change that breaks the command             |
| One job or one per release   | A loop over the releases in one job, oldest first, stopping at a failure (chosen) | One stack build and one Playwright install                                  | Releases run one after another                                                                                        |
|                              | A matrix with one job per release                                                 | Parallel                                                                    | The matrix comes from a plan job, and `e2e` would need it too. Each leg builds the same stack                         |
| Which specs                  | `cli-send`, `cli-handoff` and `cli-relay` (chosen)                                | What a user runs: a send, a relayed send and the handoff                    | Misses what only `cli-floor` checks                                                                                   |
|                              | All of the `transfer` group's `cli-*` specs                                       | Nothing left out                                                            | `cli-floor`'s fixture answers `/command.json` itself and expects the checkout's version, so a release always fails it |
| A release with no provenance | Fail the job (chosen)                                                             | The tap can't offer a file that `main` didn't build without CI noticing     | A release made by hand blocks every merge until a maintainer acts                                                     |
|                              | An allow-list of hand releases in this repo                                       | Hand releases keep working                                                  | A list any pull request can extend, so it proves nothing                                                              |
| How a spec knows the release | `FIDANT_E2E_CLI_RELEASE=<X.Y.Z>` next to `FIDANT_E2E_CLI` (chosen)                | Known before the spec starts, and pure to compare                           | One more variable                                                                                                     |
|                              | Run `fidant --version` in each spec                                               | No new variable                                                             | A process per spec, and specs that start no command can't skip                                                        |

## Decision

### The job

- `command-compat` in `ci.yml`, Chromium only, no path filter, `timeout-minutes: 25`, listed in `e2e`'s `needs`. It has no job-level `if:`, because `e2e` fails on any result but `success`. A run that has nothing to test ends `success` with every step after the plan skipped.
- Permissions are exactly `contents: read` and `attestations: read`. It names no environment and no secret. The checkout keeps no credentials. `GH_TOKEN` is the run's own token, given only to the plan and install steps. Values reach `run:` only through `env:`, every `run:` starts with `set -euo pipefail`, and actions are pinned to the same commits as `ci.yml`'s other jobs.
- `apps/cli/scripts/command-compat.ts` holds the tap's name and the signer's identity, because FID-530's `workflows.test.ts` fails any workflow but `command-release.yml` that names the tap.

### Which releases run

The plan step reads the tap's releases (following `Link: rel="next"` only to `https://api.github.com/`) and the formula's commits. Any release that is not a draft and not a prerelease must have a tag `vX.Y.Z` and exactly one asset, `fidant-X.Y.Z.tgz`, with a `digest` `sha256:<64 hex>`; anything else fails the job and names the release. Then:

1. No published release: a `::notice::`, and the job ends `success`.
2. The floor names neither a published release nor the pull request's own `apps/cli/package.json` version: fail. This follows 0055 over FID-608's text, which only asked for a published floor: a breaking pull request raises the floor to the version its own merge releases.
3. Otherwise every published release at or above the floor runs. When none is, a notice, and `success`.

The pull request's checkout is its merge with the base branch, so the floor and the own version are the merge's. The web build emits the same floor in `apps/web/dist/command.json`, and a step after it checks that the two agree.

### What each release must pass before it runs

For each version `V`, oldest first, the install step of `apps/cli/scripts/command-compat.ts` downloads the file without a sign-in from the URL 0068 sets and checks it in this order, (a) and (b) in one comparison, then (d), then (c):

- (a) Its sha256 equals the release's `digest`, which the plan wrote to `releases.json`. This proves the URL serves the file the tap's release holds.
- (b) Its sha256 equals the one in the newest formula commit on the tap's `main` whose `url` names `vV/fidant-V.tgz`, whoever made it. This proves it is the file `brew install` accepts. It doesn't require the App as the author, because 0.1.0's formula commits are by hand. The plan already matched the digest to that commit's sha256, so the one comparison of the file with `releases.json` covers (a) and (b).
- (c) `gh release verify-asset vV <file> --repo fidant-labs/homebrew-tap` passes. This proves it is the file GitHub attested when the immutable release was published.
- (d) `gh attestation verify <file> --repo fidant-labs/fidant --signer-workflow fidant-labs/fidant/.github/workflows/command-release.yml --source-ref refs/heads/main --deny-self-hosted-runners --format json` passes, and its JSON holds at least one result and every result shows exactly: `buildSignerURI` `https://github.com/fidant-labs/fidant/.github/workflows/command-release.yml@refs/heads/main`, `sourceRepositoryURI` `https://github.com/fidant-labs/fidant`, `sourceRepositoryRef` `refs/heads/main`, `runnerEnvironment` `github-hosted`, and a subject whose sha256 is the file's. This proves the file was built by FID-530's workflow on `main` of this repo, on a GitHub-hosted runner. It is the only check that rests on nothing the tap holds; (a) to (c) catch a tap that disagrees with itself, not one changed with care.

Then the file is unpacked into `<dir>/V/install` and installed there with `npm ci --omit=dev --ignore-scripts` (0056), and `node <dir>/V/install/dist/fidant.mjs --version` must print exactly `V`. The step lists each installed release in `<dir>/installed.tsv` as `V`, a tab and the path of its `fidant.mjs`. The first failure names `V` and the check and ends the job.

### Running the specs

- For each release, oldest first, Playwright runs `commandCompatSpecs` from `apps/e2e/src/groups.ts`, `cli-send.spec.ts`, `cli-handoff.spec.ts` and `cli-relay.spec.ts`, with `FIDANT_E2E_CLI` set to the installed `fidant.mjs` and `FIDANT_E2E_CLI_RELEASE` to `V`. Only this job sets the second. `cli-handoff.spec.ts` starts its command through `command.ts`, so `FIDANT_E2E_CLI` drives it too. `cli-floor.spec.ts` stays out (see Options).
- A spec that tests something newer than a release calls `needsCommandAfter("X.Y.Z")`, naming the newest release that lacks it, and is skipped when `FIDANT_E2E_CLI_RELEASE` is at or below that. A unit test checks that each marker is `X.Y.Z` and at most `apps/cli/package.json`'s version. A marker is the fix only for a test of a new feature; a change that breaks what a release already does raises the floor instead (0055).
- On failure the job uploads its observations, like the other e2e jobs, as `e2e-observations-command-compat`, mail left out.

## Consequences

- A breaking pull request that forgot to raise the floor fails `e2e`, and the fix is to bump the version and raise the floor, or a `needsCommandAfter` marker when the spec tests something new.
- A tap that fails a check, a hand-made release or a release with no provenance from `main` blocks every merge until a maintainer acts. The fix is a CI release of a new version and a floor raised to it, since an immutable release can't be replaced (0068).
- The pull request's own code runs these checks, so a pull request could weaken them. Review of `apps/cli/scripts/command-compat.ts`, `ci.yml` and the specs is the guard. The job is a tamper alarm on the tap and a test of what users run, not a gate against a hostile pull request.
- Each supported release costs one download, one `npm ci`, which fetches `node-datachannel` from npm, and one run of three specs, a few minutes. With the floor at the newest release, that is one release.
- Once CI has published the first release, a maintainer checks that a pull request's `command-compat` run planned it, passed (a) to (d) for it and ran the three specs green against it. Until then every run ends at the plan's notice. If CI's 0.1.0 file has the hand commits' sha256, publish leaves the formula as it is and (b) reads a hand commit, which matches. Otherwise publish's own commit is the newest, and (b) reads that.
- If more than about four releases are supported at once, a new record weighs a matrix again.
- `docs/how-fidant-works.md` doesn't change: CI downloading a release is no path a user's file or secret takes.

### What the first runs test

These rest on documentation, not on a run:

- The release API gives each asset a `digest` `sha256:<hex>` (https://docs.github.com/en/rest/releases/assets), and pages through `Link` headers (https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api).
- `attestations: read` lets the run's token read this repo's attestations (https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication#permissions-for-the-github_token).
- `gh attestation verify --format json` prints the verified certificate's fields named above (https://cli.github.com/manual/gh_attestation_verify). The job doesn't rely on `--signer-workflow` matching exactly, so the JSON check compares the full signer URI. On 2026-12-04, gh 2.105.0 printed them under `verificationResult.signature.certificate`, and the subjects under `verificationResult.statement.subject`, for a release file of `cli/cli`; no fidant release has been checked yet.
- `gh release verify-asset` checks a file against an immutable release's attestation (https://cli.github.com/manual/gh_release_verify-asset).
