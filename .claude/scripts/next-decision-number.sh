#!/bin/sh
# FID-809: prints the next free decision record number, one above the highest
# on origin/main, in any open pull request and in any local worktree, so two
# pull requests open at once don't take the same number.
set -eu
git fetch -q origin main
{
  git ls-tree --name-only origin/main docs/decisions/
  gh pr list --state open --limit 200 --json files --jq '.[].files[].path'
  git worktree list --porcelain | sed -n 's/^worktree //p' | while read -r tree; do
    ls "$tree/docs/decisions" 2>/dev/null || true
  done
} | sed -n 's#^\(docs/decisions/\)\{0,1\}\([0-9]\{4\}\)-.*\.md$#\2#p' |
  sort -n | tail -1 | awk '{ printf "%04d\n", $1 + 1 }'
