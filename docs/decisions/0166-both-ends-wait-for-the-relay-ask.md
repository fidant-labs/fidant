# 0166: Both ends wait for the relay question

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-451
- Features: recovery, relay

This record amends 0036 (`0036-relay-off-by-default.md`) and 0144 (`0144-failed-ice-waits-for-the-relay.md`).

## Context

- When the sender hasn't allowed our relay, each end decides on its own, 3 s after the answer, whether the attempt stalled (0036). The test is whether ICE connected, and the two ends can answer it differently.
- If the recipient's ICE connected and the sender's didn't, the sender is asked to allow the relay and closes its connection. The recipient saw no stall, so it ends with "Couldn't connect to the sender's computer" while the sender's card still asks.
- A browser can also report ICE `failed` within those 3 s. A peer without TURN servers closed at once then (0144), before its stall. The recipient's page showed a failure and left, or the sender's refused the attempt, and the sender was never asked.
- Both rules are in `packages/transfer`, so pages and the CLI have the same fault. The CLI's library, node-datachannel, usually reports a lost connection as `closed`, sometimes after a brief `failed`, and a peer closed at once on either.
- The recipient's end isn't told that the sender is asked. It knows only that a relay is up (`turn-up`), and that the sender's end hasn't refused the attempt.

## Options considered

| Option                                                                              | For                                                        | Against                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. The sender tells the recipient that it is asked                                  | Exact.                                                     | A new message, which released CLIs and open pages don't send, so the recipient still needs a rule without it.                                                                                                                              |
| B. After `turn-up`, the recipient waits on any loss before its channel opens        | One line in the recipient.                                 | It also waits on a bad signal or a failed setup, where the relay doesn't help. A sender whose own ICE failed early still refuses the attempt and is never asked. A CLI may not see a loss before its 30 s timeout, which ends the attempt. |
| C. Both ends stall by the same rule, and the recipient's timeout knows the sender's | No new message. It covers the sender's early `failed` too. | With no relay up, an early `failed` shows up to 3 s later than before.                                                                                                                                                                     |

## Decision

Option C.

1. Before its data channel opens, a peer without TURN servers doesn't close when its connection reports `failed` sooner than 3 s after the answer, while ICE isn't connected. If the connection is still down at the 3 s, the attempt stalls as in 0036, and a peer whose connection has failed then closes. `closed`, which only the CLI's library reports on its own, still closes the peer at once here: a refused certificate reads the same there, and the relay can't mend it.
2. If ICE is connected at the 3 s but drops (`disconnected`, `failed` or `closed`) before the channel opens, the attempt stalls at that drop. An attempt still stalls at most once.
3. When the recipient's 30 s connect timeout runs out, the recipient waits for the sender as after a stall if `turn-up` came, it has answered the offer, and its connection isn't up. The sender's setup timeout is 20 s, so by then the sender has refused the attempt or is asked. A connection that is up, DTLS included, can belong to a sender whose channel opened and who isn't asked, so that one still ends as a failure.
4. No message, field, log line or limit changes, so the CLI's version and floor stay as they are.

The wait ends as 0036 says. A sender that isn't asked ends it too: its setup timeout, or its own failed connection, refuses the attempt with `drop`. That covers a sender whose ICE stays connected and the CLI without its menu. When the sender's socket is gone, the server sends `host-gone`. With the relay already allowed, or no relay up, there is no `turn-up` and no wait.

### Replacements

| Record             | Where it says                                                                                                                                                                                                                                                 | Read                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0036, The stall    | "3 s (`RELAY_FALLBACK_MS`) after the sender applies the answer, or after the recipient sends it, if ICE isn't connected and the data channel isn't open."                                                                                                     | The same, or later, when ICE drops after those 3 s and before the channel opens.                                                                                                                                                      |
| 0036, The stall    | "The peer doesn't close itself."                                                                                                                                                                                                                              | The stall doesn't close the peer. One whose connection has failed closes right after it.                                                                                                                                              |
| 0036, The stall    | "The recipient's page, on a stall with `turn-up` and no open channel: it stops its 30 s connect timeout, keeps its peer and its socket"                                                                                                                       | The same, except that a peer whose connection failed is closed. The page also waits so when that timeout runs out with `turn-up`, after its answer, on a connection that isn't up.                                                    |
| 0036, Consequences | "If only the sender's page sees the stall, it asks while the recipient's page still runs its 30 s timeout. The grant then restarts the recipient if it comes within that time. After it, the recipient has seen a failed connection and presses "Try again"." | If only the sender's page sees the stall, the recipient's page starts to wait when its connection drops, or at its 30 s timeout. The grant restarts it whenever it comes, unless its connection still read `connected` at those 30 s. |
| 0144, Decision     | "So does `failed` on a peer without TURN servers."                                                                                                                                                                                                            | `failed` on a peer without TURN servers closes it at its stall, or at once after it.                                                                                                                                                  |
| 0144, Consequences | "Without the relay allowed, nothing changes: a page whose ICE fails within 3 s of the answer still closes before it stalls, so the sender isn't asked. FID-451 tracks that."                                                                                  | A page whose ICE fails within 3 s of the answer closes at its stall, and the sender is asked when a relay is up.                                                                                                                      |

## Consequences

- A recipient whose direct route failed no longer shows a failed connection while the sender's card asks for the relay. An end for another reason, such as a dropped socket, a bad signal or the CLI's `--wait`, still closes its socket, which takes the ask away.
- With no relay up, a connection that fails within 3 s of the answer ends at those 3 s. Both pages then say what they say after any stall with no relay up, which names the relay, and not only that they couldn't connect.
- The recipient can say it waits for the sender while the sender's own end still tries to connect, for at most the sender's 20 s, as before this record.
- An older page or released CLI on the other end behaves as before. An older recipient still leaves on an early `failed`, or at its 30 s, and its `left` takes the ask away. An older sender whose own ICE fails early still refuses the attempt, and the waiting recipient then shows the failure.
- Known limit: the CLI's library can go on reading `connected` for about 30 s after the sender's end is gone without a word. When its 30 s timeout runs out while the connection still reads so, `fidant receive` or `fidant request` ends the attempt as before, also while the sender is asked, and its `left` takes the ask away.
- Not measured: how long each browser takes to report the drop after the sender closed its connection. The 30 s rule bounds it, unless the connection still reads `connected` then.
- Checks: `packages/transfer/src/relay-ask.test.ts` runs both controllers and peers against each other, with `peer.test.ts` and `receiver-controller.test.ts` beside it. No end-to-end test was added; the two tests in `apps/e2e/tests/cli-relay.spec.ts` no longer let Firefox stop before the grant.
