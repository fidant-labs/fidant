Read by the `fidant-workflow:code-reviewer` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- Contracts: exports from `packages/*` are consumed as TypeScript source by `apps/*`.
- Tests: new or changed behaviour has a `node:test` case in a `*.test.ts` file next to the code.
- Conventions the tooling does not catch: relative imports keep the `.ts` extension (Node runs `.ts` by type stripping, so only erasable syntax: no `enum`, `namespace` or constructor parameter properties); each package declares every dependency it imports; workspace packages are depended on as `workspace:*`, never a version range that pnpm could resolve from the public registry.
- Invariants: the Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say which data may go where. Look in requests, log and `console` calls, storage, error messages, fixtures and tests. Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
