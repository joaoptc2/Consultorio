#!/usr/bin/env bash
#
# install-server.sh — prepara um VPS Hostinger novo (Ubuntu 24.04) para a Jornada.
#
# Rode como root, UMA vez (pode repetir sem problemas: o script é idempotente):
#   sudo bash install-server.sh
#
# O que faz:
#   1. Atualiza o sistema (apt update/upgrade) e instala utilitários (git, curl, ufw...).
#   2. Ajusta o fuso horário (padrão America/Sao_Paulo — afeta o horário do cron/backups).
#   3. Instala Docker Engine + plugin compose do repositório oficial da Docker
#      (se o Docker já existir — ex.: template "Ubuntu 24.04 with Docker" da Hostinger —
#      apenas confirma que o "docker compose" funciona).
#   4. Firewall (ufw): libera SSH, 80/tcp, 443/tcp e 443/udp (HTTP/3); bloqueia o resto.
#   5. Cria o usuário de deploy (padrão "deploy"), no grupo docker, copiando as chaves SSH
#      do root (se houver).
#   6. Cria swap de 2 GB se a RAM for menor que 2 GB (o build da imagem precisa de memória).
#   7. Ativa atualizações automáticas de segurança (unattended-upgrades) e fail2ban (SSH).
#   8. Cria a pasta de backups /var/backups/jornada (dono: usuário de deploy).
#
# Variáveis opcionais (ex.: DEPLOY_USER=jornada TIMEZONE=UTC bash install-server.sh):
#   DEPLOY_USER=deploy             usuário que vai rodar a aplicação
#   TIMEZONE=America/Sao_Paulo     fuso horário do servidor
#   SSH_PORT=22                    porta do SSH liberada no firewall
#   SWAP_SIZE_MB=2048              tamanho do swap a criar
#   SWAP_WHEN_RAM_BELOW_MB=2048    cria swap só se a RAM for menor que isso
#   BACKUP_DIR=/var/backups/jornada
#   INSTALL_FAIL2BAN=1             0 para não instalar o fail2ban
#   AUTO_REBOOT=0                  1 para reiniciar sozinho (04:00) quando uma
#                                  atualização de segurança exigir
#   DISABLE_SSH_PASSWORD=0         1 para desativar login SSH por senha (só se o
#                                  usuário de deploy já tiver chave SSH configurada!)
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-deploy}"
TIMEZONE="${TIMEZONE:-America/Sao_Paulo}"
SSH_PORT="${SSH_PORT:-22}"
SWAP_SIZE_MB="${SWAP_SIZE_MB:-2048}"
SWAP_WHEN_RAM_BELOW_MB="${SWAP_WHEN_RAM_BELOW_MB:-2048}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/jornada}"
INSTALL_FAIL2BAN="${INSTALL_FAIL2BAN:-1}"
AUTO_REBOOT="${AUTO_REBOOT:-0}"
DISABLE_SSH_PASSWORD="${DISABLE_SSH_PASSWORD:-0}"

export DEBIAN_FRONTEND=noninteractive
APT_OPTS=(-y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

log()  { printf '\033[34m[install]\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m[ok]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[aviso]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[erro]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  "") ;;
  *) die "Opção desconhecida: $1 (use --help)" ;;
esac

[ "$(id -u)" -eq 0 ] || die "Rode como root: sudo bash $0"

if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [ "${ID:-}" != "ubuntu" ]; then
    warn "Sistema detectado: ${PRETTY_NAME:-desconhecido}. Este script foi feito para Ubuntu 24.04."
  elif [ "${VERSION_ID:-}" != "24.04" ]; then
    warn "Ubuntu ${VERSION_ID:-?} detectado. Testado em Ubuntu 24.04 LTS."
  fi
else
  die "Não foi possível identificar o sistema operacional (/etc/os-release ausente)."
fi

# ---------------------------------------------------------------------------
log "1/8 Atualizando o sistema e instalando utilitários..."
apt-get update -q
apt-get upgrade "${APT_OPTS[@]}"
apt-get install "${APT_OPTS[@]}" --no-install-recommends \
  ca-certificates curl gnupg git ufw unattended-upgrades \
  util-linux cron gzip tar openssl dnsutils htop
ok "Sistema atualizado."

# ---------------------------------------------------------------------------
log "2/8 Fuso horário: $TIMEZONE"
if command -v timedatectl >/dev/null 2>&1; then
  if [ "$(timedatectl show -p Timezone --value 2>/dev/null || true)" != "$TIMEZONE" ]; then
    timedatectl set-timezone "$TIMEZONE" || warn "Não foi possível ajustar o fuso horário."
  fi
fi
ok "Fuso horário: $(date +%Z) ($(date '+%d/%m/%Y %H:%M'))"

# ---------------------------------------------------------------------------
log "3/8 Docker Engine + Docker Compose"
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  ok "Docker já instalado: $(docker --version) / $(docker compose version --short 2>/dev/null || echo compose)"
else
  # Remove unofficial/conflicting packages (official Docker instructions).
  for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
    if dpkg -s "$pkg" >/dev/null 2>&1; then
      apt-get remove "${APT_OPTS[@]}" "$pkg" || true
    fi
  done
  install -m 0755 -d /etc/apt/keyrings
  if [ ! -s /etc/apt/keyrings/docker.asc ]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  fi
  chmod a+r /etc/apt/keyrings/docker.asc
  codename="${UBUNTU_CODENAME:-${VERSION_CODENAME:-noble}}"
  repo_line="deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${codename} stable"
  if [ ! -f /etc/apt/sources.list.d/docker.list ] || ! grep -qxF "$repo_line" /etc/apt/sources.list.d/docker.list; then
    printf '%s\n' "$repo_line" > /etc/apt/sources.list.d/docker.list
  fi
  apt-get update -q
  apt-get install "${APT_OPTS[@]}" docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ok "Docker instalado: $(docker --version)"
fi

# Default log rotation for containers not covered by docker-compose.yml.
if [ ! -f /etc/docker/daemon.json ]; then
  install -m 0755 -d /etc/docker
  cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}
JSON
  systemctl restart docker || warn "Não foi possível reiniciar o Docker."
fi
systemctl enable --now docker >/dev/null 2>&1 || warn "Não foi possível habilitar o serviço docker."
systemctl enable --now containerd >/dev/null 2>&1 || true
docker compose version >/dev/null 2>&1 || die "O plugin 'docker compose' não está funcionando."

# ---------------------------------------------------------------------------
log "4/8 Firewall (ufw): SSH ${SSH_PORT}/tcp, 80/tcp, 443/tcp, 443/udp"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow "${SSH_PORT}/tcp" comment 'SSH' >/dev/null
ufw allow 80/tcp comment 'HTTP (Caddy / Lets Encrypt)' >/dev/null
ufw allow 443/tcp comment 'HTTPS (Caddy)' >/dev/null
ufw allow 443/udp comment 'HTTP/3 (Caddy)' >/dev/null
ufw --force enable >/dev/null
ok "Firewall ativo. (Obs.: o Postgres não é publicado pelo docker-compose; só 80/443 ficam expostos.)"

# ---------------------------------------------------------------------------
log "5/8 Usuário de deploy: $DEPLOY_USER"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "Jornada deploy" "$DEPLOY_USER" >/dev/null
  ok "Usuário '$DEPLOY_USER' criado."
else
  ok "Usuário '$DEPLOY_USER' já existe."
fi
usermod -aG docker "$DEPLOY_USER"
deploy_home="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$deploy_home/.ssh"
if [ -s /root/.ssh/authorized_keys ]; then
  touch "$deploy_home/.ssh/authorized_keys"
  while IFS= read -r key; do
    [ -n "$key" ] || continue
    case "$key" in \#*) continue ;; esac
    grep -qxF "$key" "$deploy_home/.ssh/authorized_keys" || printf '%s\n' "$key" >> "$deploy_home/.ssh/authorized_keys"
  done < /root/.ssh/authorized_keys
  chown "$DEPLOY_USER:$DEPLOY_USER" "$deploy_home/.ssh/authorized_keys"
  chmod 0600 "$deploy_home/.ssh/authorized_keys"
  ok "Chaves SSH do root copiadas para '$DEPLOY_USER' (ssh $DEPLOY_USER@<IP-do-VPS>)."
else
  warn "Root não tem chaves SSH em /root/.ssh/authorized_keys. Adicione a sua em $deploy_home/.ssh/authorized_keys."
fi

if [ "$DISABLE_SSH_PASSWORD" = "1" ]; then
  if [ -s "$deploy_home/.ssh/authorized_keys" ]; then
    cat > /etc/ssh/sshd_config.d/99-jornada.conf <<'SSHD'
# Managed by deploy/scripts/install-server.sh
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
    if sshd -t; then
      systemctl reload ssh 2>/dev/null || systemctl restart ssh 2>/dev/null || warn "Recarregue o SSH manualmente."
      ok "Login SSH por senha desativado (somente chaves)."
    else
      rm -f /etc/ssh/sshd_config.d/99-jornada.conf
      warn "Configuração do SSH inválida; alteração desfeita."
    fi
  else
    warn "DISABLE_SSH_PASSWORD=1 ignorado: '$DEPLOY_USER' não tem chave SSH (evitando trancar você fora)."
  fi
fi

# ---------------------------------------------------------------------------
log "6/8 Memória e swap"
ram_mb=$(( $(awk '/^MemTotal:/ {print $2}' /proc/meminfo) / 1024 ))
swap_mb=$(( $(awk '/^SwapTotal:/ {print $2}' /proc/meminfo) / 1024 ))
if [ "$ram_mb" -lt "$SWAP_WHEN_RAM_BELOW_MB" ] && [ "$swap_mb" -eq 0 ]; then
  if [ ! -f /swapfile ]; then
    fallocate -l "${SWAP_SIZE_MB}M" /swapfile 2>/dev/null \
      || dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_SIZE_MB" status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile 2>/dev/null || warn "Não foi possível ativar o swap."
  grep -qE '^/swapfile[[:space:]]' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
  printf 'vm.swappiness=10\n' > /etc/sysctl.d/99-jornada-swap.conf
  sysctl -q -p /etc/sysctl.d/99-jornada-swap.conf || true
  ok "Swap de ${SWAP_SIZE_MB} MB ativo (RAM: ${ram_mb} MB)."
else
  ok "RAM: ${ram_mb} MB, swap: ${swap_mb} MB — nada a fazer."
fi

# ---------------------------------------------------------------------------
log "7/8 Atualizações automáticas de segurança e fail2ban"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
APT
if [ "$AUTO_REBOOT" = "1" ]; then
  cat > /etc/apt/apt.conf.d/52jornada-auto-reboot <<'APT'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";
APT
else
  rm -f /etc/apt/apt.conf.d/52jornada-auto-reboot
fi
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || warn "Não foi possível habilitar unattended-upgrades."
ok "Atualizações automáticas de segurança ativas."

if [ "$INSTALL_FAIL2BAN" = "1" ]; then
  apt-get install "${APT_OPTS[@]}" --no-install-recommends fail2ban python3-systemd
  if [ ! -f /etc/fail2ban/jail.d/jornada-sshd.local ]; then
    cat > /etc/fail2ban/jail.d/jornada-sshd.local <<JAIL
[sshd]
enabled = true
port = ${SSH_PORT}
backend = systemd
maxretry = 6
bantime = 1h
JAIL
  fi
  if systemctl enable --now fail2ban >/dev/null 2>&1 && systemctl restart fail2ban >/dev/null 2>&1; then
    ok "fail2ban ativo para o SSH."
  else
    warn "fail2ban não iniciou (veja: journalctl -u fail2ban). Seguindo sem ele."
  fi
fi

# ---------------------------------------------------------------------------
log "8/8 Pasta de backups: $BACKUP_DIR"
install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$BACKUP_DIR"
ok "Backups em $BACKUP_DIR (dono: $DEPLOY_USER)."

# ---------------------------------------------------------------------------
public_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<EOF

=====================================================================
 Servidor pronto!  IP público: ${public_ip:-<IP-do-VPS>}
=====================================================================
Próximos passos (detalhes em docs/DEPLOY-HOSTINGER.md):

 1. Entre como o usuário de deploy (nova sessão, para o grupo docker valer):
      ssh ${DEPLOY_USER}@${public_ip:-<IP-do-VPS>}
 2. Clone o repositório:
      git clone <URL-do-repositorio> ~/jornada && cd ~/jornada
 3. Configure o ambiente:
      cp deploy/.env.example deploy/.env && nano deploy/.env
 4. Aponte o DNS (registro A) do PLATFORM_HOST para ${public_ip:-o IP do VPS}.
 5. Primeiro deploy:
      ./deploy/scripts/deploy.sh
 6. Crie o administrador da plataforma:
      ./deploy/scripts/create-platform-admin.sh
EOF
