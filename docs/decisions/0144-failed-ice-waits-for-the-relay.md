# 0144: A failed ICE waits for the relay

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-869
- Features: recovery, relay

This record amends 0019 (`0019-relay-only-as-fallback.md`) and 0097 (`0097-recipient-relay-on-a-granted-join.md`).

## Context

- A peer closed with `connection-failed` as soon as its browser reported `failed`, unless an open connection was recovering. 0019 relied on no browser reporting it sooner than 3 s after the sender applies the recipient's answer, when the sender adds the relay.
- Since 0097 a recipient starts with the relay on an attempt after a grant. The relay refuses to forward to private addresses, so a pair of the recipient's relay address and the sender's private address dies at once. When that is the only pair so far, Chromium reports `failed`.
- In two failed end-to-end runs out of about 25 under load, `failed` came within 12 ms of the recipient's relay candidate. The recipient showed "Couldn't connect to the sender's computer" about 1 s later, about 2 s before the sender would have added the relay.
- With the sender's public address withheld, every run failed that way. The sender's `restart-offer` alone didn't help: its private address arrived first again, and `failed` came a second time, just before its relay candidates.
- A person can meet this where a browser has only relay candidates to pair with the other's private address, for example where a policy stops it from using its own addresses.

## Options considered

| Option                                                               | For                                                                         | Against                                                                                                             |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A. Change only the test                                              | No change to the app.                                                       | People keep a connection that fails although the sender allowed the relay.                                          |
| B. The recipient outlives `failed` until it gets the `restart-offer` | The smallest change.                                                        | Doesn't work: `failed` comes again after the restart, before the sender's relay candidates.                         |
| C. With TURN servers, `failed` ends nothing until the channel opens  | Works in Chromium. One rule for both sides, bounded by timeouts that exist. | A connection that can't work ends at the sender's 20 s timeout, even when the browser gave up sooner.               |
| D. The sender starts with the relay too after a grant                | Connects without waiting 3 s.                                               | The relay could win over a direct route (0019), and `failed` could still come before the sender's relay candidates. |

## Decision

Option C.

1. Before its data channel opens, a peer whose `joined` had a TURN URL doesn't close when its connection reports `failed` while ICE isn't connected. A later candidate or the sender's ICE restart can still connect it.
2. The sender's setup timeout (20 s) and the recipient's connect timeout (30 s) end an attempt that never connects.
3. `failed` with ICE connected means DTLS failed, and still closes the peer at once. So does `failed` on a peer without TURN servers. After the channel opens, 0031 and 0039 hold unchanged.
4. No message, field, log line or limit changes. The rule is in `packages/transfer/src/peer.ts`, so the CLI has it too.

### Replacements

| Record             | Where it says                                                                                                                                                                                                                                                                              | Read                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0019, Consequences | "The design relies on the browser not reporting ICE `failed` sooner than 3 s after the sender applies the recipient's answer, plus one signaling round trip. A page closes with `connection-failed` when its connection fails, so that would end the attempt before the relay could help." | A browser may report ICE `failed` at any time before the relay is added. A peer with TURN servers stays open then, until its channel opens or a timeout ends the attempt (0144). |
| 0097, Decision     | "The sender's side doesn't change."                                                                                                                                                                                                                                                        | The same, except that a sender with TURN servers also stays open on ICE `failed` before its channel opens (0144).                                                                |

## Consequences

- After a grant, a recipient that lost its first candidate pair connects once the sender adds the relay, about 3 s after the answer.
- A connection that can't work even with the relay shows its failure when the sender's 20 s run out, and not when the browser gives up.
- Without the relay allowed, nothing changes: a page whose ICE fails within 3 s of the answer still closes before it stalls, so the sender isn't asked. FID-451 tracks that.
- Firefox still doesn't connect in the end-to-end tests whose recipient can use only the local relay, so those stay skipped there.
- `node-datachannel` can't restart ICE (0041), so a CLI whose ICE failed doesn't connect any more on that attempt. It ends at the timeout, or at the `restart-offer` it can't take (0106).
- Checks: `packages/transfer/src/peer.test.ts`, and "a sender who is asked and allows the relay" in `apps/e2e/tests/relay.spec.ts`, which withholds the sender's public address so that ICE fails on every run.
