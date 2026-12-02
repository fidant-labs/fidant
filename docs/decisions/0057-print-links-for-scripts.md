# 0057: Printing links for scripts

- Status: Proposed
- Date: 2026-12-02
- Linear: FID-516

## Context

- Every link the `fidant` command makes holds the recipient's key in its fragment. Whoever reads the link can open it and take the file or the secret.
- The command opens its menu only when both stdin and stdout are terminals and `-y` is not given (`apps/cli/src/main.ts`). In the menu, a link reaches the sender only through the clipboard (`c`) or the screen while `s` shows it, and the scrollback the menu leaves keeps names and outcomes, never a link (0041).
- Without the menu, the command already prints one link on stdout, with no flag: with `-y`, when stdin or stdout is not a terminal, and always with a piped secret (0054). 0041 left "whether and how links may be printed for scripts" to this issue, and 0041's class K counts stdout as the sender's own, like the clipboard and the screen. So printing is not a new path. What is open is whether it should happen without the sender asking for it.
- A link printed on stdout goes wherever stdout goes: the terminal's scrollback, a pipe, a file, a log, an SSH session's output, a container's log, a CI job's log. 0041's Consequences list "the printed link is in the terminal's scrollback and wherever stdout goes" as a trace.
- Several ways onto a screen don't look like a terminal to the command. `fidant -y f | cat` and `fidant -y f | tee out` write to a pipe that ends on the screen. `ssh host fidant …` without `-t` and `docker run` without `-t` give the command no terminal, and the output still reaches the sender's.
- Terminal recordings keep what the screen shows: `script(1)`, asciinema and tmux's `pipe-pane` record every byte written to the terminal, the menu's alternate screen included, so a link the menu shows after `s` is in such a recording.
- In CI, a job's stdout goes into its log, which every reader of the job can see, and which the CI service keeps. GitHub Actions masks a value only after a step registers it with `::add-mask::`, which is GitHub's own workflow command (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands). GitLab masks only variables defined in the project's or group's settings, not a value a job makes while it runs. No CI masks a link it has never seen, so masking is not a general answer.
- GitHub Actions sets `CI` to `true` in every job (https://docs.github.com/en/actions/reference/workflows-and-actions/variables), as many other CI services do. Not every CI sets `CI`, so a check on it catches only some jobs.
- `--to <name>` adds a named recipient, and today only in the menu: without the menu, the command refuses it and makes one link. FID-612 lets the command make several named links without the menu and decides when such a run ends and with which exit code. FID-523 sets the exit codes of a run with one recipient. FID-518 designs how the command runs in CI.
- In the menu, "+ Add recipient" is a row, chosen with `a` or with Enter on that row (`apps/cli/src/menu-state.ts`). A literal `+` does nothing yet.
- The command is 0.x, and 0055 makes no compatibility promise while it is.

## Options considered

### Opt in, or print by default

| Option                                                                              | For                                                                                                                                        | Against                                                                                                                                         |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Print one link by default without the menu (today)                                  | Nothing to type. Scripts written for 0041 keep working.                                                                                    | The link leaves whenever the menu doesn't open, also by accident (`\| cat`, `ssh` without `-t`), and nothing in the command line says so.       |
| Print one link by default, and require a flag only for several named links (`--to`) | Keeps today's single-link scripts.                                                                                                         | Two rules for one risk. The default stays the accidental path.                                                                                  |
| `-y` implies printing                                                               | No new flag.                                                                                                                               | `-y` reads as "no menu", not "print secrets". It says nothing to whoever reads the script, and a missing terminal would still print without it. |
| A flag, `--print-links`, without which no link reaches stdout                       | Visible in the script, in the shell's history and in review. Costs one word. In a terminal the menu's `c` and `s` already hand links over. | Breaks every script that runs `fidant -y <file>` today. Allowed while the command is 0.x (0055).                                                |

### Terminal, pipe or both

- **Anywhere stdout goes.** Simplest. A link printed on a terminal stays in its scrollback, where the menu was built to keep it out.
- **Only onto a terminal.** Defeats the purpose: a script reads the link from a pipe.
- **Only into a pipe, a socket or a file, never onto a terminal.** Keeps links out of the scrollback in the common case. It is a guard against mistakes, not a boundary: `| cat`, `| tee`, `ssh` and `docker run` without `-t` still put the link on a screen.

### CI

- **Treat CI like any pipe.** The job's stdout is its log, so the link lands in the log.
- **Mask the link.** Works only where the CI has a masking command, GitHub's `::add-mask::`, and only after the link exists, so the command would need to know which CI it runs in. Not general.
- **When `CI` is set, print only into a regular file** (`> links.tsv`), which the job then reads and passes on. A file is not the log. Partial, because not every CI sets `CI`, and FID-518 may find a better way.
- **Refuse in CI.** Safe, but leaves no way to send from a job until FID-518.

### Output format

- **The bare link on one line**, as today. Enough for one recipient.
- **`name<TAB>link`, one line per named recipient.** A script can tell the links apart and pass each to its person. A tab can't be in a name if the command refuses it, so the line splits without quoting. `cut -f2` gives the link for both forms when the unnamed link stays bare.
- **JSON.** Needs a parser in the script, and a line format already carries a name and a link.
- **Status lines on stdout too.** Mixes what a script reads with what a person reads. Status stays on stderr.

### `+` to add a recipient while it runs

- **In the menu, `+` as another key for `a`.** People reach for `+` next to "+ Add recipient", and it costs nothing.
- **Outside the menu, while printing, `+` on a terminal on stdin opens a name line on stderr, and Enter prints that recipient's `name<TAB>link`.** Lets a running send grow without the menu. It needs the several-link run that FID-612 builds first.
- **No `+` outside the menu.** Simpler; the sender restarts the command or uses the menu.
