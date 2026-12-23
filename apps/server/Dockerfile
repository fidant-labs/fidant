# Build from the repository root: docker build -f apps/server/Dockerfile .
# Node is .node-version's release, which src/image.test.ts checks.
# The server makes its self-signed certificate with openssl.
FROM node:26.15.0-alpine3.24@sha256:5ad993aa6dbdfde1ee44f2e9d3cfba127e9985815965d4269b7ade77b54a8392 AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY packages/protocol/package.json packages/protocol/
# npm ignores packageManager's sha512, so sha512sum checks it.
RUN manager=$(node -p 'require("./package.json").packageManager') \
  && version=${manager#pnpm@} && version=${version%%+*} \
  && wget -qO /tmp/pnpm.tgz "https://registry.npmjs.org/pnpm/-/pnpm-$version.tgz" \
  && echo "${manager#*+sha512.}  /tmp/pnpm.tgz" | sha512sum -c - \
  && npm install --global /tmp/pnpm.tgz \
  && pnpm install --frozen-lockfile --prod --ignore-scripts --filter @fidant/server...
COPY apps/server/src apps/server/src
COPY apps/server/relays.json apps/server/entrypoint.sh apps/server/
COPY packages/protocol/src packages/protocol/src

FROM node:26.15.0-alpine3.24@sha256:5ad993aa6dbdfde1ee44f2e9d3cfba127e9985815965d4269b7ade77b54a8392
RUN apk add --no-cache openssl && install -d -o node -g node -m 700 /run/fidant
COPY --from=build /app /app
WORKDIR /app
USER node
ENTRYPOINT ["/bin/sh", "/app/apps/server/entrypoint.sh"]
CMD ["node", "apps/server/src/main.ts"]
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
