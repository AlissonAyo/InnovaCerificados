# Respaldos PULL-ONLY (Zona 6): este contenedor inicia las copias; la BD y el S3 no tienen acceso al volumen
# de respaldos. Base de PostgreSQL 16 (pg_dump/pg_restore de la misma versión) + Node para el cliente S3.
FROM postgres:16.4-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY respaldo.js ./
RUN mkdir -p /respaldos && chown postgres /respaldos
USER postgres
ENTRYPOINT ["node", "respaldo.js"]
CMD ["programado"]
