# 0255: Join anew for a group's sender whose receipt was lost

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1069
- Features: request, signaling, cli, recovery

This record amends 0118 (`0118-concurrent-group-senders.md`), 0124 (`0124-hold-a-delivered-group-pairing.md`), 0128 (`0128-cli-group-request.md`) and 0254 (`0254-pair-a-closed-links-join-after-turn.md`), which keep their status. It changes nothing in what counts as a leak: no message, field or log event is added, and the server learns nothing new.

## Context

- When RECEIPT is lost, `fidant submit` refuses the attempt with `turn`, which asks the same recipient to join again (0050). The server keeps the sender for that `join` for up to 30 s, and leaves the `join` that a group's page has parked beside it (0118 point 2).
- But the page has the whole submission. That pairing is over for it, so it never joins again. While the link collects, `fidant submit` waited the full 30 s after every lost receipt that it noticed while the page still held that pairing's socket (0124). Then it was paired with the parked `join`, sent everything again and heard "delivered", and the page listed it once (0235). In a browser test the command ended 31 s after the page had listed the submission.
- The page hears the refusal on the socket it holds, and did nothing with it.
- The submit page refuses with `drop`, so the server pairs it with the parked `join` at once.

## Options considered

- **The page joins anew, in place of its parked `join`, and takes the submission again as before (chosen).** The server gives a new group `join` the first free sender in line at once, and one that refused with `turn` goes first (0218 point 3). Only the requester's side changes.
- **The page joins anew and answers with the closed marker, so nothing is sent twice.** The marker names the latest answer the page has (0236). A sender whose own answer isn't that one takes it as "this link has closed" and stops, which is untrue while the link collects. A released `fidant submit` ignores the marker and would send again anyway. A marker of its own needs both senders to learn it, and saves at most 32 MiB for each lost receipt.
- **A field that tells the server that this recipient won't be back.** It changes the protocol for something the page can already do.
- **The server pairs the parked `join` at once after any `turn`.** It could take a sender from the recipient that is about to join again, for our relay or to continue (0118).
- **`fidant submit` refuses with `drop` once it has sent everything.** Released CLIs wouldn't get it, and on a link for one person a recipient that lacks the end couldn't continue by itself (0254).
- **`fidant submit` only says what it waits for.** The wait stays.

## Decision

1. **When.** A group's page, or `fidant request --group`, holds the socket of a pairing whose submission was delivered (0124). When the server passes on a `refused` with `turn` there, the sender never got RECEIPT. The page closes that socket, and puts a new attempt with its own `join` in place of the one it has parked. After any other ending it does nothing new.
2. **What follows is as before.** The sender is paired, proves its key, and sends its submission again. The page checks it, answers with RECEIPT and lists it once (0235). Nothing tells a sender that something arrived but a RECEIPT for what it just sent.
3. **The caps stay.** The new attempt takes the parked one's place, so the card still has one parked `join`, at most 4 pairings and the same memory. A card with no parked `join`, because 4 senders are paired or for want of room, parks one when it has room again, and that one gets the sender at once too. When the link is full but another sender is still paired, the sender waits until the link closes and then hears of its delivery (0236).

### What it amends

- 0118, point 2, "the refused guest joins again at once for the relay its sender granted": a group's page whose submission was delivered sends a new `join` from another attempt instead (0255).
- 0124, point 2, "The card closes the held socket at `host-gone`, or after 5 s": also at `refused` with `turn`, when the submission was delivered (0255).
- 0128, point 2, "parks a new receiver once the last one is paired": also in place of the parked one, as in point 1 above (0255).
- 0254, Consequences, "`fidant submit` still waits the 30 s after a lost receipt": only with a requester's page or CLI from before this record.

## Consequences

- `fidant submit` hears "delivered" within a second or two of a lost receipt: the whole browser test took at most 2.6 s in 100 runs, eight at a time. It works with released CLIs, since the sender doesn't change; 0.28.0 was tried. With a page that was open before this, or a released `fidant request --group`, it waits up to 30 s as before.
- The submission still crosses twice.
- If two senders of one card refuse with `turn` in the same moment, the new `join` can get the one that waits for another of the card's attempts. Any `join` the card sends in that moment could already do that. Each sender still proves its own key and is received whole.
- Someone with the link gains nothing. A sender that delivers and then refuses with `turn` is paired again at once instead of after 30 s, and that holds once per turn (0218 point 3). Anyone who joins the link in the moment after the refusal can still take the sender, as before, but that moment is now much shorter than 30 s.
- Checks: `apps/cli/src/collector.test.ts`, "a sender whose receipt was lost gets a new join at once, in place of the parked one"; `packages/transfer/src/receiver-controller.test.ts`, "a group's offer over its cap is declined before it is taken, and one under it reaches offer", for an ending that delivered nothing; `apps/e2e/tests/request.spec.ts`, "fidant submit whose receipt was lost is paired again at once while the link still collects".
