# 0050: The command's release tarballs live in the Homebrew tap's releases

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-528

## Context

- People should be able to install the `fidant` command with `brew install fidant-labs/tap/fidant`, from our own tap (FID-526). `pnpm --filter @fidant/cli tarball` already builds one release tarball, `fidant-<version>.tgz`, that installs with `npm install -g` and needs no checkout (FID-527). The Homebrew formula (FID-529) needs a URL for that tarball and its sha256, and CI (FID-530) needs somewhere to upload each new version.
- The tarball can't be a GitHub Release of `fidant-labs/fidant`. A release needs a tag, and the `no-tags` ruleset refuses every tag on purpose, so that `release-jobs.yml@main` can only mean the branch (0023). That ruleset stays.
- Homebrew reads the tap `fidant-labs/tap` from the GitHub repository `fidant-labs/homebrew-tap` (https://docs.brew.sh/Taps), so the formula lives there whatever this record decides. A formula pins the file's sha256, and Homebrew refuses a download whose checksum differs (https://docs.brew.sh/Formula-Cookbook).
- A ruleset applies only to the repository it is set on, and a reusable workflow named as `owner/repo/path@ref` is looked up in `owner/repo` (https://docs.github.com/en/actions/using-workflows/reusing-workflows#calling-a-reusable-workflow). A tag in another repository can't change what `fidant-labs/fidant/.github/workflows/release-jobs.yml@main` names.
- On 2026-12-02, `npm view fidant` answered 404: nobody holds the npm name `fidant`.
- Whoever can change what the formula points at changes the code that runs on every computer that installs or upgrades the command, in the process that holds the link key and the file's plaintext. Where the tarball lives decides who that is.

## Options considered

| Option                                                                  | For                                                                                                                                                              | Against                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Releases of the tap repo `fidant-labs/homebrew-tap` (chosen)            | One more repo and nothing else new. The formula and the files it installs sit in one place, behind one set of rules. GitHub can lock a published release's files | CI in this repo needs a credential that writes to another repo. The tap carries tags, so the tag names version the command, not this repo                                                                  |
| Publish to npm                                                          | Also gives `npm install -g fidant`. npm's trusted publishing needs no stored token                                                                               | A new account and registry to secure, and a package name to claim. A published version can't be replaced, only deprecated. The tarball's `package.json` says `private` so it is never published by mistake |
| The pages bucket behind the CDN, for example `https://fidant.se/dl/...` | No new repo or account                                                                                                                                           | The release role `fidant-release` gets one more job, and anything that can write the site can then also change the command. No list of versions                                                            |
| Releases of a separate `fidant-cli` repo                                | Where FID-521 may take the command                                                                                                                               | The command still builds from this repo's workspace. Moving it is FID-521's decision, and the tap's releases can move with it                                                                              |

## Decision

- Each version of the command is a GitHub Release of `fidant-labs/homebrew-tap`, tagged `v<version>`, with the tarball `fidant-<version>.tgz` as its one file. `<version>` is `version` in `apps/cli/package.json`, so the URL is `https://github.com/fidant-labs/homebrew-tap/releases/download/v<version>/fidant-<version>.tgz`. The formula `Formula/fidant.rb` in the same repo names that URL and the tarball's sha256.
- The tap repo is public, so Homebrew can read it without a sign-in. A maintainer creates it by hand, with these settings, which are not in any repository:
  - Release immutability on, before the first release. GitHub then refuses changes to a published release's files and moving its tag (https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases). Releases are made as drafts, given their file and then published, because a published release can't take a file.
  - A ruleset on the default branch that lets only the `maintainers` team and the CI credential below update it, and refuses deleting it or moving it other than forward.
  - Write access for the `maintainers` team only.
- CI writes to the tap with a GitHub App installed only on `fidant-labs/homebrew-tap`, with Contents write and nothing else. A deploy key can't do it: it only pushes over git, and a release is made through the REST API. A personal access token would be tied to one maintainer's account. The App's private key is the secret of its own GitHub environment in this repo, which deploys only from `main`, like `PROMOTE_DEPLOY_KEY` in `promote` (0026). FID-530 builds that workflow.
- Nothing publishes the command to npm, and the tarball keeps `private: true`. Whether to publish to npm as well is FID-592, for when the command goes to homebrew-core or someone asks for `npm install -g fidant`.
- The tarball ships an `npm-shrinkwrap.json` (FID-573) before the first release, so the formula's `npm install` installs only the dependency versions that `pnpm-lock.yaml` pins.

## Consequences

- A new version reaches people with `brew upgrade fidant` once CI has published its release and moved the formula. Until FID-530 is done, a maintainer does both by hand.
- What runs on installers' computers is decided by the tap's default branch and its releases. The tap's rulesets and the App's single-repo install are what stop anyone else changing them. An immutable release's file can't change, but the formula can point at a new release, so the formula's history is the record of what was offered.
- A deleted release's tag name can't be reused, so a broken version is fixed with a new version, not a new upload.
- `fidant-labs/fidant` keeps its `no-tags` ruleset and gets no releases.
- Without Homebrew, the command installs with `npm install -g` and the release's URL, with Node at the version the tarball's `engines` names.
- If FID-521 moves the command to its own repo, a new record decides whether the releases move there too.
