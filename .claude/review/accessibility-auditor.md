Read by the `fidant-workflow:accessibility-auditor` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- Scope: `apps/web` (Preact, JSX and CSS), and the pages `apps/web/index.html` builds.
- **Page structure.** `apps/web/index.html` sets `lang="en"` and a `<title>`; keep both. Swedish passages in an English page are marked (3.1.2).
- **File picking.** A visible, labelled `<input type="file">`, or a real button that opens it, is always available; drag and drop is never the only way.
- **Transfer status.** Connecting, sending, done and failed are announced through a polite live region. Do not announce every percent. Progress uses `<progress>` with an accessible name. Failures say what went wrong and what to do next (3.3.1, 3.3.3).
- **Share link.** The link field and the copy button have accessible names, and the "copied" confirmation is announced, not only shown.
- **Verified state.** Whether a transfer is BankID-verified, and the receipt status, are conveyed in text, never by colour or an icon alone.
- **BankID, when the diff adds it.** A QR code has a text alternative and a same-device option; expiry is announced and the user can restart (2.2.1).
- **Focus.** The send and receive flows move focus to the new step's heading on each step change.
- **Invariants.** An accessibility change must not put file names or keys into a URL path or query, a log line or anything else the `AGENTS.md` Invariants section forbids.
- Judge impact by whether a keyboard or screen reader user can still send or receive a file.
