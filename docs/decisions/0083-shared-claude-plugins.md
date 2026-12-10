# 0083: Shared Claude Code plugins

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-667
- Features: agents

## Context

The `next-issue` and `review-changes` skills, the reviewer agents they dispatch and the hooks that go with them (the review gate, the block on a pull request behind `main`, the Linear reminder and the session title) lived in this repo, under `.claude/`. A second repo, `fidant-labs/brand`, needs the same workflow (FID-554), and FID-679's session board lives in the same plugin. Copying the files into each repo would let the copies drift, and a fix to one would have to be made by hand in every other.

Most of the workflow is not specific to Fidant. What is specific lived inside the skills and agents: the Linear project, `pnpm check`, the bot reviewer, the relay-removal check, the promote check and each reviewer's Fidant checks.

## Options considered

### Keep a copy in each repo

Each repo keeps its own `.claude/agents/`, skills and scripts. Nothing new to install, and each repo reviews its own copy. Every fix lands once per repo, the copies drift, and FID-679's board would be built twice.

### Vendor a copy with a hash

As `modern-web-guidance` is vendored in `.claude/skills/` at a commit and hash in `skills-lock.json`. The files stay in the repo, so every reviewer reads them, but an update is still a copy per repo, and a vendored copy can't be edited here without breaking its hash, so Fidant's specifics would need a second place anyway.

### One plugin repo, pinned by each repo (chosen)

A repo `fidant-labs/claude-plugins` holds the plugin `fidant-workflow`. Each repo pins it to a commit in its own `.claude/settings.json`, in an inline marketplace of its own (`"source": "settings"`), as a `git-subdir` source. The repo's specifics move out of the plugin into the repo: the `## Agent workflow` section of `AGENTS.md` and `.claude/review/`. A fix lands once, and reaches a repo when a reviewed pull request there moves its pin.

### One shared marketplace name

All repos name their inline marketplace the same, for example `fidant-labs`. Claude Code stores marketplace definitions per user, in `~/.claude/plugins/known_marketplaces.json`, not per repo, so with one name each repo would overwrite the other's definition, and its pin, whenever a session started in it. Each repo uses its own name instead: this repo keeps `fidant-tools`, which already pins ponytail, and brand uses `brand-tools`.

### Public or private plugin repo

A public repo could be installed by anyone, outside contributors and Anthropic's cloud sessions included, with no credentials. It would also publish the workflow and its prompts, and take outside pull requests that need their own review rules. A private repo keeps it to the team, at the cost below. We chose private.

## Decision

- `fidant-labs/claude-plugins` (private) holds `plugins/fidant-workflow`: the two skills, the reviewer agents, the hooks, `bin/review-gate` and FID-679's session board (the `board` skill, `bin/board`, `scripts/board.ts` and `board.html`). Its `README.md` says how a repo adopts, pins and updates it, and its own `AGENTS.md` holds its rules.
- This repo pins it in `.claude/settings.json`, in the `fidant-tools` marketplace next to ponytail: `{"source": "git-subdir", "url": "fidant-labs/claude-plugins", "path": "plugins/fidant-workflow", "sha": "<40-character sha>"}`, and enables `fidant-workflow@fidant-tools`. The skills run as `/fidant-workflow:next-issue` and `/fidant-workflow:review-changes`.
- The plugin's `plugin.json` has no `version`, so its version is the pinned sha and every pin move is an update. The ponytail trap in `CLAUDE.md`, where a moved pin with an unchanged version keeps running the old code, doesn't apply.
- A pin moves only to a commit on `main` of `fidant-labs/claude-plugins`, in a reviewed pull request here whose body links the compare view and the pull requests it brings in (`AGENTS.md`, Merging).
- Fidant's specifics stay here: the `## Agent workflow` section of `AGENTS.md`, `.claude/review/lanes.md` and one `.claude/review/<lane>.md` per reviewer. The skills and reviewers read them as they stand at the merge base, so a pull request can't weaken its own review.
- The production guard, the plugin guard and the formatter hook stay in this repo's `.claude/settings.json`: they are about this repo, not the workflow. The plugin guard (`.claude/scripts/plugin-guard.sh`) denies `gh pr create` and `gh pr new` unless `~/.claude/plugins/installed_plugins.json` shows `fidant-workflow@fidant-tools` installed at the pinned sha, for this checkout or for the user. It matches broadly (any command with `gh`, `pr` and `create` or `new` in that order, also with options between them or in quotes, as the plugin's own gate does), so a command that only mentions them is denied too. It fails closed: an unreadable file or an unreadable pin denies, and with no `jq` it matches the raw hook input and blocks only such commands. It catches a missing install and one at another commit than the pin (it accepts a user install, or a project or local install for the main checkout or for the session's own folder). It does not catch a plugin disabled in settings, or a session not restarted after an install or update, which still runs the old plugin or none. Without it a session with no plugin installed would have no review gate, because the gate is a hook of the plugin.

## Evidence

Observed on Claude Code 2.1.326, 2026-12-04:

- `claude plugin install` of the `git-subdir` entry from the private repo at a sha works over SSH, and installs to `~/.claude/plugins/cache/<marketplace>/fidant-workflow/<12-character sha>-<path hash>`.
- The install record in `~/.claude/plugins/installed_plugins.json` had `"gitCommitSha"` equal to the full 40-character pinned sha and `"version": "<sha12>-<pathhash>"`, which is what the guard compares.
- Moving the sha, then `claude plugin marketplace update` and `claude plugin update fidant-workflow@<marketplace> --scope project`, moved the install to the new sha and asked for a restart.
- A project-scope install recorded for a checkout also loads in sessions started in its git worktrees (`.claude/worktrees/<branch>`), with `.claude/settings.json` committed.
- The agents appear as `fidant-workflow:<name from frontmatter>` and dispatch, and the skills as `fidant-workflow:next-issue` and `fidant-workflow:review-changes`.
- `bin/review-gate` is on the Bash `PATH`, and the plugin's PreToolUse hook blocks a pull request without a mark, next to this repo's hooks.
- A marketplace defined in settings registers only when an interactive session starts in a trusted folder, not through `claude plugin marketplace update`.
- Marketplace definitions are stored per user in `~/.claude/plugins/known_marketplaces.json`.

Claude Code's docs:

- https://code.claude.com/docs/en/plugins/marketplace-reference.md: marketplace and plugin sources, `git-subdir` among them.
- https://code.claude.com/docs/en/plugins/loading.md: how plugins load and update.
- https://code.claude.com/docs/en/plugins/host-marketplace.md: hosting a marketplace, private repos included.
- https://code.claude.com/docs/en/plugins/components.md: skills, agents, hooks and `bin/` in a plugin.

## Consequences

- This public repo depends on a private one. Outside contributors can't install the plugin, and Anthropic's cloud sessions don't get the skills or the review gate. `Claude review` still reviews a pull request as Merging says, whether or not its author ran the plugin.
- CI needs no token for the private repo, because no workflow uses the plugin.
- Every machine that runs the workflow needs GitHub access to `fidant-labs/claude-plugins`: an SSH key, or `gh auth setup-git` with `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`. Each clone installs the plugin once and updates it after a pin move (`CLAUDE.md`).
- A pin move needs a reviewed pull request here and a compare link, because the `Claude review` workflow can't read the private repo to check what the new pin brings in.
- The plugin holds no Fidant specifics. A new thing a skill needs from a repo becomes an optional bullet in the `## Agent workflow` section, with what the skill does without it.
- The pinned plugin already holds FID-679's session board: the `board` skill, `bin/board` on the Bash `PATH`, `scripts/board.ts` and `board.html`. `board` starts a local server on 127.0.0.1 that checks the `Host` and `Origin` of every request and keeps its state in `~/.claude/fidant-board/`. `next-issue` asks the user its decisions through the board from step 2 on. A pin move brings in changes to it too, so the compare diff a maintainer reads covers the board's code, which runs on every machine that installs the plugin.
- `main` of `fidant-labs/claude-plugins` has no branch protection on the current GitHub plan (a private repository on the free plan: rulesets return 403). Being on `main` is not proof of review. The review that counts is the other maintainer reading the full compare diff of a pin move, which this repo's `sensitive-paths` ruleset makes them approve, because `.claude/**` needs a maintainer's approval (`AGENTS.md`, Merging).
- A force-push to `main` there could make a pinned sha unreachable, and installs at that pin would then fail. A forward pin move to a reachable sha recovers it.
- The plugin guard fails closed. While the plugin is missing or at another sha, it denies a command that matches `gh`, `pr` and `create` or `new` in that order, and says which commands fix it. A false positive, such as a command that only mentions it in text, is denied too.
