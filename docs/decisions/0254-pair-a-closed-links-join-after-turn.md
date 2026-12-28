# 0254: Pair a closed link's join at once after a refusal with turn

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1068
- Features: request, signaling, cli, recovery

This record amends 0118 (`0118-concurrent-group-senders.md`), which stays Accepted, in when the server pairs a parked `join` after a refusal with `turn`. It changes nothing in what counts as a leak: no message, field or log event changes, and the server learns nothing new.

## Context

- When a group link's last submission has arrived and its RECEIPT is lost, the requester's page closes the link and sends a `join` with `closed` on a new socket. The sender is paired with it and hears that its submission is there (0236).
- `fidant submit` can't restart ICE, so when its connection is lost it refuses the attempt with `turn`, which asks the same recipient to join again (0050). The server keeps the freed sender for that `join`. A `join` that was already parked gets the sender only after 30 s (0118 point 2).
- The two messages go out within milliseconds of each other. When the refusal comes first, the sender is free and the new `join` pairs with it at once. When the `join` comes first, it is parked, and the sender waits the 30 s for a recipient that won't come. It then hears of its delivery 30 s late, or not at all when its `--wait` ends first. In a browser test with eight runs at a time, about 3 % crossed this way.

## Options considered

- **The server pairs a parked `join` with `closed` at once (chosen).** A page sends `closed` only once the link has stopped collecting and every pairing on it has ended (0227), so no refused recipient of that link is left to join again. The server already knows the field.
- **The page sends the `join` only once its old socket is done.** It keeps that socket until the sender lets go, for up to 5 s (0124), so every sender whose receipt was lost would wait 5 s. Pages that are already open wouldn't get it.
- **The CLI refuses with `drop` once it has sent everything.** Released CLIs wouldn't get it. When the end of a file is lost on the way, a recipient on a send link would have to press "Try again", where `turn` lets it join again by itself.
- **The server frees the sender when the refused recipient's socket closes.** A recipient that joins again closes its old socket too, and the close can arrive before the new `join`. A parked `join` would then get in ahead of it, which 0118 rules out.

## Decision

After a refusal with `turn`, the server pairs the freed sender at once with a parked `join` that carries `closed`, as after any other refusal. Any other parked `join` still waits as 0118 says.

### What it amends

- 0118, point 2, "A refusal with `turn` (0036) is the exception": the same, except when the parked `join` carries `closed` (0254).

## Consequences

- It works with the pages and CLIs that are out already, since only the server changes.
- Someone with the link can park a `join` with `closed` on a link that still collects, and take a sender that was waiting for its own recipient. They could already take it with a new `join` right after the refusal, and any new sender with a parked one (0227 point 3). They can't make a sender believe anything.
- On a group link that still collects, `fidant submit` still waits the 30 s after a lost receipt before it sends its submission again: there the parked `join` can't be told from one that another recipient of the page will need.
- Checks: `apps/server/src/signaling.test.ts`, "pairs a closed group link's join with its sender when it came just before the sender's refusal with turn", and `apps/e2e/tests/request.spec.ts`, "fidant submit whose receipt was lost hears from the closed link that its file, text and pick are there".
