#!/usr/bin/env bash
#
# restore.sh — restaura um backup gerado por backup.sh.
#
# Uso:
#   ./deploy/scripts/restore.sh --db /var/backups/jornada/jornada-db-AAAAMMDD-HHMMSS.sql.gz
#   ./deploy/scripts/restore.sh --db <arquivo.sql.gz> --storage <arquivo.tar.gz>
#   ./deploy/scripts/restore.sh --storage <arquivo.tar.gz>
#
# Opções:
#   --db ARQUIVO          dump do banco (.sql.gz) — SUBSTITUI todo o banco atual
#   --storage ARQUIVO     arquivos enviados (.tar.gz) — SUBSTITUI todo o volume storage
#   --yes                 não pede confirmação (cuidado!)
#   --no-safety-backup    não faz o backup de segurança do estado atual antes
#   -h, --help
#
# Passos: confere a integridade dos arquivos → backup de segurança do estado atual →
# para a aplicação → recria o banco e importa o dump (em uma transação) e/ou
# substitui os arquivos → sobe tudo de novo (as migrações rodam na subida) →
# aguarda o healthcheck.
#
# Dica: para restaurar em um servidor NOVO, rode antes o deploy.sh uma vez (para
# construir a imagem e criar os volumes) usando o MESMO deploy/.env do servidor
# antigo — principalmente APP_ENCRYPTION_KEY (tokens do Google) e JWT_SECRET.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

DB_FILE=""
ST_FILE=""
ASSUME_YES=0
SAFETY_BACKUP=1
while [ "$#" -gt 0 ]; do
  case "$1" in
    --db) [ "$#" -ge 2 ] || die "--db requer um arquivo"; DB_FILE="$2"; shift ;;
    --storage) [ "$#" -ge 2 ] || die "--storage requer um arquivo"; ST_FILE="$2"; shift ;;
    --yes|-y) ASSUME_YES=1 ;;
    --no-safety-backup) SAFETY_BACKUP=0 ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opção desconhecida: $1 (use --help)" ;;
  esac
  shift
done

[ -n "$DB_FILE" ] || [ -n "$ST_FILE" ] || { usage; die "Informe --db e/ou --storage."; }

require_docker
require_env_file

# --- Validate inputs --------------------------------------------------------
if [ -n "$DB_FILE" ]; then
  [ -f "$DB_FILE" ] || die "Arquivo não encontrado: $DB_FILE"
  DB_FILE="$(cd "$(dirname "$DB_FILE")" && pwd)/$(basename "$DB_FILE")"
  log "Conferindo $DB_FILE..."
  gzip -t "$DB_FILE" || die "Arquivo do banco corrompido (gzip inválido)."
fi
if [ -n "$ST_FILE" ]; then
  [ -f "$ST_FILE" ] || die "Arquivo não encontrado: $ST_FILE"
  ST_FILE="$(cd "$(dirname "$ST_FILE")" && pwd)/$(basename "$ST_FILE")"
  log "Conferindo $ST_FILE..."
  tar -tzf "$ST_FILE" >/dev/null || die "Arquivo de storage corrompido (tar.gz inválido)."
  first_entry="$(tar -tzf "$ST_FILE" 2>/dev/null | head -n 1 || true)"
  [[ "$first_entry" =~ ^(\./)?storage(/|$) ]] \
    || die "O arquivo não parece um backup do storage gerado pelo backup.sh (esperado: pasta 'storage/')."
  image_exists jornada-app:latest || die "Imagem jornada-app:latest não encontrada. Rode ./deploy/scripts/deploy.sh uma vez antes."
fi

# --- Confirmation -------------------------------------------------------------
if [ "$ASSUME_YES" -ne 1 ]; then
  msg="${C_RED}ATENÇÃO:${C_RESET} esta operação SUBSTITUI os dados atuais:"
  [ -n "$DB_FILE" ] && msg+=$'\n'"  - banco de dados  <- $(basename "$DB_FILE")"
  [ -n "$ST_FILE" ] && msg+=$'\n'"  - arquivos enviados <- $(basename "$ST_FILE")"
  msg+=$'\n'"A aplicação ficará fora do ar durante a restauração."
  confirm "RESTAURAR" "$msg"
fi

# --- Safety backup of the current state ---------------------------------------
if [ "$SAFETY_BACKUP" -eq 1 ]; then
  if service_running db; then
    title "Backup de segurança do estado atual"
    if [ -n "$ST_FILE" ]; then
      "$SCRIPTS_DIR/backup.sh" || die "Backup de segurança falhou. Corrija ou use --no-safety-backup."
    else
      "$SCRIPTS_DIR/backup.sh" --db-only || die "Backup de segurança falhou. Corrija ou use --no-safety-backup."
    fi
  else
    warn "Banco parado: backup de segurança ignorado."
  fi
fi

title "Restaurando"
log "Parando a aplicação..."
compose stop app >/dev/null 2>&1 || true

# --- Database ---------------------------------------------------------------
if [ -n "$DB_FILE" ]; then
  log "Iniciando o banco..."
  compose up -d db >/dev/null
  wait_healthy db 180 || die "O banco não ficou saudável. Veja: ./deploy/scripts/logs.sh db"

  log "Recriando o banco de dados (DROP + CREATE)..."
  # shellcheck disable=SC2016  # variables expand inside the db container
  compose exec -T db sh -c '
    psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres \
      -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE);" \
      -c "CREATE DATABASE \"$POSTGRES_DB\" OWNER \"$POSTGRES_USER\";"'

  log "Importando $(basename "$DB_FILE") (pode levar alguns minutos)..."
  # shellcheck disable=SC2016
  gunzip -c "$DB_FILE" | compose exec -T db sh -c \
    'exec psql -v ON_ERROR_STOP=1 --single-transaction -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null
  ok "Banco restaurado."
fi

# --- Uploaded files ---------------------------------------------------------
if [ -n "$ST_FILE" ]; then
  log "Substituindo os arquivos do volume storage..."
  compose run --rm --no-deps -T --entrypoint sh app -c \
    'find /data/storage -mindepth 1 -delete && tar -xzf - -C /data' < "$ST_FILE"
  ok "Arquivos restaurados."
fi

# --- Start everything again ---------------------------------------------------
log "Subindo os serviços (as migrações rodam automaticamente)..."
compose up -d >/dev/null
if wait_healthy app 300; then
  ok "Restauração concluída. Aplicação saudável."
else
  compose logs --tail=80 app || true
  die "A aplicação não ficou saudável após a restauração. Veja os logs acima."
fi
