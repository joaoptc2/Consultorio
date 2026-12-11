#!/usr/bin/env bash
#
# test-install-server.sh — roda deploy/scripts/install-server.sh dentro de um container
# Ubuntu 24.04 descartável (NUNCA no host) e confere o resultado.
#
# Uso (precisa do Docker; leva alguns minutos: apt upgrade + instalação do Docker):
#   .github/scripts/test-install-server.sh
#
# Variáveis opcionais:
#   UBUNTU_IMAGE=ubuntu:24.04   imagem base (ex.: mirror.gcr.io/library/ubuntu:24.04
#                               quando o Docker Hub responder 429)
#   EXTRA_CA=<arquivo.pem>      CA extra para redes com proxy que intercepta TLS
#
# O container imita um VPS recém-criado: openssh-server com o
# "50-cloud-init.conf" (PasswordAuthentication yes) das imagens de nuvem, uma chave
# SSH no root, um "99-jornada.conf" de versões antigas do script e o SSH também na
# porta 2222. Sem systemd no container, os "systemctl ..." do script só geram avisos.
#
# The checks are single-quoted on purpose: they expand inside the container.
# shellcheck disable=SC2016
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
IMAGE="${UBUNTU_IMAGE:-ubuntu:24.04}"
NAME="jornada-install-test-$$"
failures=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

pass() { printf '\033[32m[ok]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[falhou]\033[0m %s\n' "$*" >&2; failures=$((failures + 1)); }
# umask 022 like a real root login ("docker exec" may start with umask 000, and sshd
# refuses a world-writable /run/sshd).
in_box() { docker exec "$NAME" bash -c "umask 022; $1"; }

# expect <descrição> <comando no container>: o comando deve terminar com sucesso.
expect() {
  if in_box "$2" >/dev/null 2>&1; then pass "$1"; else fail "$1"; fi
}

docker run -d --name "$NAME" --cap-add NET_ADMIN "$IMAGE" sleep infinity >/dev/null
if [ -n "${EXTRA_CA:-}" ]; then
  docker exec "$NAME" mkdir -p /usr/local/share/ca-certificates
  docker cp "$EXTRA_CA" "$NAME:/usr/local/share/ca-certificates/extra-ca.crt"
fi
docker cp "$REPO_DIR/deploy/scripts/install-server.sh" "$NAME:/root/install-server.sh"

echo "Preparando o container ($IMAGE)..."
in_box '
  set -euo pipefail
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q >/dev/null
  apt-get install -y -q --no-install-recommends ca-certificates openssh-server >/dev/null
  update-ca-certificates >/dev/null 2>&1 || true
  install -d -m 0755 /run/sshd
  install -d -m 0700 /root/.ssh
  printf "PasswordAuthentication yes\n" > /etc/ssh/sshd_config.d/50-cloud-init.conf
  printf "PasswordAuthentication no\n" > /etc/ssh/sshd_config.d/99-jornada.conf
  printf "Port 22\nPort 2222\n" > /etc/ssh/sshd_config.d/10-ports.conf
  printf "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJornadaTesteChaveFicticiaNaoUsar0000000000 teste\n" > /root/.ssh/authorized_keys
  chmod 600 /root/.ssh/authorized_keys
'
# The old installer (99-jornada.conf) lost to 50-cloud-init.conf: confirm the
# fixture reproduces that before running the script.
if in_box 'sshd -T 2>/dev/null | grep -qx "passwordauthentication yes"'; then
  pass "cenário: um 99-*.conf perde para o 50-cloud-init.conf (senha continua ativa)"
else
  fail "cenário: o container deveria começar com passwordauthentication yes"
fi

# run_installer <arquivo de log> <DISABLE_SSH_PASSWORD>
run_installer() {
  docker exec -e DISABLE_SSH_PASSWORD="$2" -e SWAP_WHEN_RAM_BELOW_MB=999999 -e SWAP_SIZE_MB=64 \
    "$NAME" bash -c 'umask 022; bash /root/install-server.sh' > "$1" 2>&1
}

# Execução 1: padrão (senha continua ativa) — o resumo final precisa avisar.
# Execuções 2 e 3: DISABLE_SSH_PASSWORD=1 (e o script é idempotente).
swap_created=0
for round in 1 2 3; do
  disable=1
  if [ "$round" = 1 ]; then disable=0; fi
  log_file="$(mktemp)"
  echo "Rodando install-server.sh (execução $round, DISABLE_SSH_PASSWORD=$disable)..."
  if run_installer "$log_file" "$disable"; then
    pass "execução $round terminou com sucesso"
  else
    fail "execução $round falhou; últimas linhas:"
    tail -n 30 "$log_file" >&2
  fi
  # The container shares the host kernel: /proc/meminfo and /proc/swaps show the HOST's swap
  # (CI runners have one), so the script's own report says which branch it took.
  if grep -q 'Swap de .* MB ativo' "$log_file"; then swap_created=1; fi
  swap_line="$(grep -E 'nada a fazer|Swap de .* MB ativo|Swap não criado|Não foi possível ativar o swap' "$log_file" | tail -n 1 || true)"
  [ -n "$swap_line" ] && echo "  swap: ${swap_line#*] }"
  if [ "$disable" = 1 ]; then
    if grep -q 'Login SSH por senha desativado' "$log_file"; then
      pass "execução $round informa que o login por senha foi desativado"
    else
      fail "execução $round não desativou o login por senha"
    fi
    if grep -q 'O SSH ainda aceita login por senha' "$log_file"; then
      fail "execução $round ainda avisa que o SSH aceita senha"
    else
      pass "execução $round não mostra o aviso de senha no resumo"
    fi
  elif grep -q 'O SSH ainda aceita login por senha' "$log_file"; then
    pass "execução $round (padrão) avisa no resumo que o SSH aceita senha"
  else
    fail "execução $round (padrão) não avisou que o SSH aceita senha"
  fi
  rm -f "$log_file"
done

expect "sshd efetivo: passwordauthentication no" 'sshd -T 2>/dev/null | grep -qx "passwordauthentication no"'
expect "sshd efetivo: kbdinteractiveauthentication no" 'sshd -T 2>/dev/null | grep -qx "kbdinteractiveauthentication no"'
expect "sshd efetivo: root só com chave" 'sshd -T 2>/dev/null | grep -qx "permitrootlogin without-password"'
expect "drop-in 00-jornada.conf criado e o antigo 99-jornada.conf removido" \
  'test -f /etc/ssh/sshd_config.d/00-jornada.conf && test ! -e /etc/ssh/sshd_config.d/99-jornada.conf'
expect "ufw libera 22/tcp, 2222/tcp (detectada), 80/tcp, 443/tcp e 443/udp" '
  s="$(ufw status)"
  for rule in "22/tcp" "2222/tcp" "80/tcp" "443/tcp" "443/udp"; do
    printf "%s\n" "$s" | grep -qE "^${rule}[[:space:]]+ALLOW" || exit 1
  done'
expect "fail2ban vigia as duas portas do SSH" 'grep -qx "port = 22,2222" /etc/fail2ban/jail.d/jornada-sshd.local'
expect "docker e docker compose instalados" 'docker --version && docker compose version'
expect "rotação de logs do Docker (daemon.json)" 'grep -q "\"max-size\"" /etc/docker/daemon.json'
expect "usuário deploy no grupo docker" 'id -nG deploy | tr " " "\n" | grep -qx docker'
expect "chave do root copiada uma única vez para o deploy" \
  'test "$(grep -c . /home/deploy/.ssh/authorized_keys)" = 1 && test "$(stat -c %a /home/deploy/.ssh/authorized_keys)" = 600'
expect "pasta de backups do deploy" 'test "$(stat -c %U:%a /var/backups/jornada)" = "deploy:700"'
expect "fuso horário America/Sao_Paulo" 'test "$(readlink /etc/localtime)" = /usr/share/zoneinfo/America/Sao_Paulo'
# The fstab entry may only exist when swapon worked (containers usually cannot swapon), and only
# once after three runs. Not read from `swapon --show`: inside a container it lists the host's swap.
if [ "$swap_created" = 1 ]; then
  expect "swap ativado e registrado uma única vez no fstab" 'test "$(grep -cE "^/swapfile[[:space:]]" /etc/fstab)" = 1'
else
  expect "swap não ativado: nada no fstab" '! grep -qE "^/swapfile[[:space:]]" /etc/fstab'
fi

if [ "$failures" -gt 0 ]; then
  printf '\n%s verificação(ões) falharam.\n' "$failures" >&2
  exit 1
fi
printf '\nTodas as verificações passaram.\n'
