#!/usr/bin/env bash
# Checks packageManager's sha512 itself, because pnpm/action-setup, npm and pnpm all ignore it.
set -euo pipefail
manager=$(jq -r .packageManager package.json)
[[ $manager =~ ^pnpm@([0-9]+\.[0-9]+\.[0-9]+)\+sha512\.([0-9a-f]{128})$ ]] ||
  { echo "::error::packageManager is not pnpm@X.Y.Z+sha512.<128 hex digits>"; exit 1; }
version=${BASH_REMATCH[1]}
sum=${BASH_REMATCH[2]}
dir=$RUNNER_TEMP/pnpm
mkdir -p "$dir/bin"
curl -fsSL --retry 3 -o "$dir/pnpm.tgz" "https://registry.npmjs.org/pnpm/-/pnpm-$version.tgz"
echo "$sum  $dir/pnpm.tgz" | shasum -a 512 -c - ||
  { echo "::error::pnpm $version is not the one packageManager's sha512 names"; exit 1; }
tar -xzf "$dir/pnpm.tgz" -C "$dir"
ln -s ../package/bin/pnpm.mjs "$dir/bin/pnpm"
echo "$dir/bin" >>"$GITHUB_PATH"
