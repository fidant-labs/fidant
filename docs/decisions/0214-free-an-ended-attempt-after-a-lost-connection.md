# 0214: A sender frees its own link after a lost connection

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1022
- Features: signaling, recovery, cli

This record amends 0033 (`0033-signal-socket-takeover.md`) and 0063 (`0063-send-from-ci.md`), which stay Accepted. Read them with the rows under "Replacements".

## Context

- When a sender's signaling socket drops during a transfer, the server holds the armed attempt for the old socket: up to 30 s after a close with no close frame, or until the heartbeat ends a socket that went silent, within about a minute (0033). The sender's new socket takes the attempt back with its resume token.
- The sender did that only for a recipient "still in that attempt". When the recipient quit while the socket was down, the attempt had ended at the sender, so its new socket sent `host` alone and got `already-hosted` from its own old connection.
- Measured on 2026-12-26 on a local server, with a proxy that logs every frame, once per case, with an outage of 5 s and the recipient quitting 1 s into it. The only socket that had hosted the link was the CLI's own.

| How the connection went                       | Link held after the drop | A recipient who opened the link meanwhile |
| --------------------------------------------- | ------------------------ | ----------------------------------------- |
| Both sockets closed with no close frame       | 30 s                     | `busy`, and `fidant receive` exits 1      |
| Both sockets silent, still open at the server | 43 to 50 s               | `busy`, and `fidant receive` exits 1      |
| Silent, and nobody had opened the link yet    | up to a minute           | not tried                                 |
| The server restarted                          | not at all               | connects                                  |

- So a deploy doesn't cause it. A laptop that sleeps, a change of network or a proxy that drops its connections does.
- `fidant submit` said that another sender most likely held the request, and `fidant send` printed the code `already-hosted` every 5 s. The pages said nothing, and their link was just as busy.
- The send page, the submit page and the CLI share the controller, `packages/transfer/src/sender-controller.ts`.

## Options considered

| Option                                                         | For                                                                     | Against                                                                                                         |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **A. Use the token for an ended attempt too, then refuse it**  | No new message and no server change. The token already proves the side. | Covers only a link that a recipient has connected to: no token exists before that.                              |
| B. Only say it in plain words                                  | Smallest.                                                               | The link stays busy for up to a minute.                                                                         |
| C. A token for every hosted link, from its first `host`        | Covers an idle link as well.                                            | A new field or message, one more token per link on the server, and a new rule for who may host. Its own record. |
| D. Let a second `host` from the same address replace the first | No token.                                                               | People behind one address could push each other out with the link alone.                                        |

## Decision

A, with the words of B for what A doesn't cover.

1. On a new socket the sender sends `resume` for each link it still hosts that has an unsent token, whether or not the attempt has ended at the sender. `host` waits for the answers, as before.
2. If the attempt ended with a refusal, the sender sends that `refuse`, with its reason, right after the `host`. The dead or missing socket may never have carried it. The server then unbinds the recipient, held or not, as it does for any refusal.
3. The server doesn't change. Whoever has only the link still gets `already-hosted` on `host`, and `resume-refused` without the token.
4. For 65 s after losing a socket that hosted a link, the CLI puts an `already-hosted` down to its own old connection. It says so once and that it takes the link back by itself. After that, or without such a loss, `fidant submit` says as before that another sender most likely holds the request, and `fidant send` says to run it again for a new link. The raw code is no longer printed.
5. `fidant submit` ends as taken (exit 1) only on a refusal it puts down to another sender. One put down to its own old connection ends as any wait that runs out (exit 124).

### Replacements

| Record | It says                                                                                                                          | Now                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 0033   | The pages: "On its new socket it sends `resume` for each link whose recipient is still in that attempt"                          | Points 1 and 2            |
| 0063   | "The taken rule": one line that another connection, most likely another sender, holds the request, and exit 1 when the wait ends | The same, but points 4, 5 |

## Consequences

- A link is free again as soon as the sender is back, in the CLI and on both pages.
- A sender that reconnects after an attempt that ended in the ordinary way sends one `resume` that the server refuses, so the log gets one more `resume-refused` line and `host` waits one round trip. This was already so for a delivered link.
- A link nobody has connected to yet still waits up to a minute behind a silent socket. Option C would fix it, and is a change to who may host a link.
