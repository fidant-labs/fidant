# Claude Code plugins

The project enables superpowers (pinned by Anthropic's marketplace), ponytail (pinned to a reviewed upstream commit in `.claude/settings.json`) and `fidant-workflow` (pinned to a commit of the private repository `fidant-labs/claude-plugins`, `docs/decisions/0083-shared-claude-plugins.md`). `ponytail@ponytail: false` turns off a personal unpinned install of ponytail in this repo. A maintainer runs every `claude plugin` command below in their own terminal, never in a Claude Code session's Bash, because a session acting as the App reaches no repository but this one.

## Installing the plugins in a clone

1. Trust the folder and start one Claude Code session in the repo. It registers the `fidant-tools` marketplace.
2. Install ponytail once per clone: `claude plugin install ponytail@fidant-tools --scope project`. The install rewrites `.claude/settings.json` without changing its meaning; discard that with `git restore .claude/settings.json`.
3. Installing `fidant-workflow` needs GitHub access to `fidant-labs/claude-plugins`: an SSH key GitHub accepts, or `gh auth setup-git` with `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`. Install it once per clone with `claude plugin install fidant-workflow@fidant-tools --scope project` and restart; the install also loads in the clone's worktrees.

Outside contributors can't install `fidant-workflow`, and `Claude review` reviews a pull request as Merging in `AGENTS.md` says, whether or not its author ran the plugin.

## Moving the ponytail pin

Claude Code caches an installed plugin by its version string, so a pin moved to a commit with the same version keeps running the old code. Move it only in a reviewed pull request, only to a commit whose plugin version changed, and only to a commit on upstream `main`: `gh api repos/DietrichGebert/ponytail/compare/main...<sha> --jq .status` must print `behind` or `identical`. The pull request body carries `claude plugin update ponytail@fidant-tools`, which each machine runs after the merge and after steps 1 and 2 below.

## Moving the fidant-workflow pin

The pull request follows Merging in `AGENTS.md`. The plugin's `plugin.json` has no version, so its version is the pinned sha and the ponytail trap above doesn't apply: every pin move is an update. After the merge, each machine runs, in order:

1. `git pull --ff-only` in the main checkout, which holds the pin.
2. Start one new Claude Code session there and close it with `/exit`. A session's start reads the new pin from `.claude/settings.json`. On 2026-12-27 `claude plugin marketplace update` left the old pin in place, unlike in 0083's test.
3. `claude plugin update fidant-workflow@fidant-tools --scope project`. It must print the new sha's first 12 characters. If it says that the old version is the latest, do step 2 again.
4. Restart each open session, or run `/reload-plugins` in it, before its next `review-gate mark`.
