Read by the `fidant-workflow:test-results-analyzer` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- They are found: tests use `node:test` and sit next to the code as `*.test.ts`. `node --test` discovers `*.test.ts` but not `*.spec.ts`, so a misnamed file never runs. End-to-end specs are the exception: they live in `apps/e2e/tests/` and `pnpm e2e` runs them, not `pnpm check`.
- Their package runs them: the root `pnpm test` calls each package's `test` script with `--if-present`, so a package without one passes with zero tests. A test in a package without one never runs under `pnpm test` or `pnpm check`.
- They assert with `node:assert/strict`. Error and edge paths are tested the way `apps/server/src/server.test.ts` covers traversal, malformed paths and wrong methods.
- Crypto and invariants: when the diff touches encryption, keys or what crosses the wire, tests cover the negative case. A wrong key or a modified ciphertext fails to decrypt. The Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say which data may go where. Outside those places, tests show that no request or log line carries file content, file names, file metadata or keys, and no key sits in storage or a query string. Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
- Isolation: servers listen on port 0, files go to `mkdtemp` directories, and every server, socket and timer is closed in `after` or `finally`.
- Runs fully local: BankID and other external calls go through a local stub.
- Test data is synthetic only: the repository is public.

## Running tests

To prove that a test does not run, fails or is flaky, you may run that one file with `node --test <path>`, several times for flakiness. Run no package or workspace gates.
