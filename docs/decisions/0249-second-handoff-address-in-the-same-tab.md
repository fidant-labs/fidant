# 0249: Take a second handoff address in the same tab

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1055
- Features: handoff

This record amends 0042 (`0042-single-use-handoff-token.md`), 0052 (`0052-tell-the-command-when-the-page-takes-another-file.md`) and 0099 (`0099-confirm-a-handed-file-on-the-page.md`), which stay Accepted. It changes nothing in what counts as a leak (0001 and the records that amend it): the page sends the CLI nothing it didn't send before, and our server nothing.

## Context

- `fidant browser <file> --no-open` prints an address, `/send/file#local=<port>.<token>`. Opened in a tab that already shows `/send/file`, it changes only the part after `#`, so the browser loads nothing. The page read that part only when it loaded: it said nothing, the CLI waited, and the unused token stayed in the address bar until a reload.

## Options considered

- **Reload the page, as the Request page does for a template link.** A reload loses the sender's name, and what the page holds. With links the browser asks first, and the token stays in the address while it does.
- **Take the new address always, in place of what the page holds.** It would drop files or links the person still needs.
- **Take it in place while nothing has been added, and otherwise keep everything and say so (chosen).**

## Decision

1. The page reads a handoff address when it loads and each time the address changes while the page shows. The token leaves the address bar at once, whatever happens next.
2. **While the page has no file, no secret with text and no link,** it does what it does on a first load. A handoff it is still getting or asking about is dropped first, and that CLI is told, as when the person picks a file.
3. **Otherwise nothing on the page changes.** The page doesn't trade the token, so that CLI keeps waiting and its address still works. The page says: "This page keeps what you've already added, so open the CLI's address in a new tab to send that file." In Safari it says that Safari can't take the file (0048).
4. **"Take the file" is off for the first half second of every question after the page's first,** as the answer buttons are when one safety number replaces another. A click, tap or key press meant for the question before can't take the new file. The page's first question can be answered at once, as before.
5. **The address of the handoff the page already has** only leaves the address bar. A second trade of its token would stop that CLI and lose the file (0042).

### What it amends

- 0042, step 5 under Decision, "The page trades once each time it loads the address": "The page trades once each time it loads the address or the address is opened in its tab, unless it already has something to send or that same handoff (0249)"; the rest of the sentence stays.
- 0052 and 0099, where they list what makes the page drop a handoff (picking a file, adding a secret or a link, starting a new send, answering with another file): the list also has opening another handoff's address in the same tab (0249).

## Consequences

- The CLI doesn't change. The first one says that the send page moved on without the file and exits 1. One whose address was opened but not taken waits until `--wait` runs out, as before.
- It holds only when the tab's path is the address's own. From `/send` or the Swedish `/sv/skicka/fil`, the CLI's address loads the page again, as before: the browser asks first while a link is unfinished, and a chosen file or typed secret without links is lost. That gets an issue of its own.
- Whoever can point the tab at an address could already make the page ask about a file (0047). They still can't make it take one or lose one. A page that is asking can now switch to another file without loading again. Point 4 stops a press already on its way, not a person who doesn't read the new name and size.
- Checks: in `apps/e2e/tests/cli-handoff.spec.ts`, "a second address opened in the same tab is asked about, unless the page has something to send" and "a second address outlives the first one's late answer, a swapped question waits half a second, and a typed secret is kept".
