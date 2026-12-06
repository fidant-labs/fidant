# 0104: The CLI's commands: send, answer and browser

- Status: Proposed
- Date: 2026-12-06
- Linear: FID-736

## Context

- `fidant` has one help for three modes: sending (`fidant <file>`, `fidant --secret`), answering a request link (`--answer <link>`, 0063) and handing a file to the send page (`--browser`, 0040). The help was about 85 lines: every option with the rules for what combines with what, the exit codes (0057), and the parity gaps (`apps/cli/src/parity.ts`).
- A usage error, such as a missing file or an unknown option, printed the message and then that whole help, so the one line that mattered scrolled away.
- Most of the help's length came from the modes sharing one option list: "not with `--answer` or `--browser`", "`--no-open` only with `--browser`", and so on.
- `ci.yml`'s `cli-compat` job runs every released CLI, 0.3.0 and up, against the e2e suite in `apps/e2e`. The specs call the CLI with the flag forms those releases understand, so a change that drops a form fails it until the floor passes that release (0055, 0076).
- The version is below 1.0, and changing what users type is acceptable before then.

## Options considered

| Option                                                                                 | For                                                                                                     | Against                                                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| A. Keep the flags, shorten the help and print only the usage lines on a usage error    | Smallest change                                                                                         | One option list still holds three modes and the rules between them                          |
| B. Commands `send`, `answer` and `browser`, each with its own help; keep the old forms | Each help lists only its own options; the shape of `git`, `gh` and `docker`; released CLIs keep working | Two ways to call each mode until the old forms go                                           |
| C. Commands only, dropping the old flag forms                                          | One way to call each mode                                                                               | Fails `cli-compat` until the floor reaches the first release with commands, which e2e needs |
| D. A parsing library such as commander                                                 | Commands and help for free                                                                              | A new dependency for what `node:util`'s `parseArgs` and about 40 lines already do           |

Where the exit codes go:

- A table in every help: complete, but about 10 lines in each.
- A table in `fidant --help` only, with a pointer from each command: short, but one more command to run.
- A GNU-style paragraph of three lines in every help, as `grep --help` and `diff --help` end, with `/how/cli` explaining each code.
- The common codes (0, 1 and 2) in two lines at the end of every help, with a link to `/how/cli`, which explains every code.

Where the parity gaps go:

- In `--help`, as before: a list of what the send page does and the CLI doesn't, in the middle of the options a user reads to run the CLI.
- In `apps/cli/src/parity.ts` only, each with its issue, as `apps/cli/src/parity.test.ts` already checks.
