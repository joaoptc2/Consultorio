#!/usr/bin/env bash
#
# init-env.sh — cria (ou completa) o deploy/.env com segredos aleatórios.
#
# Uso (no servidor, como o usuário de deploy, de qualquer pasta):
#   ./deploy/scripts/init-env.sh --email voce@seudominio.com.br
#       (troque pelo SEU e-mail: o Let's Encrypt avisa nele sobre os certificados)
#       Sem domínio próprio: o painel fica em painel.<IP-com-hífens>.sslip.io
#       (ex.: painel.203-0-113-10.sslip.io), um DNS público e gratuito que responde
#       com o IP escrito no próprio nome. Bom para testar; para produção, use um domínio.
#   ./deploy/scripts/init-env.sh --email voce@seudominio.com.br --host painel.seudominio.com.br
#       Com domínio próprio (crie antes o registro DNS "A" apontando para o IP do VPS).
#
# Opções:
#   --email <e-mail>   e-mail do Let's Encrypt (ACME_EMAIL), usado também no VAPID_SUBJECT
#   --host <domínio>   domínio do painel da plataforma (PLATFORM_HOST)
#   --ip <IPv4>        IP público para o endereço sslip.io (padrão: detectado com hostname -I)
#
# Pode rodar de novo a qualquer momento: só preenche o que está vazio ou com valor de
# exemplo. Segredos já definidos NUNCA são trocados (trocar POSTGRES_PASSWORD ou
# APP_ENCRYPTION_KEY de uma instalação em uso quebra o banco e as integrações).
# Gera: POSTGRES_PASSWORD, JWT_SECRET, APP_ENCRYPTION_KEY, TLS_ASK_TOKEN e o par de
# chaves VAPID (notificações push). No fim confere tudo com "deploy.sh --check".
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

# env_set <KEY> <value> — replaces the last KEY= line of deploy/.env (or appends
# one). The file is rewritten through a 600 temp file in the same folder.
env_set() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp "$DEPLOY_DIR/.env.XXXXXX")"
  if env_has "$key"; then
    KEY="$key" VALUE="$value" awk '
      BEGIN { key = ENVIRON["KEY"]; value = ENVIRON["VALUE"] }
      { lines[NR] = $0 }
      $0 ~ "^[[:space:]]*(export[[:space:]]+)?" key "[[:space:]]*=" { last = NR }
      END { for (i = 1; i <= NR; i++) print (i == last ? key "=" value : lines[i]) }
    ' "$ENV_FILE" > "$tmp"
  else
    { cat "$ENV_FILE"; printf '%s=%s\n' "$key" "$value"; } > "$tmp"
  fi
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# is_placeholder <value> — empty or still an example value (.env.example or the docs).
is_placeholder() {
  case "${1,,}" in
    ''|*seudominio*|*example.com*|*@exemplo.com*) return 0 ;;
    *) return 1 ;;
  esac
}

# set_if_empty <KEY> <value> — fills KEY only when it is empty (never rotates).
set_if_empty() {
  if [ -z "$(env_get "$1")" ]; then
    env_set "$1" "$2"
    ok "$1 gerado."
  fi
}

is_ipv4() {
  [[ "$1" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  local part
  for part in "${BASH_REMATCH[@]:1}"; do
    [ "$part" -le 255 ] || return 1
  done
}

is_private_ipv4() {
  case "$1" in
    10.*|127.*|169.254.*|192.168.*|100.6[4-9].*|100.[7-9][0-9].*|100.1[01][0-9].*|100.12[0-7].*) return 0 ;;
    172.1[6-9].*|172.2[0-9].*|172.3[01].*) return 0 ;;
    *) return 1 ;;
  esac
}

# public_ipv4 — first public IPv4 of this machine (no external "what is my IP" service).
public_ipv4() {
  local addr
  for addr in $(hostname -I 2>/dev/null || true); do
    if is_ipv4 "$addr" && ! is_private_ipv4 "$addr"; then
      printf '%s' "$addr"
      return 0
    fi
  done
  return 1
}

# hex_to_b64url <hex> — base64url without padding (the format web-push expects).
hex_to_b64url() {
  # shellcheck disable=SC2059 # the format is the escaped bytes on purpose
  printf "$(printf '%s' "$1" | sed 's/../\\x&/g')" | base64 | tr -d '\n=' | tr '+/' '-_'
}

# vapid_keys — prints "<public> <private>": a P-256 key pair, like
# web-push generateVAPIDKeys() (public = 65-byte uncompressed point).
vapid_keys() {
  local key_file text priv pub
  key_file="$(mktemp)"
  openssl ecparam -name prime256v1 -genkey -noout -out "$key_file" 2>/dev/null
  text="$(openssl ec -in "$key_file" -noout -text 2>/dev/null)"
  rm -f "$key_file"
  priv="$(printf '%s\n' "$text" | awk '/^priv:/ { f = 1; next } /^[^ ]/ { f = 0 } f' | tr -d ' :\n')"
  pub="$(printf '%s\n' "$text" | awk '/^pub:/ { f = 1; next } /^[^ ]/ { f = 0 } f' | tr -d ' :\n')"
  # OpenSSL may print a leading 00 byte or drop leading zeros: normalize to 32 bytes.
  while [ "${#priv}" -lt 64 ]; do priv="0$priv"; done
  priv="${priv: -64}"
  if [ "${#pub}" -ne 130 ] || [ "${pub:0:2}" != "04" ]; then
    return 1
  fi
  printf '%s %s\n' "$(hex_to_b64url "$pub")" "$(hex_to_b64url "$priv")"
}

main() {
  local email="" host="" ip=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --email) [ "$#" -ge 2 ] || die "--email precisa de um valor."; email="$2"; shift ;;
      --host) [ "$#" -ge 2 ] || die "--host precisa de um valor."; host="$2"; shift ;;
      --ip) [ "$#" -ge 2 ] || die "--ip precisa de um valor."; ip="$2"; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "Opção desconhecida: $1 (use --help)" ;;
    esac
    shift
  done
  require_cmd openssl "Instale com: sudo apt-get install -y openssl"
  host="${host,,}"

  if [ -n "$email" ] && [[ ! "$email" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
    die "E-mail inválido: $email"
  fi
  if [ -n "$email" ] && is_placeholder "$email"; then
    die "$email é o e-mail de exemplo da documentação. Use o SEU e-mail (o Let's Encrypt avisa nele sobre os certificados)."
  fi
  if [ -n "$host" ] && [[ ! "$host" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]; then
    die "Domínio inválido: $host (só o domínio, sem https:// e sem barras)"
  fi
  if [ -n "$ip" ] && ! is_ipv4 "$ip"; then
    die "IP inválido: $ip"
  fi

  # Fail before touching any file.
  if [ -z "$email" ] && is_placeholder "$(env_get ACME_EMAIL)"; then
    die "Informe o SEU e-mail para o Let's Encrypt: --email voce@seudominio.com.br"
  fi

  if [ -f "$ENV_FILE" ]; then
    log "Completando o $ENV_FILE existente (segredos já definidos são mantidos)."
  else
    install -m 600 "$DEPLOY_DIR/.env.example" "$ENV_FILE"
    ok "deploy/.env criado a partir do .env.example."
  fi
  chmod 600 "$ENV_FILE"

  # --- Domain -----------------------------------------------------------------
  local current_host
  current_host="$(env_get PLATFORM_HOST)"
  if [ -n "$host" ]; then
    env_set PLATFORM_HOST "$host"
  elif is_placeholder "$current_host" || [ -n "$ip" ]; then
    if [ -z "$ip" ]; then
      ip="$(public_ipv4)" || die "Não encontrei um IP público nesta máquina. Use --ip <IP-do-VPS> ou --host <domínio>."
    fi
    host="painel.${ip//./-}.sslip.io"
    env_set PLATFORM_HOST "$host"
    log "Sem domínio próprio: usando $host (sslip.io)."
  else
    host="$current_host"
  fi
  ok "PLATFORM_HOST=$host"

  # --- E-mail -------------------------------------------------------------------
  local old_email vapid_subject
  old_email="$(env_get ACME_EMAIL)"
  if [ -n "$email" ]; then
    env_set ACME_EMAIL "$email"
  fi
  email="$(env_get ACME_EMAIL)"
  ok "ACME_EMAIL=$email"
  # VAPID_SUBJECT follows ACME_EMAIL while it was derived from it (a custom one is kept).
  vapid_subject="$(env_get VAPID_SUBJECT)"
  if is_placeholder "$vapid_subject" || { [ -n "$old_email" ] && [ "$vapid_subject" = "mailto:$old_email" ]; }; then
    [ "$vapid_subject" = "mailto:$email" ] || env_set VAPID_SUBJECT "mailto:$email"
  fi

  # --- Secrets (only when empty) -----------------------------------------------
  set_if_empty POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  set_if_empty JWT_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
  set_if_empty APP_ENCRYPTION_KEY "$(openssl rand -base64 32 | tr -d '\n')"
  set_if_empty TLS_ASK_TOKEN "$(openssl rand -hex 32)"

  if [ -z "$(env_get VAPID_PUBLIC_KEY)" ] && [ -z "$(env_get VAPID_PRIVATE_KEY)" ]; then
    local pair
    if pair="$(vapid_keys)"; then
      env_set VAPID_PUBLIC_KEY "${pair%% *}"
      env_set VAPID_PRIVATE_KEY "${pair##* }"
      ok "Chaves VAPID (notificações push) geradas."
    else
      warn "Não foi possível gerar as chaves VAPID com o openssl; o push fica desativado (veja docs/DEPLOY-HOSTINGER.md, seção Push)."
    fi
  fi

  # The example redirect URL would only produce a "Google incompleto" warning.
  if [ -z "$(env_get GOOGLE_CLIENT_ID)" ] && is_placeholder "$(env_get GOOGLE_OAUTH_REDIRECT_URL)"; then
    env_set GOOGLE_OAUTH_REDIRECT_URL ""
  fi

  chmod 600 "$ENV_FILE"
  title "Conferindo o deploy/.env"
  "$SCRIPTS_DIR/deploy.sh" --check

  printf '\n'
  ok "Pronto. Próximos passos:"
  printf '  1. ./deploy/scripts/deploy.sh\n'
  case "$host" in
    *.sslip.io|*.nip.io)
      printf '  2. ./deploy/scripts/demo-data.sh            (clínicas de demonstração)\n'
      printf '     ou ./deploy/scripts/create-platform-admin.sh\n'
      printf '  Painel: https://%s/plataforma\n' "$host"
      ;;
    *)
      printf '  2. ./deploy/scripts/create-platform-admin.sh   (o seu acesso de operador)\n'
      printf '     ou ./deploy/scripts/demo-data.sh --base %s   (demonstração; precisa do DNS curinga *.%s)\n' "${host#*.}" "${host#*.}"
      printf '  Painel: https://%s/plataforma\n' "$host"
      printf '  Confira o DNS antes do deploy: dig +short %s  (deve mostrar o IP do VPS)\n' "$host"
      ;;
  esac
}

main "$@"
