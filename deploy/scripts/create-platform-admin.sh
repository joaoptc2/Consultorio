#!/usr/bin/env bash
#
# create-platform-admin.sh — cria ou atualiza um administrador da plataforma: o
# operador que acessa https://<PLATFORM_HOST>/plataforma para criar clínicas,
# domínios, editar a aparência e ligar/desligar módulos.
#
# Uso:
#   ./deploy/scripts/create-platform-admin.sh
#       modo interativo: pergunta e-mail, nome e senha (deixe a senha em branco
#       para gerar uma aleatória, exibida uma única vez)
#   ./deploy/scripts/create-platform-admin.sh --email voce@exemplo.com --name "Seu Nome"
#       sem --password: gera uma senha aleatória e mostra uma vez
#   printf '%s' "$SENHA" | ./deploy/scripts/create-platform-admin.sh --email voce@exemplo.com --name "Seu Nome" --password-stdin
#       senha definida por você sem passar pelo histórico do terminal
#   ./deploy/scripts/create-platform-admin.sh --email voce@exemplo.com --name "Seu Nome" --password '...'
#       (evite: a senha fica no histórico do terminal e na lista de processos)
#
# Se o e-mail já existir, o nome e a senha são ATUALIZADOS — use isso também para
# redefinir a senha de um operador.
#
# Executa "node dist/scripts/create-platform-admin.js" dentro do container da
# aplicação, que precisa estar rodando (./deploy/scripts/deploy.sh).
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    -h|--help) usage; exit 0 ;;
  esac
done

require_docker
require_env_file

service_running app || die "O serviço 'app' não está rodando. Rode ./deploy/scripts/deploy.sh primeiro."

args=("$@")
password=""
if [ "${#args[@]}" -eq 0 ]; then
  [ -t 0 ] || die "Sem terminal interativo: informe --email e --name (veja --help)."
  title "Novo administrador da plataforma"
  read -r -p "E-mail: " email
  [ -n "$email" ] || die "E-mail obrigatório."
  read -r -p "Nome: " name
  read -r -s -p "Senha (mín. 8 caracteres; deixe em branco para gerar uma): " password
  printf '\n'
  if [ -n "$password" ]; then
    [ "${#password}" -ge 8 ] || die "A senha deve ter pelo menos 8 caracteres."
    read -r -s -p "Repita a senha: " password2
    printf '\n'
    [ "$password" = "$password2" ] || die "As senhas não conferem."
  fi
  args=(--email "$email")
  [ -n "$name" ] && args+=(--name "$name")
fi

# The typed password goes through stdin (--password-stdin), never as an argument:
# arguments of "docker compose exec" show up in the host's process list. The
# script prints the login address (https://<PLATFORM_HOST>/plataforma) itself.
if [ -n "$password" ]; then
  printf '%s' "$password" | compose exec -T app node dist/scripts/create-platform-admin.js "${args[@]}" --password-stdin
else
  # Allocate a TTY only when running interactively; "-T" keeps it working from
  # scripts, cron or CI.
  tty_args=()
  if [ ! -t 0 ] || [ ! -t 1 ]; then
    tty_args=(-T)
  fi
  compose exec "${tty_args[@]}" app node dist/scripts/create-platform-admin.js "${args[@]}"
fi
