# 0256: Send a waiting restart offer again

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1070
- Features: signaling, recovery

This record amends 0031 (`0031-ice-restart-recovery.md`), which stays Accepted, in what the sender's page does while a `restart-offer` waits for its answer. It changes nothing in what counts as a leak: no message, sealed kind, field or log event is added.

## Context

- When a route drops, the recipient's page asks by sending its `join` again, and the sender's page restarts ICE and sends a `restart-offer` (0031). While it waits for the answer, 0031 has it make no second offer, because the answer to the first would be applied to the second, whose ICE credentials are others. "An offer or answer that is lost is not sent again: the deadline ends that recovery."
- 0033 came later. A page whose signaling socket dies takes its attempt back on a new one. The recipient's page then asks again if its route is still down.
- So when a socket dies just after the route, as in a change of network, the offer or its answer goes to the dead socket. The recipient asks again, and the sender, whose offer still waits, does nothing. Both pages stand still until the 30 s deadline, and then the recipient has to press "Try again".
- When the sender's own socket dies after the server passed its offer on, the answer is lost, and nobody asks again: the recipient has answered, and the server's note that it asked is cleared (0033).

## Options considered

- **Send the same offer again (chosen).** The offer has the same ICE credentials, so it is no second restart. A recipient that never got it answers it for the first time. One that did sees credentials it already has, starts no restart and answers with those of its first answer (RFC 9429, sections 5.10 and 5.3.2), so it doesn't matter which answer arrives. Recipient pages since 0031 already answer every `restart-offer`, so pages that are open work with it.
- **Make a new offer.** It could name addresses found since, but an answer on its way to the first offer would be applied to the new one, and nothing in a sealed answer says which offer it is for. A counter in both would tell, at the price of a new field and of pages that lack it.
- **A shorter deadline.** It would also end recoveries that work: a route often comes back after more than a few seconds (0031 measured outages of 6 to 8 s).
- **Only a text.** The recipient's page already says that nothing new has arrived (0211). The wait stays.

## Decision

1. **When.** While a recovery's `restart-offer` waits for its answer, the sender's page sends the same offer again at each repeated `joined`, and when the server gives its attempt back on a new socket (0033).
2. **What.** The same description, with the candidates the browser has found since. Those trickled one by one may be lost too. It calls no `restartIce()`, and the deadline doesn't start again.
3. **A second answer.** The recipient answers every repeat, so an answer can arrive when a later drop's offer waits. Browsers take it for the answer to the new offer: Chromium, Firefox and WebKit all did. The two sides would then hold credentials that don't match, and stand still until the deadline. So the page ignores a `restart-answer` whose ICE username fragment is that of the answer it applied last, and goes on waiting. An answer to a new restart always has new credentials.
4. **The certificates.** Both rules of 0031 stay: every restart SDP must name the two certificates of the first `offer` and `answer`, so the safety number still covers the connection.

### What it amends

- 0031, "The sender restarts ICE", "a later repeated `joined` only sets its ICE servers and makes no second offer": it also sends the waiting offer again (0256 point 1). "Only the next `restart-answer`, applied or ignored, ends the wait": not one that point 3 ignores. "An offer or answer that is lost is not sent again: the deadline ends that recovery": only when neither point 1 nor a new `join` comes.

## Consequences

- **Measured** on 2026-12-28 on one Mac: a transfer between two Chromium pages, with the route's drop simulated in the pages, every signaling message held 60 or 200 ms each way, and one side's socket cut 80 to 700 ms after the drop. Before, 9 of 12 runs stood still for 30 to 31 s and then showed "Try again". Now the transfer went on by itself after 0.9 to 4.1 s in every run whose simulation keeps the recipient's route down until something comes over it. Six runs each in Firefox and WebKit did too. The browser tests' own simulation calls the recipient's route back as soon as it has answered. With it, a socket cut just after that answer still left 5 of 7 runs waiting: that recipient believes it is connected and doesn't ask again. A browser says so only when the old route is back, and then the sender's is too. No real change of network was tried.
- **What the server can do.** It can send `joined` as often as it likes, as before. Each one now gets the same offer again instead of nothing, one sealed signal, and starts no restart while one waits. A replayed `restart-offer` is as before. A replay of the answer that was applied last no longer stands in for the answer to a new offer.
- **Versions.** A new sender's page works with every recipient page since 0031. An old sender's page with a new recipient's waits as before. The CLI makes no `restart-offer` as sender (0050), and as recipient it never asks for one, so nothing changes there.
- **What stays lost.** The repeat names the addresses that the sender had when it made the offer. If the sender's own network changed after that, no route may come of it, and the deadline ends the recovery as before. An offer made after the change is a new one, as before. Candidates that the sender's page finds after it applied the answer can be lost too, when its socket dies just then: no offer waits any more, so nothing is sent again. In WebKit the sender then stayed on its old route in both of 2 runs.
- Checks: `packages/transfer/src/peer.test.ts`, "the restart-offer that waits is sent again, the same one, on a rejoined and once the sender's socket is back", and `packages/transfer/src/sender-controller.test.ts`, "a taken-back attempt's peer hears that the socket is back, and not from the token's arming". No browser test cuts a socket after the route has dropped.
