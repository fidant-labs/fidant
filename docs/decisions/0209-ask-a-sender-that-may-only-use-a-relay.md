# 0209: Ask a sender whose browser may only use a relay

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1016
- Features: relay, send, request

This record amends 0019 (`0019-relay-only-as-fallback.md`), 0036 (`0036-relay-off-by-default.md`), 0097 (`0097-recipient-relay-on-a-granted-join.md`), 0144 (`0144-failed-ice-waits-for-the-relay.md`) and 0166 (`0166-both-ends-wait-for-the-relay-ask.md`): read the sentences that "Replacements" below lists with those replacements. It changes nothing in what counts as a leak.

## Context

Firefox has a hidden setting, `media.peerconnection.ice.relay_only`, that hides a person's address: the browser then connects only through a relay. A sender with it on was never asked to allow our relay, and the transfer failed. With "Use our relay if needed" ticked it failed too.

### What was measured

On 2026-12-26, in Playwright's Firefox 162 and Chromium 161 on one Mac, with the local relay.

- Without a TURN server such a Firefox finds no address, and its gathering ends 1 to 3 ms after it set its offer. An ordinary Firefox or Chromium names its first address within 5 ms.
- The local relay list has no `stun:` URL, and fidant.se's has one. A relay-only Firefox ends its gathering as fast with one, whether the STUN server answers or not (9 of 9 runs).
- Other settings hide addresses without closing the direct route. A Chromium sender with the policy `default_public_interface_only` connects directly to a recipient on the same network although it names no address, because ICE also checks from sockets it never names. When its STUN server doesn't answer, its gathering lasted 39.9 s, longer than the sender's 20 s timeout. A Firefox with `media.peerconnection.ice.no_host` gathered for about 10 s then.
- Once the answer is applied, the relay-only sender reports ICE and the connection as `failed` within 1 ms, and closes the data channel that never opened in the same millisecond.
- 0166 keeps an early `failed` until the stall, 3 s after the answer, so that the sender can be asked. But the closed channel ended the attempt at once, as `channel-closed`. A recipient's page has no channel of its own then, so a recipient with the setting never met this.
- A channel that Firefox closed stays closed: after an ICE restart with the relay the connection came up, and neither the old channel nor a new one on that connection opened. So an ask alone doesn't help: after the grant the sender again starts without the relay (0019) and loses its channel before the 3 s are over.
- With the real pages, before the change, 0 of 6 cases worked: the recipient in Firefox, in Chromium and in a Firefox with the setting, each with the box unticked and ticked.

## Options considered

| Option                                                                                                                                                  | For                                                                                                                                                                                                                                                         | Against                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Only a text that names the Firefox setting                                                                                                           | No change to how a connection is made.                                                                                                                                                                                                                      | A page can't read the setting, and the relay would have worked.                                                                                                                                                |
| B. The closed channel waits for the stall, and the relay is added 3 s after the answer on a new connection                                              | The sender has one rule for when the relay is added.                                                                                                                                                                                                        | It needs a `restart-offer`, which `fidant receive` and `fidant request` can't take. Every such transfer waits 3 s for a direct route that such a browser can't take.                                           |
| C. The closed channel waits for the stall, and a sender that may use the relay and finds no address of its own has the relay from its offer on (chosen) | Works with every recipient, and the sender's relay is there from the start. A browser that may only use a relay has no direct route, so none is given up. For another browser that names no address a direct route is unlikely, and ICE can still take one. | The sender's page waits for its browser's first address before it sends an offer with the relay allowed: a few milliseconds, and at most 500 ms. The relay can see both addresses even if a direct route wins. |
| D. The sender starts with the relay whenever it is allowed                                                                                              | No check of the addresses.                                                                                                                                                                                                                                  | The relay could win over a direct route, which 0019 and 0144 refused.                                                                                                                                          |

## Decision

Option C, in `packages/transfer/src/peer.ts`.

1. While `joined` lists no TURN server, because the relay isn't allowed or none is up, a data channel that closes before it opened, on a connection that reports `failed` with ICE not connected, doesn't end the attempt. The connection's own rule does: it stalls 3 s after the answer, and the sender is asked when a relay is up (0036, 0166). A sender with TURN servers still ends when Firefox closes its channel: only point 2 helps there.
2. With the relay allowed and up, the sender's page looks at what its browser found before it sends the offer. It waits for the first address, but at most 500 ms (`FIRST_ADDRESS_MS`). If the gathering has ended by then with no address, it replaces the connection with one that has the relay, on the same certificate, and makes the offer there. Nothing of the first connection was sent. In every other case, a gathering that still runs at 500 ms included, the same offer goes out as before this record, with the candidates after it, and the relay is added only 3 s after the answer.
3. The relay is still used only after the sender's yes: without it, `joined` has no TURN server, and point 2 doesn't apply.
4. The CLI as the sender doesn't do point 2: it has no such setting, and starts a connection with the relay after a grant already (0041).
5. No message, field or log line is new, and the 500 ms are the only new limit. The ask and the pages' texts are those of 0036.

### Replacements

| Record                            | Where it says                                                                                                                                                | Read                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 0019                              | "Both browsers start their peer connection with only the `stun:` URLs from `joined`."                                                                        | The same, except as 0097 says, and except a sender's page that may use the relay and whose browser finds no address (point 2).         |
| 0019, Decision                    | "They add the relay only when nothing has connected 3 s after the sender applies the recipient's answer."                                                    | The same, except that such a sender's page has the relay from its offer on.                                                            |
| 0019, Consequences                | "A transfer that needs the relay starts about 3 s later, plus the time the browsers take to reserve relay addresses."                                        | The same, except that with such a sender it can start sooner, when the recipient needs no relay address of its own or starts with one. |
| 0019, Consequences                | "A pairing that has connected 3 s after the sender applies the recipient's answer reserves no relay address."                                                | The same, except that such a sender's page reserves one with its offer.                                                                |
| 0036, The grant, as 0097 reads it | "The sender adds its relay as in 0019: only if nothing has connected 3 s after the answer."                                                                  | The same, with that exception.                                                                                                         |
| 0097, Decision                    | "A sender's page still starts with STUN only and adds its relay after 3 s."                                                                                  | The same, with that exception.                                                                                                         |
| 0144, Decision                    | Point 1: "Before its data channel opens, a peer whose `joined` had a TURN URL doesn't close when its connection reports `failed` while ICE isn't connected." | The same, except a sender whose browser closes the unopened channel with that `failed`, as Firefox does: it ends then.                 |
| 0144, Consequences                | "A connection that can't work even with the relay shows its failure when the sender's 20 s run out, and not when the browser gives up."                      | The same, with that exception.                                                                                                         |
| 0166, Decision                    | Point 1: "a peer without TURN servers doesn't close when its connection reports `failed` sooner"                                                             | Nor does it close when the sender's unopened channel closes with that `failed`.                                                        |

## Consequences

- A sender with the setting is asked after about 3 s, and the transfer goes through the relay once they allow it. With the box ticked it goes through the relay without a question. The relay then sees both addresses, as in every relayed transfer. With the box ticked it can see them even if a direct route wins, when the browser names no address but isn't limited to a relay.
- With the pages after the change, the ask and the transfer worked in all 9 runs, three per recipient, and with `fidant receive` with the box unticked and ticked, one run each.
- With the box ticked and both ends in Firefox, 3 of 14 runs failed at first, all in runs where the recipient had to add its own relay after 3 s: Firefox's DTLS fails when the recipient's first packet reaches the sender before the sender's own ICE is up. In the one such run that tried it, Try again worked, because the recipient's page then starts with the relay (0186, point 7). The cause is in Firefox and isn't fixed here.
- When the relay is allowed but can't be reached, such a Firefox sender ends after about 8 s, when its ICE fails and its channel closes, not at the 20 s timeout (0144).
- With no relay up, both pages say what they say after any stall (0036).
- With the relay allowed, a sender whose browser is still looking and has named no address sends its offer 500 ms later than before. A Chromium sender with the policy and a STUN server that doesn't answer connected directly after 0.6 s, and after 3.6 s, once the relay was added, when the recipient had the policy too (3 of 3 runs each).
- WebKit was not measured.
- Checks: the end-to-end test proves the fix only in Firefox, which the nightly runs and the pull request's CI doesn't install, so there only the unit tests catch a revert. `peer.test.ts` and `relay-ask.test.ts` in `packages/transfer/src`, and "a sender whose browser may use only the relay is asked too, and sends through it" in `apps/e2e/tests/relay.spec.ts`.
