#!/bin/sh
# Jornada container entrypoint.
#
# Default (no arguments): apply database migrations (core + modules), then
# start the API server, which also serves the web app (WEB_DIST_DIR).
#
# With arguments: run that command instead, without migrations. Examples:
#   docker compose run --rm --no-deps app node dist/scripts/generate-vapid.js
#   docker compose exec app node dist/scripts/create-platform-admin.js
#
# Environment:
#   RUN_MIGRATIONS=false     skip migrations on start (default: true)
#   MIGRATE_MAX_ATTEMPTS=10  retries while the database is still starting
set -eu

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  max_attempts="${MIGRATE_MAX_ATTEMPTS:-10}"
  attempt=1
  echo "[entrypoint] Aplicando migrações do banco de dados..."
  until node dist/scripts/migrate.js; do
    if [ "$attempt" -ge "$max_attempts" ]; then
      echo "[entrypoint] ERRO: migrações falharam após ${attempt} tentativas." >&2
      exit 1
    fi
    echo "[entrypoint] Migração falhou (tentativa ${attempt}/${max_attempts}). Nova tentativa em 5s..." >&2
    attempt=$((attempt + 1))
    sleep 5
  done
  echo "[entrypoint] Migrações aplicadas."
fi

echo "[entrypoint] Iniciando o servidor na porta ${PORT:-3000}..."
exec node dist/server.js
