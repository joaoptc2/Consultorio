#!/usr/bin/env bash
#
# backup.sh — backup do banco (pg_dump) e dos arquivos enviados (volume "storage").
#
# Uso:
#   ./deploy/scripts/backup.sh               # banco + arquivos
#   ./deploy/scripts/backup.sh --db-only     # só o banco (usado antes de cada deploy)
#   ./deploy/scripts/backup.sh --dir /outra/pasta --keep 30
#
# Gera, em BACKUP_DIR:
#   jornada-db-AAAAMMDD-HHMMSS.sql.gz        dump SQL do Postgres (gzip)
#   jornada-storage-AAAAMMDD-HHMMSS.tar.gz   arquivos (exames, fotos, logos, ícones)
#   jornada-AAAAMMDD-HHMMSS.sha256           checksums para conferência
# e apaga backups locais com mais de N dias.
#
# Configuração (variável de ambiente > deploy/.env > padrão):
#   BACKUP_DIR=/var/backups/jornada
#   BACKUP_RETENTION_DAYS=14
#   BACKUP_RCLONE_REMOTE=            ex.: "b2:meu-bucket/jornada" — se definido (e o
#                                    rclone estiver instalado e configurado), copia os
#                                    arquivos para fora do servidor e aplica a mesma
#                                    retenção no destino.
#
# Agendamento diário às 03:30 (crontab -e do usuário de deploy):
#   30 3 * * * /home/deploy/jornada/deploy/scripts/backup.sh >> /home/deploy/backup.log 2>&1
#
# Restauração: ./deploy/scripts/restore.sh --db <arquivo.sql.gz> [--storage <arquivo.tar.gz>]
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

DB_ONLY=0
OPT_DIR=""
OPT_KEEP=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --db-only) DB_ONLY=1 ;;
    --dir) [ "$#" -ge 2 ] || die "--dir requer um caminho"; OPT_DIR="$2"; shift ;;
    --keep) [ "$#" -ge 2 ] || die "--keep requer um número de dias"; OPT_KEEP="$2"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opção desconhecida: $1 (use --help)" ;;
  esac
  shift
done

require_docker
require_env_file

BACKUP_DIR="${OPT_DIR:-$(setting BACKUP_DIR /var/backups/jornada)}"
RETENTION_DAYS="${OPT_KEEP:-$(setting BACKUP_RETENTION_DAYS 14)}"
RCLONE_REMOTE="$(setting BACKUP_RCLONE_REMOTE "")"

[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || die "Retenção inválida: '$RETENTION_DAYS' (use um número de dias)."

umask 077
mkdir -p "$BACKUP_DIR" 2>/dev/null \
  || die "Não foi possível criar $BACKUP_DIR. Crie a pasta (sudo install -d -o $(id -un) $BACKUP_DIR) ou use --dir / BACKUP_DIR."
[ -w "$BACKUP_DIR" ] || die "Sem permissão de escrita em $BACKUP_DIR."

# Only one backup at a time.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$BACKUP_DIR/.backup.lock"
  flock -n 9 || die "Outro backup já está em andamento."
fi

service_running db || die "O serviço 'db' não está rodando (cd deploy && docker compose up -d db)."

TS="$(date +%Y%m%d-%H%M%S)"
DB_FILE="$BACKUP_DIR/jornada-db-$TS.sql.gz"
ST_FILE="$BACKUP_DIR/jornada-storage-$TS.tar.gz"
SUM_FILE="$BACKUP_DIR/jornada-$TS.sha256"
TMP_DB="$DB_FILE.partial"
TMP_ST="$ST_FILE.partial"
trap 'rm -f "$TMP_DB" "$TMP_ST"' EXIT

title "Backup Jornada — $TS"
created=()

# --- Database ---------------------------------------------------------------
log "Exportando o banco de dados (pg_dump)..."
# shellcheck disable=SC2016  # expanded by the shell inside the db container
compose exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' \
  | gzip -6 > "$TMP_DB"
gzip -t "$TMP_DB" || die "Arquivo do banco corrompido."
mv "$TMP_DB" "$DB_FILE"
created+=("$DB_FILE")
ok "Banco: $DB_FILE ($(human_size "$DB_FILE"))"

# --- Uploaded files (storage volume) ------------------------------------------
if [ "$DB_ONLY" -eq 0 ]; then
  log "Compactando os arquivos enviados (volume storage)..."
  # GNU tar exits 1 when a file changes while being read; that is not fatal here.
  # shellcheck disable=SC2016  # expanded by the shell inside the container
  tar_cmd='tar -czf - -C /data storage; rc=$?; [ "$rc" -le 1 ] || exit "$rc"'
  if service_running app; then
    compose exec -T app sh -c "$tar_cmd" > "$TMP_ST"
  elif image_exists jornada-app:latest; then
    compose run --rm --no-deps -T --entrypoint sh app -c "$tar_cmd" > "$TMP_ST"
  else
    die "Serviço 'app' parado e imagem jornada-app:latest inexistente; não há como ler o volume storage. Use --db-only."
  fi
  tar -tzf "$TMP_ST" >/dev/null || die "Arquivo de storage corrompido."
  mv "$TMP_ST" "$ST_FILE"
  created+=("$ST_FILE")
  ok "Arquivos: $ST_FILE ($(human_size "$ST_FILE"))"
fi

# --- Checksums --------------------------------------------------------------
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$BACKUP_DIR" && for f in "${created[@]}"; do sha256sum "$(basename "$f")"; done) > "$SUM_FILE"
  created+=("$SUM_FILE")
fi

# --- Local retention --------------------------------------------------------
log "Removendo backups locais com mais de $RETENTION_DAYS dias..."
removed="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'jornada-*' -mtime +"$RETENTION_DAYS" -print -delete | wc -l)"
ok "Backups antigos removidos: $removed"

# --- Off-site copy (optional) -------------------------------------------------
if [ -n "$RCLONE_REMOTE" ]; then
  if command -v rclone >/dev/null 2>&1; then
    log "Enviando para $RCLONE_REMOTE (rclone)..."
    for f in "${created[@]}"; do
      rclone copy --no-traverse "$f" "$RCLONE_REMOTE"
    done
    rclone delete "$RCLONE_REMOTE" --min-age "${RETENTION_DAYS}d" --include 'jornada-*' \
      || warn "Não foi possível aplicar a retenção no destino remoto."
    ok "Cópia externa concluída."
  else
    warn "BACKUP_RCLONE_REMOTE definido, mas o rclone não está instalado (sudo apt install rclone && rclone config)."
  fi
fi

ok "Backup concluído em $BACKUP_DIR"
