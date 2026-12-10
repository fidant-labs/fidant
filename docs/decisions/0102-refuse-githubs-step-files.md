# 0102: Refusing GitHub's step files for --print-links

- Status: Accepted
- Date: 2026-12-06
- Linear: FID-616
- Features: cli

0063 (`0063-send-from-ci.md`) chose to tighten 0061's file rule and left the building to FID-616. FID-616 built it, and this record says what it built. From its merge it amends these passages, which stay Accepted:

- 0061 (`0061-print-links-for-scripts.md`), under Decision, "CI", the first bullet. Read it with "The replacement to 0061" below.
- 0057 (`0057-command-exit-codes.md`), under Decision, the table's row for code 2 (Usage). Read it with the addition under "The refusal" below, next to the one 0061 made.
- 0063, in its opening lines, "its CI section stays as it is until FID-616 builds the tightened file rule below, and that pull request names the replacement": read it as built by this record. And under Decision, "The tightened file is FID-616's, still to come.": read it as built by this record.

It changes nothing else in 0063 and adds no exception to `docs/invariant-exceptions.md`: it narrows what the CLI prints, and adds none.

## Context

- 0061 lets `--print-links` run in CI (the environment variable `CI` set to anything but the empty string, `false` or `0`) only when stdout is a regular file, so the link stays out of the job's log.
- 0063 found a hole in that rule (its Context): on GitHub Actions, `$GITHUB_STEP_SUMMARY` and `$GITHUB_OUTPUT` name regular files too, so `fidant --print-links f > "$GITHUB_STEP_SUMMARY"` passes the check. GitHub shows the step summary on the run's page and passes outputs, environment, state and path files on to later steps and jobs. 0063 chose option e, the tightened file, for a job nobody waits for, and gave the building to FID-616.

## Options considered

| Option                                  | For                                                                                                                | Against                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Refuse GitHub's five files in CI (e)    | What 0063 decided. Closes the hole where GitHub shows or passes on the file.                                       | Only GitHub's files. A job can still do anything with a file of its own.                                                |
| Refuse these files whether or not in CI | Catches a run that gets these variables without `CI`, such as a container a step starts with only those passed in. | Not what 0063 decided, which says "in CI". Outside CI the variables are unset in practice. A possible later tightening. |

## Decision

Option e, as 0063 decided.

### The refusal

In CI, `--print-links` is refused with exit 2, before the file or a piped secret is read and before any request, when stdout is the same file, by device and inode, as a path that `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` or `GITHUB_PATH` names (`STEP_FILES` in `apps/cli/src/link-output.ts`, `stdoutIsStepFile()` in `apps/cli/src/main.ts`). A hard link to one of them is the same file, so it is refused too. A variable that is unset, empty or names a path that can't be read counts as no match. Its message: "In CI, --print-links won't print into GitHub's step summary, outputs, environment, state or path files: GitHub shows or passes on what they hold. Print into a file of your own (> links.tsv)."

This adds the refusal to the list in 0057's row for code 2 (Usage), next to 0061's: read the row as also naming `--print-links` into one of GitHub's step files in CI.

### What it doesn't see

The CLI can't see what a job does with its own file next: printing it into the log, uploading it as an artifact, or GitLab's `artifacts:reports:dotenv`. Nor can it tell a runner that itself writes a step's stdout to a file and shows that file as the log, as Jenkins's `sh` step does: there stdout is a regular file, so the check passes and the link lands in the log. `docs/how-fidant-works.md` says so.

### The replacement to 0061

| Where 0061 says                                                                                                                                                                                                                                                  | Read                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "When the environment variable `CI` is set to anything but the empty string, `false` or `0`, `--print-links` is refused unless stdout is a regular file (`> links.tsv`), so the link stays out of the job's log. The job reads the file and passes the link on." | When the environment variable `CI` is set to anything but the empty string, `false` or `0`, `--print-links` is refused unless stdout is a regular file (`> links.tsv`), so the link stays out of the job's log, and refused when stdout is the same file, by device and inode, as a path that `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` or `GITHUB_PATH` names. The job reads the file and passes the link on. |

## Consequences

- The code is in `apps/cli/src/link-output.ts` and `apps/cli/src/main.ts`. `docs/how-fidant-works.md` and the `/how/cli` text say what the refusal covers and what it can't see.
- No version bump and no new floor: it refuses a use of the CLI's own flag, and no released form breaks (0061, Consequences).
- Refusing these files outside CI is left open; build it only if a run that sets these variables without `CI` turns up.
