#!/usr/bin/env bash
# Reinicia backend (4000) y frontend (3000) en local: detiene lo que escuche en esos puertos,
# compila y levanta ambos en segundo plano. Registros: backend.log y frontend.log.
set -e
cd "$(dirname "$0")"
powershell -NoProfile -Command "foreach (\$p in 3000,4000) { Get-NetTCPConnection -LocalPort \$p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force } }; exit 0"
(cd backend && npx nest build)
(cd frontend && npx next build >/dev/null)
(cd backend && set -a && . ./.env && set +a && nohup node dist/main.js > ../backend.log 2>&1 &)
(cd frontend && nohup npx next start -p 3000 > ../frontend.log 2>&1 &)
for i in $(seq 1 60); do
  curl -s -o /dev/null http://127.0.0.1:4000/api/catalogo && curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/login | grep -q 200 && break
  sleep 1
done
echo "Backend: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/api/auth/me) (401 esperado) · Frontend: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/login)"
