# 0065: A change of public address is tested behind the nginx stand-in

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-409
- Features: signaling

This record amends 0033 (`0033-signal-socket-takeover.md`). Read it with the replacements under Decision.

## Context

- 0033 says in five places that a real change of address is untested: its assumptions about the reset and about the ICE restart, its Tests section, its replacement for 0031's Consequences, and its own Consequences. It left the test to FID-406.
- FID-406 added `a public address that changes mid-transfer` to `apps/e2e/tests/networks.spec.ts`, which `pnpm e2e:networks` runs in Chromium (`apps/e2e/README.md`). Once bytes have arrived, it moves site B's router to a new public address and flushes its NAT mappings (`renumberSiteB()`), so the recipient's open socket and its peer-to-peer flow go on from the new address. The sender stays where it is.
- The test captures router-b's edge and checks that `alb`, the nginx stand-in for the load balancer (0023), answered the old socket with a reset to the new address, and that signaling and the peer-to-peer flow then left from it. It passes only if the recipient opened a second socket and sent one `resume`, the file arrives verified with no "Try again", each page kept one `RTCPeerConnection` whose ICE password changed, every message names one attempt, and the resume tokens appear only in `resume` frames and never in the signaling log.
- It does not check when the server ends the old socket. Only the router's address changes, so the browser's machine sees no network change and Chromium has no `ERR_NETWORK_CHANGED` to report.
- `docs/how-fidant-works.md` and the `technical` text on /how already say this, so they disagree with 0033. 0033 is Accepted and merged, so it is not rewritten (`docs/decisions/README.md`).
- AWS's load balancer is not in the suite. FID-408 is to check it.

## Options considered

| Option                                         | For                                                                    | Against                                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Leave 0033 as it is                            | Nothing to write.                                                      | 0033 says untested what `pnpm e2e:networks` tests, and disagrees with `docs/how-fidant-works.md`.         |
| Supersede 0033                                 | One record to read.                                                    | The decision itself is unchanged. A new record would repeat all of 0033 to change five lines about tests. |
| Amend the lines about testing in 0033 (chosen) | Changes only what the test settled. 0033's decision stays as accepted. | One more record to read with 0033.                                                                        |

## Decision

0033 is amended as below. Its decision, its other assumptions and its other tests stand. Its assumption that Chromium fails its open WebSockets on `ERR_NETWORK_CHANGED` stays "Not verified": the test changes no address on the browser's machine.

### Replacements to 0033

| Where it says                                                                                                                                                                                                                   | Read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assumptions, the reset: "Not verified, neither behind the suite's nginx stand-in nor behind the AWS load balancer (0023). FID-406 is to add a test in `pnpm e2e:networks` that changes a router's public address mid-transfer." | Seen behind the suite's nginx stand-in: in `a public address that changes mid-transfer` (`pnpm e2e:networks`), `alb` answered the recipient's old socket with a reset to site B's new address. Not verified behind the AWS load balancer (0023); FID-408 is to check it.                                                                                                                                                                                                                             |
| Assumptions, the ICE restart: "Not tested across a changed address until FID-406; 0031's networks test restarts ICE on the same addresses."                                                                                     | Tested in Chromium across a change of the recipient's public address: in `a public address that changes mid-transfer`, each page keeps one `RTCPeerConnection`, its ICE password changes, and the file arrives verified over the new address. The sender's address does not change in that test.                                                                                                                                                                                                     |
| Tests: "A real change of address, with a router that takes a new public address mid-transfer, is FID-406."                                                                                                                      | `a public address that changes mid-transfer` in `apps/e2e/tests/networks.spec.ts`, in `pnpm e2e:networks`, moves site B's router to a new public address mid-transfer and flushes its NAT mappings. It passes when `alb` resets the old socket, the recipient takes its attempt back with one `resume` on a new socket, and the file arrives verified on one connection and one attempt per page, with a new ICE password and no "Try again". It does not check when the server ends the old socket. |
| Replacements to 0031, Consequences: "A real change of address is tested in FID-406."                                                                                                                                            | A change of the recipient's public address is tested in `pnpm e2e:networks` (0065).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Consequences: "Not tested yet: a real change of address, and whether the old socket then ends with a reset behind the load balancer (FID-406). Until then the takeover is tested only with sockets cut inside the browser."     | A change of the recipient's public address behind a NAT router is tested behind the nginx stand-in (0065). Not tested yet: a reset behind AWS's load balancer (FID-408); a real change of network, such as Wi-Fi to mobile data, where the browser's own machine changes address; a change of the sender's address; and when the server ends the old socket after a real change.                                                                                                                     |

## Consequences

- 0033, `docs/how-fidant-works.md` and the `technical` text on /how agree on what is tested.
- The takeover is still untested behind AWS's load balancer, on a real change of network and for the sender's address. FID-408 can amend 0033 again with the load balancer's answer.
