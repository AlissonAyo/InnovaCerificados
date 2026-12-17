# Backend NestJS (API y worker de emisión usan la misma imagen; el modo se elige con el comando).
FROM node:22.21-bookworm-slim AS deps
# fonts-dejavu-core: sin fuentes del sistema, la marca de agua del visor seguro no se dibujaría.
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
RUN npx prisma generate

FROM deps AS build
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
COPY scripts ./scripts
COPY test ./test
RUN npx nest build

FROM node:22.21-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fonts-dejavu-core && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10002 app && mkdir -p /app/storage && chown app /app/storage
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/scripts ./scripts
# Fuentes y configuración de TypeScript: los comandos de TI (ts-node) importan módulos de src.
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/package.json ./package.json
USER app
EXPOSE 4000
CMD ["node", "dist/main.js"]
