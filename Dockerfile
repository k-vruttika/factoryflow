# Production image: the API serving the built web client on one origin (Render, or any Docker
# host). Build: docker build -t factoryflow .   Run: see README "Deploy".
# Sentry for the browser is optional and baked in at build time: --build-arg VITE_SENTRY_DSN=...

# ---- build the web client ----
FROM node:22-alpine AS client
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
COPY packages/sim-engine/package.json packages/sim-engine/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY apps/client apps/client
ARG VITE_SENTRY_DSN=
ARG VITE_SENTRY_ENVIRONMENT=production
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN VITE_SENTRY_ENVIRONMENT=$VITE_SENTRY_ENVIRONMENT
RUN npm run build -w @factoryflow/client

# ---- runtime: server production dependencies only ----
FROM node:22-alpine
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
COPY packages/shared/package.json packages/shared/
COPY packages/sim-engine/package.json packages/sim-engine/
RUN npm ci --omit=dev --no-audit --no-fund -w @factoryflow/server --include-workspace-root=false \
  && npm cache clean --force
COPY packages packages
COPY apps/server/src apps/server/src
COPY --from=client /app/apps/client/dist apps/client/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/v1/health" > /dev/null || exit 1
CMD ["node", "apps/server/src/server.js"]
