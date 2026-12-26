# 0176: Wait for a slow direct route before asking for the relay

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-845
- Features: relay

This record amends 0036 (`0036-relay-off-by-default.md`) and 0166 (`0166-both-ends-wait-for-the-relay-ask.md`). It leaves the rule of 0019 (`0019-relay-only-as-fallback.md`) for adding the relay as it is.

## Context

- When the sender hasn't allowed our relay, a peer whose ICE hasn't connected 3 s after the answer has stalled (0036). The sender's page then ends the attempt and asks for the relay. ICE says `checking` on a blocked route and on a slow one, so the rule can't tell them apart.
- With Chrome's "Slow 4G" throttling, which holds each packet for 562.5 ms on its way out and again on its way in, a packet takes 1.1 s between the two browsers.

### What was measured

On 2026-12-26 in the networks suite (`apps/e2e`), with its Chromium on both pages behind two NAT routers and the relay not allowed. Times are from when the sender applied the answer. One run each, before the change.

| Route                            | First STUN check received (sender, recipient) | Relay question | ICE connected                                            |
| -------------------------------- | --------------------------------------------- | -------------- | -------------------------------------------------------- |
| Cone NAT, no throttling          | under 0.1 s                                   | none           | 0.1 s                                                    |
| Cone NAT, Slow 4G                | 2.4 s, 2.3 s                                  | 3.0 s          | recipient at 3.5 s, after the sender had closed its peer |
| Symmetric NAT, no throttling     | never                                         | 3.0 s          | never                                                    |
| Symmetric NAT, Slow 4G           | never                                         | 3.0 s          | never                                                    |
| UDP blocked, no throttling       | never                                         | 3.0 s          | never                                                    |
| UDP blocked, Slow 4G             | never                                         | 3.0 s          | never                                                    |
| Cone NAT, Slow 4G, relay allowed | 2.4 s, 2.3 s                                  | none           | 3.4 s and 3.5 s, on the direct route                     |
| One machine, no NAT, Slow 4G     | 1.1 s                                         | none           | 2.2 s                                                    |

- So the 3 s limit is the cause. A route through NAT first needs a round trip to our STUN server, about 1.1 s here, and then a check and its answer, 2.3 s more.
- A candidate pair's `requestsReceived` in `getStats()` counts the checks that arrived from the other side. Every slow route had one by 3 s, and no blocked route ever did.
- With the relay allowed, the sender added it at 3 s, and the direct route still won.
- Firefox 162 has no `requestsReceived`. On a simulated slow route nothing in its candidate pair stats changed until ICE connected. WebKit 27 has the field, but it wasn't measured on a slow route.
- After the change, three runs on cone NAT with Slow 4G connected with no question, with the data channel open at 9.1 to 9.3 s. The four blocked cases, one run each, still asked at 3.0 s. With 750 or 900 ms in place of 562.5 ms, one run each, the first check came at 3.2 and 3.7 s, so the sender was still asked at 3.0 s.
- node-datachannel, the CLI's library, returned empty stats until ICE connected, at 2.3 s, although checks had arrived at 1.1 s.

## Options considered

| Option                                                                   | For                                                                                 | Against                                                                                                   |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A. Raise the 3 s for everyone                                            | One number. Works in Firefox and the CLI.                                           | Everyone behind a blocking firewall waits longer for the question.                                        |
| B. Wait while ICE says `checking`                                        | Works everywhere.                                                                   | The same as A: a blocked route says `checking` for about 15 s.                                            |
| C. Wait up to a fixed limit when a check from the other side has arrived | Separates the two in every case measured. Each side decides alone, with no message. | Doesn't help in Firefox or the CLI. A route that lets packets through one way only waits the whole limit. |
| D. C, and each side tells the other what it sees                         | A Firefox page or the CLI could learn it from the other side.                       | A new signaling message that released CLIs and open pages don't know, for a rare case.                    |

## Decision

Option C.

1. When a peer without TURN servers reaches 3 s after the answer with ICE still `checking`, it reads its own stats. If any candidate pair has received a STUN check, the attempt stalls 10 s (`SLOW_DIRECT_MS` in `packages/transfer/src/peer.ts`) after the answer instead. Otherwise it stalls at once, as before.
2. The stats are read once. There is no polling and no further extension.
3. During the extra time, a connection that fails or drops stalls at once, as 0166 says for a drop after the 3 s.
4. The sender's 20 s setup timeout runs from the join, so it can come while such an attempt still hasn't stalled: ICE connected after the 3 s but the channel isn't open, or the answer came more than 10 s after the join. The sender's page then treats the timeout as the stall, so the sender is asked when a relay is up. Before this record both cases asked at 3 s, and without the question a new try could end the same way.
5. 10 s, because a check that took 3 s to arrive gets its answer within about 3 s more, which leaves room for lost packets, and because the sender ends an attempt 20 s after the join. On Slow 4G, DTLS and the data channel took 5.7 s after ICE connected.
6. The rule doesn't cover adding the relay when the sender allowed it (0019). That stays at 3 s: the direct route still won in the measurement, and waiting would delay every transfer that needs the relay on a one-way route.
7. No message, field, log line or limit on the server changes, so the CLI's version and floor stay as they are.

### Replacements

| Record                                                    | Where it says                                                                                                                                                                                                                                                                                                                                                                                              | Read                                                                                                                                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0036, The stall                                           | "3 s (`RELAY_FALLBACK_MS`) after the sender applies the answer, or after the recipient sends it, if ICE isn't connected and the data channel isn't open."                                                                                                                                                                                                                                                  | The same, but 10 s when a check from the other side had arrived at the 3 s and ICE was still `checking`.                                                                     |
| 0036, Consequences                                        | "A direct route that needs more than 3 s after the answer fails under the default, until the sender allows the relay."                                                                                                                                                                                                                                                                                     | It fails only if no check from the other side had arrived by then, if the browser or library doesn't count them, or if it needs more than 10 s.                              |
| 0036, the replacements to 0008 and 0019, and Consequences | Every "3 s after the answer" for the question or the stall: "the card asks the sender to allow the relay for that link, 3 s after the answer", "With a relay up, the ask shows 3 s after the answer", "nothing had connected 3 s after the answer", "3 s after the answer each peer tells its page that the attempt stalled" and "The ask depends on both pages measuring 3 s from nearly the same moment" | At the stall, 3 s or 10 s after the answer, or at the sender's setup timeout (Decision, 4).                                                                                  |
| 0166, Replacements                                        | "the recipient's page starts to wait when its connection drops, or at its 30 s timeout"                                                                                                                                                                                                                                                                                                                    | When its connection drops, at its own stall 10 s after the answer, or at its 30 s timeout.                                                                                   |
| 0166, Decision                                            | "If the connection is still down at the 3 s, the attempt stalls as in 0036"                                                                                                                                                                                                                                                                                                                                | The same, with the 10 s above for a connection that is still trying. A failed one stalls at the 3 s.                                                                         |
| 0166, Decision                                            | "That covers a sender whose ICE stays connected and the CLI without its menu."                                                                                                                                                                                                                                                                                                                             | That covers a sender whose ICE had connected by the 3 s and stays connected, and the CLI without its menu. A sender whose ICE connected later is asked at its setup timeout. |

## Consequences

- A slow direct route connects without the question when both pages run in Chromium or another browser that counts the checks.
- A blocked route still leads to the question after 3 s.
- A sender in Firefox, or the CLI as sender, still asks at 3 s on a slow route. `apps/cli/src/parity.ts` lists the CLI's gap.
- The two ends can disagree: an older page, Firefox and the CLI keep the 3 s. A recipient that stalls first says it waits for the sender, keeps its peer, and drops that text when the route connects. A sender that stalls first asks and closes its peer, and the recipient's page says it waits for the sender when its own connection drops, or at its 10 s. A grant restarts the recipient at any time.
- A slow route that connects but opens no channel in time leads to the question 20 s after the join, not 3 s after the answer.
- A route that carries checks one way only leads to the question after 10 s, not 3 s. None of the measured routes did that.
- A route so slow that no check arrives within 3 s still leads to the question at 3 s. Through NAT that starts between 562.5 and 750 ms of added delay at each end.
- Checks: `packages/transfer/src/peer.test.ts` and `relay-ask.test.ts`, and the rows "home routers (cone) on Slow 4G, relay off" and "symmetric NAT, relay off until the sender allows it" in `apps/e2e/tests/networks.spec.ts`.
