# 0070: CI releases the command to the tap when its version changes

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-530

This record amends 0068 (`0068-command-releases-in-the-tap.md`), which stays Accepted. Read it with the replacements at the end of this record.

## Context

- 0068 put each version of the `fidant` command in a release `v<version>` of `fidant-labs/homebrew-tap`, with `fidant-<version>.tgz` as its one file, and the tap's `Formula/fidant.rb` naming that file's URL and sha256. It left the publishing to FID-530, with a GitHub App whose private key is the secret of an environment in this repo that deploys only from `main`. 0056 asked that the release run `apps/cli/scripts/install-check.ts` on the file it uploads.
- On 2026-12-03 the tap had no releases (`gh api repos/fidant-labs/homebrew-tap/releases --jq length` printed `0`), and its formula already named `v0.1.0/fidant-0.1.0.tgz`, a URL that answers 404.
- This repo has no tags (`no-tags`, 0023), so nothing here marks a release. `version` in `apps/cli/package.json` is the only version the command has.
- The tap's `main` has two rulesets: `main-writers` (ID `28563549`) refuses updates from anyone but its bypass list, which held only the `maintainers` team on 2026-12-03, and `main-forward` (ID `28563551`), with no bypass, refuses deleting the branch or moving it other than forward. Release immutability is on (`gh api repos/fidant-labs/homebrew-tap/immutable-releases --jq .enabled` printed `true`).
- Homebrew's `node` 26.14.0 had bottles only for `arm64_golden_gate`, `arm64_sequoia`, `arm64_tahoe` and Linux (`https://formulae.brew.sh/api/formula/node.json`, 2026-12-03), and macOS on Intel is Homebrew's Tier 3, where "bottles will rarely be built or published" (https://docs.brew.sh/Support-Tiers). On Intel, `brew install fidant` compiles Node from source. 0056 left x64 untried.
- GitHub's hosted runners `macos-26` are arm64 and `macos-26-intel` are Intel (https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

## Options considered

| Question                | Option                                                                                                                    | For                                                               | Against                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| When to release         | A push to `main` that changes `apps/cli/package.json` releases its version, if the tap doesn't have it yet (chosen)       | No tags and no hand step. A version is released once, from `main` | A change to the command without a version bump releases nothing |
|                         | `workflow_dispatch` by a maintainer                                                                                       | A person decides                                                  | A hand step, which FID-530 removes                              |
| How the formula changes | A direct commit to the tap's `main` by the App, which `main-writers` lets bypass (chosen)                                 | The formula moves in the same run that publishes the file         | The App can change any file on the tap's `main`                 |
|                         | A pull request in the tap that a maintainer merges                                                                        | A person reads each change                                        | A hand step between the release and `brew upgrade`              |
| x64                     | `brew install`, `brew test` and `brew audit --strict` on `macos-26-intel` must pass before anything is published (chosen) | Intel users get no release that fails to install there            | Compiling Node makes the run slow, up to about two hours        |
|                         | Run x64 after publishing, as a warning                                                                                    | Fast releases                                                     | A broken Intel install is found after people have it            |

## Decision

`.github/workflows/command-release.yml`, written in FID-530 after this record, releases the command. It runs on a push to `main` and on a pull request, each only when `apps/cli/package.json` or the workflow itself changes. On a pull request it is a dry run: it builds and checks, and publishes and attests nothing.

### What "released" means

A version `V` is released when the tap has a published release `vV` that holds exactly one file, `fidant-V.tgz`, the formula's `url` names that file and the formula's `sha256` equals that file's digest, which the release API gives as `digest`. A release whose file the formula's checksum doesn't match is what a run leaves when it fails after publishing and before writing the formula, and `brew install` would fail on it, so it isn't released. The `plan` job reads the formula and the release with the run's own token, which can read the public tap, and `apps/cli/scripts/formula.ts plan` decides:

- `V` is not `X.Y.Z`, or the formula has a shape the release doesn't know: fail.
- Released: end green, and no other job runs.
- `V` is older than the formula's version: fail. A broken version is fixed with a newer one, never by going back (0068).
- Otherwise build and publish `V`. This covers the first release, 0.1.0, which the formula already names with a checksum made by hand, and a run that failed part way. When the release already exists, publish then needs the new build to equal its file, and writes only the formula.

Push runs on `main` wait for each other, one at a time. A pull request's runs don't share their group, so they can't cancel a waiting push run (GitHub keeps only the newest pending run of a group: https://docs.github.com/en/actions/using-jobs/using-concurrency).

### Jobs

- `build` (Ubuntu): `pnpm --filter @fidant/cli tarball`, then `install-check.ts` on the tarball (0056), its sha256, and `formula.ts point`, which writes the tap's formula with only `url` and `sha256` changed. It uploads the tarball and that formula as one artifact. No later job builds anything.
- `brew` (`macos-26` and `macos-26-intel`, both required, Intel with a 120-minute limit): taps `fidant-labs/tap`, puts the artifact's formula in the local tap clone and the tarball at the path `brew --cache --build-from-source fidant-labs/tap/fidant` prints, and runs `brew install --build-from-source`, `brew test` and `brew audit --strict` on it with auto-update off. `fidant --version` must print `V`, and `libexec/node_modules/@node-datachannel` must hold only the package for that machine. So both architectures check exactly the formula text and file that get published, before anything is. The one exception is the `url` when `V` is already published (see the assumptions below).
- `attest` (push only): `actions/attest` signs build provenance for `fidant-V.tgz` and its sha256. It is the only job with `id-token: write`, `attestations: write` and `artifact-metadata: write`, which the action asks for, and it runs no repo code.
- `publish` (push only, environment `tap`): the only job that names `tap`, its secret `TAP_APP_PRIVATE_KEY` or its variable `TAP_APP_CLIENT_ID`. It checks out nothing and runs no Node or pnpm. `actions/create-github-app-token` makes a token for `homebrew-tap` alone with Contents write. Then it deletes any draft tagged `vV`; if a published `vV` exists, its one file's digest must equal the build's, or it fails and says to bump the version; otherwise it makes a draft release `vV` with the commit, the run and the verify command below in its notes, uploads the file, checks the digest the API reports, and publishes the draft. It downloads the public URL without a sign-in and compares the sha256. Last, it writes the formula to the tap's `main` through the contents API, naming the blob sha that `plan` read, so a formula changed in between makes the write fail (https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents). The commit message is `fidant V`. A formula that already matches is left as it is.
- `verify` (push only, `macos-26`): `brew update && brew install fidant-labs/tap/fidant`, `fidant --version`, and the verify command below on the downloaded file.

Values reach `run:` steps through `env`, and actions are pinned to commit SHAs, as `apps/e2e/src/release.test.ts` requires of the release workflows.

### Checking a release

Anyone can check that a file came from this workflow on `main`, with `v` set to the version:

```sh
gh attestation verify "fidant-$v.tgz" --repo fidant-labs/fidant --signer-workflow fidant-labs/fidant/.github/workflows/command-release.yml --source-ref refs/heads/main --deny-self-hosted-runners
```

`gh release verify-asset "v$v" "fidant-$v.tgz" --repo fidant-labs/homebrew-tap` checks the file against the tap's own release attestation, which immutable releases get.

### Set up by hand, before the branch with the workflow is pushed

Agents never change repository, organization or App settings, so a maintainer runs these, from an empty directory outside any clone. A run that names a missing environment creates it with no branch policy (0068), so all of it comes before the workflow file reaches GitHub.

1. Make the App at https://github.com/organizations/fidant-labs/settings/apps/new: name `fidant-tap-release`, homepage `https://github.com/fidant-labs/homebrew-tap`, webhook not active, repository permission Contents read and write and no other permission, installable only on this account. On its page, note the Client ID, generate a private key and move the downloaded `.pem` into the empty directory as `tap-app.pem`. Install the App on `fidant-labs`, with "Only select repositories" and only `homebrew-tap`. Then `gh api orgs/fidant-labs/installations --jq '.installations[] | select(.app_slug == "fidant-tap-release") | [.repository_selection, (.permissions | to_entries | map("\(.key)=\(.value)") | sort | join(",")), (.events | length)] | @tsv'` must print exactly one line, `selected`, `contents=write,metadata=read` and `0` separated by tabs. The API that lists an installation's repositories takes only a token from a GitHub App, which `gh` doesn't have (`gh api user/installations` answered 403 on 2026-12-03), so check that one in the organization's settings: under GitHub Apps, `fidant-tap-release`, Configure, the repository access must list only `fidant-labs/homebrew-tap`. The App's page must list exactly one private key.
2. Make the environment with its branch policy: `gh api -X PUT repos/fidant-labs/fidant/environments/tap -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true' --jq .name` must print `tap`, and `gh api -X POST repos/fidant-labs/fidant/environments/tap/deployment-branch-policies -f name=main -f type=branch --jq .name` must print `main`. Then `gh api repos/fidant-labs/fidant/environments/tap --jq '.deployment_branch_policy | [.protected_branches, .custom_branch_policies] | @tsv'` must print `false` and `true` separated by a tab, and `gh api repos/fidant-labs/fidant/environments/tap/deployment-branch-policies --jq '.branch_policies[] | [.name, .type] | @tsv'` must print exactly one line, `main` and `branch` separated by a tab.
3. Store the key and the Client ID and delete the key file, which the command does only while both of step 2's checks hold, with `<client ID>` the App's Client ID: `[ "$(gh api repos/fidant-labs/fidant/environments/tap --jq '.deployment_branch_policy | [.protected_branches, .custom_branch_policies] | @tsv')" = "$(printf 'false\ttrue')" ] && [ "$(gh api repos/fidant-labs/fidant/environments/tap/deployment-branch-policies --jq '.branch_policies[] | [.name, .type] | @tsv')" = "$(printf 'main\tbranch')" ] && gh secret set TAP_APP_PRIVATE_KEY --env tap --repo fidant-labs/fidant < tap-app.pem && gh variable set TAP_APP_CLIENT_ID --env tap --repo fidant-labs/fidant --body '<client ID>' && rm tap-app.pem`. Then `gh secret list --env tap --repo fidant-labs/fidant --json name --jq '.[].name'` must print `TAP_APP_PRIVATE_KEY`, `gh variable list --env tap --repo fidant-labs/fidant --json name,value --jq '.[] | [.name, .value] | @tsv'` must print exactly one line, `TAP_APP_CLIENT_ID` and the Client ID separated by a tab, and `ls` must print nothing. If `ls` still prints `tap-app.pem`, a check failed or a value was not stored: fix that and run step 3 again.
4. In `homebrew-tap`'s settings, under Rules, Rulesets, `main-writers`, add the App `fidant-tap-release` to the bypass list as "Always allow". Leave `main-forward` with no bypass. `gh api repos/fidant-labs/homebrew-tap/rulesets --jq '.[] | select(.name == "main-writers") | .id'` prints its ID, `28563549` on 2026-12-03. Then `gh api repos/fidant-labs/homebrew-tap/rulesets/<id> --jq '[.bypass_actors[] | "\(.actor_type) \(.bypass_mode)"] | sort | .[]'` must print exactly two lines, `Integration always` and `Team always`, and `app=$(gh api orgs/fidant-labs/installations --jq '.installations[] | select(.app_slug == "fidant-tap-release") | .app_id') && [ -n "$app" ] && gh api repos/fidant-labs/homebrew-tap/rulesets/<id> --jq ".bypass_actors[] | select(.actor_type == \"Integration\") | .actor_id == $app"` must print `true`. `gh api repos/fidant-labs/homebrew-tap/rulesets --jq '.[] | select(.name == "main-forward") | .id'` prints that ruleset's ID, and `gh api repos/fidant-labs/homebrew-tap/rulesets/<that id> --jq '.bypass_actors | length'` must print `0`.
5. Release immutability stays on: `gh api repos/fidant-labs/homebrew-tap/immutable-releases --jq .enabled` must print `true`.

After the merge, the push run must end green, and `gh release view v0.1.0 --repo fidant-labs/homebrew-tap --json isDraft,isImmutable,assets --jq '[.isDraft, .isImmutable, (.assets | map(.name) | join(","))] | @tsv'` must print `false`, `true` and `fidant-0.1.0.tgz` separated by tabs.

### What the first runs test

These rest on GitHub's and Homebrew's documentation or on reading their code, not on a run:

- Homebrew installs from a file already at the `brew --cache --build-from-source` path, after checking its sha256, without downloading it. In Homebrew 7.0.18, `fetch` in `Library/Homebrew/download_strategy/curl_download_strategy.rb` first asks the URL for its size and date, keeps the cached file when that fails, as it does while the URL answers 404 before publishing, and otherwise ignores the cached file when the size differs or the date is newer. And `brew audit --strict` accepts a formula edited in the local tap clone. The pull request's first run tests both. A run whose version is already published can't use that: the published file's size differs from the new build's, so Homebrew ignores the cached file, downloads the published one and fails the new build's sha256. So the `brew` job, whenever `V` is published, on a push or a pull request, points the local tap copy's `url` at `.../releases/download/vV-dry-run/fidant-V.tgz`, which answers 404 (Homebrew still parses `V` from it), and computes the cache path after that, since it depends on the url. The artifact's formula, which publish commits, is untouched. No run of this pull request tests that, because v0.1.0 isn't published yet; the first run after it is published that has to rebuild a published version does.
- Compiling Node on `macos-26-intel` fits in 120 minutes. The pull request's first run tests it.
- `actions/create-github-app-token` at the pinned commit takes `client-id`, `owner`, `repositories` and `permission-contents` (its `action.yml`, read on 2026-12-03). The first push run tests it.
- An App on `main-writers`' bypass list can update the tap's `main` through the contents API (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets). The first push run tests it.
- A draft release takes a file, the API reports the file's `digest`, and publishing makes the release immutable (https://docs.github.com/en/rest/releases/assets, the immutable releases page in 0068). The first push run tests it.
- Attestations from a public repo are signed through Sigstore's public-good instance and `gh attestation verify` with the flags above accepts them (https://docs.github.com/en/actions/concepts/security/artifact-attestations). The first push run's `verify` job tests it.
- Deleting a draft release frees its tag name, since only a published immutable release keeps it (0068). Only a run that fails between the draft and publishing tests it.

## Consequences

- A version bump merged to `main` reaches `brew upgrade fidant` with no hand step, once both architectures pass. A run takes up to about two hours, mostly Node's compile on Intel, so the pages can name a floor (0055) that the tap gets only that much later.
- A failed run is recovered by re-running all jobs of it, which rebuilds the artifact; re-running only the failed jobs needs the artifact, which GitHub keeps for 7 days. A later push that touches `apps/cli/package.json` also picks `V` up. Either way a run never replaces a published file: when the release already exists, publish needs a byte-identical rebuild, and a rebuild whose file differs stops the run with "bump the version", since the fix is then a new version.
- Whoever holds the App's private key can create releases in the tap and commit anything to its `main`, which `main-forward` still keeps forward-only. That changes what every install and upgrade runs. The key lives only in the `tap` environment, which deploys only from `main`, and `.github/**` needs a `maintainers` approval (AGENTS.md, Merging), so a workflow on `main` that names `tap` can use it. If it leaks, delete the key on the App's page first, then read the tap's commits and releases for ones this workflow didn't make, and follow steps 1 and 3 again with a new key.
- The tap's history is the record of what was offered: each formula commit is `fidant V`, by the App, and each release's notes name the commit and run that built it.
- Each push release writes a provenance attestation to Sigstore's public transparency log, naming this repo, the workflow, the commit and the file's sha256. It holds nothing about anyone who installs the command.
- The pull request's dry run builds and installs with no credential beyond the run's own read token, so a change to the workflow is tested before it can publish.

### Replacements to 0068

| 0068 says                                                                                                                                                                               | Read instead                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Consequences: "A new version reaches people with `brew upgrade fidant` once CI has published its release and moved the formula. Until FID-530 is done, a maintainer does both by hand." | "A new version reaches people with `brew upgrade fidant` once `command-release.yml` has published its release and moved the formula, after a push to `main` that changes the version (0070)."                      |
| Decision: "A ruleset on the default branch that lets only the `maintainers` team and the CI credential below update it, and refuses deleting it or moving it other than forward."       | "Two rulesets on the default branch: `main-writers` lets only the `maintainers` team and the App below update it, and `main-forward`, with no bypass, refuses deleting it or moving it other than forward (0070)." |
