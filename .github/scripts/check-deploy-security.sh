#!/usr/bin/env bash
#
# check-deploy-security.sh — confere as proteções do deploy e, opcionalmente, ataca de
# fora uma instalação no ar.
#
# Uso (de qualquer pasta):
#   .github/scripts/check-deploy-security.sh
#       Estático (CI): docker-compose.yml (via "docker compose config"), Caddyfile (via
#       "caddy adapt") e Dockerfile. Sem Docker, confere só o texto dos arquivos.
#   .github/scripts/check-deploy-security.sh --live https://painel.203-0-113-10.sslip.io \
#       [--clinic https://clinica.203-0-113-10.sslip.io]
#       Também testa a instalação no ar como um visitante qualquer (só curl): rotas
#       /internal bloqueadas, certificado negado para domínio não cadastrado, portas do
#       Postgres/app fechadas, cabeçalhos de segurança, CSRF, CORS, Socket.IO de outra
#       origem, isolamento plataforma × clínica e erros sem detalhes internos.
#       Rode do seu computador ou do próprio VPS depois de cada deploy.
#
# Opções do --live:
#   --clinic <URL>       endereço de uma clínica cadastrada (recomendado)
#   --resolve-to <IP>    conecta neste IP em vez de usar o DNS (ex.: 127.0.0.1 no VPS)
#   --cacert <arquivo>   CA adicional (só em testes com o CA interno do Caddy)
#   --static-only / --no-static   pula a parte ao vivo / a parte estática
#
# Variáveis: CADDY_IMAGE (padrão caddy:2), usada no "caddy adapt".
# Saída: 0 se tudo passou; 1 se alguma conferência falhou.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CADDY_IMAGE="${CADDY_IMAGE:-caddy:2}"
LIVE_PLATFORM=""
LIVE_CLINIC=""
RESOLVE_TO=""
CACERT=""
RUN_STATIC=1
failures=0
skipped=0

usage() {
  sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

fail() {
  printf '[FALHOU] %s\n' "$*" >&2
  failures=$((failures + 1))
}
pass() { printf '[ok] %s\n' "$*"; }
skip() {
  printf '[pulado] %s\n' "$*"
  skipped=$((skipped + 1))
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --live) [ "$#" -ge 2 ] || { echo "--live requer a URL do painel" >&2; exit 2; }; LIVE_PLATFORM="${2%/}"; shift ;;
    --clinic) [ "$#" -ge 2 ] || { echo "--clinic requer uma URL" >&2; exit 2; }; LIVE_CLINIC="${2%/}"; shift ;;
    --resolve-to) [ "$#" -ge 2 ] || { echo "--resolve-to requer um IP" >&2; exit 2; }; RESOLVE_TO="$2"; shift ;;
    --cacert) [ "$#" -ge 2 ] || { echo "--cacert requer um arquivo" >&2; exit 2; }; CACERT="$2"; shift ;;
    --no-static) RUN_STATIC=0 ;;
    --static-only) LIVE_PLATFORM="" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opção desconhecida: $1 (use --help)" >&2; exit 2 ;;
  esac
  shift
done

have_docker() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1
}

# ===========================================================================
# Static checks
# ===========================================================================
WORK=""
cleanup() { [ -z "$WORK" ] || rm -rf "$WORK"; }
trap cleanup EXIT

static_checks() {
  local deploy
  WORK="$(mktemp -d)"
  deploy="$WORK/deploy"
  mkdir -p "$deploy"
  cp "$REPO_DIR/deploy/docker-compose.yml" "$REPO_DIR/deploy/Caddyfile" "$deploy/"
  # Test values only (never a real deploy/.env).
  cat > "$deploy/.env" <<'ENV'
PLATFORM_HOST=painel.exemplo.test
ACME_EMAIL=seguranca@exemplo.test
TLS_ASK_TOKEN=0123456789abcdef0123456789abcdef
POSTGRES_PASSWORD=0123456789abcdef0123456789abcdef
JWT_SECRET=check-deploy-security-not-a-real-secret-0123456789
APP_ENCRYPTION_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=
ENV

  # --- Dockerfile: the final stage runs as an unprivileged user.
  local last_user
  last_user="$(awk 'toupper($1) == "USER" { u = $2 } END { print u }' "$REPO_DIR/deploy/Dockerfile")"
  if [ -n "$last_user" ] && [ "$last_user" != "root" ] && [ "$last_user" != "0" ]; then
    pass "Dockerfile: a imagem roda como '$last_user' (não root)"
  else
    fail "Dockerfile: a última instrução USER deveria ser um usuário sem privilégios (encontrado: '${last_user:-nenhum}')"
  fi

  if ! have_docker; then
    skip "Docker indisponível: docker-compose.yml e Caddyfile conferidos só pelo texto"
    if grep -q 'includeSubDomains' "$deploy/Caddyfile"; then
      fail "Caddyfile: HSTS com includeSubDomains (afetaria todos os subdomínios do domínio de uma clínica)"
    else
      pass "Caddyfile: HSTS sem includeSubDomains"
    fi
    if grep -qE '^[[:space:]]*-Via' "$deploy/Caddyfile"; then pass "Caddyfile: remove o cabeçalho Via"; else fail "Caddyfile: não remove o cabeçalho Via"; fi
    return 0
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    skip "python3 indisponível: conferências estruturadas puladas"
    return 0
  fi

  # --- docker-compose.yml (effective configuration, no override file).
  local compose_json
  if ! compose_json="$(docker compose -p jornada-security-check --project-directory "$deploy" -f "$deploy/docker-compose.yml" config --format json 2>&1)"; then
    fail "docker compose config falhou: $compose_json"
    return 0
  fi
  local out
  out="$(printf '%s' "$compose_json" | python3 -c '
import json, sys
cfg = json.load(sys.stdin)
services = cfg.get("services", {})
networks = cfg.get("networks", {})
res = []
def ok(msg): res.append("ok\t" + msg)
def bad(msg): res.append("fail\t" + msg)

published = sorted(n for n, s in services.items() if s.get("ports"))
if published == ["caddy"]:
    ok("só o Caddy publica portas (Postgres e app ficam na rede interna)")
else:
    bad("serviços com portas publicadas: %s (esperado: só caddy)" % published)
caddy_ports = sorted({str(p.get("target")) + "/" + p.get("protocol", "tcp") for p in services.get("caddy", {}).get("ports", [])})
if set(caddy_ports) <= {"80/tcp", "443/tcp", "443/udp"}:
    ok("Caddy publica só 80/tcp, 443/tcp e 443/udp")
else:
    bad("Caddy publica portas inesperadas: %s" % caddy_ports)

for name, s in services.items():
    for v in s.get("volumes", []):
        src = str(v.get("source", ""))
        if v.get("type") == "bind" and ("docker.sock" in src or src in ("/", "/etc", "/root", "/home", "/var/run")):
            bad("%s monta %s do servidor" % (name, src))
    if s.get("privileged"):
        bad("%s roda com privileged: true" % name)
    for key in ("network_mode", "pid", "ipc"):
        if str(s.get(key, "")) == "host":
            bad("%s usa %s: host" % (name, key))
    if "no-new-privileges:true" in (s.get("security_opt") or []):
        ok("%s: no-new-privileges" % name)
    else:
        bad("%s: falta security_opt no-new-privileges:true" % name)
if not any(l.startswith("fail\t") and "monta" in l for l in res):
    ok("nenhum serviço monta o docker.sock ou pastas sensíveis do servidor")

allowed_caps = {"app": set(), "caddy": {"NET_BIND_SERVICE"}, "db": {"CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"}}
for name, allowed in allowed_caps.items():
    s = services.get(name, {})
    drop = {c.upper() for c in (s.get("cap_drop") or [])}
    add = {c.upper() for c in (s.get("cap_add") or [])}
    if "ALL" in drop and add <= allowed:
        ok("%s: cap_drop ALL%s" % (name, (" + " + ", ".join(sorted(add))) if add else ""))
    else:
        bad("%s: capabilities demais (cap_drop=%s cap_add=%s; permitido: %s)" % (name, sorted(drop), sorted(add), sorted(allowed) or "nenhuma"))

app_user = str(services.get("app", {}).get("user", ""))
if app_user in ("root", "0") or app_user.startswith("0:") or app_user.startswith("root:"):
    bad("app: user: %s no docker-compose.yml (a imagem roda como node)" % app_user)
else:
    ok("app: não sobrescreve o usuário da imagem")

def nets(name):
    n = services.get(name, {}).get("networks") or {"default": None}
    return set(n.keys() if isinstance(n, dict) else n)
db_nets, caddy_nets, app_nets = nets("db"), nets("caddy"), nets("app")
if db_nets and all(networks.get(n, {}).get("internal") for n in db_nets):
    ok("db só em rede interna (sem saída para a internet)")
else:
    bad("db deveria estar só em redes internal: true (redes: %s)" % sorted(db_nets))
if not (db_nets & caddy_nets):
    ok("Caddy não alcança o Postgres (redes separadas)")
else:
    bad("Caddy e db compartilham a rede %s" % sorted(db_nets & caddy_nets))
if (app_nets & db_nets) and (app_nets & caddy_nets):
    ok("app nas duas redes (Caddy → app → db)")
else:
    bad("app precisa estar na rede do Caddy e na do db")

caddy = services.get("caddy", {})
env = caddy.get("environment") or {}
leaked = sorted(k for k in env if k in ("JWT_SECRET", "APP_ENCRYPTION_KEY", "POSTGRES_PASSWORD", "DATABASE_URL", "VAPID_PRIVATE_KEY", "GOOGLE_CLIENT_SECRET"))
if leaked or caddy.get("env_file"):
    bad("Caddy recebe segredos da aplicação: %s" % (leaked or "env_file"))
else:
    ok("Caddy não recebe os segredos da aplicação")
print("\n".join(res))
' 2>&1)" || { fail "análise do docker-compose.yml falhou: $out"; return 0; }
  report_lines "docker-compose.yml" "$out"

  # --- Caddyfile (adapted to JSON by Caddy itself).
  local caddy_json
  if ! caddy_json="$(docker run --rm --pull=missing \
      -e ACME_EMAIL=seguranca@exemplo.test -e PLATFORM_HOST=painel.exemplo.test \
      -e TLS_ASK_TOKEN=0123456789abcdef0123456789abcdef -e UPLOAD_MAX_MB=15 \
      -v "$deploy/Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY_IMAGE" \
      caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile 2>/dev/null)"; then
    fail "caddy adapt falhou (Caddyfile inválido ou imagem $CADDY_IMAGE indisponível)"
    return 0
  fi
  out="$(printf '%s' "$caddy_json" | python3 -c '
import json, sys
cfg = json.load(sys.stdin)
res = []
def ok(msg): res.append("ok\t" + msg)
def bad(msg): res.append("fail\t" + msg)
def walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values(): yield from walk(v)
    elif isinstance(node, list):
        for v in node: yield from walk(v)
nodes = list(walk(cfg))

asks = [n.get("ask") for n in nodes if isinstance(n.get("ask"), str)]
asks += [n.get("endpoint") for n in nodes if n.get("module") == "http" and isinstance(n.get("endpoint"), str)]
if asks and all("token=0123456789abcdef0123456789abcdef" in a and "/internal/tls-ask" in a for a in asks):
    ok("on-demand TLS pergunta à aplicação com o TLS_ASK_TOKEN")
else:
    bad("on-demand TLS sem a verificação ask com token: %s" % asks)
if any(n.get("on_demand") for n in nodes):
    ok("certificados das clínicas sob demanda (só com o ask)")

blocked = False
for n in nodes:
    if isinstance(n.get("match"), list) and isinstance(n.get("handle"), list):
        paths = [p for m in n["match"] if isinstance(m, dict) for p in (m.get("path") or [])]
        if "/internal/*" in paths and "/internal" in paths:
            statuses = [h.get("status_code") for h in walk(n["handle"]) if isinstance(h, dict) and h.get("handler") == "static_response"]
            if 404 in statuses or "404" in statuses:
                blocked = True
if blocked:
    ok("/internal e /internal/* respondem 404 no Caddy")
else:
    bad("/internal/* não está bloqueado no Caddy")

headers = [n for n in nodes if n.get("handler") == "headers"]
deleted = {d.lower() for h in headers for d in ((h.get("response") or {}).get("delete") or [])}
for name in ("server", "via"):
    if name in deleted:
        ok("remove o cabeçalho %s" % name.capitalize())
    else:
        bad("não remove o cabeçalho %s" % name.capitalize())
hsts = [v for h in headers for k, vals in ((h.get("response") or {}).get("set") or {}).items() if k.lower() == "strict-transport-security" for v in vals]
if hsts and not any("includesubdomains" in v.lower() for v in hsts):
    ok("HSTS padrão sem includeSubDomains (igual ao da aplicação)")
else:
    bad("HSTS do Caddy com includeSubDomains ou ausente: %s" % hsts)
print("\n".join(res))
' 2>&1)" || { fail "análise do Caddyfile falhou: $out"; return 0; }
  report_lines "Caddyfile" "$out"
}

# report_lines <prefix> <"ok|fail<TAB>message" lines>
report_lines() {
  local prefix="$1" line status message
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    status="${line%%$'\t'*}"
    message="${line#*$'\t'}"
    if [ "$status" = "ok" ]; then pass "$prefix: $message"; else fail "$prefix: $message"; fi
  done <<< "$2"
}

# ===========================================================================
# Live checks (an outsider with curl)
# ===========================================================================
url_host() { local h="${1#*://}"; h="${h%%/*}"; printf '%s' "${h%%:*}"; }
url_port() {
  local h="${1#*://}"; h="${h%%/*}"
  if [[ "$h" == *:* ]]; then printf '%s' "${h##*:}"; elif [[ "$1" == https://* ]]; then printf '443'; else printf '80'; fi
}

CURL_ARGS=()
live_setup() {
  CURL_ARGS=(-s --max-time 15)
  if [ -n "$RESOLVE_TO" ]; then
    CURL_ARGS+=(--noproxy '*')
    local u
    for u in "$LIVE_PLATFORM" "$LIVE_CLINIC"; do
      [ -n "$u" ] || continue
      CURL_ARGS+=(--resolve "$(url_host "$u"):$(url_port "$u"):$RESOLVE_TO" --resolve "$(url_host "$u"):80:$RESOLVE_TO")
    done
  fi
  [ -z "$CACERT" ] || CURL_ARGS+=(--cacert "$CACERT")
}

# hcurl <curl args...> — prints "<status>\n<headers lowercased>\n\n<body>".
hcurl() {
  local tmp_h tmp_b code
  tmp_h="$(mktemp)"; tmp_b="$(mktemp)"
  code="$(curl "${CURL_ARGS[@]}" -D "$tmp_h" -o "$tmp_b" -w '%{http_code}' "$@" 2>/dev/null || true)"
  printf '%s\n' "${code:-000}"
  tr '[:upper:]' '[:lower:]' < "$tmp_h" | tr -d '\r'
  printf '\n'
  head -c 4000 "$tmp_b"
  rm -f "$tmp_h" "$tmp_b"
}
status_of() { printf '%s' "$1" | head -n 1; }
# has <text> <extended regex> — grep -qE without a pipe (no pipefail race).
has() { grep -qE -- "$2" <<< "$1"; }
headers_of() { printf '%s' "$1" | sed -n '2,/^$/p'; }
body_of() { printf '%s' "$1" | sed '1,/^$/d'; }

live_checks() {
  live_setup
  local p="$LIVE_PLATFORM" c="$LIVE_CLINIC" r s h b base

  r="$(hcurl "$p/api/health")"
  if [ "$(status_of "$r")" != "200" ]; then
    fail "ao vivo: $p/api/health não respondeu 200 (status $(status_of "$r")); confira URL, DNS e certificado"
    return 0
  fi
  pass "ao vivo: $p/api/health responde 200"

  # 1. Internal routes are never reachable through the proxy (also with tricks).
  for base in "$p" ${c:+"$c"}; do
    local path leaked=0
    for path in "/internal/tls-ask?domain=x" "/%69nternal/tls-ask?domain=x" "//internal/tls-ask?domain=x" "/INTERNAL/tls-ask?domain=x" "/internal/tls-ask/?domain=x" "/api/../internal/tls-ask?domain=x"; do
      r="$(hcurl --path-as-is "$base$path")"
      s="$(status_of "$r")"; b="$(body_of "$r")"
      if { [ "$s" = "200" ] && [ "$b" = "ok" ]; } || [ "$b" = "forbidden" ] || [ "$b" = "unknown domain" ]; then
        fail "ao vivo: $base$path chegou à rota interna (status $s, corpo '$b')"
        leaked=1
      fi
    done
    [ "$leaked" = 1 ] || pass "ao vivo: /internal/* inacessível de fora em $(url_host "$base") (6 variações de caminho)"
  done

  # 2. On-demand TLS: no certificate for a hostname that is not registered.
  local host suffix probe
  host="$(url_host "$p")"
  suffix=""
  if [[ "$host" =~ \.([0-9]+-[0-9]+-[0-9]+-[0-9]+\.(sslip|nip)\.io)$ ]]; then suffix="${BASH_REMATCH[1]}"; fi
  if [ -n "$suffix" ] || [ -n "$RESOLVE_TO" ]; then
    probe="nao-cadastrado-$RANDOM$RANDOM.${suffix:-exemplo.test}"
    local extra=()
    [ -z "$RESOLVE_TO" ] || extra=(--resolve "$probe:$(url_port "$p"):$RESOLVE_TO")
    s="$(curl "${CURL_ARGS[@]}" "${extra[@]}" -o /dev/null -w '%{http_code}' "https://$probe:$(url_port "$p")/" 2>/dev/null || true)"
    if [ "${s:-000}" = "000" ]; then
      pass "ao vivo: nenhum certificado para um domínio não cadastrado ($probe)"
    else
      fail "ao vivo: o Caddy emitiu/serviu certificado para $probe (status $s) — confira o ask do on-demand TLS"
    fi
  else
    skip "ao vivo: certificado para domínio não cadastrado (use --resolve-to <IP> ou um endereço sslip.io)"
  fi

  # 3. Only 80/443 answer: Postgres, the app port and Caddy's admin API stay closed.
  local target port open=""
  target="${RESOLVE_TO:-$host}"
  for port in 5432 3000 2019; do
    if timeout 4 bash -c "exec 3<>/dev/tcp/$target/$port" 2>/dev/null; then open="$open $port"; fi
  done
  if [ -z "$open" ]; then
    pass "ao vivo: portas 5432 (Postgres), 3000 (app) e 2019 (admin do Caddy) fechadas em $target"
  else
    fail "ao vivo: portas abertas em $target:$open (só 80 e 443 deveriam responder)"
  fi

  # 4. HTTP → HTTPS.
  s="$(curl "${CURL_ARGS[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' "http://$host/" 2>/dev/null || true)"
  case "$s" in
    30[178]\ https://*) pass "ao vivo: http:// redireciona para https://" ;;
    *) if [ -n "$RESOLVE_TO" ] && [ "$(url_port "$p")" != "443" ]; then skip "ao vivo: redirecionamento http (porta HTTPS não padrão)"; else fail "ao vivo: http://$host/ não redireciona para https (resposta: '$s')"; fi ;;
  esac

  # 5. Security headers on HTML and API JSON; no server banners.
  for base in "$p" ${c:+"$c"}; do
    r="$(hcurl "$base/")"; h="$(headers_of "$r")"
    local missing=""
    has "$h" "^content-security-policy:.*frame-ancestors 'none'" || missing="$missing CSP/frame-ancestors"
    has "$h" "^content-security-policy:.*script-src 'self' 'nonce-" || missing="$missing CSP/script-src-nonce"
    has "$h" "^content-security-policy:.*'unsafe-eval'|^content-security-policy:.*script-src[^;]*'unsafe-inline'" && missing="$missing CSP-sem-unsafe"
    has "$h" '^x-content-type-options: nosniff' || missing="$missing nosniff"
    has "$h" '^strict-transport-security: max-age=' || missing="$missing HSTS"
    has "$h" '^referrer-policy:' || missing="$missing Referrer-Policy"
    has "$h" '^(server|x-powered-by|via):' && missing="$missing banner(Server/X-Powered-By/Via)"
    if [ -z "$missing" ]; then pass "ao vivo: cabeçalhos de segurança no HTML de $(url_host "$base")"; else fail "ao vivo: HTML de $(url_host "$base") com problema:$missing"; fi
  done
  if [ -n "$c" ]; then
    r="$(hcurl "$c/api/auth/me")"; h="$(headers_of "$r")"
    if [ "$(status_of "$r")" = "401" ] && has "$h" '^cache-control: no-store' && has "$h" '^x-content-type-options: nosniff'; then
      pass "ao vivo: API JSON com Cache-Control no-store e nosniff"
    else
      fail "ao vivo: /api/auth/me deveria responder 401 com no-store e nosniff (status $(status_of "$r"))"
    fi
  fi

  # 6. CSRF header required on mutations; CORS closed.
  base="${c:-$p}"
  local logout="/api/auth/logout"
  [ -n "$c" ] || logout="/api/platform/auth/logout"
  r="$(hcurl -X POST -H 'content-type: application/json' --data '{}' "$base$logout")"
  if [ "$(status_of "$r")" = "403" ] && has "$(body_of "$r")" CSRF_REJECTED; then
    pass "ao vivo: mutação sem X-Requested-With recusada (CSRF)"
  else
    fail "ao vivo: POST $logout sem X-Requested-With deveria dar 403 CSRF_REJECTED (status $(status_of "$r"))"
  fi
  r="$(hcurl -X OPTIONS -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: x-requested-with,content-type' "$base$logout")"
  local r2
  r2="$(hcurl -H 'Origin: https://evil.example' "$base/api/public/bootstrap")"
  if has "$(headers_of "$r")" '^access-control-allow' || has "$(headers_of "$r2")" '^access-control-allow'; then
    fail "ao vivo: CORS aberto para outra origem"
  else
    pass "ao vivo: CORS fechado (nenhum Access-Control-Allow-* para outra origem)"
  fi

  # 7. Realtime: a page of another origin cannot open the Socket.IO connection.
  r="$(hcurl -H 'Origin: https://evil.example' "$base/socket.io/?EIO=4&transport=polling")"
  if has "$(body_of "$r")" 'origin not allowed'; then
    pass "ao vivo: Socket.IO recusa outra origem"
  else
    fail "ao vivo: Socket.IO aceitou a origem https://evil.example (status $(status_of "$r"))"
  fi

  # 8. Platform × clinic isolation by Host.
  if [ -n "$c" ]; then
    r="$(hcurl "$c/api/platform/auth/me")"
    if [ "$(status_of "$r")" = "404" ]; then pass "ao vivo: API da plataforma não responde no domínio da clínica"; else fail "ao vivo: /api/platform respondeu no domínio da clínica (status $(status_of "$r"))"; fi
  fi
  r="$(hcurl -X POST -H 'content-type: application/json' -H 'x-requested-with: jornada' --data '{"email":"ninguem@exemplo.test","password":"x"}' "$p/api/auth/login")"
  if [ "$(status_of "$r")" = "404" ] && has "$(body_of "$r")" TENANT_NOT_FOUND; then
    pass "ao vivo: o domínio da plataforma não funciona como clínica"
  else
    fail "ao vivo: login de clínica no domínio da plataforma deveria dar 404 TENANT_NOT_FOUND (status $(status_of "$r"))"
  fi
  r="$(hcurl -H 'Host: nao-cadastrado.exemplo.test' "$p/api/public/bootstrap")"
  if [ "$(status_of "$r")" = "404" ]; then pass "ao vivo: Host desconhecido não vira clínica (sem DEFAULT_TENANT_SLUG)"; else fail "ao vivo: Host desconhecido respondeu $(status_of "$r") (DEFAULT_TENANT_SLUG definido em produção?)"; fi

  # 9. Errors never expose internals.
  local leaks="" label
  for label in bad-json bad-uuid unknown-route; do
    case "$label" in
      bad-json) r="$(hcurl -X POST -H 'content-type: application/json' -H 'x-requested-with: jornada' --data '{"email":' "$base/api/auth/login")" ;;
      bad-uuid) r="$(hcurl "$base/api/files/nao-e-um-uuid")" ;;
      unknown-route) r="$(hcurl "$base/api/rota-que-nao-existe")" ;;
    esac
    if has "$(body_of "$r")" 'node_modules|    at |/app/apps/|Error: |stack'; then leaks="$leaks $label"; fi
  done
  if [ -z "$leaks" ]; then pass "ao vivo: respostas de erro sem stack trace nem caminhos internos"; else fail "ao vivo: erro com detalhes internos:$leaks"; fi
}

# ===========================================================================
if [ "$RUN_STATIC" = 1 ]; then
  printf '== Conferência estática (docker-compose.yml, Caddyfile, Dockerfile) ==\n'
  static_checks
fi
if [ -n "$LIVE_PLATFORM" ]; then
  printf '\n== Conferência ao vivo: %s%s ==\n' "$LIVE_PLATFORM" "${LIVE_CLINIC:+ e $LIVE_CLINIC}"
  live_checks
fi

printf '\n'
if [ "$failures" -gt 0 ]; then
  printf '%s conferência(s) de segurança FALHARAM.\n' "$failures" >&2
  exit 1
fi
printf 'Todas as conferências de segurança passaram%s.\n' "$([ "$skipped" -gt 0 ] && printf ' (%s puladas)' "$skipped")"
