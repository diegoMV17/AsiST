# syntax=docker/dockerfile:1
# Imagen del servidor legacy (F1-T03). Se construye con la raíz del monorepo como contexto
# porque el único package-lock.json vive allí (npm workspaces):
#   docker build -f legacy/servidor/Dockerfile .
# legacy/ está congelado y se borra al cerrar la fase 3: esta imagen solo existe para que el
# gateway pueda enrutarle lo que aún no se ha migrado (strangler fig).

ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
ARG WORKSPACE=@asist/legacy-servidor

FROM ${NODE_IMAGE} AS build
ARG WORKSPACE
WORKDIR /repo
COPY package.json package-lock.json ./
COPY legacy/servidor/package.json legacy/servidor/
RUN npm ci --workspace=${WORKSPACE} --include-workspace-root=false --ignore-scripts --no-audit --no-fund
COPY legacy/servidor/tsconfig.json legacy/servidor/
COPY legacy/servidor/src legacy/servidor/src
RUN npm run build --workspace=${WORKSPACE}

FROM ${NODE_IMAGE} AS runtime
ARG WORKSPACE
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY legacy/servidor/package.json legacy/servidor/
RUN npm ci --omit=dev --workspace=${WORKSPACE} --include-workspace-root=false --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force
COPY --from=build /repo/legacy/servidor/dist legacy/servidor/dist
WORKDIR /app/legacy/servidor
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
