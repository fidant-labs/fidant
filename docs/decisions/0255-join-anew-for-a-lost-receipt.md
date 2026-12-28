# 0255: Join anew for a group's sender whose receipt was lost

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1069
- Features: request, signaling, cli, recovery

This record amends 0118 (`0118-concurrent-group-senders.md`), 0124 (`0124-hold-a-delivered-group-pairing.md`), 0128 (`0128-cli-group-request.md`), 0218 (`0218-line-up-a-group-links-senders.md`) and 0254 (`0254-pair-a-closed-links-join-after-turn.md`), which keep their status. No message, field or log event is added, and no exception to the leak model is added or widened. The server can tell a little more: a new `join` in place of a parked one, about a second after a refusal with `turn`, very likely means that this pairing's submission had arrived whole. A pairing that was cut for stalling holds its socket too (0125), but gets no new `join`. That is metadata about when a link was used, not a leak by 0001.

## Context

- When RECEIPT is lost, `fidant submit` refuses the attempt with `turn`, which asks the same recipient to join again (0050). The server keeps the sender for that `join` for up to 30 s, and leaves the `join` that a group's page has parked beside it (0118 point 2).
- But the page has the whole submission. That pairing is over for it, so it never joins again. While the link collects, `fidant submit` waited the full 30 s after every lost receipt that it noticed while the page still held that pairing's socket (0124). Then it was paired with the parked `join`, sent everything again and heard "delivered", and the page listed it once (0235). In a browser test the command ended 31 s after the page had listed the submission.
- The page hears the refusal on the socket it holds, and did nothing with it.
- The submit page refuses with `drop`, so the server pairs it with the parked `join` at once.

## Options considered

- **The page joins anew, in place of its parked `join`, and takes the submission again as before (chosen).** The server gives a new group `join` the first free sender in line at once, and one that refused with `turn` goes first (0218 point 3). Only the requester's side changes.
- **The page joins anew and answers with the closed marker, so nothing is sent twice.** The marker names the latest answer the page has (0236). A sender whose own answer isn't that one takes it as "this link has closed" and stops, which is untrue while the link collects. A released `fidant submit` ignores the marker and would send again anyway. A marker of its own needs both senders to learn it, and saves at most 32 MiB for each lost receipt.
- **The page replaces its parked `join` as soon as the refusal comes.** With other senders in line, that `join` is often being paired at that moment, most often with the very sender that refused, since it goes first in line. Closing it puts that sender last. With 6 to 9 senders it did so in 25 of 26 runs.
- **A field that tells the server that this recipient won't be back.** It changes the protocol for something the page can already do.
- **The server pairs the parked `join` at once after any `turn`.** It could take a sender from the recipient that is about to join again, for our relay or to continue (0118).
- **`fidant submit` refuses with `drop` once it has sent everything.** Released CLIs wouldn't get it, and on a link for one person a recipient that lacks the end couldn't continue by itself (0254).
- **`fidant submit` only says what it waits for.** The wait stays.

## Decision

1. **When.** A group's page, or `fidant request --group`, holds the socket of a pairing whose submission was delivered (0124). When the server passes on a `refused` with `turn` there, the sender never got RECEIPT. The page closes that socket. If the attempt it has parked is still waiting for its `joined` 1 s later, the page puts a new attempt with its own `join` in its place. After any other ending it does nothing new, and nothing happens once the link stopped, is full or is removed.
2. **Why it waits.** A `join` that the server got after the refusal has taken the sender already, and its `joined` may be on its way. One that is still waiting after 1 s was parked before the refusal, and the server would leave the sender alone for 30 s.
3. **What follows is as before.** The sender is paired, proves its key, and sends its submission again. The page checks it, answers with RECEIPT and lists it once (0235). Nothing tells a sender that something arrived but a RECEIPT for what it just sent.
4. **The caps stay.** The new attempt takes the parked one's place, so the card still has one parked `join`, at most 4 pairings and the same memory. A card with no parked `join`, because 4 senders are paired or for want of room, parks one when it has room again, and that one gets the sender at once too. When the link is full but another sender is still paired, the sender waits until the link closes. Then a page tells it that its submission was delivered (0236). `fidant request --group` ends when it is full, so there nobody answers, and `fidant submit` says after its `--wait` that the submission may have arrived. That was so before this record too.

### What it amends

- 0118, point 2, "the refused guest joins again at once for the relay its sender granted": a group's page whose submission was delivered sends a new `join` from another attempt instead (0255).
- 0124, point 2, "The card closes the held socket at `host-gone`, or after 5 s": also at `refused` with `turn`, when the submission was delivered (0255).
- 0128, point 2, "parks a new receiver once the last one is paired": also in place of the parked one, as in point 1 above (0255).
- 0218, point 3, "The sender that just allowed our relay goes first, so the page's new `join` comes back to it" and "The parked `join` still leaves it alone for `takeoverMs`": the same, and after a delivery the new `join` that comes back to it is another attempt's, sent in place of the parked one (0255).
- 0254, Consequences, "`fidant submit` still waits the 30 s after a lost receipt": only with a requester's page or CLI from before this record.

## Consequences

- `fidant submit` hears "delivered" about two seconds after a lost receipt: the whole browser test took 3.1 s at the median and 3.9 s at most in 100 runs, eight at a time. In a group of 6 or 9 senders, with 60 ms added each way, the sender is paired again about 0.1 s after its refusal, and none of 12 runs with a page and 3 with `fidant request --group` cut that pairing. It works with released CLIs, since the sender doesn't change; 0.28.0 was tried. With a page that was open before this, or a released `fidant request --group`, it waits up to 30 s as before.
- The submission still crosses twice.
- With other senders in line, the parked `join` is paired by itself, and nothing is replaced. A pairing that has just begun is cut only when its `joined` is still on its way as the 1 s is up: when it takes more than 1 s to arrive, or when a sender comes to the idle link in the moment before. That sender then goes last in line, and is still received.
- If two senders of one card refuse with `turn` in the same moment, the new `join` can get the one that waits for another of the card's attempts, which then gets the other one. Any `join` the card sends in that moment could already do that. Each sender still proves its own key and is received whole.
- For the few round trips between the old `join` and the new one, a sender that comes to the link can get `already-hosted`, and asks again after 5 s.
- Someone with only the link's ID gains nothing. They could take a sender by joining right after its refusal before too, and now have about a second for it instead of 30.
- Someone with the whole link can deliver, refuse with `turn` and be paired again after about a second instead of 30, as often as they like, since the same answer again takes no place on the link (0235). Each round costs the card one more socket and one submission to check. With others in line it changes nothing: they come first after a second refusal in a row (0218 point 3), and no `join` is replaced.
- Checks: `packages/transfer/src/receiver-controller.test.ts`, the tests that name 0255, for a parked `join` that stays parked, one that is paired before or after the refusal, a link that stopped, another refusal and a declined submission; `apps/cli/src/collector.test.ts`, "a sender whose receipt was lost gets a new join, unless the parked one is being paired"; `apps/e2e/tests/request.spec.ts`, "fidant submit whose receipt was lost is paired again at once while the link still collects".
