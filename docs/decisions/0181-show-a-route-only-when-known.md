# 0181: Show a route only when it is known

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-986
- Features: send, request, relay, recovery, cli

This record amends 0007 (`0007-turn-relay.md`), 0008 (`0008-relay-opt-out.md`), 0031 (`0031-ice-restart-recovery.md`), 0033 (`0033-signal-socket-takeover.md`) and 0177 (`0177-activity-log-on-link-cards.md`).

## Context

- Both pages and the CLI's menu say "Direct connection" or "Through our relay", from the candidate pair that the browser's statistics name. The service rests on that claim, and it could be untrue in four ways.
- Statistics that name no selected pair, or that can't be read, counted as direct.
- Only the newest route was kept, so a transfer that used the relay, dropped and came back directly read as direct.
- A page read the route only when its connection became `connected`, so it missed a change of route during which the connection stayed `connected`.
- Each end learns that the other's side of the route is the relay from a sealed message with the relay's address. If the signaling server withholds that message, ICE still connects, and the browser reports the other end as peer-reflexive (`prflx`) at an address that nobody signaled. That read as direct.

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

A second set of runs that day withheld or delayed one side's candidates, and asked what the other side's statistics say about its remote `prflx` candidate. One to three runs per case, on one Mac; node-datachannel only without the relay.

| Question                                  | Chromium                                                                          | Firefox                             | WebKit         | node-datachannel |
| ----------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------- | -------------- | ---------------- |
| Address while nothing was signaled for it | empty                                                                             | `null`                              | `null`         | given            |
| Its port                                  | given                                                                             | given                               | given          | given            |
| Once a candidate with an IP address came  | the right type                                                                    | still `prflx`, now with its address | the right type | still `prflx`    |
| Once a candidate with an mDNS name came   | still `prflx` when it couldn't resolve the name (seen with the real pages, below) | still `prflx`, no address           | the right type | not tested       |
| The relay, its candidate withheld         | `prflx`                                                                           | `prflx`                             | `prflx`        | not tested       |

The real pages, with the relay allowed, both ends on that Mac, and the browsers' own mDNS names for local addresses, five transfers per pair of browsers. All were direct. Firefox with WebKit didn't connect on this Mac in 10 tries, so those two pairs are left out.

| Rule for a remote `prflx` that isn't at a signaled address | Transfers where one page lost its route line                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| No route                                                   | 25 of 35: every one with two different browsers, and every one between two Firefox |
| No route, unless its port is that of a signaled mDNS name  | 0 of 35                                                                            |

## Options considered

| Option                                                         | For                                              | Against                                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Show a new value, "unknown route"                              | Says why the line is missing.                    | A new text that few readers can use, and a new protocol value that released servers refuse.    |
| No claim when unknown (chosen)                                 | Never untrue. No new text and no protocol value. | The server gets no `path`, so it logs no line and makes no resume tokens.                      |
| Show only the newest route                                     | What the connection does now.                    | Calls a partly relayed transfer direct.                                                        |
| Keep the relay once it carried a part of the transfer (chosen) | True of the transfer, during and after.          | The line doesn't show that a route became direct again. The page's Traces list does.           |
| Read the route every few seconds                               | Needs no event.                                  | Work for the whole transfer, and it still misses short changes.                                |
| Read the route when ICE says it moved to another pair (chosen) | Covers restarts and changes without one.         | The CLI's library doesn't send the event.                                                      |
| Leave the server's line as the route first opened (chosen)     | One line per connection, and no new trace.       | The log says direct about a connection that the relay carried later.                           |
| Report `relay` once more when a direct connection moves to it  | The log says it too, in the same message format. | One more trace, and a connection can have two `path` lines, so counting lines counts it twice. |
| Call an unsignaled `prflx` direct                              | Never loses a line.                              | A signaling server can hide the relay from one page.                                           |
| No claim for it while the relay is allowed (chosen)            | Closes that.                                     | A direct route through a NAT with a new port per destination loses its line on one page.       |

## Decision

1. An unknown route is no route. A read that finds no pair, or a pair with a side whose type is missing, is tried once more a second later. If that finds none either, the pages and the CLI show no route line, and the sender sends no `path`. The next read that finds one is shown. A read that finds `stun` is tried once more too, and while the relay is allowed, a second read that finds no route wins.
2. While the sender allows the relay, a remote `prflx` candidate is unknown too, unless it is at a signaled address or has the port of a signaled mDNS name. The port counts only when the browser gives no address or a loopback, link-local or private one, and never when it is 9, which every TCP-active candidate names. The sender knows its own choice, and the recipient has it from the sealed offer (0167). An offer without that line counts as allowed. While the relay is refused, such a candidate stays direct.
3. The peer reads the route when the channel opens, when its connection is `connected` again, and 0.1 s after `selectedcandidatepairchange` while connected. The wait is there because the browser can still answer from its cache at the event.
4. While connected, the route shown is the connection's. Once the relay was the route while the recipient was taking the files, the route shown for that transfer stays the relay, also on an attempt that continues it. When the sender's side can't be sure, it says relay:
   - The sender's page can't tell which attempt's part a recipient's tab kept. So once the relay carried a part on any attempt of a link, an attempt that continues a part says relay.
   - Until the recipient takes the files, the sender doesn't know whether the attempt continues one. So on such a link it says relay until then. The offset in ACCEPT tells: one that starts from the beginning shows its own route from there.
5. That memory is in the shared core, not in a page: `relayed`, `fresh` and `own` in `packages/transfer/src/sender-state.ts`, and in `packages/transfer/src/receiver-controller.ts`, whose `route` event says what to show. The `path` event of both controllers still says how the connection itself runs, for the Traces list.
6. The sender reports only the first route it can name, once per connection. It never reports a later move to or from the relay. A connection that opened and then failed isn't reported as `failed`, also when its route was never known.
7. A link's activity log is a history: each line names that connection's own route, and a move to or from the relay gets a line. A line stays "Connected" while the route is unknown.

### Replacements

| Record                                    | Where it says                                                                                                                   | Read                                                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0007, Path shares                         | "How often connections went direct, through a STUN-found address, through the relay, or failed"                                 | The same, one line per connection, without the connections whose route the sender could never name. The command 0023 puts in its place counts the same lines. |
| 0008, Consequences                        | "`connectionPath` returns `direct` when it finds no selected pair, and `readPath` does the same when `getStats` fails"          | Both give no route then. The backstop still fails open: it ends nothing.                                                                                      |
| 0031, The path                            | "A page whose connection never left `connected` during a recovery reads nothing again."                                         | It reads the route again when its browser says that ICE moved to another pair.                                                                                |
| 0031, The path                            | "The server's `path` line still describes how the connection first opened."                                                     | It describes the first route the sender could name, which can be one from after a recovery.                                                                   |
| 0031, Replacements, the row on 0019; 0033 | "once, when its data channel opens"                                                                                             | Once, when its data channel opens if the route is known then, and otherwise when a read names one.                                                            |
| 0177, 3                                   | "The "Connected" line comes when the channel opens and names the route once the browser says which it is, up to a second later" | The same, and it stays "Connected" while the page can't tell. A route that changes later gets a line as point 7 says.                                         |

## Consequences

- A transfer whose route the sender can't name has no resume token, so it isn't taken back when a signaling socket drops. Every measured browser named a pair when the channel opened. With the relay allowed, this now also covers a direct route to a recipient behind a NAT that gives each destination another port, unless that NAT kept the port. How common that is was not measured. The relay is off unless the sender allows it, and such a sender's transfer goes on as before.
- If the sender can't name the route until after a recovery, its first `path` tells the server that a route came back.
- The route line holds against a signaling server that only withholds messages. It doesn't hold in the three cases below. None of them alone exposes any content, because the files stay encrypted. The first two are from reading the code and were not run.
  - A signaling server alone can name a STUN server of its own: the pages take any `stun:` URL from it, and check only the relays against their list (0167). If that STUN server answers with the address of a forwarder, both ends signal the forwarder as an ordinary public address, and the relayed route shows as direct, also when the sender refused the relay.
  - The relay box alone can do the same, because it is our STUN server.
  - The signaling server and the relay together can get past the port rule where the browser gives no address: the server withholds the relay's candidate, and the relay takes the port of a signaled mDNS name, such as the one the client itself sends from. With an honest relay, which picks its port at random, that happens by chance about once in 16,000 per name.
- The port rule can lose the line of a direct transfer: with the relay allowed, when the other end signaled only an mDNS name for a public address, such as an IPv6 one, that this end can't resolve but does see.
- A page misses a route used for less than 0.1 s. It can also show a direct route for the part of a transfer that ran on one it couldn't name.
- The sender's card can call a direct transfer relayed: until the recipient takes it, up to 5 minutes with the safety number on, and when a tab continues a direct part on a link where another tab's attempt was relayed.
- The CLI's library reports no change of pair. Its menu follows a change only when the connection was down in between, and the CLI can't restart ICE.
- The two ends can name different routes for a few seconds, because each browser moves at its own time.
- The relay backstop (0008) also runs when ICE moves to another pair, so it can end a refused relay earlier.
- Checks: `peer.test.ts`, `sender-state.test.ts`, `sender-controller.test.ts` and `receiver-controller.test.ts` in `packages/transfer/src`, and `trace-log.test.ts`, `send-activity.test.ts` and `request-activity.test.ts` in `apps/web/src/lib`.
