Read by the `fidant-workflow:software-architect` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

Read the Layout section of `AGENTS.md` and `docs/decisions/` for the shape of the system.

- The trust boundary is the architecture. Encryption happens in the browser, or in the CLI on the sender's computer, or on a CI runner the sender runs it on (0063), when it sends the file itself. Decryption happens in the recipient's browser, or, with `fidant request`, in the CLI on the machine the requester runs it on: their computer, a CI runner or an AI agent's sandbox (0106). The Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say what may go where. Outside those places, a design that needs the server, a relay, a database or email to see file content, file names, file metadata or keys, or that persists, transmits or derives keys, breaks the product. Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
- Packages: code moves to `packages/*` only when a second consumer exists. Workspace packages export TypeScript source (`"exports": { ".": "./src/index.ts" }`) with no build step; a package that adds a build step or exports a `dist` breaks that pattern.
- Dependency direction: core logic (crypto, transfer protocol, receipts, audit log) lives in `packages/*` (`packages/transfer` for the transfer core) and does not import Preact, the DOM, `node:http` or a database client. `packages/*` never imports from `apps/*`, and apps share code through `packages/*`.
- Parity: the send page (`apps/web`) and the CLI (`apps/cli`) are two senders on one core and stay on par (`AGENTS.md`, Conventions).
- Infrastructure: a database, storage, relay or external service is added only when a feature needs it, and it must run fully local for tests and demos with no internet.
- Reversibility: flag a change to a persisted or signed format (receipt, audit log entry, key encoding in the fragment, transfer link, frames, signaling messages) that makes existing ones unreadable or unverifiable, or breaks a released CLI (`docs/decisions/0055-installed-command-version-skew.md`).
