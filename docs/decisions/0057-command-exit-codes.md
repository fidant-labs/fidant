# 0057: The command's exit codes

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-523
- Features: cli

This record amends four records in the places where they give the `fidant` command's exit code. Read them with the replacements under "What it amends" below:

- In 0041 (`0041-send-from-the-command-line.md`), under Decision, "it exits with code 1 after a decline or a checksum mismatch".
- In 0047 (`0047-handoff-review-fixes.md`), under "How the handoff ends", the last item of "It exits 1, with one line on stderr and no stack trace, after:": "no page in time (`--wait`)".
- In 0052 (`0052-tell-the-command-when-the-page-takes-another-file.md`), on "dropped", "The command exits 1, as after every end but "handed"".
- In 0054 (`0054-send-a-secret-from-the-command.md`), the option "Without the menu, an `unsendable` recipient ends the run with exit 1 (chosen)", "`--secret` with a value (`--secret=…`) or with any argument that isn't an option stops with exit 1", and "Without the menu, the command prints "The secret wasn't sent, because its length would have shown on this connection." and exits with code 1".

## Context

- Without the menu (no terminal, or `-y`), `fidant <file>` makes one link and ends with the first final state of its one recipient. `send` in `apps/cli/src/send.ts` returns one of six outcomes, and `runSend` in `apps/cli/src/send-command.ts` turns them into an exit code: `delivered` gives 0, and `declined`, `mismatch`, `unsendable`, `failed` and `timeout` all give 1. Its stderr line says which, but a script can only tell them apart by parsing text meant for a person.
- `failed` covers a recipient marked failed for any reason but a checksum mismatch or `unsendable` (`outcomeOf` in `send.ts`). The command has no safety number (FID-517), so in practice that is a frame version mismatch, `outdated` with either side older (`packages/transfer/src/sender-state.ts`), or a sender that couldn't add its one link.
- A dropped connection, a recipient who leaves, an attempt that never connects and a lost signaling server put the recipient back to `waiting` (`sender-state.ts`), and the link stays usable. None of them ends the run. Only `--wait` does: the idle timer (`apps/cli/src/idle-timer.ts`) runs while the recipient is `waiting` or `offered`, starts over at each change of status, and ends the run as `timeout`. A download under way is never cut off, and so is never timed.
- `fidant --browser` (`apps/cli/src/browser-command.ts`) exits 0 after "handed", and 1 after every other end: `late` (no page took the file within `--wait`), `refused`, `changed`, `failed`, `dropped` and `reused`.
- Every refusal in `apps/cli/src/main.ts` goes through `fail()`, which exits 1: a bad or conflicting flag, a missing file argument, an unreadable file, a file name that can't be sent, a refused secret, an origin it can't reach and a signaling list it can't read. An uncaught exception also exits 1, Node's own code for it.
- The menu exits 0 when the person quits and every recipient has the file, and 1 otherwise or when it can't start sending (`apps/cli/src/menu.ts`). After SIGHUP, SIGINT or SIGTERM it exits 128 plus the signal's number, as a shell reports a process that a signal ended. The secret prompt's Ctrl-C ends with 130 and its Ctrl-D with 1 (0054).
- Node gives its own failures exit codes 1, 3 to 7, 9, 10, 12, 13 and 14, keeps 2 unused ("reserved by Bash for builtin misuse"), uses 124 when its `--process-timeout` runs out, and 128 plus the signal's number for a fatal signal (https://nodejs.org/api/process.html#exit-codes). Bash returns 2 for a builtin's incorrect usage, 126 for a command it found but can't run, 127 for one it can't find, and 128 plus N after signal N (https://www.gnu.org/software/bash/manual/html_node/Exit-Status.html). GNU `timeout` exits 124 when the command it runs times out, 125 when `timeout` itself fails, and passes on 126 and 127 (https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html).
- No release of the command is in the Homebrew tap yet (`0068-command-releases-in-the-tap.md`), so no installed script depends on today's codes.

## Options considered

| Option                                                                                       | For                                                                                                                      | Against                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Keep 0 and 1 (today)                                                                      | Nothing to change                                                                                                        | A script can't tell a decline from a timeout or a typo in a flag without parsing stderr, which is worded for people and may change                                                                                                                            |
| B. `sysexits.h`: 64 for usage, 75 for a timeout, 76 for a version mismatch, 77 for a refusal | A known table                                                                                                            | The BSD manual calls the interface deprecated and discourages its use (https://man.freebsd.org/cgi/man.cgi?query=sysexits). Its names fit mail delivery: no entry means "the recipient declined", and 77 is "permission denied" for the sender, not a refusal |
| C. Small codes in order, 3 for declined, 4 for failed, 5 for a timeout                       | Short and easy to remember                                                                                               | 3, 4 and 5 are Node's own codes for internal failures, so a script would read a crash of Node as a decline or a timeout                                                                                                                                       |
| D. 2 for usage, 20 and 21 for the recipient's end, 124 for a timeout (chosen)                | Clear of Node's codes, the shell's 126 and 127, and signal exits. 2 and 124 mean what Bash and `timeout(1)` mean by them | Codes that aren't a standard, so `fidant --help` and the docs must list them                                                                                                                                                                                  |

Two more choices:

- A lost connection, an attempt that never connects or a lost signaling server could end the run at once as failed. Rejected: the link stays usable, the recipient can open it again, and after a dropped connection its page joins a new attempt by itself (`0050-command-recovers-on-a-new-attempt.md`), so the run waits, and ends as a timeout when `--wait` runs out.
- A version mismatch (`outdated`) could get its own code. Rejected for now: the stderr line says which side is older, and FID-607's floor (0055) tells an older command to upgrade before it sends anything.

## Decision

Option D. The command's exit codes, in every mode unless a row says otherwise:

| Code  | Name     | When                                                                                                                                                                                                                                                                                                                                                                                            |
| ----- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Done     | Without the menu, the recipient's checksum matched. With `--browser`, the page took the file. In the menu, the person quit with every recipient's checksum matched                                                                                                                                                                                                                              |
| 1     | Error    | Anything else that stops the command: a file it can't read or a name it can't send, a refused secret, an origin it can't reach, a signaling list it can't read, a command below 0055's floor, every `--browser` end but "handed" and its `--wait`, the menu quit before every recipient has the file, a crash                                                                                   |
| 2     | Usage    | A bad or conflicting flag, argument or flag value, found before anything is sent: an unknown option, no file or more than one, `--secret=…` or `--secret` with a file, a flag that doesn't apply with `--browser`, `--no-open` without it, a bad `--origin`, `--signaling` or `--wait`, a `--from` that doesn't fit, `--to` without the menu, `--wait` with it, and a bad `FIDANT_TEST_*` value |
| 20    | Declined | Without the menu, the recipient declined the file or the secret                                                                                                                                                                                                                                                                                                                                 |
| 21    | Failed   | Without the menu, the recipient's transfer failed: a checksum mismatch, `unsendable`, a frame version mismatch (either side older), or any other `failed` outcome                                                                                                                                                                                                                               |
| 124   | Timeout  | `--wait` ran out with nobody taking the file or secret: without the menu, while the recipient was idle; with `--browser`, with no page taking the file                                                                                                                                                                                                                                          |
| 128+N | Signal   | Signal N ended the command, as a shell reports it: 130 after Ctrl-C, in the menu and at the secret prompt too                                                                                                                                                                                                                                                                                   |

- All codes stay at or below 125, clear of the shell's 126 and 127 and of signal exits, and none but 1 and 124 is one of Node's codes. 1 keeps Node's meaning, an uncaught exception, among the other errors. 124 means what it means for Node's `--process-timeout` and GNU `timeout`: the time ran out.
- The menu keeps its codes: 0 after a quit with every recipient's checksum matched, 1 otherwise. Its outcomes are per recipient, and it has no `--wait`.
- The stderr lines don't change, and stdout still carries exactly one line without the menu: the link.
- `apps/cli/src/exit-codes.ts` holds the codes that the run without the menu, `--browser` and usage errors end with, and `fidant --help` lists every code. The menu and the secret prompt still write their 0, 1 and 128+N as literals.

### What it amends

- 0041: without the menu, it exits with code 20 after a decline and 21 after a checksum mismatch, either of which ends the link, where the menu keeps it hosted.
- 0047 and 0052: the `--browser` command exits 124 when no page takes the file within `--wait`. It still exits 1 after every other end but "handed", "dropped" included.
- 0054: without the menu, an `unsendable` recipient ends the run with exit 21. `--secret` with a value (`--secret=…`) or with any argument that isn't an option stops with exit 2. A piped secret that is refused still ends with exit 1, and the prompt's Ctrl-D too.

## Consequences

- A script can act on the end without reading stderr: try again on 124, tell the sender on 20, and look into 21 or 1.
- From the first release in the tap, a change of an exit code breaks scripts. Such a pull request bumps `version` in `apps/cli/package.json`, as 0055 asks of a break, and says so in its description. An exit code is not a form the pages share with the command, so it doesn't raise 0055's floor.
- `--wait` caps only the time the run is idle. A download that stalls while under way is never cut off, so a script that needs a hard limit wraps the command in `timeout(1)`, which exits 124 too, with the same meaning.
- Several `--to` recipients without the menu is FID-612, which also decides how the recipients' ends combine into one code.
- `docs/how-fidant-works.md` and `fidant --help` give these codes in the same pull request, and `apps/e2e/tests/cli-send.spec.ts` expects 124 when `--wait` runs out.
- Nothing here changes what reaches Fidant's servers, what the command keeps or what counts as a leak (0001 and the records that amend it).
