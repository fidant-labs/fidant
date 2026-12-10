Read by the `fidant-workflow:reality-checker` agent as its repo notes, as this file stands at the merge base.

## Explicit rules in Fidant

Findings cite the Invariants and Conventions sections of `AGENTS.md` most, and `CLAUDE.md`. Read `docs/invariant-exceptions.md`, which the Invariants section points to, too. A change that stays inside an exception is not a violation; a diff that adds or widens an exception is. Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
