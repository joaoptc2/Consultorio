#!/usr/bin/env bash
#
# deploy.sh — primeiro deploy e atualizações da Jornada no servidor.
#
# Uso (como o usuário de deploy, de qualquer pasta):
#   ./deploy/scripts/deploy.sh                # atualiza o código e reimplanta
#   ./deploy/scripts/deploy.sh --no-pull      # reimplanta o código atual (sem git pull)
#   ./deploy/scripts/deploy.sh --no-backup    # não faz backup do banco antes
#   ./deploy/scripts/deploy.sh --no-cache     # reconstrói a imagem do zero
#   ./deploy/scripts/deploy.sh --check        # só confere o deploy/.env (não mexe nos containers)
#
# Mudou o deploy/.env? Aplique com "./deploy/scripts/deploy.sh --no-pull": o .env é
# conferido ANTES de recriar os containers (um valor inválido derrubaria o Caddy ou
# a aplicação, e com eles todas as clínicas).
#
# Passos:
#   1. Confere o deploy/.env (variáveis obrigatórias, formato das chaves, permissões).
#   2. git pull --ff-only (recusa se houver alterações locais não commitadas).
#   3. Backup do banco (se ele já estiver rodando) — as migrações rodam na subida.
#   4. docker compose build (imagem da aplicação) e up -d (sobe/atualiza tudo).
#   5. Aguarda o healthcheck da aplicação (/api/health); se falhar, mostra os logs.
#   6. Remove imagens antigas e cache de build com mais de 7 dias.
#   7. Mostra o status e testa https://<PLATFORM_HOST>/api/health.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

check_env() {
  local problems=() key value decoded_len
  for key in PLATFORM_HOST ACME_EMAIL POSTGRES_PASSWORD JWT_SECRET APP_ENCRYPTION_KEY; do
    [ -n "$(env_get "$key")" ] || problems+=("$key está vazio")
  done

  value="$(env_get PLATFORM_HOST)"
  case "$value" in
    *seudominio*|*example.com*) problems+=("PLATFORM_HOST ainda está com o valor de exemplo ($value)") ;;
    *://*|*/*) problems+=("PLATFORM_HOST deve ser só o domínio, sem https:// e sem barras ($value)") ;;
  esac
  value="$(env_get ACME_EMAIL)"
  case "${value,,}" in
    *seudominio*|*example.com*|*@exemplo.com*) problems+=("ACME_EMAIL ainda está com o e-mail de exemplo ($value): use o seu") ;;
  esac

  value="$(env_get JWT_SECRET)"
  if [ -n "$value" ] && [ "${#value}" -lt 32 ]; then
    problems+=("JWT_SECRET precisa de pelo menos 32 caracteres (openssl rand -base64 48)")
  fi

  value="$(env_get APP_ENCRYPTION_KEY)"
  if [ -n "$value" ]; then
    decoded_len="$({ printf '%s' "$value" | base64 -d 2>/dev/null || true; } | wc -c | tr -d ' ')"
    [ "$decoded_len" = "32" ] || problems+=("APP_ENCRYPTION_KEY precisa ser 32 bytes em base64 (openssl rand -base64 32)")
  fi

  value="$(env_get POSTGRES_PASSWORD)"
  if [[ -n "$value" && ! "$value" =~ ^[A-Za-z0-9._~-]+$ ]] && [ -z "$(env_get DATABASE_URL)" ]; then
    problems+=("POSTGRES_PASSWORD tem caracteres que quebram a URL do banco; use openssl rand -hex 24")
  fi

  # Same range as the app (apps/api/src/config/env.ts) and an integer, because the
  # Caddyfile appends ".9MiB" to it (decision I5): "15.5" would stop Caddy.
  if env_has UPLOAD_MAX_MB; then
    value="$(env_get UPLOAD_MAX_MB)"
    if [ -z "$value" ]; then
      problems+=("UPLOAD_MAX_MB está vazio: defina um número inteiro de MB (ex.: 15) ou apague a linha")
    elif [[ ! "$value" =~ ^[1-9][0-9]*$ ]] || [ "${#value}" -gt 3 ] || [ "$value" -gt 200 ]; then
      problems+=("UPLOAD_MAX_MB deve ser um número inteiro de MB, de 1 a 200, sem casas decimais ($value)")
    fi
  fi

  value="$(env_get TLS_ASK_TOKEN)"
  if [ -z "$value" ]; then
    warn "TLS_ASK_TOKEN vazio: recomendado gerar um (openssl rand -hex 32)."
  elif [[ ! "$value" =~ ^[A-Za-z0-9]+$ ]]; then
    problems+=("TLS_ASK_TOKEN deve ter só letras e números (openssl rand -hex 32)")
  fi

  if [ -z "$(env_get VAPID_PUBLIC_KEY)" ]; then
    warn "Push desativado (VAPID_PUBLIC_KEY vazio). Veja docs/DEPLOY-HOSTINGER.md, seção Push."
  fi

  if [ -n "$(env_get GOOGLE_CLIENT_ID)" ]; then
    value="$(env_get GOOGLE_OAUTH_REDIRECT_URL)"
    case "$value" in
      "https://$(env_get PLATFORM_HOST)/api/m/agenda/public/google/callback") ;;
      *) warn "GOOGLE_OAUTH_REDIRECT_URL ($value) deveria ser https://$(env_get PLATFORM_HOST)/api/m/agenda/public/google/callback" ;;
    esac
    [ -n "$(env_get GOOGLE_CLIENT_SECRET)" ] || problems+=("GOOGLE_CLIENT_SECRET está vazio (GOOGLE_CLIENT_ID está definido)")
  fi

  if [ "${#problems[@]}" -gt 0 ]; then
    printf '%s[erro]%s Corrija o arquivo %s:\n' "$C_RED" "$C_RESET" "$ENV_FILE" >&2
    printf '  - %s\n' "${problems[@]}" >&2
    exit 1
  fi

  # Secrets must not be readable by other users.
  if [ -n "$(find "$ENV_FILE" -perm /077 2>/dev/null)" ]; then
    chmod 600 "$ENV_FILE" && log "Permissões de $ENV_FILE ajustadas para 600."
  fi
  ok "deploy/.env conferido."
}

update_code() {
  if ! git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    warn "$REPO_DIR não é um repositório git; pulando o git pull."
    return 0
  fi
  if ! git -C "$REPO_DIR" diff --quiet || ! git -C "$REPO_DIR" diff --cached --quiet; then
    die "Há alterações locais não commitadas em $REPO_DIR (git status). Desfaça-as ou use --no-pull."
  fi
  local before after
  before="$(git -C "$REPO_DIR" rev-parse HEAD)"
  log "Atualizando o código (git pull --ff-only)..."
  git -C "$REPO_DIR" pull --ff-only
  after="$(git -C "$REPO_DIR" rev-parse HEAD)"
  if [ "$before" = "$after" ]; then
    ok "Código já estava atualizado ($(git -C "$REPO_DIR" log -1 --format='%h %s'))."
  else
    ok "Código atualizado: ${before:0:7} -> ${after:0:7}"
    git -C "$REPO_DIR" log --oneline -n 20 "${before}..${after}" || true
    # If the deploy scripts themselves changed, continue with the new version.
    if ! git -C "$REPO_DIR" diff --quiet "$before" "$after" -- deploy/scripts; then
      log "Scripts de deploy mudaram; reiniciando com a nova versão..."
      exec "$SCRIPTS_DIR/deploy.sh" --no-pull "${ORIGINAL_ARGS[@]}"
    fi
  fi
}

main() {
  local pull=1 backup=1 check_only=0 build_args=(--pull)
  ORIGINAL_ARGS=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --check) check_only=1 ;;
      --no-pull) pull=0 ;;
      --no-backup) backup=0; ORIGINAL_ARGS+=("$1") ;;
      --no-cache) build_args+=(--no-cache); ORIGINAL_ARGS+=("$1") ;;
      -h|--help) usage; exit 0 ;;
      *) die "Opção desconhecida: $1 (use --help)" ;;
    esac
    shift
  done

  if [ "$check_only" -eq 1 ]; then
    require_env_file
    check_env
    return 0
  fi

  title "Deploy Jornada"
  require_docker
  require_env_file
  check_env

  if [ "$pull" -eq 1 ]; then
    update_code
  fi

  if [ "$backup" -eq 1 ] && service_running db; then
    title "Backup do banco antes da atualização"
    "$SCRIPTS_DIR/backup.sh" --db-only || die "Backup falhou; deploy interrompido (use --no-backup para ignorar)."
  fi

  title "Construindo a imagem"
  compose build "${build_args[@]}" app

  title "Subindo os serviços"
  compose up -d --remove-orphans

  log "Aguardando a aplicação ficar saudável (migrações + inicialização)..."
  if ! wait_healthy app 300; then
    compose logs --tail=120 app || true
    die "A aplicação não ficou saudável. Veja os logs acima (./deploy/scripts/logs.sh app)."
  fi
  ok "Aplicação saudável."

  title "Limpeza"
  docker image prune -f >/dev/null || true
  docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
  ok "Imagens antigas removidas."

  title "Status"
  compose ps
  printf '\n'
  # shellcheck disable=SC2016
  if compose exec -T app node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||3000)+"/api/health").then(r=>r.text()).then(t=>{console.log(t)})' 2>/dev/null; then
    ok "Health interno OK."
  fi

  local host
  host="$(env_get PLATFORM_HOST)"
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS --max-time 15 "https://$host/api/health" >/dev/null 2>&1; then
      ok "https://$host/api/health respondendo."
    else
      warn "https://$host ainda não responde. Confira o DNS (dig +short $host) e os logs do Caddy (./deploy/scripts/logs.sh caddy)."
    fi
  fi

  ok "Deploy concluído."
}

main "$@"
exit $?
