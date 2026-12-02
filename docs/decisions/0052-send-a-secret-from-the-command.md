# 0052: Sending a secret text from the command

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-536

This record amends 0041 (`0041-send-from-the-command-line.md`) in one place: in its Consequences, the list of gaps the command has no longer holds "no secret text (FID-536)". It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`); see "The leak model" under Decision.

## Context

- The send page sends a file or a shared secret (`/send/secret`, "Sharing a secret" in `docs/how-fidant-works.md`). The secret becomes an in-memory `secret.txt` of type `application/x-fidant-text` (`textFile` in `packages/transfer/src/text-secret.ts`), at most 10,000 UTF-16 code units, padded to one chunk so that its length doesn't show on the network.
- The `fidant` command (0041) sent only files. `apps/cli/src/parity.ts` listed the page's `unsendable` action as its gap (FID-536).
- On a connection whose largest message can't carry the longest secret in one chunk, the page with the safety number off sends nothing, not even INIT, and refuses the recipient with `drop`; its card says the secret wasn't sent. The command has no safety number yet (FID-517), so it is always in that case's "check off" branch.
- What the sender types on a command line stays in the shell's history and, while the command runs, in the process list, where other users of the computer can read it (0041, Consequences).
- The command opens its menu only when both stdin and stdout are terminals (`apps/cli/src/main.ts`). Without it, it prints one link on stdout and sends to whoever opens it first.

## Options considered

### Where the secret comes from

| Option                                   | For                                                                                                  | Against                                                                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An argument (`fidant --secret <text>`)   | Simplest to type and to script.                                                                      | The secret lands in the shell's history and in the process list. Refused.                                                                                                                             |
| An environment variable                  | Kept out of the process list on most systems.                                                        | `FIDANT_SECRET=… fidant` lands in the shell's history as well, every child process inherits it, and the process's environment can be read by the same user (`/proc/<pid>/environ` on Linux). Refused. |
| stdin, when it isn't a terminal (chosen) | `pass show db \| fidant --secret` keeps the secret out of the command line. Works in scripts and CI. | The program that writes the pipe, or a file given with `<`, keeps its own traces. A pipe holds stdin, so there is no menu.                                                                            |
| A hidden prompt on the terminal (chosen) | Nothing on the command line or the screen. The sender types or pastes the secret, as on the page.    | Raw-mode terminal handling: echo off, restore on every way out. Enter ends the input, so a secret of several lines needs bracketed paste or a pipe.                                                   |

### Choices inside that approach

| Option                                                                        | For                                                                                                                | Against                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The prompt as a row in the menu                                               | One screen.                                                                                                        | A hidden field to edit inside the alternate screen, and nothing for `-y`, which has no menu.                                                                |
| The prompt before the menu, on stderr, with `-y` too (chosen)                 | One prompt for both views. The secret is checked before the menu or any network request.                           | Two steps on screen.                                                                                                                                        |
| After a pipe, open the menu on `/dev/tty`                                     | The menu for a piped secret.                                                                                       | A second terminal handle, which some platforms don't have and a script has none of. One printed link already serves a pipe. Not done.                       |
| Piped input: strip every trailing space and line break                        | Forgives a stray line break.                                                                                       | Changes a secret whose last character is a space or a line break, and the recipient can't tell.                                                             |
| Piped input: strip nothing                                                    | Exactly as sent.                                                                                                   | `echo`, `pass show` and a file's last line add a line break the sender didn't mean, and the recipient gets it.                                              |
| Piped input: strip exactly one trailing `\n` or `\r\n` (chosen)               | Removes the line break those add, and keeps every other byte, a leading byte order mark and inner `\r\n` included. | A secret that should end with a line break needs two.                                                                                                       |
| Without the menu, an `unsendable` recipient ends the run with exit 1 (chosen) | As a decline or a checksum mismatch already end it. A script learns at once that nothing was sent.                 | The link stops working. The recipient's page ends with a failure and doesn't rejoin anyway, so the link would only help someone else on another connection. |
| Without the menu, keep hosting after `unsendable`                             | Another recipient could try.                                                                                       | The script waits for up to `--wait` for nothing, and the run's one link has already been opened.                                                            |

## Decision

- `fidant --secret` sends a shared secret instead of a file (`apps/cli/src/secret-input.ts`, `apps/cli/src/main.ts`). No argument and no environment variable takes the secret. `--secret` with a value (`--secret=…`) or with any argument that isn't an option stops with exit 1 and a message that repeats none of it. `--secret` with `--browser` is refused: the sender types the secret on the send page instead.
- When stdin isn't a terminal, the command reads it to its end, as bytes. It stops reading after 40,000 bytes and refuses the secret as "More than 10,000 characters", so a long stream is never held whole. It decodes the bytes as strict UTF-8 and refuses them if they aren't, removes exactly one trailing `\n` or `\r\n`, and keeps everything else. It zeroes the bytes once decoded. A piped secret always gets one printed link, as with `-y`.
- When stdin is a terminal, the command asks on stderr, before the menu and with `-y` too: "Secret (not shown; Enter sends it, paste keeps line breaks):". The terminal is in raw mode with echo off, and the prompt draws nothing while the sender types: no characters, no stars, no count. Enter sends. Backspace removes the last character. Ctrl-C ends the command with exit 130, as in the menu, and Ctrl-D on an empty prompt ends it with exit 1. Escape sequences and control characters other than tab are dropped. After Enter or a cancel, the prompt stays in raw mode and discards any input until none has come for 100 ms, so the later reads of a paste without bracketed paste don't reach the menu or the shell while they come within 100 ms of each other. A read after a longer gap, or one after a signal ends the command during that wait, still reaches the next reader of the terminal: the menu, or the shell after the command exits. The prompt turns bracketed paste on (`ESC[?2004h`): text between `ESC[200~` and `ESC[201~` is kept whole, its `\r\n` and `\r` read as `\n`. A signal, a crash or the end of the prompt gives the terminal back as it was, with bracketed paste off, and the prompt stops listening before the menu takes stdin.
- Either way the secret is checked as the page checks a typed one, before any network request: an empty secret is refused, and so is one over 10,000 UTF-16 code units, with the page's words ("12,000 of 10,000 characters. Shorten the secret to share it."). The prompt asks again after a refusal; a piped secret ends with exit 1. `--from` is checked before the secret is read, beside the largest META a secret can have (three UTF-8 bytes per code unit), so a name that fits that fits every secret.
- The sender (`apps/cli/src/sender.ts`) sends the secret as the page does with the safety number off: the in-memory file from `textFile`, `minChunkBytes` set to `MAX_TEXT_BYTES` for `sendFile`, and, on a connection that can't carry the longest secret in one chunk, nothing at all, then `unsendable`, which refuses the recipient with `drop`. The check is made against the longest secret, so a refusal says nothing about this secret's length.
- In the menu, the recipient's row then reads "the secret wasn't sent: its length would have shown on this connection" and the link stays hosted, as on the page. Without the menu, the command prints "The secret wasn't sent, because its length would have shown on this connection." and exits with code 1.
- Nothing the command prints shows the secret or its length: the menu's header reads "Secret" with no size, and neither view shows a secret's progress or speed. The messages say "the secret" where they say "the file" for a file.
- `action:unsendable` leaves `GAPS` in `apps/cli/src/parity.ts`, and `fidant --help` no longer lists the gap.

### The leak model

0041's class C allows content in the memory of the `fidant` process on the sender's own machine. A secret read from a pipe or typed at the prompt is content in that same memory, so this record doesn't amend 0001 or 0041's "Where content and keys may appear". The rule that content appears nowhere else, the command's status lines and the menu's scrollback included, holds for a secret as for a file. `apps/e2e/tests/cli-send.spec.ts` ("the fidant command sends a secret text from stdin to the receive page") pipes a watched, multi-line, non-ASCII secret into the command, checks what the receive page shows, that stdout holds only the link and that neither stdout nor stderr holds the secret, and runs the leak checks over the command's output and its recorded signaling.

## Consequences

- New traces, all on the sender's computer:
  - The secret in the command's memory until it exits. A JavaScript string can't be wiped; only the bytes read from a pipe are zeroed.
  - With a pipe, the shell's history keeps the pipeline (`pass show db | fidant --secret`), not the secret. The program that writes the pipe, or the file given with `<`, keeps whatever traces of its own it keeps.
  - The prompt echoes nothing, so the terminal's scrollback doesn't keep the secret.
- What the server and the relay see doesn't change: the command sends the messages it sends for a file, and the secret travels padded to one chunk, as from the page.
- A secret of several lines needs a pipe, or a terminal that supports bracketed paste. In any other terminal the first pasted line break sends what came before it; `fidant --help` says to pipe such a secret.
- The `/how/traces` explorer and the web text don't show the command on the shared-secret paths yet (FID-583). `docs/how-fidant-works.md` says so.

### Open questions

- Bracketed paste is tested only with fakes. The prompt assumes that real terminals deliver a paste as `ESC[200~`, the text with CR line breaks, and `ESC[201~`, as xterm documents (https://invisible-island.net/xterm/ctlseqs/ctlseqs.html, "Bracketed Paste Mode"). To check it in a terminal: copy three lines of text, run `fidant -y --secret`, paste them at the prompt, press Enter, open the printed link in a browser, press Show and compare. Three lines mean the terminal marks pastes; only the first line means it doesn't, and the sender has to pipe the secret there. Run it in at least macOS Terminal, iTerm2 and a GNOME terminal.
