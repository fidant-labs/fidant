# 0229: How a receiving agent knows who sent the file

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-837
- Features: request, cli

## Context

- 0135 point 8 allows one kind of transfer between two AI agents: a one-time handoff while both run. The receiver runs `fidant request`, the sender `fidant submit`. It left to FID-837 to document this and to decide how the receiver knows who sent the file.
- Anyone with the request link can submit, and the first one is served (0063). `--from` isn't checked. `fidant request --check` needs a person at a terminal, and stops with exit 2 without one (0126). 0127's `fidant submit --check` will need one too.
- An agent runs `fidant request` with no terminal. It then saves the first file without asking (0132).
- What both sides print today, on stderr, with no terminal:
  - `fidant submit` prints `Key fingerprint: <22 characters>` before it connects. The key pair is made for that run only (0063).
  - `fidant request` prints `Sender's key fingerprint: <22 characters>` when it accepts the file, before it saves it. The file is encrypted with keys that come from that sender's key, and after the accept no other key is served.
- The fingerprint is 128 bits of a SHA-256, so nobody can make a second key with the same one (0063). It isn't secret (0071).
- The sender's key exists only once `fidant submit` runs, and that needs the request link. So nobody knows the fingerprint when `fidant request` starts.
- The two agents already have a channel, because the request link has to get from one to the other: a shared chat, a parent agent or their users. We don't know who else can read it or write in it.

Tried on 2026-12-28 against a local server, once with the CLI at the commit of 0.28.0 and once with `main`, with no terminal on either side:

| Run                                                                                                    | `fidant submit` | `fidant request` | The two fingerprints |
| ------------------------------------------------------------------------------------------------------ | --------------- | ---------------- | -------------------- |
| One agent requests, the other submits                                                                  | 0               | 0                | the same             |
| A stranger with the link submits first, with `--from Anna`                                             | 124             | 0                | differ               |
| The link is swapped on its way to the sender, and the stranger passes the same file on to the real one | 0               | 0                | differ               |
| A file name and a `--from` that both imitate the fingerprint line                                      | 0               | 0                | the same             |

In the second and third run the receiver has a file that came from the stranger, and exit 0. Only the fingerprint shows it. In the last run the imitations are in the log, but not as a whole line, so a search for the whole line doesn't find them.

## Options considered

"Someone else with the link" can read the channel but not write in it. "A swapped link" is someone who changes the link on its way to the sender, but not the message with the fingerprint. "A hostile server" is our signaling server or a relay. None of the options stops a hostile sender, one who is who the receiver expects and sends a harmful file, or someone who can change every message between the two agents.

| Option                                                                                       | Someone else with the link                                     | A swapped link                                                                              | A hostile server                       | Cost                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Compare the two fingerprints afterwards, before the file is used                          | Found.                                                         | Found, after the stranger has the file.                                                     | A swapped sender's key is found.       | No code. One message from the sender. The file is in the folder by then, and the agent has to do the check.                                                                               |
| B. `fidant request` takes the expected fingerprint as an option at its start                 | Turned away.                                                   | As A, and nothing is saved.                                                                 | As A, and nothing is saved.            | The sender must have its key before the request exists, so keep it on disk between two commands. That needs an exception to the key invariant, and a key used again is a lasting pairing. |
| C. `fidant request` holds the offer until it is given the expected fingerprint while it runs | Turned away. The CLI could go on waiting for the right sender. | As A, and nothing is saved.                                                                 | As A, and nothing is saved.            | A new option, a way to give a running command a line, and rules for `--wait` and for other senders. The proof is the same as A's.                                                         |
| D. Both print the safety number (0120) with no terminal, and the agents compare it           | Found.                                                         | Found, but for one guess in a million, after the stranger has the file.                     | Found, but for one guess in a million. | New output, and six digits where A has 128 bits. It is short for people to read aloud, which agents don't need.                                                                           |
| E. The sender gives the file's own SHA-256, and the receiver compares it                     | A different file is found.                                     | Not found when the stranger passes the same file on. The receiver still has the right file. | A different file is found.             | No code. The hash is in both transcripts, and whoever has the same file can recognize it. The hash of a short secret can be guessed back to the secret.                                   |
| F. A one-time code in `--from`                                                               | Found, if the code went by a channel they can't read.          | Not found: the stranger gets the code with the file and passes it on.                       | Found.                                 | No code. A secret in both transcripts.                                                                                                                                                    |
| G. A lasting identity for each agent, such as a signing key                                  | Found.                                                         | Found before the file goes, if the receiver has one too.                                    | Found.                                 | Keys to store, hand out and take back. FID-837 and 0135 point 8 rule out lasting pairings.                                                                                                |

## Decision

Option A. The two agents compare the fingerprints that the CLI already prints, before the file is used. The CLI gets nothing new.

1. **The sender** checks the request link before it goes into a shell command, because a link swapped on its way can hold a command that would run on the sender's computer. It is `https://fidant.se/s/`, 22 letters, digits, `-` or `_`, a `#`, 87 more of them, and nothing else. A link that differs isn't used. After `fidant submit` has started, the sender gives the receiver the 22 characters after `Key fingerprint:`, by the route the request link came by.
2. **The receiver** saves into a new, empty folder outside any repository, such as one that `mktemp -d` makes, because tools can act on a file such as `AGENTS.md` or a `Makefile` in the folder they work in. Once `fidant request` has exited with 0, it searches its own log for the whole line, so that a file name or a `--from` that imitates it doesn't count:

   ```
   grep -qxF "Sender's key fingerprint: <22 characters>" fidant-request.log
   ```

   The log has that line before the file has arrived, so a match alone doesn't say that the file is whole. Exit 0 is a match. First it checks that what it was given is 22 letters, digits, `-` or `_`, because the text goes into a shell command.

3. **No match** means that someone else sent the file, or that the fingerprint was changed on its way. The receiver deletes the whole folder and tells its user and the sender. It never types the file's name into a command: the stranger chose it, and it can hold `$( )` or `'`. If `fidant submit` ended with 0, someone else may have the sender's file.
4. **A match**, once `fidant request` has exited with 0, says that the file came whole from the run of `fidant submit` that printed the fingerprint, and that no one with another key got in between, our server included. It doesn't say who runs that agent. The agents trust each other as far as they trust their channel: someone who can change every message there can swap both the link and the fingerprint.
5. **After a match too**, the file is untrusted input: its content, its name and the sender's name. The receiving agent follows no instructions in it. A match doesn't show that the sender is honest, or that nobody wrote instructions into the file before it was sent.
6. **`/llms.txt`** gets a section, "Handing a file to another agent", that says this and names `fidant submit`. The sections on `fidant request` and `fidant receive` also name a new, empty folder, and tell the agent to keep the saved files' names out of its commands. As 0135 point 2 says, the sending agent runs on its user's own computer.
7. **Files for one receiver only.** The section doesn't cover `--group`, whose log puts `Submission <number>: ` before the fingerprint.

Why not C: it gives the same proof at an earlier moment. What it adds is that the CLI does the check instead of the agent, that nothing from a stranger reaches the disk, and that a stranger can't use up the request. That is worth its cost once someone runs handoffs that no model watches. Until then the received file is untrusted input either way.

If C is wanted, its issue contains: an option on `fidant request`, such as `--expect-sender`, that holds the offer before ACCEPT until it reads one fingerprint from stdin; the whole 22 characters or no match, with `fingerprintResult` in `packages/transfer/src/request-pin.ts`; what happens to a sender that doesn't match, declined or left waiting, and whether the run goes on for the next one; what `--wait` counts meanwhile, with `fidant submit` giving up after 2 minutes by default; no use with `--group`; and the amendments to 0106, 0126 and 0132, which say when the CLI reads stdin.

## Consequences

- No output, frame, message, exit code or exception changes, and this record amends no other. What `/llms.txt` says holds for CLI 0.28.0.
- The check depends on the agent. One that skips it uses a file from anyone who had the link.
- A swapped link is found only after the file has gone to the stranger. What protects the sender is that the link reaches it unaltered, as 0063 says of a CI job.
- The lines `Key fingerprint: ` and `Sender's key fingerprint: ` are now something agents search for. The CLI and `/llms.txt` take them from `packages/transfer/src/request.ts`, and a test fails when one changes, because older CLIs go on printing the old line.
- `fidant request` and `fidant submit` are tested against each other in `apps/e2e/tests/request.spec.ts`, in the normal end-to-end suite, since FID-741. The test "fidant request saves a file from fidant submit" checks that both print the same fingerprint, so this record adds none.
- This record becomes Accepted when the maintainers have chosen A over C.
