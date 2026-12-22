# 0161: Checking the shape of a page's signaling frames

- Status: Accepted
- Date: 2026-12-21
- Linear: FID-584
- Features: leaks

This record amends 0049 (`0049-record-the-commands-signaling.md`) and, through 0049's "Replacements to 0001", 0001 (`0001-e2e-tests-and-leak-model.md`), so `docs/invariant-exceptions.md` lists it with the records 0001 is read with. Read the last bullet of 0049's "The shape check" in "Decision", the last sentence of the replacement under its "Replacements to 0001", and its third bullet under "Consequences" with the replacements under "Replacements to 0049" below. Read 0049 with this one.

## Context

- 0001's row "Signaling frames" asks for a shape check against `@fidant/protocol` on recorded signaling frames. 0049 built it in `apps/e2e/src/leaks/shape.ts` and ran it only on logs that opt in, the command's. A page's frames, recorded by `apps/e2e/src/recorder.ts`, got none, so a regression that put a file name or plaintext SDP into a page's signaling message passed every spec unless a watched canary matched it.
- Some specs act as a hostile server on purpose: `tamperSignal` and `holdSignal` in `apps/e2e/src/interpose.ts` change, drop, hold or forge a page's signaling messages, and `apps/e2e/tests/leaks.spec.ts` sends frames of its own on a page's socket. The recorder sees a page's frames on the wire, as the server sends and receives them: what the page sends after a route's edit, what the server sends before one, and nothing a route forges for the page.

## Options considered

- Opt out per actor, as the command's log opts in. Every frame of that actor, its genuine ones included, would skip the check for the whole test, so a regression in them would pass.
- Opt out per test, as `expectLeaks()` does for findings. Narrower, but a test that sends one malformed frame would skip the check on every frame of every actor.
- Opt out per frame: the test names the exact text of each frame it sends malformed on purpose, and only frames with that text skip the check.

## Decision

- Every page's log gets the shape check. `Recorder` passes a shape rule without `sends`, which allows every message type `parseClientMessage` accepts, because a page may host links and join them. A sent frame must still parse as a client message, a received one as a server message, and every relay message's `data` must read as sealed, as 0049 says.
- The opt-out is per frame: `leaks.expectMalformedFrame(payload)`, called at the place that sends the frame. A recorded `/signal` frame whose text is exactly `payload` gets no shape check in that test. Every other frame, of the same actor or another, still does.
- No spec that uses `tamperSignal` or `holdSignal` needs it today: their routes change what the server sent before the page gets it, drop or hold the page's messages, or forge messages that never reach the wire, so every recorded frame is one that the page or the server really sent.
- `apps/e2e/tests/leaks.spec.ts` sends, from a page, a relay message whose data is JSON, checks that `leaks.check()` reports it as a shape violation, and that naming that frame clears the report.

### Replacements to 0049

- The last bullet of "The shape check" reads: "Only logs that opt in get the check: the command's, with `sends` set to `host`, `relay`, `refuse` and `path`, and every page's, with no `sends`, so with every type the server accepts (0161)."
- In "Replacements to 0001", the last sentence of the replacement for the row "Signaling frames", "Today only the command's log opts in; a page's frames get no shape check yet (FID-584).", reads: "The command's log and every page's opt in. A test that sends a malformed frame on purpose names its exact text, and only that frame skips the check (0161)."
- In "The shape check", "of a type the rule's `sends` lists" reads: "of a type the rule's `sends` lists, when it has one (0161)".
- In "Replacements to 0001", "and only the types that side sends" in the replacement for the row "Signaling frames" reads: "and, where a log's rule lists them, only the types that side sends (0161)".
- The third bullet under "Consequences" reads: "The shape check runs on the command's log and on every page's (0161)."

## Consequences

- A page's malformed signaling frame fails its test, even under `expectLeaks()`, as the command's does.
- A message that a route forges for the page never reaches the wire, so the recorder doesn't see it and it gets no check. The page's answer to it does.
- A page's rule doesn't know whether the page acts as a sender or a recipient, so a type that only the other role sends passes it.
- What counts as a leak doesn't change, and no app code changes, so `docs/how-fidant-works.md` and its paths and traces don't change.
