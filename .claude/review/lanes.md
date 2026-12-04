Read by the `fidant-workflow:review-changes` skill: Fidant's reviewer lanes, which replace the plugin's default lane table.

## Lanes

Pass `model` explicitly on every dispatch.

| Lane (`subagent_type`)                                                  | When                                                                                                                                                                                                                                                | Model  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `fidant-workflow:code-reviewer`                                         | always                                                                                                                                                                                                                                              | opus   |
| Over-engineering lane (`fidant-workflow:code-reviewer`, skill's prompt) | always                                                                                                                                                                                                                                              | opus   |
| `fidant-workflow:software-architect`                                    | over 200 lines or 5 files, or a new app, package or module boundary                                                                                                                                                                                 | opus   |
| `fidant-workflow:application-security-engineer`                         | `apps/server`, crypto or key handling, URLs, logging, identity, uploads, anything near the `AGENTS.md` invariants, `.github/workflows/`, anything under `.claude/` or `.agents/`, `.mcp.json`, `skills-lock.json`, `lefthook.yml`, `docs/runbooks/` | opus   |
| `fidant-workflow:backend-architect`                                     | `apps/server` or server-side packages                                                                                                                                                                                                               | opus   |
| `fidant-workflow:frontend-developer`                                    | `apps/web` components or client state                                                                                                                                                                                                               | opus   |
| `fidant-workflow:database-optimizer`                                    | schema, migrations or queries                                                                                                                                                                                                                       | opus   |
| `fidant-workflow:accessibility-auditor`                                 | UI markup or interaction                                                                                                                                                                                                                            | sonnet |
| `fidant-workflow:api-tester`                                            | HTTP routes, signaling or other contracts                                                                                                                                                                                                           | sonnet |
| `fidant-workflow:test-results-analyzer`                                 | test files changed, or production code changed without tests                                                                                                                                                                                        | sonnet |
| `fidant-workflow:ux-architect`                                          | user-facing copy or layout                                                                                                                                                                                                                          | sonnet |
| `fidant-workflow:performance-benchmarker`                               | transfer paths, loops over file data, bundle size                                                                                                                                                                                                   | sonnet |

The verifier is `fidant-workflow:reality-checker` (opus).

**Tiny diff** (under 50 lines or a single file): only `fidant-workflow:code-reviewer`, the over-engineering lane, and `fidant-workflow:application-security-engineer` when its row matches.

**Docs-only diff** (every changed path is `.md` or `.txt`, and none is any `AGENTS.md` or `CLAUDE.md` or under `.claude/` or `docs/runbooks/`): only `fidant-workflow:code-reviewer`, one round, no fix loop beyond it.

## Severity

In a file under `apps/infra/relay/`, any change after deploy replaces the relay box, so lanes rate a minor there `major`; nits stay nits. The fix loop's round-2+ demotion and the verifier's downgrades still apply to that rating.
