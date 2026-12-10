# 0146: Receiving from a send link with the CLI

- Status: Proposed
- Date: 2026-12-10
- Linear: FID-884
- Features: send, recovery, relay, cli

## Context

- A send link, `https://fidant.se/r/<link ID>#<secret>`, opens only in a browser. The CLI can receive, but only on a request link that it made itself (`fidant request`, 0106). On a server reached over SSH, in a CI job or in an AI agent's sandbox there is no browser, so nobody there can take what a send link offers.
- The part after `#` is the link's key. Whoever has it can take the file, or connect first. A request link holds no secret (0071), so `fidant submit <request link>` may take one as an argument. A send link in an argument stays in the shell's history and, while the CLI runs, in the process list, where other users of the machine can read it. `fidant send --secret` takes its secret from a hidden prompt or a pipe for the same reason.
- A pipe doesn't by itself keep the key out of the history. What matters is whether the link is written in the command:

  | Command                           | Shell history | Process list |
  | --------------------------------- | ------------- | ------------ |
  | `fidant receive '<link>'`         | yes           | yes          |
  | `fidant receive "$(pbpaste)"`     | no            | yes          |
  | `echo '<link>' \| fidant receive` | yes           | no           |
  | `pbpaste \| fidant receive`       | no            | no           |
  | `fidant receive < link.txt`       | no            | no           |

  A log that keeps each command, as an AI agent's transcript or a CI job's log can, keeps the link wherever the history does.

- `receiveRequest` (`apps/cli/src/receiver.ts`) already connects, continues after a drop (0133), asks (0132), saves files and shows or saves a secret (0143). A send link differs in four ways:
  - The key is in the link. So no sender's key arrives first, and there is no form, key fingerprint or pin.
  - The bundle may hold 1 to 10 items, at most one of them a secret. The manifest, which says what they are, comes only after the accept (0114).
  - The sender may have turned on the safety number (0017). Both sides then send CHECK frames, and the sender offers nothing before both have confirmed. `fidant request` ends with exit 1 on such a sender.
  - The sender hosts the link before the recipient comes. A `join` without `wait` for a link nobody hosts is answered at once, with `unknown`, or with `starting` just after the server started (0018). A `join` with `wait` for it is parked and answered with nothing (0074).
- With the safety number on, every connection that the recipient has answered gives someone in the middle a guess. So after the first one the receive page makes another only on the recipient's click, apart from up to 4 that follow the sender's grant of the relay (0017, 0036, 0050). The sender locks the link after 5 connections that ended before both confirmed. It refuses such a recipient with `drop` on any lost connection, never with the `turn` that asks it to come back.

## Options considered

### How the link is passed

| Option                                                     | For                                                                                              | Against                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| A. Only a hidden prompt, or stdin when it isn't a terminal | The key stays out of the process list, and out of the history unless the person writes it there. | It isn't the `fidant receive <link>` that people try first, and `echo '<link>' \|` still puts it in the history. |
| B. An argument too                                         | The shortest command, and the same shape as `fidant submit`.                                     | The key is in the history and the process list each time.                                                        |

### Asking before saving

| Option                                           | For                                                                                  | Against                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| C. Ask in a terminal, `-y` to skip, as 0132 does | One rule for both commands. The recipient sees the size and the sender's name first. | One more key. The question can't name the files or tell a file from a secret. |
| D. Never ask                                     | The recipient chose to open this link.                                               | The link says nothing about what it holds, or how big it is.                  |

### Where a secret goes

| Option                                                                               | For                                                                | Against                                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| E. As 0143: shown when stdout is a terminal and no folder is named, otherwise a file | One rule for both commands. A log or a pipe never gets the secret. | It stays in the scrollback. Files that come with it are saved, so one run can do both. |
| F. Always a file                                                                     | One rule for every item.                                           | `fidant request --secret` shows one, and a person must open and delete a file.         |

### A lost connection with the safety number on

| Option                                                  | For                                                        | Against                                                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| G. The run ends                                         | Keeps 0017's rule. A new run takes the place of the click. | A large file starts over.                                                                                            |
| H. Connect again by itself and ask about the new number | The file could continue.                                   | Breaks 0017's rule: whoever can cut the connection gets one more guess each time. The two people must compare again. |

### The `join`

| Option                                     | For                                                                                                         | Against                                                                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| I. Plain, and with `wait` after the accept | A dead link is answered at once. After a drop, a sender whose own socket dropped too can come back in time. | Two kinds of `join` in one run.                                                         |
| J. Always with `wait`                      | What the receiver does today.                                                                               | A mistyped or finished link looks like a sender who is late, until `--wait` runs out.   |
| K. Never with `wait`                       | What the receive page does.                                                                                 | After a drop, `unknown` ends the run while the sender is still getting its socket back. |

### The code

| Option                                          | For                                                                        | Against                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------- |
| L. The same receiver, given a link or a request | One loop for the relay, drops, questions and sinks, with tests that exist. | One more kind of run in a file that already has two.    |
| M. A receiver of its own                        | Each stays simpler.                                                        | Two loops in the CLI that can drift, beside the page's. |
