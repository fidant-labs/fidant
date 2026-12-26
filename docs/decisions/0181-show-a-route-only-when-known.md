# 0181: Show a route only when it is known

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-986
- Features: send, request, relay, recovery, cli

This record amends 0031 (`0031-ice-restart-recovery.md`), 0033 (`0033-signal-socket-takeover.md`) and 0177 (`0177-activity-log-on-link-cards.md`).

## Context

- Both pages and the CLI's menu say "Direct connection" or "Through our relay", from the candidate pair that the browser's statistics name. The service rests on that claim, and it could be untrue in three ways.
- Statistics that name no selected pair, or that can't be read, counted as direct.
- Only the newest route was kept, so a transfer that used the relay, dropped and came back directly read as direct.
- A page read the route only when its connection became `connected`, so it missed a change of route during which the connection stayed `connected`.

### What was measured

On 2026-12-26, two peer connections in one page on one Mac, in Playwright's Chromium 161, Firefox 162 and WebKit 27.2, and with node-datachannel 0.33.7. One or two runs per case.

| Question                                         | Chromium                               | Firefox                                                    | WebKit                                                       | node-datachannel                   |
| ------------------------------------------------ | -------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------- |
| Is a pair named when the channel opens?          | yes                                    | yes                                                        | yes                                                          | yes                                |
| When is none named?                              | after the connection closed            | during an ICE restart, while the connection is `connected` | after the connection closed                                  | before ICE connects, after a close |
| Did `getStats` reject?                           | never                                  | never                                                      | never                                                        | never                              |
| Does an ICE restart change the connection state? | no, on neither side                    | no, on neither side                                        | no, on neither side                                          | can't restart ICE                  |
| Relay to direct in such a restart                | the pair changed, and the state didn't | not tested, its relay-only connection failed               | the pair changed, and the state didn't                       | can't restart ICE                  |
| `selectedcandidatepairchange` on the change      | yes                                    | yes, on a direct pair                                      | yes                                                          | never sent                         |
| Statistics read at that event                    | the new pair                           | the new pair                                               | the old pair in one of two runs, and the new one 0.1 s later | -                                  |

- With no restart at all, Chromium and WebKit moved from one direct pair to another within 0.2 s of the channel opening, also without a change of state.
- In Chromium and WebKit the side that restarted moved at once, and the other side about 3.5 s later.
- A change from direct to the relay with the connection still `connected` was not reproduced: with both available on one machine, the browsers keep the direct pair.

## Options considered

| Option                                                                 | For                                              | Against                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Show a new value, "unknown route"                                      | Says why the line is missing.                    | A new text that few readers can use, and a new protocol value that released servers refuse. |
| No claim when unknown (chosen)                                         | Never untrue. No new text and no protocol value. | The server gets no `path`, so it logs no line and makes no resume tokens.                   |
| Show only the newest route                                             | What the connection does now.                    | Calls a partly relayed transfer direct.                                                     |
| Keep the relay once it carried a part of the transfer (chosen)         | True of the transfer, during and after.          | The line doesn't show that a route became direct again. The page's Traces list does.        |
| Read the route every few seconds                                       | Needs no event.                                  | Work for the whole transfer, and it still misses short changes.                             |
| Read the route when ICE says it moved to another pair (chosen)         | Covers restarts and changes without one.         | The CLI's library doesn't send the event.                                                   |
| Leave the server's line as the route first opened                      | One line per connection.                         | The log says direct about a connection that the relay carried later.                        |
| Report `relay` once more when a direct connection moves to it (chosen) | The log says it too, in the same message format. | A connection can have two `path` lines, so counting lines counts it twice.                  |

## Decision

1. An unknown route is no route. A read that finds no pair, or a pair with a side whose type is missing, is tried once more a second later. If that finds none either, the pages and the CLI show no route line, and the sender sends no `path`. The next read that finds one is shown and sent.
2. The peer reads the route when the channel opens, when its connection is `connected` again, and 0.1 s after `selectedcandidatepairchange` while connected. The wait is there because the browser can still answer from its cache at the event.
3. While connected, the route shown is the connection's. Once the relay was the route while the recipient was taking the files, the route shown for that transfer stays the relay. An attempt that continues the transfer keeps that, and one that starts from the beginning clears it. The sender knows which it is from the offset in ACCEPT.
4. That memory is in the shared core, not in a page: `relayed` in `packages/transfer/src/sender-state.ts`, and in `packages/transfer/src/receiver-controller.ts`, whose `route` event says what to show. The `path` event of both controllers still says how the connection itself runs, for the Traces list.
5. The sender sends `path` with `relay` once more when a connection that it reported as `direct` or `stun` moves to the relay.
6. In a link's activity log each connection's line names that connection's own route, so a direct connection that continues a relayed transfer says "Connected directly" under the relayed one. Its line stays "Connected" while the route is unknown. A move to the relay gets a line. A move off it gets one only before the recipient takes the files.

### Replacements

| Record         | Where it says                                                                                                                       | Read                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0031, The path | "A page whose connection never left `connected` during a recovery reads nothing again."                                             | It reads the route again when its browser says that ICE moved to another pair.                                                                                |
| 0031, The path | "The sender doesn't report the path to the server again. The server's `path` line still describes how the connection first opened." | It reports it again only when the connection moved to the relay after it opened directly. The first line still describes how the connection first opened.     |
| 0033           | "The sender reports it once, when its data channel opens (0031)."                                                                   | It reports it when its data channel opens, if the route is known, and otherwise once a read names one. A later report still changes nothing about the arming. |
| 0177, 3        | "The "Connected" line comes when the channel opens and names the route once the browser says which it is, up to a second later"     | The same, and it stays "Connected" if the browser doesn't say. A route that changes later gets a line as point 6 says.                                        |

## Consequences

- A transfer whose route the sender's browser can't name has no resume token, so it isn't taken back when a signaling socket drops. Every measured browser named a pair when the channel opened.
- A page misses a route used for less than 0.1 s. It can also show a direct route for the part of a transfer that ran on one it couldn't name.
- A sender's card shows the connection's own route from the moment an attempt connects until the recipient accepts, also when the attempt then turns out to continue a relayed transfer. The recipient's page and the CLI continue at once, so that is short.
- The CLI's library reports no change of pair. Its menu follows a change only when the connection was down in between, and the CLI can't restart ICE.
- The two ends can name different routes for a few seconds, because each browser moves at its own time.
- The relay backstop (0008) also runs when ICE moves to another pair, so it can end a refused relay earlier.
- Checks: `peer.test.ts`, `sender-state.test.ts`, `sender-controller.test.ts` and `receiver-controller.test.ts` in `packages/transfer/src`, and `trace-log.test.ts`, `send-activity.test.ts` and `request-activity.test.ts` in `apps/web/src/lib`.
