#!/usr/bin/env bash
set -uo pipefail

# Fails closed: the review gate is a hook of the fidant-workflow plugin, so a session without the plugin at the pinned commit must not open a pull request.
deny() {
  echo "Blocked: the fidant-workflow plugin is not installed at the commit pinned in .claude/settings.json ($1), so the review gate would not run. Run 'claude plugin marketplace update fidant-tools', then 'claude plugin install fidant-workflow@fidant-tools --scope project' (after a pin move: 'claude plugin update fidant-workflow@fidant-tools --scope project'), then restart the session. If the command only mentions the pull request command in text, pass that text in a file." >&2
  exit 2
}

input=$(cat) || deny "the hook input is unreadable"
# Broad on purpose, like the plugin's review gate: drop quotes and backslashes and read newlines as spaces, then look for gh, pr and create or new in that order. It also blocks a command that only mentions them; that matters only while the plugin is missing. Without jq the raw hook input is matched instead, so a missing jq blocks only pull request creation.
if command -v jq >/dev/null 2>&1; then
  cmd=$(jq -r '.tool_input.command // ""' <<<"$input") || deny "the hook input is not JSON"
else
  cmd=$input
fi
cmd=${cmd//[\"\'\\]/}
cmd=${cmd//$'\n'/ }
[[ $cmd =~ gh.*pr.*(create|new) ]] || exit 0
command -v jq >/dev/null 2>&1 || deny "jq is missing"

settings="${CLAUDE_PROJECT_DIR:-}/.claude/settings.json"
installed="${HOME:-}/.claude/plugins/installed_plugins.json"
pin=$(jq -r '[.extraKnownMarketplaces[]?.source.plugins[]? | select(.name == "fidant-workflow") | .source.sha] | first // empty' "$settings" 2>/dev/null) || deny "$settings is unreadable"
[[ $pin =~ ^[0-9a-f]{40}$ ]] || deny "no pinned sha in $settings"

# A session in a worktree has CLAUDE_PROJECT_DIR set to the worktree; a project-scope install is recorded for the main checkout, or for the worktree itself when it was run there.
common=$(git -C "${CLAUDE_PROJECT_DIR:-.}" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || common=
main=${common%/.git}
[[ $main != "$common" ]] || main=

ok=$(jq -r --arg pin "$pin" --arg main "$main" --arg dir "${CLAUDE_PROJECT_DIR:-}" '
  [.plugins["fidant-workflow@fidant-tools"][]?
   | select(.gitCommitSha == $pin)
   | select(.scope == "user" or ((.scope == "project" or .scope == "local") and (($main != "" and .projectPath == $main) or ($dir != "" and .projectPath == $dir))))]
  | length > 0' "$installed" 2>/dev/null) || deny "$installed is unreadable"
[[ $ok == true ]] || deny "no matching install in $installed"
exit 0
