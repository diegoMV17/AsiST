# syntax=docker/dockerfile:1
# Imagen del gateway (F1-T04). Se construye con la raíz del monorepo como contexto porque el
# único package-lock.json vive allí (npm workspaces):
#   docker build -f gateway/Dockerfile -t asist/gateway:local .

# Alpine y no bookworm-slim como el legacy: Trivy encuentra en bookworm un CVE crítico de zlib
# marcado "will_not_fix" por Debian (CVE-2023-45853) y decenas de altos sin parche.
ARG NODE_IMAGE=node:22.23.5-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/observability/package.json packages/observability/
COPY gateway/package.json gateway/
RUN npm ci --workspace=@asist/observability --workspace=@asist/gateway --include-workspace-root=false \
    --ignore-scripts --no-audit --no-fund
COPY packages/observability/tsconfig.json packages/observability/tsconfig.build.json packages/observability/
COPY packages/observability/src packages/observability/src
COPY gateway/tsconfig.json gateway/tsconfig.build.json gateway/
COPY gateway/src gateway/src
RUN npm run build --workspace=@asist/observability && npm run build --workspace=@asist/gateway

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/observability/package.json packages/observability/
COPY gateway/package.json gateway/
RUN npm ci --omit=dev --workspace=@asist/observability --workspace=@asist/gateway --include-workspace-root=false \
    --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    # npm y corepack no se usan en ejecución y arrastran dependencias con avisos (Trivy): fuera.
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
       /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /repo/packages/observability/dist packages/observability/dist
COPY --from=build /repo/gateway/dist gateway/dist
COPY gateway/config gateway/config
WORKDIR /app/gateway
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
