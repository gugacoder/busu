# syntax=docker/dockerfile:1

# ---- build: all deps, build the web front ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY apps ./apps
RUN npm run build:web

# ---- deps: production dependencies of the server only ----
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace apps/server --include-workspace-root=false \
 && npm cache clean --force

# ---- runtime ----
FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    CACHE_DIR=/data/cache \
    DATA_DIR=/data/accounts
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY apps/server/test/fixtures/mobilibus apps/server/test/fixtures/mobilibus
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data/cache /data/accounts && chown -R node:node /data
USER node
VOLUME /data/cache /data/accounts
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
WORKDIR /app/apps/server
CMD ["node", "src/node.ts"]
