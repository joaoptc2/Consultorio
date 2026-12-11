#!/usr/bin/env bash
#
# install-server.sh — prepara um VPS Hostinger novo (Ubuntu 24.04) para a Jornada.
#
# Rode como root, UMA vez (pode repetir sem problemas: o script é idempotente):
#   curl -fsSL https://raw.githubusercontent.com/joaoptc2/Consultorio/main/deploy/scripts/install-server.sh -o install-server.sh
#   bash install-server.sh
#
# Serve para o "Ubuntu 24.04" puro e para o template "Ubuntu 24.04 with Docker" da
# Hostinger (o Docker já instalado é mantido).
#
# O que faz:
#   1. Atualiza o sistema (apt update/upgrade) e instala utilitários (git, curl, ufw...).
#   2. Ajusta o fuso horário (padrão America/Sao_Paulo — afeta o horário do cron/backups).
#   3. Instala Docker Engine + plugin compose do repositório oficial da Docker
#      (se o Docker já existir — ex.: template "Ubuntu 24.04 with Docker" da Hostinger —
#      apenas confirma que o "docker compose" funciona).
#   4. Firewall (ufw): libera o SSH (a porta em uso é detectada), 80/tcp, 443/tcp e
#      443/udp (HTTP/3); bloqueia o resto.
#   5. Cria o usuário de deploy (padrão "deploy"), no grupo docker, copiando as chaves SSH
#      do root (se houver).
#   6. Cria swap de 2 GB em servidores com menos de 6 GB de RAM e sem swap (planos de
#      até 4 GB; o build da imagem usa ~1 GB de pico e o swap evita que ele seja
#      interrompido por falta de memória).
#   7. Ativa atualizações automáticas de segurança (unattended-upgrades) e fail2ban (SSH).
#   8. Cria a pasta de backups /var/backups/jornada (dono: usuário de deploy).
#
# Variáveis opcionais (ex.: DEPLOY_USER=jornada TIMEZONE=UTC bash install-server.sh):
#   DEPLOY_USER=deploy             usuário que vai rodar a aplicação
#   TIMEZONE=America/Sao_Paulo     fuso horário do servidor
#   SSH_PORT=22                    porta extra do SSH a liberar no firewall (as portas que
#                                  o sshd já usa são liberadas automaticamente)
#   SWAP_SIZE_MB=2048              tamanho do swap a criar
#   SWAP_WHEN_RAM_BELOW_MB=6144    cria swap só se a RAM for menor que isso (planos de 4 GB)
#   BACKUP_DIR=/var/backups/jornada
#   INSTALL_FAIL2BAN=1             0 para não instalar o fail2ban
#   AUTO_REBOOT=0                  1 para reiniciar sozinho (04:00) quando uma
#                                  atualização de segurança exigir
#   DISABLE_SSH_PASSWORD=0         1 para desativar login SSH por senha (só se o
#                                  usuário de deploy já tiver chave SSH configurada!)
set -euo pipefail
umask 022 # files written below (sshd/fail2ban/apt configs) must not be world-writable

DEPLOY_USER="${DEPLOY_USER:-deploy}"
TIMEZONE="${TIMEZONE:-America/Sao_Paulo}"
SSH_PORT="${SSH_PORT:-22}"
SWAP_SIZE_MB="${SWAP_SIZE_MB:-2048}"
SWAP_WHEN_RAM_BELOW_MB="${SWAP_WHEN_RAM_BELOW_MB:-6144}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/jornada}"
INSTALL_FAIL2BAN="${INSTALL_FAIL2BAN:-1}"
AUTO_REBOOT="${AUTO_REBOOT:-0}"
DISABLE_SSH_PASSWORD="${DISABLE_SSH_PASSWORD:-0}"

export DEBIAN_FRONTEND=noninteractive
# A fresh VPS often runs unattended-upgrades right after the first boot: wait for
# the dpkg lock (up to 10 min) instead of failing with "Could not get lock".
APT_LOCK=(-o DPkg::Lock::Timeout=600)
APT_OPTS=(-y -q "${APT_LOCK[@]}" -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

log()  { printf '\033[34m[install]\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m[ok]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[aviso]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[erro]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

# wait_for_apt — waits (up to 10 min) while another apt/dpkg run (e.g. the automatic
# security updates of a freshly created VPS) is in progress.
wait_for_apt() {
  local waited=0
  while pgrep -x apt-get >/dev/null 2>&1 || pgrep -x apt >/dev/null 2>&1 \
     || pgrep -x dpkg >/dev/null 2>&1 || pgrep -f unattended-upgrade >/dev/null 2>&1; do
    if [ "$waited" -eq 0 ]; then
      log "Aguardando outra instalação em andamento (atualizações automáticas do sistema)..."
    fi
    if [ "$waited" -ge 600 ]; then
      warn "Outra instalação continua em andamento após 10 min; seguindo assim mesmo."
      return 0
    fi
    sleep 5
    waited=$((waited + 5))
  done
}

# ssh_ports — TCP ports sshd listens on (from its effective configuration), plus SSH_PORT.
ssh_ports() {
  {
    printf '%s\n' "$SSH_PORT"
    if command -v sshd >/dev/null 2>&1; then
      sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }'
    fi
  } | grep -E '^[0-9]+$' | sort -un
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
wait_for_apt
apt-get update -q "${APT_LOCK[@]}"
apt-get upgrade "${APT_OPTS[@]}"
apt-get install "${APT_OPTS[@]}" --no-install-recommends \
  ca-certificates curl gnupg git ufw unattended-upgrades \
  util-linux cron gzip tar openssl dnsutils htop procps
ok "Sistema atualizado."

# ---------------------------------------------------------------------------
log "2/8 Fuso horário: $TIMEZONE"
if [ ! -e "/usr/share/zoneinfo/$TIMEZONE" ]; then
  warn "Fuso horário desconhecido: $TIMEZONE (veja: timedatectl list-timezones). Mantendo o atual."
elif [ "$(timedatectl show -p Timezone --value 2>/dev/null || true)" != "$TIMEZONE" ]; then
  if ! timedatectl set-timezone "$TIMEZONE" 2>/dev/null; then
    # Without systemd/timedated (containers, minimal images): set it by hand.
    if ln -sf "/usr/share/zoneinfo/$TIMEZONE" /etc/localtime; then
      printf '%s\n' "$TIMEZONE" > /etc/timezone
    else
      warn "Não foi possível ajustar o fuso horário."
    fi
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
  apt-get update -q "${APT_LOCK[@]}"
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
mapfile -t ssh_port_list < <(ssh_ports)
log "4/8 Firewall (ufw): SSH ${ssh_port_list[*]/%//tcp}, 80/tcp, 443/tcp, 443/udp"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
# SSH first: enabling ufw over an SSH session must never lock you out.
for port in "${ssh_port_list[@]}"; do
  ufw allow "${port}/tcp" comment 'SSH' >/dev/null
done
ufw allow 80/tcp comment 'HTTP (Caddy / Lets Encrypt)' >/dev/null
ufw allow 443/tcp comment 'HTTPS (Caddy)' >/dev/null
ufw allow 443/udp comment 'HTTP/3 (Caddy)' >/dev/null
ufw --force enable >/dev/null
ok "Firewall ativo."
# Docker publishes container ports through its own iptables rules, BEFORE ufw: a
# "ports:" entry in docker-compose.yml is reachable from the internet whatever ufw
# says. Only Caddy publishes ports (80/443); Postgres and the app stay internal.
log "Atenção: portas publicadas pelo Docker (\"ports:\" no docker-compose.yml) passam por fora do ufw. Só o Caddy (80/443) publica portas; não publique o Postgres."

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
    # sshd keeps the FIRST value it reads for each option and reads
    # sshd_config.d/*.conf in name order: the file must sort before the cloud
    # images' "50-cloud-init.conf" (PasswordAuthentication yes), hence "00-".
    sshd_dropin=/etc/ssh/sshd_config.d/00-jornada.conf
    rm -f /etc/ssh/sshd_config.d/99-jornada.conf # older versions of this script
    cat > "$sshd_dropin" <<'SSHD'
# Managed by deploy/scripts/install-server.sh (DISABLE_SSH_PASSWORD=1)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
    if sshd -t; then
      effective="$(sshd -T 2>/dev/null | awk '$1 == "passwordauthentication" { print $2 }')"
      if [ "$effective" = "no" ]; then
        systemctl reload ssh 2>/dev/null || systemctl restart ssh 2>/dev/null || warn "Recarregue o SSH manualmente (systemctl restart ssh)."
        ok "Login SSH por senha desativado (somente chaves)."
      else
        warn "O SSH continua aceitando senha (outra configuração em /etc/ssh tem prioridade). Confira: sshd -T | grep -i passwordauthentication"
      fi
    else
      rm -f "$sshd_dropin"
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
disk_free_mb=$(df -Pm / | awk 'NR == 2 { print $4 }')
if [ "$ram_mb" -ge "$SWAP_WHEN_RAM_BELOW_MB" ] || [ "$swap_mb" -gt 0 ]; then
  ok "RAM: ${ram_mb} MB, swap: ${swap_mb} MB — nada a fazer."
elif [ "$disk_free_mb" -lt $((SWAP_SIZE_MB + 5120)) ]; then
  warn "Swap não criado: só ${disk_free_mb} MB livres no disco (precisa de ${SWAP_SIZE_MB} MB + 5 GB de folga)."
else
  if [ ! -f /swapfile ]; then
    fallocate -l "${SWAP_SIZE_MB}M" /swapfile 2>/dev/null \
      || dd if=/dev/zero of=/swapfile bs=1M count="$SWAP_SIZE_MB" status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  if swapon /swapfile 2>/dev/null; then
    grep -qE '^/swapfile[[:space:]]' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
    printf 'vm.swappiness=10\n' > /etc/sysctl.d/99-jornada-swap.conf
    sysctl -q -p /etc/sysctl.d/99-jornada-swap.conf || true
    ok "Swap de ${SWAP_SIZE_MB} MB ativo (RAM: ${ram_mb} MB)."
  else
    warn "Não foi possível ativar o swap (/swapfile). O build da imagem precisa de ~1 GB de memória livre."
  fi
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
  # Rewritten on every run so the port list follows sshd. backend=systemd:
  # Ubuntu 24.04 may have no /var/log/auth.log.
  cat > /etc/fail2ban/jail.d/jornada-sshd.local <<JAIL
# Managed by deploy/scripts/install-server.sh (rewritten on every run)
[sshd]
enabled = true
port = $(IFS=,; printf '%s' "${ssh_port_list[*]}")
backend = systemd
maxretry = 6
bantime = 1h
JAIL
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
# Security summary: what is still up to the operator (docs/DEPLOY-HOSTINGER.md,
# "Segurança e LGPD"). Printed last so it is not lost in the apt output.
public_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
ssh_password_auth="$(sshd -T 2>/dev/null | awk '$1 == "passwordauthentication" { print $2 }')"
ssh_root_login="$(sshd -T 2>/dev/null | awk '$1 == "permitrootlogin" { print $2 }')"
if [ "$ssh_password_auth" = "yes" ]; then
  warn "O SSH ainda aceita login por senha (PermitRootLogin: ${ssh_root_login:-?}). Robôs tentam senhas o tempo todo: depois de confirmar que 'ssh ${DEPLOY_USER}@${public_ip:-<IP-do-VPS>}' entra com a sua chave, rode de novo: DISABLE_SSH_PASSWORD=1 bash install-server.sh"
fi
if [ -f /var/run/reboot-required ]; then
  warn "As atualizações instaladas pedem reinício (kernel/bibliotecas). Reinicie antes do primeiro deploy: reboot"
fi

# ---------------------------------------------------------------------------
if [ -s "$deploy_home/.ssh/authorized_keys" ]; then
  login_step="ssh ${DEPLOY_USER}@${public_ip:-<IP-do-VPS>}"
else
  login_step="su - ${DEPLOY_USER}     (ou adicione sua chave SSH e use: ssh ${DEPLOY_USER}@${public_ip:-<IP-do-VPS>})"
fi
cat <<EOF

=====================================================================
 Servidor pronto!  IP público: ${public_ip:-<IP-do-VPS>}
=====================================================================
Próximos passos (detalhes em docs/DEPLOY-HOSTINGER.md):

 1. Entre como o usuário de deploy (nova sessão, para o grupo docker valer):
      ${login_step}
 2. Clone o repositório:
      git clone https://github.com/joaoptc2/Consultorio.git ~/jornada && cd ~/jornada
 3. Gere o deploy/.env (segredos aleatórios; sem domínio próprio, o painel fica em
    painel.<IP-com-hífens>.sslip.io):
      ./deploy/scripts/init-env.sh --email voce@seudominio.com.br   (o SEU e-mail)
    Com domínio próprio: --host painel.seudominio.com.br (e um registro A apontando
    para ${public_ip:-o IP do VPS}).
 4. Primeiro deploy:
      ./deploy/scripts/deploy.sh
 5. Dados de demonstração (2 clínicas com domínio próprio) OU o administrador real:
      ./deploy/scripts/demo-data.sh
      ./deploy/scripts/create-platform-admin.sh

Firewall do hPanel (se ativo): libere TCP 22, 80, 443 e UDP 443.
EOF
