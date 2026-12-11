#!/usr/bin/env bash
#
# demo-data.sh — carrega os dados de DEMONSTRAÇÃO (clínicas Fadel e Aurora, com equipe,
# pacientes, jornadas, mensagens e agenda fictícios) e liga cada clínica a um domínio.
# Para testes e apresentações: use num servidor SEM dados reais.
#
# Uso (com a aplicação no ar, depois do ./deploy/scripts/deploy.sh):
#   ./deploy/scripts/demo-data.sh
#       Se o PLATFORM_HOST for um endereço sslip.io/nip.io (ex.: painel.203-0-113-10.sslip.io),
#       as clínicas ficam em fadel.203-0-113-10.sslip.io e aurora.203-0-113-10.sslip.io —
#       nenhum DNS a configurar.
#   ./deploy/scripts/demo-data.sh --base seudominio.com.br
#       Clínicas em fadel.seudominio.com.br e aurora.seudominio.com.br (crie os registros DNS
#       "A" desses nomes apontando para o IP do VPS, ou um registro curinga "*").
#   ./deploy/scripts/demo-data.sh --domain fadel=clinica.seudominio.com.br [--domain aurora=...]
#       Domínios escolhidos um a um (repita --domain; clínicas: fadel, aurora).
#   ./deploy/scripts/demo-data.sh --reset [...]
#       APAGA TODOS OS DADOS do banco antes de recriar a demonstração (pede confirmação;
#       --yes para não perguntar).
#
# Em um banco que já tem clínicas, nada é feito (a não ser com --reset). A senha das contas
# de demonstração é aleatória e aparece UMA vez no final: anote. No fim, o script confere
# se o Caddy vai emitir o certificado HTTPS de cada domínio (on-demand TLS).
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

DEMO_SLUGS=(fadel aurora)
HOST_RE='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'

base=""
reset=0
assume_yes=0
domain_args=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --base) [ "$#" -ge 2 ] || die "--base requer um domínio (ex.: seudominio.com.br)"; base="$2"; shift ;;
    --domain) [ "$#" -ge 2 ] || die "--domain requer <clínica>=<domínio> (ex.: fadel=clinica.seudominio.com.br)"; domain_args+=(--domain "$2"); shift ;;
    --reset) reset=1 ;;
    --yes|-y) assume_yes=1 ;;
    -h|--help) usage; exit 0 ;;
    *) die "Opção desconhecida: $1 (use --help)" ;;
  esac
  shift
done

require_docker
require_env_file
service_running app || die "O serviço 'app' não está rodando. Rode ./deploy/scripts/deploy.sh primeiro."

platform_host="$(env_get PLATFORM_HOST | tr '[:upper:]' '[:lower:]')"

# No domain given: derive them from a wildcard-DNS PLATFORM_HOST (sslip.io / nip.io).
if [ -z "$base" ] && [ "${#domain_args[@]}" -eq 0 ]; then
  parent="${platform_host#*.}"
  if [[ "$parent" =~ ^([0-9]{1,3}[.-]){3}[0-9]{1,3}\.(sslip\.io|nip\.io)$ ]]; then
    base="$parent"
    log "PLATFORM_HOST em ${BASH_REMATCH[2]}: usando ${base} para as clínicas."
  else
    die "Informe os domínios das clínicas: --base seudominio.com.br ou --domain fadel=<domínio> (veja --help). Sem domínio próprio, use PLATFORM_HOST=painel.<IP-com-hífens>.sslip.io — ./deploy/scripts/init-env.sh faz isso (docs/DEPLOY-HOSTINGER.md, \"Teste rápido na VPS\")."
  fi
fi

if [ -n "$base" ]; then
  base="$(printf '%s' "$base" | tr '[:upper:]' '[:lower:]')"
  base="${base#https://}"; base="${base#http://}"; base="${base%/}"
  [[ "$base" =~ $HOST_RE ]] || die "--base inválido: '$base' (use só o domínio, ex.: seudominio.com.br)"
  for slug in "${DEMO_SLUGS[@]}"; do
    domain_args+=(--domain "$slug=$slug.$base")
  done
fi

seed_env=(-e ALLOW_PRODUCTION_SEED=true)
seed_args=()
if [ "$reset" -eq 1 ]; then
  if [ "$assume_yes" -ne 1 ]; then
    confirm "APAGAR" "${C_RED}ATENÇÃO:${C_RESET} --reset apaga TODOS os dados do banco (clínicas, pacientes, mensagens...) antes de recriar a demonstração."
  fi
  seed_env+=(-e ALLOW_PRODUCTION_RESET=true)
  seed_args+=(--reset)
fi

title "Dados de demonstração"
compose exec -T "${seed_env[@]}" app node dist/scripts/seed.js "${seed_args[@]}" "${domain_args[@]}"

# Will Caddy issue a certificate for each name? Same check Caddy makes before an
# on-demand certificate (GET /internal/tls-ask), run from the caddy container.
if service_running caddy; then
  title "Conferindo a emissão de certificados (on-demand TLS)"
  hosts=()
  [ -n "$platform_host" ] && hosts+=("$platform_host")
  for ((i = 1; i < ${#domain_args[@]}; i += 2)); do
    hosts+=("${domain_args[$i]#*=}")
  done
  failures=0
  for host in "${hosts[@]}"; do
    # shellcheck disable=SC2016  # expanded by the shell inside the caddy container
    if compose exec -T caddy sh -c 'wget -q -O /dev/null "http://app:3000/internal/tls-ask?token=${TLS_ASK_TOKEN}&domain=$1"' sh "$host" >/dev/null 2>&1; then
      ok "https://$host — autorizado"
    else
      warn "https://$host — NÃO autorizado (o domínio não está cadastrado em nenhuma clínica?)"
      failures=$((failures + 1))
    fi
  done
  [ "$failures" -eq 0 ] || warn "Confira os domínios no painel /plataforma (clínica → Domínios)."
fi

printf '\n'
log "O certificado HTTPS de cada clínica é emitido no PRIMEIRO acesso (alguns segundos a mais)."
log "Os registros DNS precisam apontar para este servidor (sslip.io/nip.io já apontam para o IP do nome)."
