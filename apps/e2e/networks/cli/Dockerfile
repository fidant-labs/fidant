# The `fidant` command at a site address (cli-a1 in compose.yaml). It runs apps/cli from the
# repository, mounted read-only, so the only thing built here is node-datachannel's native prebuild
# for Linux, which the host's install lacks on macOS. node-datachannel's loader finds it by walking
# up from the repository's copy to /node_modules.
# The image networks/node/Dockerfile pins, passed in by compose.yaml, so the two move together.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /opt/ndc
# The version must match apps/cli/package.json's node-datachannel (src/stack/networks.test.ts checks).
RUN a=$(uname -m); case $a in x86_64) a=x64;; aarch64) a=arm64;; esac; \
  npm install --no-save --no-audit --no-fund "@node-datachannel/linux-$a-gnu@0.33.6" \
  && ln -s /opt/ndc/node_modules /node_modules
