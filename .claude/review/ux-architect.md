Read by the `fidant-workflow:ux-architect` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- Scope: the send and receive flows in `apps/web/src`. The `fidant` command has its own pages, `/how/cli` (how it works) and `/apps/cli` (a short pitch).
- **Flow states.** Each step has one clear primary action. Every reachable state (waiting, connecting, transferring, done, failed) has a designed screen with a way to retry or start over.
- **Honest trust signals.** No "verified" before BankID completes, no "end-to-end encrypted" on a path that is not, no "delivered" before the recipient has the whole file. Verified and unverified transfers look clearly different.
- **The link is the secret.** The UI is accurate about what the link grants and who can use it, and the copy action copies the full link, fragment included.
- **Delivery constraints.** If the transfer needs both people online or the sender's tab open, the UI says so before it matters, and a closed tab or dropped connection leads to a recoverable state.
- **Invariants in the design.** The Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say which data may go where. A flow must not need the server to know file names or metadata: the recipient learns the file name from the encrypted transfer. Flag designs that put names or keys in a query string or path instead of the fragment, or that store a key to "resume later". Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
- **CSS.** Colours, spacing, type sizes and radii come from custom properties on `:root`. A dark scheme follows `prefers-color-scheme` by redefining the same tokens. Styles ship as files in the Vite bundle, because the server's CSP blocks remote fonts, CDN stylesheets and inline `<style>` blocks.
- **Layout.** Mobile first: recipients often open links on a phone, so every screen works at 320 CSS px without horizontal scroll.
