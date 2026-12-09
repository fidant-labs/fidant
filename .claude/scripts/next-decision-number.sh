#!/bin/sh
# FID-809: prints the next free decision record number, one above the highest
# on origin/main, in any open pull request and in any local worktree, so two
# pull requests open at once don't take the same number.
# Each source runs as its own command, not in a pipeline, so `set -e` stops the
# script when one fails (POSIX sh has no pipefail) instead of printing a number
# that is too low.
set -eu
names=$(mktemp)
trap 'rm -f "$names"' EXIT
git fetch -q origin main
git ls-tree --name-only origin/main docs/decisions/ >>"$names"
prs=$(gh pr list --state open --limit 1000 --json number --jq '.[].number')
for n in $prs; do
  gh api --paginate "repos/{owner}/{repo}/pulls/$n/files" --jq '.[].filename' >>"$names"
done
trees=$(git worktree list --porcelain)
while read -r tree; do
  ls "$tree/docs/decisions" >>"$names" 2>/dev/null || true
done <<EOT
$(printf '%s\n' "$trees" | sed -n 's/^worktree //p')
EOT
last=$(sed -n 's#^\(docs/decisions/\)\{0,1\}\([0-9]\{4\}\)-.*\.md$#\2#p' "$names" | sort -n | tail -1)
[ -n "$last" ] || { echo "next-decision-number: no decision record found" >&2; exit 1; }
echo "$last" | awk '{ printf "%04d\n", $1 + 1 }'
