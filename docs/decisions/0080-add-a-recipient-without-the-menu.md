# 0080: Adding a recipient without the menu

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-613
- Features: cli

This record builds `+` outside the menu, which 0061 (`0061-print-links-for-scripts.md`) made policy for FID-613, and decides what 0061 left open: when the command reads keys at all, what a typed name may be, what Ctrl-C does while a name is typed, and what happens when the run ends with a name half typed. It narrows these passages of 0061. Read them with the replacements under "What it narrows" below:

- In 0061, under Decision, "`+` to add a recipient", the bullet "Outside the menu, with `--print-links` and a terminal on stdin, `+` opens a `Name:` line on stderr. Enter adds that recipient and prints its `name<TAB>link` on stdout, Esc cancels, and Ctrl-C ends the command with exit 130, as in the menu. FID-613 builds this after FID-612."
- In 0061, under Options considered, "`+` to add a recipient while it runs", the option it chose: "Outside the menu, while printing, `+` on a terminal on stdin opens a name line on stderr, and Enter prints that recipient's `name<TAB>link`."
- In 0061, under Consequences, "FID-613 `+` outside the menu" in the list of what is left for others: this record decides it.

It adds to 0070 (`0070-several-recipients-without-the-menu.md`) without replacing any of its sentences: a recipient added with `+` is one more recipient under 0070's rules. It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`), 0041's class K or the invariants in `AGENTS.md`. Nothing here changes what counts as a leak (0001 and the records that amend it): an added recipient's link reaches only stdout, with `--print-links`, under 0061's rules, like every other, and a name never leaves the command.

## Context

- With `--print-links`, the command prints one link, or one `name<TAB>link` line per `--to` name, on stdout, which 0061 allows only into a pipe or a file, and writes its status on stderr (0061, 0070). The run ends when every recipient has ended, with one exit code for all (0070).
- Until now the command without the menu never touched stdin, except to read a piped secret to its end or to ask for a typed one at a hidden prompt before the run starts (0054, 0062).
- A sender can add links while it hosts: the menu's `a` does, and each added link sends `host` again with the new list, as removing one does (`apps/cli/src/sender.ts`). A sender holds at most 256 links (`MAX_LINKS` in `packages/protocol/src/signaling.ts`); `sender.add` returns nothing beyond that.
- Reading single keys needs raw mode on the terminal. In raw mode the terminal sends Ctrl-C, Ctrl-Z and `Ctrl-\` to the program as bytes instead of turning them into SIGINT, SIGTSTP and SIGQUIT for the foreground process group.
- A background job (`fidant … > links.tsv &`) that switches its terminal to raw mode gets SIGTTOU, and one that reads it gets SIGTTIN, and the shell then stops it. Node has no `tcgetpgrp`; `ps -o pgid= -o tpgid= -p <pid>` prints the process's group and its terminal's foreground group on macOS and Linux.
- Raw mode keeps output processing: on a pseudo-terminal with Node's `setRawMode(true)`, `stty -a` still shows `onlcr`, and `"a\nb\n"` written to it arrives as `"a\r\nb\r\n"` (Node 26.10, macOS, 2026-12-04). So status lines that end in `\n` still start at the left margin while keys are read, and the command needs no `\r\n` of its own.
- stdout carries only link lines (0061), so a line the person types on can only be on stderr. When stderr is a file or a pipe, the person can't see what they type.

## Options considered

### Which runs read `+`

- **With or without `--to`.** A bare run prints one bare link. An added recipient would print a `name<TAB>link` line after it, so stdout would mix the two forms, and a script that reads one bare line gets a second line it doesn't expect. The unnamed recipient's status lines carry no name to tell them from the added one's.
- **Only with `--to` (chosen).** Every line on stdout is `name<TAB>link` and every status line starts with a name. A bare run stays exactly as 0061 built it.

### When the last recipient ends while a name is typed

- **Wait for the line: the run ends after Enter or Esc.** The person doesn't lose what they typed. A script such as `… --print-links && rm dump.sql` then waits on a line nobody may ever finish, and 0070's rule that the run ends when every recipient has ended no longer holds.
- **End the run (chosen).** 0070's rule holds as it reads. The line is erased and stderr says that nobody was added.

### Ctrl-C while a name is typed

- **Ctrl-C cancels the line first, and a second Ctrl-C ends the run.** Like some shells. Ctrl-C then means two things, and someone who presses it once to stop the send finds the send still going.
- **Ctrl-C always ends the run with 130 (chosen).** As 0061 says, and as SIGINT does without keys. Esc cancels the line. The menu differs: there Ctrl-C while a name is typed only closes the line, and Ctrl-C as a key quits with 0 or 1.

### Which terminals

- **A terminal on stdin, as 0061 says.** Then `2> log` writes the `Name:` line and every echoed key into the log, and the person sees nothing of what they type. A background job stops on SIGTTOU when it switches the terminal to raw mode.
- **A terminal on stdin and on stderr, and the command in the terminal's foreground (chosen).** The person sees the line, and a background job never touches the terminal. Any doubt, such as `ps` missing or failing, counts as not in the foreground.

## Decision

Without the menu, with `--print-links` and at least one `--to` name, when stdin and stderr are both terminals and the command runs in its terminal's foreground process group, the command reads keys once every `--to` link is out, and `+` adds a recipient while the run goes on. In every other run it never touches stdin beyond reading a secret, as before.

### When keys are read

- All of these hold: `--print-links`; `--to` named at least one recipient; stdin is a terminal; stderr is a terminal; `ps -o pgid= -o tpgid= -p <pid>` prints two equal numbers greater than 0 (`apps/cli/src/foreground.ts`). Any error counts as not in the foreground.
- Keys are read from when the `--to` links are out until the run ends, with a typed secret only after its prompt has ended (0054).
- While keys are read the hint after the links reads "Send each link to its recipient, or press + to add one. Waiting for them to open it…", or with one name "Send this link to the recipient, or press + to add another. Waiting for them to open it…". Without keys it reads as before.

### The `Name:` line

- `+` opens `Name: ` on stderr. Typed characters are echoed after it. Characters of Unicode category `Cc` or `Cf`, Tab and escape sequences such as arrow keys included, are dropped as typed, and the line takes at most 40 code points (`MAX_NAME`), so a name breaks none of 0070's rules. Space is allowed, and `+` while the line is open is part of the name. Backspace removes one code point. Esc cancels and erases the line. A pasted `Bo` and a line break adds Bo.
- Enter trims the name. A blank name closes the line without adding anyone.
- A name equal, after trimming, to any name the run has had, `--to` names and added ones, ended recipients' included, is refused with "That name already has a link: give each recipient its own name." on stderr, and the line stays open with the text.
- When the sender can add no more links, stderr says "No more links can be added." and the line closes. Nothing reaches stdout and the exit code doesn't change.
- Otherwise the command adds the recipient, prints `name<TAB>link` on stdout, and writes "`name`: link printed. Waiting for them to open it…" on stderr.
- A status line written while the line is open erases it, is written on its own line, and draws `Name: ` and the typed text again below it.

### An added recipient

- It is one more recipient under 0070: it ends on its own with one of 0057's outcomes and its own end line, `--wait` counts for it from when it was added, the run waits for it, and its end counts in the run's exit code by 0070's order.
- When every recipient has ended, the run ends, even with the line open: the line is erased, stderr says "Every recipient has ended; nobody was added.", and keys stop. A `+` and a name that arrive just then get the same line.

### Ending, signals and crashes

- Ctrl-C ends the run with exit 130, line open or not, by the same path as SIGINT: every recipient ends at once, the signaling socket closes with 1000, and no end line is printed (0057, 0070).
- In raw mode Ctrl-Z and `Ctrl-\` reach the command as keys and do nothing.
- When the terminal won't switch to raw mode, the command gives it back as it was, writes "+ is off: the terminal can't be read." on stderr after the hint, and the run goes on without `+`.
- However the run ends, the command gives the terminal back before it returns: it erases the line if open, leaves raw mode and stops reading stdin.
- A crash while keys are read gives the terminal back, writes the error on stderr and exits 1 at once, without waiting for the socket close, so the server sees a 1006, as for a crash without keys.

### What it narrows

- 0061's bullet under "`+` to add a recipient": outside the menu, with `--print-links`, `--to` and a terminal on stdin and on stderr, in the terminal's foreground, `+` opens a `Name:` line on stderr once the `--to` links are out. Enter adds that recipient and prints its `name<TAB>link` on stdout, Esc cancels, and Ctrl-C ends the command with exit 130, line open or not, as SIGINT does.
- 0061's chosen option, likewise: only with `--to`, a terminal on stdin and on stderr, and in the foreground.
- 0061's Consequences bullet on what is left for FID-613: this record decides it.

## Consequences

- `fidant dump.sql --to Anna --print-links -y | ./mail-links`, run in a terminal, lets the sender press `+`, type `Bo` and Enter, and `./mail-links` reads `Bo<TAB><link>` as one more line.
- While keys are read, Ctrl-C reaches only the command, not the rest of a pipeline, which ends when the command's stdout closes. `kill -INT` still works as before.
- A later program in the pipeline that reads the terminal itself, such as `| less`, competes with the command for keys.
- Ctrl-Z doesn't suspend the command while keys are read, and `Ctrl-\` doesn't quit it.
- Names typed after `+` are echoed on stderr, so the terminal's scrollback and any recording of it keep them, with the lines that start with them. They are names only, never a link. They are not in the shell's history or the process list, as `--to` names are. They reach stdout in the `name<TAB>link` line, like `--to` names.
- A retry after 124 that runs the same command line sends again only to the `--to` names, not to those added with `+`.
- What the server and the relay see doesn't change: an added link sends `host` again with the new list, as the menu's `a` already does, and no name leaves the command. Nothing here changes what counts as a leak.
- No form that a released command shares with the pages or the server changes (signaling messages, the link format, frames, the handoff or `/signals.json`), and no sender action is new, since the menu already adds links, so neither the parity list in `apps/cli/src/parity.ts` nor 0055's floor moves, and the version in `apps/cli/package.json` stays.
- Unit tests drive the line, the key reader and the run with fake streams, as for the menu and the secret prompt. No end-to-end test presses `+` yet: FID-641's terminal harness sends the command's stderr to a file, which turns key reading off, so FID-680 adds a variant with stderr on the terminal and stdout in a file.
- `fidant --help` says, under `--to`, that with `--print-links` and a terminal, `+` adds one while it runs. `docs/how-fidant-works.md` and the `/apps/cli` page's text change in the same pull request.
