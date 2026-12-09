# 0061: Printing links for scripts

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-516
- Features: send, cli

This record amends these passages, which let the command print a link without the sender asking or which describe a run that now needs `--print-links`. Read them with the replacements under Decision below:

- In 0041 (`0041-send-from-the-command-line.md`), under Decision, the sentences "Without a terminal, or with `-y`, it prints one link on stdout and its status on stderr, and it exits with code 1 after a decline or a checksum mismatch, which ends the link, where the menu keeps it hosted. Whether and how links may be printed for scripts is FID-516's decision." See "Opt in".
- In 0041, under Consequences, the trace "Without the menu, the printed link is in the terminal's scrollback and wherever stdout goes." See Consequences.
- In 0054 (`0054-send-a-secret-from-the-command.md`), under Decision, the sentence "A piped secret always gets one printed link, as with `-y`." See "Opt in".
- In 0054, under Decision, the words "before the menu and with `-y` too" in "When stdin is a terminal, the command asks on stderr, before the menu and with `-y` too". See "Opt in".
- In 0054, under Consequences, "Open questions", the check "copy three lines of text, run `fidant -y --secret`, paste them at the prompt, press Enter, open the printed link in a browser, press Show and compare". See Consequences.
- In 0041, under "The leak checks", the spec that "runs `fidant -y --origin <the stack's origin> <file>`". See Consequences.
- In 0049, under "Replacements to 0041", the bullet that "runs `fidant -y --origin <the proxy's origin> <file>`". See Consequences.
- In 0057 (`0057-command-exit-codes.md`), under Decision, the words "and stdout still carries exactly one line without the menu: the link". See "Opt in".
- In 0057, under Decision, the table's row for code 2 (Usage), whose list of usage errors names only flags and arguments. See "Help text and messages".

0041's sentences quoted above are also amended by 0057, which gives a decline exit 20 and a checksum mismatch exit 21. The replacement below keeps 0057's codes.

It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`) or 0041's class K, which already count stdout as the sender's own, or the invariant in `AGENTS.md`, which already lets the command hand a link to the sender on stdout. This record narrows that path; it adds none. Nothing here changes what counts as a leak (0001 and the records that amend it): the leak checks run as before, with the command started with `--print-links`.

## Context

- Every link the `fidant` command makes holds the recipient's key in its fragment. Whoever reads the link can open it and take the file or the secret.
- The command opens its menu only when both stdin and stdout are terminals and `-y` is not given (`apps/cli/src/main.ts`). In the menu, a link reaches the sender only through the clipboard (`c`) or the screen while `s` shows it, and the scrollback the menu leaves keeps names and outcomes, never a link (0041).
- Without the menu, the command already prints one link on stdout, with no flag: with `-y`, when stdin or stdout is not a terminal, and always with a piped secret (0054). 0041 left "whether and how links may be printed for scripts" to this issue, and 0041's class K counts stdout as the sender's own, like the clipboard and the screen. So printing is not a new path. What is open is whether it should happen without the sender asking for it.
- A link printed on stdout goes wherever stdout goes: the terminal's scrollback, a pipe, a file, a log, an SSH session's output, a container's log, a CI job's log. 0041's Consequences list "the printed link is in the terminal's scrollback and wherever stdout goes" as a trace.
- Several ways onto a screen don't look like a terminal to the command. `fidant -y f | cat` and `fidant -y f | tee out` write to a pipe that ends on the screen. `ssh host fidant …` without `-t` and `docker run` without `-t` give the command no terminal, and the output still reaches the sender's.
- Terminal recordings keep what the screen shows: `script(1)`, asciinema and tmux's `pipe-pane` record every byte written to the terminal, the menu's alternate screen included, so a link the menu shows after `s` is in such a recording.
- In CI, a job's stdout goes into its log, which every reader of the job can see, and which the CI service keeps. GitHub Actions masks a value only after a step registers it with `::add-mask::`, which is GitHub's own workflow command (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands). GitLab masks only variables defined in the project's or group's settings, not a value a job makes while it runs. No CI masks a link it has never seen, so masking is not a general answer.
- GitHub Actions sets `CI` to `true` in every job (https://docs.github.com/en/actions/reference/workflows-and-actions/variables), as many other CI services do. Not every CI sets `CI`, so a check on it catches only some jobs.
- `--to <name>` adds a named recipient, and today only in the menu: without the menu, the command refuses it and makes one link. FID-612 lets the command make several named links without the menu and decides when such a run ends and with which exit code. 0057 (FID-523) sets the exit codes of a run with one recipient: 2 for a bad or conflicting flag found before anything is sent, 20 after a decline, 21 after a failure and 124 when `--wait` runs out. FID-518 designs how the command runs in CI.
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

## Decision

Opt in with `--print-links`, only into a pipe or a file, and in CI only into a file. This is policy for the command now, except for several links and `+` outside the menu: several named links are policy for FID-612 to build, and `+` outside the menu for FID-613 after it. Until FID-612 merges, the command refuses `--to` with `--print-links`.

### Opt in

- A link reaches stdout only with `--print-links`. `--print-links` implies no menu, as `-y` does.
- Without `--print-links`, a run that opens no menu (with `-y`, or when stdin or stdout isn't a terminal) stops with exit 2, 0057's code for a bad or conflicting flag, before it reads a piped secret, reads the file or sends any request, and prints nothing on stdout. A piped secret needs the flag too: `pass show db | fidant --secret --print-links | …`.
- Why: the flag is visible in the script, the shell's history and review, and says what happens to the key. In a terminal, the menu's `c` and `s` already hand links over without the scrollback keeping them. It costs one word.
- Not chosen: keeping the single link by default and requiring the flag only for `--to`, which keeps two rules and leaves the default as the accidental path; and `-y` implying printing, which says nothing to whoever reads the script and doesn't cover a missing terminal.
- This replaces 0041's two sentences under Decision: without the menu (with `-y`, or without a terminal), the command prints a link on stdout only with `--print-links`, and refuses to run otherwise. With it, it prints its status on stderr and exits with code 20 after a decline and 21 after a checksum mismatch (0057), which ends the link, where the menu keeps it hosted.
- This replaces 0054's sentence: a piped secret opens no menu, so it gets one printed link only with `--print-links`, and is refused without it before it is read.
- This replaces 0057's words "and stdout still carries exactly one line without the menu: the link": without the menu, stdout carries exactly one line, the link, only with `--print-links`, and nothing without it.
- This replaces 0054's words "before the menu and with `-y` too": the secret prompt comes before the menu, and without it with `--print-links`, with or without `-y`.

### Not onto a terminal

- `--print-links` is refused, with exit 2 and before any request, when stdout is a terminal. Stdout into a pipe, a socket or a file is allowed.
- This guards against mistakes; it is not a boundary. `| cat`, `| tee`, `ssh host fidant …` without `-t` and `docker run` without `-t` still put the link on a screen, and the command can't tell.

### CI

- When the environment variable `CI` is set to anything but the empty string, `false` or `0`, `--print-links` is refused unless stdout is a regular file (`> links.tsv`), so the link stays out of the job's log. The job reads the file and passes the link on.
- This is partial: not every CI sets `CI`, and a job can still print the file into its log. FID-518 designs how the command runs in CI and may relax or replace this rule.

### Output format

- Stdout holds only link lines, each ending in `\n`, each written as soon as its link exists. Status and errors go to stderr, as now.
- Without `--to`: the bare link, as today.
- With `--to` (FID-612): `name<TAB>link`, one line per name, in the order of `--to`. `cut -f2` gives the links in both forms. A name with a tab, a line break or another control character is refused with exit 2, as are two equal names and a name over 40 characters, the menu's limit (`MAX_NAME` in `apps/cli/src/menu-state.ts`). When a run with several links ends, and its exit code, are FID-612's; the exit codes of a run with one recipient are 0057's.

### `+` to add a recipient

- In the menu, `+` is another key for `a`: it adds a recipient wherever `a` does, during setup and while sending.
- Outside the menu, with `--print-links` and a terminal on stdin, `+` opens a `Name:` line on stderr. Enter adds that recipient and prints its `name<TAB>link` on stdout, Esc cancels, and Ctrl-C ends the command with exit 130, as in the menu. FID-613 builds this after FID-612.

### Help text and messages

`fidant --help` reads:

```
  --print-links        Print each link on stdout, for a script to pass on.
                       Each link holds its key: whatever reads stdout can
                       open it. Only into a pipe or a file, never onto a
                       terminal; in CI (CI set), only into a file
  -y, --no-interactive Don't open the menu (needs --print-links)
```

Its introduction says: "With --print-links it opens no menu: it prints one link on stdout and sends to whoever opens it first." The `--secret` example gains `--print-links`.

The refusals, each with exit 2. This adds them to the list in 0057's row for code 2 (Usage): a run without the menu and without `--print-links`, `--print-links` with stdout a terminal, in CI with stdout not a regular file, or with `--browser`, and `--to` with `--print-links`:

- Without the flag and without the menu: "Without the menu, the link goes only to stdout: add --print-links. Whatever reads stdout gets the link and its key."
- Stdout a terminal: "--print-links won't print on a terminal, where the link would stay in the scrollback. Pipe it to a program or a file, or leave out --print-links and -y for the menu."
- In CI with stdout not a file: "In CI, --print-links prints only into a file (> links.tsv): the job log keeps what stdout prints."
- `--print-links` with `--browser` is refused, as `-y` is: the send page hands links over itself. `--to` with `--print-links` is refused until FID-612.

## Consequences

- A breaking change for every script that runs `fidant -y <file>`, or the command without a terminal, without `--print-links`: it now stops with exit 2 and says to add the flag. 0055 allows this while the command is 0.x. The change is to the command's own flags, not to a form that a released command shares with the pages or the server (the signaling messages, the link format, the frames, the handoff or `/signals.json`), so the feature-parity rule in `AGENTS.md` asks for no version bump and 0055's floor doesn't move for it.
- This replaces 0041's trace under Consequences: with `--print-links`, the printed link is wherever stdout goes, a pipe, a program that reads it or a file, and whatever that keeps. Not on a terminal's scrollback by the command's own choice, though a pipe that ends on a screen (`| cat`, `| tee`, `ssh` or `docker run` without `-t`) still puts it there.
- Terminal recordings (`script(1)`, asciinema, tmux's `pipe-pane`) keep every byte the terminal shows, so they hold a link the menu shows after `s`, and the menu's own alternate screen doesn't help. "Every path and its traces" in `docs/how-fidant-works.md` lists them with the menu's traces.
- What the server and the relay see doesn't change.
- The e2e harness and the networks suite read the command's stdout through a pipe, so they pass `--print-links` and clear `CI` for the command they start.
- This replaces 0054's runbook check: copy three lines of text, run `fidant --secret`, paste them at the prompt, press Enter, press `c` in the menu and open the copied link in a browser, press Show and compare. Or run `fidant --secret --print-links | cat`, with stdin a terminal and stdout a pipe, and open the printed link.
- This replaces the commands in 0041's and 0049's e2e specs: `fidant -y --print-links --origin <the stack's origin> <file>` and `fidant -y --print-links --origin <the proxy's origin> <file>`, each with `CI` cleared.
- FID-612's example (`--to Anna --to "Build box" --relay -y`) gains `--print-links`.
- Left for others: FID-518 the command in CI, which may relax the file-only rule; FID-612 several `--to` recipients without the menu, with the `name<TAB>link` lines; FID-613 `+` outside the menu.
