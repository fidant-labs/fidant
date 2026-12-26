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

| How the connection went                                       | Link held after the drop | A recipient who opened the link meanwhile |
| ------------------------------------------------------------- | ------------------------ | ----------------------------------------- |
| Both sockets closed with no close frame                       | 30 s                     | `busy`, and `fidant receive` exits 1      |
| Both sockets silent, still open at the server                 | 43 to 50 s               | `busy`, and `fidant receive` exits 1      |
| Silent, and nobody had opened the link yet                    | up to a minute           | not tried                                 |
| Only the sender's silent: the server heard the recipient quit | 58 to 62 s               | paired with the old socket                |
| The server restarted                                          | not at all               | connects                                  |

- So a deploy doesn't cause it. A laptop that sleeps, a change of network or a proxy that drops its connections does.
- `fidant submit` said that another sender most likely held the request, and `fidant send` printed the code `already-hosted` every 5 s. The pages said nothing, and their link was just as busy.
- The send page, the submit page and the CLI share the controller, `packages/transfer/src/sender-controller.ts`.

## Options considered

| Option                                                         | For                                                                     | Against                                                                                                                            |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **A. Use the token for an ended attempt too, then refuse it**  | No new message and no server change. The token already proves the side. | Covers only an attempt the server still holds: no token exists before a recipient connects, and a quit the server heard spends it. |
| B. Only say it in plain words                                  | Smallest.                                                               | The link stays busy for up to a minute.                                                                                            |
| C. A token for every hosted link, from its first `host`        | Covers those links as well.                                             | A new field or message, one more token per link on the server, and a new rule for who may host. Its own record.                    |
| D. Let a second `host` from the same address replace the first | No token.                                                               | People behind one address could push each other out with the link alone.                                                           |

## Decision

A, with the words of B for what A doesn't cover.

1. On a new socket the sender sends `resume` for each link it still hosts that has an unsent token, whether or not the attempt has ended at the sender. `host` waits for the answers, as before.
2. If the server gives an ended attempt back, unless it was delivered, the sender sends `refuse` for it right after the `host`: with the reason it ended with, which a dead or missing socket may never have carried, or with `drop` if it ended with none, as after a decline. The server then unbinds the recipient, held or not, as it does for any refusal. When the `resume` is refused, no `refuse` goes out for that link. The new token is kept until the link connects again, so a second lost socket costs one more round. A link removed and added again meanwhile never starts its old attempt again.
3. The server doesn't change. Whoever has only the link still gets `already-hosted` on `host`, and `resume-refused` without the token.
4. The CLI no longer prints the raw code `already-hosted`. `fidant send` puts it down to its own lost connection, because its link IDs are random. `fidant submit` does so for 65 s after losing a socket that held the request, and otherwise says as before that another sender most likely holds it. A socket held it unless its last `host` was refused, and no answer within 5 s means it wasn't. The line comes once per lost connection and says that this should pass by itself within about a minute, and `fidant send` adds what to do if it doesn't.
5. `fidant submit` ends as taken (exit 1) only on a refusal it puts down to another sender. One put down to its own old connection ends as any wait that runs out (exit 124).

### Replacements

| Record | It says                                                                                                                          | Now                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 0033   | The pages: "On its new socket it sends `resume` for each link whose recipient is still in that attempt"                          | Points 1 and 2            |
| 0063   | "The taken rule": one line that another connection, most likely another sender, holds the request, and exit 1 when the wait ends | The same, but points 4, 5 |

## Consequences

- When the server hasn't heard the recipient quit, as when both were cut off, the link is free as soon as the sender is back, in the CLI and on both pages.
- When only the sender's network changed, which is likely the most common case, nothing gets faster. The server heard the quit, so it refuses the token, and the sender's old silent socket keeps the link for up to a minute. A recipient who opens it meanwhile is paired with that socket and doesn't connect. A link nobody has connected to yet waits as long. Option C would fix both, and is a change to who may host a link: FID-1023 decides it. A test in `apps/server/src/signaling.test.ts` pins today's behavior.
- A sender that reconnects after an attempt that ended in the ordinary way sends one `resume` that the server refuses, so the log gets one more `resume-refused` line and `host` waits one round trip. This was already so for a delivered link.
- `fidant submit` guesses from its clock. If another sender holds the request while the computer sleeps, or the socket is lost before its first `host` is answered, that socket counts as one that held it, so for 65 s the CLI blames its own connection, and a wait that runs out then ends with 124 instead of 1.
