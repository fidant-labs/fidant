# 0062: A typed secret is checked after the version floor request

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-627
- Features: send

This record amends 0054 (`0054-send-a-secret-from-the-command.md`) in two places, which no longer hold for a secret typed at the prompt. Read them with the Decision below:

- In its Options considered, the chosen row of "Choices inside that approach": "The secret is checked before the menu or any network request."
- In its Decision: "Either way the secret is checked as the page checks a typed one, before any network request".

It changes nothing in what counts as a leak (0001): the floor request carries nothing of the secret, the file, its name or a key.

## Context

- 0055 (`0055-installed-command-version-skew.md`) has the command read the version floor with one `GET /command.json` at start, and stop with exit 1 when it is older than the floor, before any socket or handoff. It says nothing about the secret prompt.
- With `--secret`, 0054 reads and checks the secret before any network request: to its end when stdin is a pipe or a file, or at a hidden prompt when stdin is a terminal.
- A sender who types or pastes a secret at the prompt, only to be told that the command is too old, has to do it again after the upgrade.

## Options considered

| Option                                                                                   | For                                                          | Against                                                                                               |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| A. Read and check every secret before the floor request (0054 as written)                | One order for both kinds of input                            | A sender can type a secret only to be told to upgrade                                                 |
| B. Read and check a piped secret first, then the floor request, then the prompt (chosen) | Nobody types a secret for a command that will refuse to send | A typed secret is checked after one request, which carries nothing of it                              |
| C. Make the floor request before reading any secret                                      | One order for both kinds of input                            | A piped secret that would be refused, such as an empty one, waits on the network before it is refused |

## Decision

Option B. In `apps/cli/src/main.ts`, the command:

1. checks the file or `--from`, as before;
2. reads and checks a piped secret;
3. makes the floor request, and stops when the command is below the floor or the origin gives no answer;
4. opens the prompt and checks a typed secret there, asking again after a refusal;
5. then looks up `/signals.json`, unless `--signaling` names a server, and connects to signaling.

## Consequences

- A typed secret is still checked before the command fetches `/signals.json` or connects to signaling, and the floor request carries nothing of it.
- `docs/how-fidant-works.md`, "Sending from the command", describes this order.
