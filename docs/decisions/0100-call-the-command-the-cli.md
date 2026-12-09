# 0100: Call the command the CLI

- Status: Accepted
- Date: 2026-12-06
- Linear: FID-723
- Features: cli

This record amends every earlier record that names the `fidant` binary "the command" or names the code, files and paths listed under Decision. Read them with the replacements below. It changes no behaviour of a transfer and doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`) or the invariants in `AGENTS.md`.

## Context

- The repository, the web text and the binary's own output call `fidant` "the command" or "the `fidant` command" (0041 and the records after it). The same docs also talk about shell commands, Slack's slash commands and the command line, so "the command" often needs its context to say which one it means.
- The binary's page is already `/how/cli`, its folder `apps/cli` and its Linear label `cli`, and people say "the CLI".
- The CLI is before 1.0 and has no users outside the maintainers, so breaking a released CLI costs nothing.

## Options considered

- **Keep "the command".** No work, and the ambiguity stays.
- **Rename the prose only.** Docs and web text say "the CLI", while code names (`COMMAND_CAPABILITIES`, `MINIMUM_COMMAND`, `needsCommandAfter`), files, the release workflow and `/command.json` keep the old word, so the code and the docs name one thing two ways.
- **Rename the prose and the code (chosen).** One name everywhere, at the cost of breaking what a released CLI fetches.

## Decision

The repository calls the binary "the CLI", in English and, as "CLI:t", in Swedish in place of "kommandot". Literal invocations such as `fidant <file>` keep their form, and "command" keeps its meaning for shell commands, Slack's commands and the command line. The same pull request renames:

- `COMMAND_CAPABILITIES` to `CLI_CAPABILITIES`, `MINIMUM_COMMAND` to `MINIMUM_CLI` and `needsCommandAfter` to `needsCliAfter`.
- `packages/transfer/src/command-floor.ts` to `cli-floor.ts`, `apps/cli/src/command-floor.test.ts` to `cli-floor.test.ts`, `apps/e2e/src/command.ts` to `cli.ts` and `apps/cli/scripts/command-compat.ts` to `cli-compat.ts`.
- `.github/workflows/command-release.yml` to `.github/workflows/cli-release.yml`, and the `command-compat` job of `ci.yml` to `cli-compat`.
- The version floor the pages publish, `/command.json`, to `/cli.json`, with no alias.

Earlier records keep their wording and file names. Read "the command" in them as "the CLI", and each old name above as its new one, except where a record means a shell command, Slack's commands or the command line.

## Consequences

- A CLI released before this change asks for `/command.json`, which the pages no longer build, so the floor can no longer stop it. A local stack answers it 404, and the CLI goes on as if no floor were published (0055's fail-open rule). fidant.se keeps serving the last copy, `{"minimum":"0.3.0","current":"0.3.0"}`, because a release uploads the pages and deletes nothing, so such a CLI passes it and is never told about a newer release. We leave that copy in place: breaking released CLIs is fine before 1.0. The pull request bumps `apps/cli`'s version to 0.4.0, so the next release asks for `/cli.json`, and raises `MINIMUM_CLI` to 0.4.0, as `AGENTS.md`'s Feature parity asks of a pull request that breaks a form a released CLI uses. Until 0.4.0 is published, the `cli-compat` job has no release to run, and it would refuse 0.3.0 anyway, since that release's attestation names the old workflow.
- Each release from now on is attested by `.github/workflows/cli-release.yml`. The attestations of 0.3.0 and older name `.github/workflows/command-release.yml`, so the steps that verify an installed CLI (`docs/how-fidant-works.md`, "Checking the CLI you installed") name that file for those versions.
- Record file names such as `0055-installed-command-version-skew.md` and `0075-release-the-command-from-ci.md` stay, so links to them keep working.
