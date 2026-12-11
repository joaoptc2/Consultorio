#!/usr/bin/env bash
#
# check-deploy-config.sh — testa a configuração de deploy como o job "docker" do CI.
#
# Uso (de qualquer pasta; as etapas 2 e 3 precisam do Docker e são puladas sem ele):
#   .github/scripts/check-deploy-config.sh
#
# 0. "init-env.sh" gera um deploy/.env que o "deploy.sh --check" aceita e, rodando de
#    novo, não troca nenhum segredo; recusa o e-mail de exemplo da documentação e
#    mantém o VAPID_SUBJECT igual ao ACME_EMAIL quando o e-mail muda.
# 1. "deploy.sh --check" aceita um deploy/.env válido e recusa valores que derrubariam
#    a aplicação ou o Caddy (ex.: UPLOAD_MAX_MB fracionário, zero, acima de 200 ou vazio).
# 2. "docker compose config" aceita esse .env.
# 3. O Caddyfile é válido para todo UPLOAD_MAX_MB que o deploy.sh aceita, com o valor
#    que o docker-compose.yml de fato entrega ao Caddy ("docker compose run caddy").
#
# Tudo roda numa cópia temporária de deploy/ e num projeto Compose separado: o
# deploy/.env e os volumes de uma instalação real nunca são tocados.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
PROJECT="jornada-config-check-$$"
DEPLOY="$WORK/deploy"
ENV_FILE="$DEPLOY/.env"
failures=0

have_docker() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1
}

compose() {
  docker compose -p "$PROJECT" --project-directory "$DEPLOY" -f "$DEPLOY/docker-compose.yml" "$@"
}

cleanup() {
  if have_docker; then
    compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
  printf '[FALHOU] %s\n' "$*" >&2
  failures=$((failures + 1))
}
pass() { printf '[ok] %s\n' "$*"; }

# set_env <KEY> <value> — replaces (or appends) KEY=value in the test .env.
set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  awk -v k="$key" -v v="$value" '
    BEGIN { done = 0 }
    $0 ~ "^" k "=" { if (!done) { print k "=" v; done = 1 } ; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$ENV_FILE" > "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

unset_env() {
  local tmp
  tmp="$(mktemp)"
  grep -vE "^${1}=" "$ENV_FILE" > "$tmp" || true
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

check_env() {
  NO_COLOR=1 "$DEPLOY/scripts/deploy.sh" --check
}

caddy_validate() {
  compose run --rm --no-deps -T caddy \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
}

# --- Test copy of deploy/ ---------------------------------------------------------
cp -R "$REPO_DIR/deploy" "$DEPLOY"
rm -f "$ENV_FILE" "$DEPLOY/docker-compose.override.yml"

# --- 0. init-env.sh: a generated .env passes deploy.sh --check, re-runs keep it ----
if out="$(NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" --ip 203.0.113.10 --email ci@jornada-ci.test 2>&1)"; then
  pass "init-env.sh gera um .env aceito pelo deploy.sh --check"
else
  fail "init-env.sh falhou:"$'\n'"$out"
fi
if grep -qx 'PLATFORM_HOST=painel.203-0-113-10.sslip.io' "$ENV_FILE" \
  && [ "$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")" = 600 ]; then
  pass "init-env.sh: PLATFORM_HOST sslip.io a partir do IP e .env com permissão 600"
else
  fail "init-env.sh: PLATFORM_HOST ou permissão inesperados"
fi
cp "$ENV_FILE" "$WORK/env-first"
if NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" >/dev/null 2>&1 && cmp -s "$ENV_FILE" "$WORK/env-first"; then
  pass "init-env.sh de novo não troca nenhum segredo"
else
  fail "init-env.sh de novo alterou o .env"
fi
if grep -qx 'VAPID_SUBJECT=mailto:ci@jornada-ci.test' "$ENV_FILE"; then
  pass "init-env.sh: VAPID_SUBJECT segue o e-mail informado"
else
  fail "init-env.sh: VAPID_SUBJECT inesperado: $(grep '^VAPID_SUBJECT=' "$ENV_FILE" || true)"
fi
# A new --email also moves a VAPID_SUBJECT derived from the old one (a custom one stays).
if NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" --email ops@jornada-ci.test >/dev/null 2>&1 \
  && grep -qx 'ACME_EMAIL=ops@jornada-ci.test' "$ENV_FILE" \
  && grep -qx 'VAPID_SUBJECT=mailto:ops@jornada-ci.test' "$ENV_FILE" \
  && grep -qx "$(grep '^JWT_SECRET=' "$WORK/env-first")" "$ENV_FILE"; then
  pass "init-env.sh --email novo: ACME_EMAIL e VAPID_SUBJECT trocados, segredos mantidos"
else
  fail "init-env.sh --email novo: VAPID_SUBJECT ficou com o e-mail antigo ou segredo trocado"
fi
set_env VAPID_SUBJECT 'mailto:push@jornada-ci.test'
if NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" --email ci@jornada-ci.test >/dev/null 2>&1 \
  && grep -qx 'VAPID_SUBJECT=mailto:push@jornada-ci.test' "$ENV_FILE"; then
  pass "init-env.sh mantém um VAPID_SUBJECT personalizado"
else
  fail "init-env.sh sobrescreveu um VAPID_SUBJECT personalizado"
fi
rm -f "$ENV_FILE"
# Own domain: the next steps point to create-platform-admin and demo-data.sh --base <parent>
# (a bare demo-data.sh refuses a PLATFORM_HOST outside sslip.io/nip.io).
if out="$(NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" --email ci@jornada-ci.test --host plataforma.jornada-ci.test 2>&1)" \
  && [[ "$out" == *"create-platform-admin.sh"* && "$out" == *"demo-data.sh --base jornada-ci.test"* && "$out" == *"dig +short plataforma.jornada-ci.test"* ]]; then
  pass "init-env.sh --host: próximos passos com create-platform-admin e demo-data.sh --base"
else
  fail "init-env.sh --host: próximos passos inesperados:"$'\n'"$out"
fi
rm -f "$ENV_FILE"
# The example e-mail of the docs is refused before any file is written.
for example in voce@exemplo.com.br voce@seudominio.com.br VOCE@EXEMPLO.COM; do
  if out="$(NO_COLOR=1 "$DEPLOY/scripts/init-env.sh" --ip 203.0.113.10 --email "$example" 2>&1)"; then
    fail "init-env.sh aceitou o e-mail de exemplo $example"
  elif [ -e "$ENV_FILE" ]; then
    fail "init-env.sh recusou $example mas criou o deploy/.env"
  elif [[ "$out" != *exemplo* ]]; then
    fail "init-env.sh recusou $example sem explicar:"$'\n'"$out"
  else
    pass "init-env.sh recusa o e-mail de exemplo $example"
  fi
done

# --- A valid .env, filled by hand like the guide shows -------------------------------
cp "$DEPLOY/.env.example" "$ENV_FILE"
set_env PLATFORM_HOST plataforma.jornada-ci.test
set_env ACME_EMAIL ci@jornada-ci.test
set_env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
set_env JWT_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
set_env APP_ENCRYPTION_KEY "$(openssl rand -base64 32)"
set_env TLS_ASK_TOKEN "$(openssl rand -hex 32)"

# --- 1. deploy.sh --check ---------------------------------------------------------
if out="$(check_env 2>&1)"; then
  pass "deploy.sh --check aceita o .env válido"
else
  fail "deploy.sh --check recusou o .env válido:"$'\n'"$out"
fi

for example in voce@exemplo.com.br voce@seudominio.com.br; do
  set_env ACME_EMAIL "$example"
  if out="$(check_env 2>&1)"; then
    fail "deploy.sh --check aceitou ACME_EMAIL=$example"
  elif [[ "$out" != *ACME_EMAIL* ]]; then
    fail "deploy.sh --check recusou ACME_EMAIL=$example sem citar a variável:"$'\n'"$out"
  else
    pass "deploy.sh --check recusa o e-mail de exemplo $example"
  fi
done
set_env ACME_EMAIL ci@jornada-ci.test

for bad in '15.5' '0' '201' '1000' 'abc' '15MB' '-5' ''; do
  set_env UPLOAD_MAX_MB "$bad"
  if out="$(check_env 2>&1)"; then
    fail "deploy.sh --check aceitou UPLOAD_MAX_MB='$bad'"
  elif [[ "$out" != *UPLOAD_MAX_MB* ]]; then
    fail "deploy.sh --check recusou UPLOAD_MAX_MB='$bad' sem citar a variável:"$'\n'"$out"
  else
    pass "deploy.sh --check recusa UPLOAD_MAX_MB='$bad'"
  fi
done

# Accepted values (absent = default 15 in the app and in the compose file).
accepted=()
for good in '1' '15' '200' '15 # comentário' '<ausente>'; do
  if [ "$good" = '<ausente>' ]; then unset_env UPLOAD_MAX_MB; else set_env UPLOAD_MAX_MB "$good"; fi
  if out="$(check_env 2>&1)"; then
    pass "deploy.sh --check aceita UPLOAD_MAX_MB='$good'"
    accepted+=("$good")
  else
    fail "deploy.sh --check recusou UPLOAD_MAX_MB='$good':"$'\n'"$out"
  fi
done

# --- 2 and 3. Compose and Caddy (Docker) ----------------------------------------------
if have_docker; then
  set_env UPLOAD_MAX_MB 15
  if compose config --quiet; then
    pass "docker compose config"
  else
    fail "docker compose config recusou o .env válido"
  fi

  for good in "${accepted[@]}"; do
    if [ "$good" = '<ausente>' ]; then unset_env UPLOAD_MAX_MB; else set_env UPLOAD_MAX_MB "$good"; fi
    if out="$(caddy_validate 2>&1)"; then
      pass "Caddyfile válido com UPLOAD_MAX_MB='$good'"
    else
      fail "Caddyfile inválido com UPLOAD_MAX_MB='$good' (aceito pelo deploy.sh):"$'\n'"$(printf '%s\n' "$out" | tail -n 3)"
    fi
  done
else
  printf '[aviso] Docker indisponível: etapas do Compose e do Caddy puladas.\n' >&2
fi

if [ "$failures" -gt 0 ]; then
  printf '\n%d verificação(ões) falharam.\n' "$failures" >&2
  exit 1
fi
printf '\nConfiguração de deploy OK.\n'
