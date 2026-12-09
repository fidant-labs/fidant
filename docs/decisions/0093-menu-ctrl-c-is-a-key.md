# 0093: Ctrl-C in the menu is a key, not exit 130

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-686
- Features: send, cli

This record amends two records where they say the menu exits 130 on Ctrl-C, which it never does: 0054 (`0054-send-a-secret-from-the-command.md`), whose secret prompt "ends the command with exit 130, as in the menu", and 0057 (`0057-command-exit-codes.md`), whose table's row for 128+N says 130 "after Ctrl-C, in the menu and at the secret prompt too". Read them with the replacements under "What it amends" below. It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`) or the invariants in `AGENTS.md`, and no code changes.

## Context

- The menu runs the terminal in raw mode, so Ctrl-C reaches it as a key, not as SIGINT (`apps/cli/src/menu.ts`).
- While a name is typed, Ctrl-C closes the line, as Esc does, and the menu goes on (`typing()` in `apps/cli/src/menu-state.ts`).
- Otherwise Ctrl-C does what `q` does: it quits. While a transfer is under way, it first asks "Still sending. Press q again to stop and quit." and quits on a second `q` or Ctrl-C (`sending()` in `menu-state.ts`). A quit exits 0 when every recipient's checksum matched and 1 otherwise, as 0057 says under Decision.
- Only a SIGINT sent another way, such as `kill -INT`, ends the menu with 130.
- The secret prompt also reads Ctrl-C as a key, and ends the command with 130, as SIGINT does (`apps/cli/src/main.ts`, 0054). Without the menu, Ctrl-C while `+` is read does the same (0080).

## Options considered

- **Make the menu's Ctrl-C exit 130.** It would match 0057's row, but a Ctrl-C while a name is typed would end every transfer, and the menu would lose the question it asks before it stops a transfer under way.
- **Correct the row to say what the menu does (chosen).** The menu keeps its behaviour, and the row stops promising a code the menu never gives.

## Decision

The menu keeps its Ctrl-C: it closes a line being typed, and otherwise quits as `q` does, with 0 or 1. Exit 130 follows Ctrl-C only at the secret prompt and without the menu, and SIGINT in every mode.

### What it amends

- 0054, under Decision, the bullet on a terminal on stdin, the sentence "Ctrl-C ends the command with exit 130, as in the menu, and Ctrl-D on an empty prompt ends it with exit 1.": "Ctrl-C ends the command with exit 130, as SIGINT does, and Ctrl-D on an empty prompt ends it with exit 1."
- 0057, under Decision, the table's row for 128+N: "Signal N ended the command, as a shell reports it: 130 after SIGINT, and after Ctrl-C at the secret prompt and without the menu. In the menu, Ctrl-C is a key: it closes a line being typed and otherwise quits as `q` does, with 0 or 1."

## Consequences

- `docs/how-fidant-works.md` no longer says the secret prompt's Ctrl-C exits 130 "as in the menu".
- `fidant --help` keeps "as 130 after Ctrl-C" for 128+N: it is a signal example, true outside the menu.
