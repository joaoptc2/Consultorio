#!/usr/bin/env bash
#
# logs.sh — mostra os logs dos serviços (Ctrl+C para sair).
#
# Uso:
#   ./deploy/scripts/logs.sh                 # todos os serviços, acompanhando
#   ./deploy/scripts/logs.sh app             # só a aplicação (API/webapp)
#   ./deploy/scripts/logs.sh caddy           # proxy/HTTPS (certificados, 502...)
#   ./deploy/scripts/logs.sh db              # Postgres
#   ./deploy/scripts/logs.sh app -n 500      # últimas 500 linhas
#   ./deploy/scripts/logs.sh app -n all --no-follow | grep '"integration"'
#                                            # desde a subida (integrações ativas)
#   ./deploy/scripts/logs.sh app --since 1h  # última hora
#   ./deploy/scripts/logs.sh app --no-follow # imprime e sai
#
# Também mostra o status dos containers (--status).
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

TAIL=200
FOLLOW=1
SINCE=""
SHOW_STATUS=0
services=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    -n|--tail) [ "$#" -ge 2 ] || die "$1 requer um número (ou all)"; TAIL="$2"; shift ;;
    --since) [ "$#" -ge 2 ] || die "--since requer um valor (ex.: 30m, 2h)"; SINCE="$2"; shift ;;
    --no-follow) FOLLOW=0 ;;
    --status) SHOW_STATUS=1 ;;
    -h|--help) usage; exit 0 ;;
    db|app|caddy) services+=("$1") ;;
    *) die "Opção ou serviço desconhecido: $1 (serviços: db, app, caddy)" ;;
  esac
  shift
done

require_docker
require_env_file

if [ "$SHOW_STATUS" -eq 1 ]; then
  compose ps
  printf '\n'
fi

args=(logs --tail="$TAIL" --timestamps)
[ "$FOLLOW" -eq 1 ] && args+=(--follow)
[ -n "$SINCE" ] && args+=(--since "$SINCE")

compose "${args[@]}" "${services[@]}"
