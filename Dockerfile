# syntax=docker/dockerfile:1

FROM node:24-slim AS builder
WORKDIR /src

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/cli/package.json packages/cli/package.json
COPY packages/client/package.json packages/client/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/desktop/package.json packages/desktop/package.json
COPY packages/mcp/package.json packages/mcp/package.json
COPY packages/runtime/package.json packages/runtime/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/storage/package.json packages/storage/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY website/package.json website/package.json

# Skip optional desktop Electron binary download inside the server image build.
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY packages ./packages
COPY scripts/build-package.mjs ./scripts/build-package.mjs
COPY workflows ./workflows

RUN pnpm --filter @interlock/ui build && node scripts/build-package.mjs

FROM node:24-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data /workdir \
  && chmod 700 /data \
  && chown -R node:node /data /workdir /app

COPY --from=builder --chown=node:node /src/package.json /app/package.json
COPY --from=builder --chown=node:node /src/dist /app/dist
COPY --from=builder --chown=node:node /src/workflows /app/workflows

RUN ln -s /app/dist/cli.js /usr/local/bin/interlock

USER node

ENV NODE_ENV=production \
    INTERLOCK_HOST=0.0.0.0 \
    INTERLOCK_PORT=4310 \
    INTERLOCK_DATA_DIR=/data \
    INTERLOCK_WORKDIR=/workdir

VOLUME ["/data"]
EXPOSE 4310

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.INTERLOCK_PORT || 4310) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["node", "/app/dist/cli.js"]
