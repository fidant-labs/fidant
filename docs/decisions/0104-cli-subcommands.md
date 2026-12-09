# 0104: The CLI's commands: send, answer and browser

- Status: Accepted
- Date: 2026-12-06
- Linear: FID-736
- Features: cli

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
- None in the help, as `git`, `curl` and `gh` do: the documentation, which every help links, lists them.

Where the parity gaps go:

- In `--help`, as before: a list of what the send page does and the CLI doesn't, in the middle of the options a user reads to run the CLI.
- In `apps/cli/src/parity.ts` only, each with its issue, as `apps/cli/src/parity.test.ts` already checks.

## Decision

Option B, with no exit codes in the help, and the gaps only in `parity.ts`.

- The first argument that is no option or option value picks the command: `fidant send <file>`, `fidant send --secret`, `fidant answer <request link> <file>` (or `--secret`) and `fidant browser <file>`. Options may come before it, as with git, and a `send` after `--` or as an option's value is no command. `fidant --help` lists the commands, and `fidant <command> --help` lists that command's options, each with its notes beside it.
- Anything else is `send`: `fidant <file>` and `fidant --secret` stay as its short form. A file named `send`, `answer` or `browser` is passed as `./send`.
- The old forms, `--answer <link>` and `--browser` without a command, keep working and are in no help, because released CLIs and the e2e suite use them. They go once the floor (0055) reaches the first release with commands and the specs move to the commands (FID-742).
- Inside a command, `--answer` and `--browser` are refused with exit 2, and so is `--no-open` outside `fidant browser`.
- A usage error prints the message, the usage lines of the command it was in (or of `fidant`) and one line naming the help to read. It no longer prints the options.
- Every help ends with a link to the documentation at `https://fidant.se/how`, whose `/how/cli` explains every exit code. No help lists the codes. This amends 0057, which had `fidant --help` list every code.
- The parity gaps live only in `apps/cli/src/parity.ts`, each with its issue. `fidant --help` doesn't print them. Records that say `fidant --help` lists a gap (0050, 0054, 0069, 0097) are read as `parity.ts` listing it.
- The CLI's version goes to 0.5.0 with this change, so that the release with the commands ships with the merge that puts them in the web text.
- `fidant request`, a request link made by the CLI, is not part of this; FID-741 tracks it.

## Consequences

- Records before this one write `fidant --answer <link>` and `fidant --browser`. Read them as `fidant answer <link>` and `fidant browser`; both forms do the same.
- The web text and `docs/how-fidant-works.md` show the commands. A CLI older than 0.5.0 doesn't know them: `fidant answer <link> <file>` there stops with "name one file." until it is upgraded. The floor stays at 0.4.0, because no form a released CLI uses breaks.
- Until the old forms go, `apps/cli/src/main.ts` reads two forms of each mode, and its tests cover both.
