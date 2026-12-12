# 0147: One receiver for the receive page and the CLI

- Status: Accepted
- Date: 2026-12-12
- Linear: FID-895
- Features: send, request, recovery, cli

This record amends 0106 (`0106-cli-request.md`): read the parts of it that "Replacements" below lists with those replacements, from FID-895's merge. It changes no invariant and nothing in what counts as a leak.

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

## Decision

Option C, in steps: a receiver controller in `packages/transfer/src/receiver-controller.ts`, which the page uses first and the CLI once `fidant receive` (FID-884) has merged.

### What it owns

`createReceiverController(options)` runs the attempts on one link or request, as `sender-controller.ts` runs the senders'. Once the steps below are done, it owns the attempts and their IDs, their sockets, timers and counts, deriving the keys, making the peer, the pin, the part a lost connection kept, the peer that lingers after DECLINE or RECEIPT, the socket a group holds, and why each attempt ended. It sends every signaling message itself. It logs nothing, and the keys stay in the memory of the page or the CLI that made it, as today.

The caller keeps its views and words, its pickers and sinks, the time left, focus, notifications and traces, `holdFile`, and anything stored: the page's session storage for the grant and the gate's token, and the CLI's folder. It passes the signaling URL, on which the controller opens a new socket per attempt, and may pass `onMessage`, the page's trace hook. Tests pass their own `connect` and `createPeer`.

Where the page and `fidant receive` mean the same thing, the controller takes the CLI's names and shapes: its events, the names and defaults of its `delays`, its link and request options and its reasons for an end. The CLI's API isn't final until FID-884 merges, so the CLI's move reads it again then.

### What differs, as options

- `capabilities`: "restarts" sends the same `join` after a stall, keeps resume tokens and restarts ICE, and builds the peer with TURN only after a grant. Without it, the controller never sends a repeated `join`, and the peer has TURN whenever `joined` says `turn`. "email" runs an emailed link's gate and code.
- `certificate`: the page makes one per attempt before the join. The CLI passes none.
- `afterLoss`: "ask" waits for `start()`, the page's Try again. "continue" starts new attempts by itself for 2 minutes after the accept (0133). Where 0017 allows no new connection without a person, "ask" waits and "continue" ends the run.
- `session`: reads and keeps the grant and the gate's token, so the controller never touches storage itself.
- `confirm`, `offer` and `maxOffer`: the safety number, how an offer is taken (the page's cap of 0121, the CLI's question of 0132) and the largest offer.

Code that only the CLI uses lands with the CLI's move, not before: "continue", a peer with TURN from the start, an attempt with no certificate. Until then those options don't exist, and the controller always runs what "restarts" and "email" name, as the page needs.

### What it checks, in this order

1. The attempt ID is made inside the controller, fresh for each attempt.
2. On a request, the sender's key derives the secret and passes the pin before any peer exists. A pinned key is never replaced by another.
3. A sender's safety number with no `confirm` ends the attempt before `receiveFile` runs.
4. A group's offer is checked against its cap before it is taken.
5. Every new attempt the controller starts by itself goes through one function, which holds the counts and limits of 0050, 0131 and 0141. Only `start()` doesn't. Where 0017 allows no new connection without a person, the place that sees the loss decides, as on the page before the move.
6. A `refused` with `turn` starts at most 4 new attempts per `start()`.
7. The key confirmation in `peer.ts` doesn't change.

Unit tests next to the controller check each of these with a fake socket and a fake peer, as `sender-controller.test.ts` does.

### Two ways to close

`close()`, on unmount, ends the attempt but lets a peer that lingers after DECLINE or RECEIPT finish, so RECEIPT still reaches the sender. `closeNow()`, on `pagehide`, closes those too, at once.

### The steps

1. **This pull request (FID-895).** This record, e2e tests that pin how the page answers lost sockets and refusals today, the pure rules in `receive-problem.ts` that decide attempts moved to `packages/transfer` with their tests, and the page's connection half moved into the controller: the socket, the gate, the join, resume, refusals, the sender's key, the peer and the relay. The controller hands the open channel to the page (`onOpen`), which still runs `receiveFile`. The wording helpers stay in the page.
2. **A later pull request** moves the receiving half: the open channel, `receiveFile`, its ends, and the pin, which moves out of `apps/web/src/pages/request/RequestLink.tsx`.
3. **Once `fidant receive` (FID-884) has merged,** `apps/cli/src/receiver.ts` moves onto the controller, with the options only it uses.
4. **Its own pull request** changes `AGENTS.md`'s Layout and Feature parity text for the recipients, because it needs a maintainer's approval.

Each step leaves the user's views, words, timing, focus and wire messages as they were.

### 0117's rule

0117 (Proposed) keeps code that one app alone uses in that app. The controller is code both recipients will share, but from step 1 to step 3 only the page uses it. That is the one exception, and it ends with step 3. If step 3 is dropped, the controller moves back to `apps/web`.

### Replacements

0106 is amended, not superseded, and stays Accepted. Read it with these replacements from FID-895's merge:

| Record | Where it says                                                                                                                                         | Read                                                                                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0106   | "Sharing the receiving code": a shared recipient controller "Rewrites the receive page's loop, with recovery and the relay ask the CLI can't use yet" | The CLI now recovers on a new attempt (0133) and waits while the sender is asked for the relay. The shared controller is chosen, and the differences become options (0147). |
| 0106   | "Decision": "the CLI has its own small attempt loop (`apps/cli/src/receiver.ts`)"                                                                     | The same until the CLI moves onto `packages/transfer/src/receiver-controller.ts`, after `fidant receive` (FID-884) has merged (0147, step 3).                               |

## Consequences

- Each rule that both recipients share ends up in one place, with unit tests, and a fix lands once.
- `ReceivePage.tsx` keeps its views and loses the connection code. Its header comment and the source lists in `docs/how-fidant-works.md` that name it for that logic follow the code in each step.
- The move touches a loop that works. The e2e tests come before it in the same pull request, and no existing assertion is loosened.
- Until step 3, the page and the CLI still have two loops, and a fix to a shared rule still lands in both.
- The CLI's options are designed before the CLI uses them, so step 3 may change the API.
- No message, frame, link or log line changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. `docs/invariant-exceptions.md` doesn't change.
