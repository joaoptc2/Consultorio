#!/usr/bin/env bash
# shellcheck shell=bash
#
# Shared helpers for deploy/scripts/*.sh. This file is sourced, not executed:
#   source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
#
# Provides: paths (DEPLOY_DIR, REPO_DIR, ENV_FILE, COMPOSE_FILE), logging
# (log/ok/warn/die), env_get/env_has (read deploy/.env without executing it),
# compose (docker compose bound to deploy/), app_image, and container helpers.

if [ -n "${JORNADA_LIB_LOADED:-}" ]; then
  return 0
fi
JORNADA_LIB_LOADED=1

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPTS_DIR/.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
ENV_FILE="$DEPLOY_DIR/.env"
COMPOSE_FILE="$DEPLOY_DIR/docker-compose.yml"
export SCRIPTS_DIR DEPLOY_DIR REPO_DIR ENV_FILE COMPOSE_FILE

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_RED=$'\033[31m'; C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'; C_BLUE=$'\033[34m'
else
  C_RESET=''; C_BOLD=''; C_RED=''; C_GREEN=''; C_YELLOW=''; C_BLUE=''
fi

log()  { printf '%s[jornada]%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
ok()   { printf '%s[ok]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s[aviso]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
die()  { printf '%s[erro]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }
title() { printf '\n%s== %s ==%s\n' "$C_BOLD" "$*" "$C_RESET"; }

# require_cmd <command> [hint]
require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Comando '$1' não encontrado. ${2:-}"
}

require_docker() {
  require_cmd docker "Instale o Docker (veja deploy/scripts/install-server.sh)."
  docker compose version >/dev/null 2>&1 \
    || die "Plugin 'docker compose' não encontrado. Instale o pacote docker-compose-plugin."
  docker info >/dev/null 2>&1 \
    || die "Sem acesso ao Docker. O serviço está rodando e o usuário '$(id -un)' está no grupo 'docker'? (após install-server.sh, saia e entre de novo no SSH)"
}

require_env_file() {
  [ -f "$ENV_FILE" ] || die "Arquivo $ENV_FILE não encontrado. Crie com: ./deploy/scripts/init-env.sh --email voce@seudominio.com.br (ou cp deploy/.env.example deploy/.env e preencha)."
}

# env_get <KEY> — prints the value of KEY from deploy/.env (last occurrence
# wins). The file is parsed, never sourced/executed. Surrounding quotes and
# inline comments of unquoted values are removed.
env_get() {
  local key="$1" line value
  [ -f "$ENV_FILE" ] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$ENV_FILE" | tail -n 1 || true)"
  [ -n "$line" ] || return 0
  value="${line#*=}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ "$value" =~ ^\"(.*)\"$ ]] || [[ "$value" =~ ^\'(.*)\'$ ]]; then
    value="${BASH_REMATCH[1]}"
  else
    value="${value%%[[:space:]]#*}"
  fi
  printf '%s' "$value"
}

# env_has <KEY> — true if deploy/.env defines KEY (even with an empty value).
env_has() {
  [ -f "$ENV_FILE" ] && grep -qE "^[[:space:]]*(export[[:space:]]+)?${1}[[:space:]]*=" "$ENV_FILE"
}

# setting <ENV_VAR> <default> — value from the process environment, else from
# deploy/.env, else the default.
setting() {
  local name="$1" default="${2:-}" value
  value="${!name:-}"
  if [ -z "$value" ]; then
    value="$(env_get "$name")"
  fi
  printf '%s' "${value:-$default}"
}

# docker compose bound to deploy/docker-compose.yml and deploy/.env, whatever
# the current directory is. Like a plain "docker compose" run inside deploy/, it
# also loads deploy/docker-compose.override.yml when that (untracked) file exists.
compose() {
  local files=(-f "$COMPOSE_FILE")
  if [ -f "$DEPLOY_DIR/docker-compose.override.yml" ]; then
    files+=(-f "$DEPLOY_DIR/docker-compose.override.yml")
  fi
  docker compose --project-directory "$DEPLOY_DIR" "${files[@]}" "$@"
}

# app_image — name of the application image (service "app" in the Compose file;
# default jornada-app:latest, overridable with JORNADA_APP_IMAGE in deploy/.env).
app_image() {
  local image
  image="$({ compose config --images app 2>/dev/null || true; } | head -n 1)"
  printf '%s' "${image:-jornada-app:latest}"
}

# container_id <service> — id of the service container (empty if none).
container_id() {
  { compose ps -q "$1" 2>/dev/null || true; } | head -n 1
}

# service_running <service>
service_running() {
  [ -n "$({ compose ps -q --status running "$1" 2>/dev/null || true; } | head -n 1)" ]
}

# container_health <service> — healthy|unhealthy|starting|running|exited|missing
container_health() {
  local id
  id="$(container_id "$1")"
  if [ -z "$id" ]; then
    printf 'missing'
    return 0
  fi
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || printf 'missing'
}

# wait_healthy <service> <timeout-seconds>
wait_healthy() {
  local service="$1" timeout="${2:-180}" elapsed=0 status
  while :; do
    status="$(container_health "$service")"
    case "$status" in
      healthy) return 0 ;;
      unhealthy|exited|dead|missing)
        warn "Serviço '$service' está '$status'."
        return 1 ;;
    esac
    if [ "$elapsed" -ge "$timeout" ]; then
      warn "Tempo esgotado (${timeout}s) aguardando '$service' (status: $status)."
      return 1
    fi
    sleep 3
    elapsed=$((elapsed + 3))
  done
}

# image_exists <image>
image_exists() {
  docker image inspect "$1" >/dev/null 2>&1
}

# confirm <expected word> <message> — asks the user to type the word.
confirm() {
  local expected="$1" message="$2" answer
  [ -t 0 ] || die "Confirmação necessária, mas não há terminal interativo. Use --yes."
  printf '%s\n' "$message"
  printf 'Digite %s%s%s para continuar: ' "$C_BOLD" "$expected" "$C_RESET"
  read -r answer
  [ "$answer" = "$expected" ] || die "Cancelado."
}

# human_size <file>
human_size() {
  du -h "$1" 2>/dev/null | cut -f1
}
