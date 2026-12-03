# The `fidant` command at a site address (cli-a1 in compose.yaml). It runs apps/cli from the
# repository, mounted read-only, so the only thing built here is node-datachannel's native prebuild
# for Linux, which the host's install lacks on macOS. node-datachannel's loader finds it by walking
# up from the repository's copy to /node_modules.
# The image networks/node/Dockerfile pins, passed in by compose.yaml, so the two move together.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /opt/ndc
# The version must match apps/cli/package.json's node-datachannel, and each sum the sha512 that
# pnpm-lock.yaml records for that architecture's prebuild (src/stack/networks.test.ts checks both).
# npm pack fetches the tarball, the build stops unless its sha512 is the lockfile's, and npm installs
# that same file, which has no dependencies, without running its scripts.
RUN a=$(uname -m); case $a in \
    x86_64) a=x64; sum=sha512-NUTbne64++ZxwEJ9uppAAmYnFAfJAggf7gboioPdhr13P17GTQRCUgmipYrh1V0D4333x6NCBZyQaNv0n4WmpQ==;; \
    aarch64) a=arm64; sum=sha512-phMRjx8NEfW70i768LCQDEF2C6Q2vtYsS4DPXv/zbb2cJClaU5fjKFQfQ1XBCNIi1ClfpSd3Cl/rn/7SS+paTQ==;; \
    *) echo "no prebuild sum for $a" >&2; exit 1;; \
  esac; \
  f=$(npm pack --silent "@node-datachannel/linux-$a-gnu@0.33.6") \
  && got=$(node -e 'const { createHash } = require("node:crypto"); const { readFileSync } = require("node:fs"); process.stdout.write("sha512-" + createHash("sha512").update(readFileSync(process.argv[1])).digest("base64"))' "$f") \
  && { [ "$got" = "$sum" ] || { echo "$f is $got, not $sum" >&2; exit 1; }; } \
  && npm install --no-save --no-audit --no-fund --ignore-scripts "./$f" \
  && rm "$f" \
  && ln -s /opt/ndc/node_modules /node_modules
