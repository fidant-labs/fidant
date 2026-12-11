# 0147: One receiver for the receive page and the CLI

- Status: Proposed
- Date: 2026-12-12
- Linear: FID-895
- Features: send, request, recovery, cli

## Context

### What is there

- The receive page runs each attempt in `start`, in `apps/web/src/pages/receive/ReceivePage.tsx`: about 1,100 of the file's 2,100 lines, inside the component. It makes the certificate, opens the socket, gates and joins, takes the sender's key, makes the peer, answers refusals, `host-gone`, a dropped socket and the relay, runs the timers, then runs `receiveFile` and turns its result into a view. The pure rules it asks are in `packages/transfer/src/receive-guards.ts` (moved there by 0106) and `apps/web/src/lib/receive-problem.ts`. No unit test reaches the loop itself; only the e2e specs do.
- The CLI receives in `apps/cli/src/receiver.ts`, a loop of its own, as 0106 chose. `fidant request` uses it (0106, 0133). `fidant receive` (FID-884, not merged yet) adds send links to the same loop.
- The two senders share one wiring, `packages/transfer/src/sender-controller.ts`. The send page and the CLI each make it with their capabilities, and `apps/cli/src/parity.test.ts` checks that neither sends a signaling message itself. The two recipients share only the guards, `receiveFile`, the peer and the keys.
- 0106 weighed a shared recipient controller and kept two loops, because the page's recovery and relay ask were of no use to the CLI then. Since then the CLI continues a dropped file on a new attempt (0133), waits while the sender is asked for the relay, and parks again after a loss before the offer, as the page does (0131, 0133 point 8).

### The same rules, written twice

Both loops do these, each in its own code:

- A fresh attempt ID and a new socket per attempt, and a check that a late message of an older attempt changes nothing.
- 30 s from `joined` until the channel opens.
- `starting` asked again after 1 s (0018), `busy` after 5 s (0074).
- On a request, the sender's key in its first `relay`: derive the secret, check the pin, and only then make the peer, with the signals that came first held until then (`relayRoute`).
- The relay: a stall after `turn-up` waits for the sender. A `refused` with `turn` starts a new attempt, at most 4 times.
- `host-gone`, the server's `error` and a closed socket, with 1 s after a lost peer for a `host-gone` that says the sender left.
- On a one-person request, at most 4 losses in a row park again, and a channel open for 10 s starts the count over (0131).
- The part a lost connection kept, handed to the next attempt's `receiveFile`.
- A group's time to make its offer, its size cap, and the socket it holds until the sender lets go of the link (0124, 0125).
- The call to `receiveFile`, and how its result becomes an end.

A fix to one of them lands in one loop and has to be found and made again in the other.

### What differs on purpose

- **Recovery on the same connection.** The page sends the same `join` again after a stall, keeps the server's resume tokens and restarts ICE (0031, 0033). The CLI can't take a `restart-offer` (0106, FID-718) and keeps no tokens.
- **The relay.** The CLI builds its peer with TURN whenever `joined` says `turn`, because it can't add the relay later (0106). The page does so only after a grant (0019, 0097), which it keeps in the tab's session storage (0098).
- **The certificate.** The page makes each attempt's certificate before it joins, so a browser that can't connect never joins. The CLI's fingerprint comes from its connection, through 0106's probe.
- **After a loss.** Once its own recovery gives up, the page keeps the part and waits for Try again. After the accept, the CLI starts new attempts by itself for 2 minutes (0133). Where 0017 allows no new connection without a person, the page waits for Try again and the CLI ends the run.
- **Only the page.** An emailed link's gate and code (0012, 0030), a new attempt when an open channel stays `connecting` (0141), and a request's choice fields (FID-834).
- **Taking an offer.** The page takes a one-person answer under the cap without a click (0121), unless the requester's typed fingerprint holds it (`holdFile`). The CLI takes each offer at once, or after its question (0132).

## Options considered

### A. Keep it as it is

- For: nothing to move, and nothing that works can break.
- Against: the page's loop stays inside a component that only e2e specs test, and each shared rule stays in two places.

### B. Move the loop to a module in `apps/web`

- For: the component keeps its views, and the loop gets unit tests with a fake socket and a fake peer. The CLI doesn't change. It follows 0117's rule that code one app alone uses stays in that app.
- Against: still two loops, and a fix still has to be copied by hand. A later move to a shared controller would move the same code a second time.

### C. A shared controller in `packages/transfer`, which the CLI also uses

As `sender-controller.ts` is for the senders: one loop, made with options for what differs on purpose.

- For: each rule in one place, tested once. The page and the CLI can't drift, and the parity rule can cover recipients as it covers senders.
- Against: the largest change, to a loop that works, so the e2e specs have to pin today's behaviour before it moves. The CLI's options are designed before the CLI uses them. The work runs over several pull requests.

It can be done in one of two ways:

- **Now, the page and the CLI together.** One loop from the start. But `fidant receive` (FID-884) is rewriting `receiver.ts` meanwhile, so the two would collide, and the CLI's loop isn't final yet. It would be one very large pull request.
- **In steps, the CLI after FID-884.** The page moves first, while the CLI's work goes on, and the CLI moves once `fidant receive` has merged. Until then only the page uses code in `packages/transfer`, which 0117's rule would keep in `apps/web`, and the CLI's move may change the API.
