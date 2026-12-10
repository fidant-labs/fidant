# 0077: The publish job makes the tap's formula itself

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-640
- Features: cli-release

This record amends 0075 (`0075-release-the-command-from-ci.md`), which stays Accepted. Read it with the replacements at the end of this record.

## Context

In 0075, `publish`, the only job of `.github/workflows/command-release.yml` with the tap App's token, commits `Formula/fidant.rb` from the `build` artifact. `build` installs dependencies and runs repository code. `publish` checks the tarball against the build's digest, but not the formula's text.

A dependency that subverts `build` can already ship bad JavaScript in the tarball, which the attestation then covers. Through the formula it gets two more things:

- Ruby that Homebrew runs at every install and upgrade, outside the attested file.
- Lines that stay. `formula.ts point` keeps every line but `url` and `sha256`, so injected lines carry into every later release. They show only in the tap's commit diff.

## Options considered

| Option                                                                                       | For                                                                | Against                                                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Keep committing the artifact's formula                                                       | No change                                                          | A subverted `build` can put Ruby in the tap that outlasts the release                            |
| `publish` makes the formula from the tap's blob and commits that (chosen, with the next one) | Nothing from `build` reaches the commit but the digest             | Without a check, `brew` could have installed a different text than the one committed             |
| `publish` refuses unless the artifact's formula is byte-identical to its own                 | `brew` and `x64` then checked exactly the text that gets committed | On its own it still commits a file `build` wrote                                                 |
| Run the check before `attest`, in another job                                                | A refused formula would leave no attestation                       | That job holds no credential and would need its own fetch; `publish` would still have to redo it |

## Decision

`publish` does both. In a step "Make the formula", before it creates the release, it runs without Node:

- It checks that the formula's blob sha from `plan`, the build's digest and the version have their expected shapes.
- It fetches the blob `plan` read by that sha and checks it with `git hash-object`.
- It requires one `url` and one `sha256` line in the whole formula, each at the top level, the same rule `formula.ts` applies. A `livecheck` or `bottle` block that names either stops every release until the release learns that shape.
- It replaces only those two lines, with `https://github.com/fidant-labs/homebrew-tap/releases/download/vV/fidant-V.tgz` and the build's digest.
- It refuses unless the result is byte-identical to the artifact's formula: the one `brew` installed on Apple silicon (apart from the `url` when `V` is already published) and `x64` audited.

Last, it commits that text, never the artifact's. So `publish` trusts nothing from `build` but the digest, which the tarball it uploads must match.

## Consequences

- A dependency that subverts `build` can still change the tarball, which the attestation then covers, but not the Ruby that Homebrew runs from the formula, nor the lines that later releases keep. A formula it changes stops the run before the release exists.
- The formula is still outside the attestation: the `maintainers` team and the release App can change it in the tap, and the tap's commits are the record of each change (`docs/how-fidant-works.md`, "Checking the command you installed").
- `attest` runs before `publish`, so a build whose formula `publish` refuses still leaves a public attestation for a file that was never released, as a refused rebuild already did in 0075.

### Replacements to 0075

| 0075 says                                                                                                                                                                                             | Read instead                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs, `build`: "It uploads the tarball and that formula as one artifact. No later job builds anything."                                                                                               | "It uploads the tarball and that formula as one artifact, for `brew` to install and `x64` to audit; `publish` checks the formula against its own (0077). No later job builds anything."                                     |
| Jobs, `publish`: "`actions/create-github-app-token` makes a token for `homebrew-tap` alone with Contents write."                                                                                      | "`actions/create-github-app-token` makes a token for `homebrew-tap` alone with Contents write. Before it creates the release, it makes the formula from the tap's blob and checks it against the artifact's, as 0077 says." |
| Jobs, `publish`: "Last, it writes the formula to the tap's `main` through the contents API, naming the blob sha that `plan` read, so a formula changed in between makes the write fail"               | "Last, it commits its own formula, never the artifact's, to the tap's `main` through the contents API, naming the blob sha that `plan` read, so a formula changed in between makes the write fail"                          |
| What the first runs test: "The artifact's formula, which publish commits, is untouched."                                                                                                              | "The artifact's formula, which publish checks its own against (0077), is untouched."                                                                                                                                        |
| Consequences: "`attest` runs before `publish` compares the build with a published `vV`, so a rebuild that publish then refuses still leaves a public attestation for a file that was never released." | "`attest` runs before `publish` checks the build's formula (0077) and compares the build with a published `vV`, so a build that publish then refuses still leaves a public attestation for a file that was never released." |
