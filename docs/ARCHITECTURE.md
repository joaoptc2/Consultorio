# Jornada — Arquitetura (contrato de implementação)

> Este documento é o **contrato** do projeto. Todo código deve segui-lo. Se algo aqui estiver
> ambíguo, escolha a opção mais simples e coerente e documente a decisão em `docs/DECISIONS.md`.
> Código, identificadores e comentários em **inglês**; textos de interface e documentação para o
> usuário em **português do Brasil**.

## 1. Visão geral

Webapp **PWA** (instalável no Android e no iOS pela tela de início) para acompanhamento da jornada
cirúrgica do paciente de clínicas de cirurgia plástica. Requisitos estruturais:

1. **White label** — cada clínica (tenant) tem marca, cores, tipografia, raios, logo, ícones do app,
   nome do app e textos próprios. Nada de marca fixa no código. A primeira cliente é a “Fadel Clinic”
   (protótipo em `docs/prototype/`), mas ela é só um tenant de exemplo no seed.
2. **Multi-tenant por domínio** — uma instalação (um VPS) atende N clínicas. O tenant é resolvido pelo
   `Host` da requisição (`app.fadelclinic.com.br` → tenant `fadel`). Uma instalação com uma única
   clínica é só o caso N=1.
3. **Modular** — funcionalidades vivem em módulos (`journey`, `chat`, `agenda` e `whatsapp`) que são
   ligados/desligados **por tenant** pelo operador da plataforma. Desligar um módulo some com rotas de
   API (403 `MODULE_DISABLED`), itens de menu, widgets, slots e jobs para aquele tenant, sem quebrar
   nada. Módulos não importam código uns dos outros; conversam pelo core (eventos, serviços, slots).
4. **Hospedagem**: VPS Hostinger (Ubuntu 24.04 + Docker Compose + Caddy com HTTPS automático, inclusive
   para domínios de clínicas via *on-demand TLS*).

Perfis de usuário:

| Perfil | Onde | O que faz |
|---|---|---|
| `platform admin` | `/plataforma` | Operador da plataforma (você). Cria clínicas, domínios, edita **toda a aparência**, liga/desliga módulos e suas configurações. Tabela própria (`platform_admins`), não pertence a tenant. |
| `admin` | `/painel` | Gestor da clínica: equipe, pacientes, conteúdos (modelos de jornada, respostas rápidas, tipos de agendamento), integrações (Google). |
| `doctor` | `/painel` | Médico/profissional (cirurgião, anestesista). Aparece na agenda. |
| `staff` | `/painel` | Atendimento/secretaria. |
| `patient` | `/` (app mobile) | Paciente. |

## 2. Stack (versões já instaladas — **não adicione dependências** sem necessidade real)

- Node 22, pnpm 10 workspaces, TypeScript 5.9 (strict, ESM, `verbatimModuleSyntax` → use `import type`).
- **API** (`apps/api`): Fastify 5, `fastify-type-provider-zod` 7 + Zod 4, Drizzle ORM (`drizzle-orm/postgres-js`
  + `postgres`), PostgreSQL 16, pg-boss 12 (fila/cron em Postgres — sem Redis), Socket.IO 4, `web-push`
  (VAPID), `@node-rs/argon2`, `jose` (JWT), `sharp` (ícones), `@googleapis/calendar` + `google-auth-library`,
  `nodemailer`, `@fastify/{cookie,helmet,multipart,rate-limit,static,cors}`. Testes: Vitest 5 com Postgres real.
- **Web** (`apps/web`): React 19, React Router 7 (modo *data/library*: `createBrowserRouter`), TanStack Query 5,
  Tailwind CSS 4 (`@tailwindcss/vite`, configuração CSS-first com `@theme`), Vite 8, `vite-plugin-pwa`
  (estratégia `injectManifest`), Workbox, `socket.io-client`, `lucide-react` (ícones do protótipo são Lucide),
  `date-fns` (locale `ptBR`), Radix (dialog, tabs, switch, popover, dropdown-menu), `clsx`.
- **Shared** (`packages/shared`): schemas Zod e tipos compartilhados (tema, catálogo de módulos, papéis e
  permissões, DTOs). Exportado como TS fonte (`main: src/index.ts`), consumido por api e web.

Se uma dependência nova for indispensável, adicione e registre o motivo em `docs/DECISIONS.md`.

## 3. Estrutura de diretórios

```
apps/api/
  drizzle.config.ts            # usa DRIZZLE_SCOPE (core|journey|chat|agenda|whatsapp) → schema/out
  src/
    server.ts                  # entrypoint: buildApp() + listen + jobs start
    app.ts                     # buildApp(opts) — usado por server e testes
    config/env.ts              # leitura/validação de env com zod
    core/
      db/ (client.ts, schema.ts, migrations/, migrate.ts)
      http/ (errors.ts, guards.ts, csrf.ts, spa.ts)
      tenancy/  auth/  platform/  users/  patients/  branding/  modules/
      files/  notifications/  realtime/  jobs/  events/  services/  audit/  mail/  crypto/
    modules/
      index.ts                 # lista estática de ApiModuleDefinition (journey, chat, agenda, whatsapp)
      journey/ (index.ts, schema.ts, migrations/, routes.ts, service.ts, *.test.ts, seed.ts)
      chat/    (...)
      agenda/  (...)
      whatsapp/ (index.ts, runtime.ts, gateway.ts, real-gateway.ts, fake-gateway.ts, routes/, inbound.ts, outbound.ts, ...)
    scripts/ (migrate.ts, seed.ts, create-platform-admin.ts, generate-vapid.ts)
    test/ (helpers.ts, setup.ts)
apps/web/
  index.html                   # contém o marcador <!--tenant-head--> (injeção server-side)
  src/
    main.tsx, router.tsx, sw.ts (service worker), index.css
    core/
      api/ (client.ts, queryClient.ts)  auth/  tenant/ (bootstrap + ThemeProvider)  i18n/
      modules/ (types.ts, registry.ts, Slot.tsx, hooks)  realtime/  pwa/ (install prompt, push)
      ui/ (Button, Card, Badge, Input, Sheet, Dialog, Tabs, Avatar, EmptyState, Spinner, ...)
      layouts/ (PatientLayout, StaffLayout, PlatformLayout, AuthLayout)
    pages/ (auth/, patient/Home, staff/Dashboard, staff/Patients, staff/PatientDetail,
            staff/settings/*, platform/*, NotFound)
    modules/
      index.ts                 # lista estática de WebModuleDefinition (journey, chat, agenda, whatsapp)
      journey/  chat/  agenda/
      whatsapp/ (index.tsx, api.ts, i18n.ts, hooks/, lib/, settings/, staff/, patient/, components/)
packages/shared/src/ (index.ts, theme.ts, modules.ts, roles.ts, dto/*.ts)
deploy/ (Dockerfile, docker-compose.yml, Caddyfile, .env.example, scripts/)
docs/ (ARCHITECTURE.md, DECISIONS.md, WHITELABEL.md, MODULES.md, GOOGLE-CALENDAR.md, WHATSAPP.md, DEPLOY-HOSTINGER.md, prototype/)
```

## 4. Convenções da API

### 4.1 Rotas
| Prefixo | Auth | Conteúdo |
|---|---|---|
| `/api/health` | — | `{ ok: true }` depois de um `select 1` no banco; `503 SERVICE_UNAVAILABLE` sem banco (healthcheck do Docker e monitor externo; não gera linha de log) |
| `/api/public/*` | — | bootstrap do tenant (`GET /api/public/bootstrap`) |
| `/api/auth/*` | — / sessão | login, logout, refresh, me, convite, recuperação de senha |
| `/api/me/*` | sessão | perfil próprio, troca de senha |
| `/api/patients/*`, `/api/staff/*` | equipe | CRUD de pacientes e equipe (core) |
| `/api/admin/*` | `admin` | configurações da clínica (configs de módulos editáveis pela clínica) |
| `/api/files/*`, `/api/notifications/*`, `/api/push/*` | sessão | core |
| `/api/platform/*` | platform admin | tenants, domínios, aparência, módulos, ícones |
| `/api/m/<moduleKey>/*` | sessão + módulo ligado | rotas do módulo (guard automático) |
| `/api/m/<moduleKey>/public/*` | — | webhooks/callbacks do módulo (sem guard de sessão/tenant por Host) |
| `/manifest.webmanifest`, `/icons/*`, `/favicon.ico` | — | PWA dinâmico **por tenant** |
| `/*` (demais GET) | — | SPA: arquivos estáticos do build web + `index.html` com cabeçalho do tenant injetado |

### 4.2 Erros
Sempre `{"error":{"code":"SNAKE_UPPER","message":"texto pt-BR","details":...}}` com status HTTP adequado.
Use `AppError(status, code, message, details?)` de `core/http/errors.ts`. Códigos comuns:
`VALIDATION_ERROR`(400), `UNAUTHENTICATED`(401), `FORBIDDEN`(403), `MODULE_DISABLED`(403),
`NOT_FOUND`(404), `CONFLICT`(409), `RATE_LIMITED`(429), `TENANT_NOT_FOUND`(404).

### 4.3 Validação e tipos
Toda rota declara `schema` com Zod (`body`, `querystring`, `params`, `response` quando prático) via
`fastify-type-provider-zod`. DTOs reutilizados pelo front ficam em `packages/shared/src/dto/`.
Datas trafegam como ISO-8601 (`string`) em UTC; o fuso do tenant (`tenants.timezone`, padrão
`America/Sao_Paulo`) é usado para exibição e para cálculos “por dia”.

### 4.4 Autenticação e sessão
- Senha com argon2id. Política mínima: 8 caracteres.
- Access token JWT (HS256, `jose`, 15 min) no cookie httpOnly `jr_at` (`Path=/`), refresh token opaco
  (32 bytes aleatórios, guardado como hash SHA-256 em `sessions`, 30 dias, **rotativo**) no cookie httpOnly
  `jr_rt` (`Path=/api/auth`). `SameSite=Lax`, `Secure` em produção. Payload do JWT:
  `{ sub, tid (tenantId), role, sid (sessionId) }`. O JWT só vale no tenant de `tid` (verificar contra o tenant do Host).
- Platform admin usa cookies separados `jr_pat` / `jr_prt` e `aud: "platform"`.
- **CSRF**: toda requisição mutável (POST/PUT/PATCH/DELETE) em `/api/*` exige o header
  `X-Requested-With: jornada` (exceto `/api/m/*/public/*`). O client web sempre envia.
- Rate limit em login, convite e recuperação de senha (ex.: 10/min por IP+email).
- Decorators: `request.tenant: { id, slug, name, timezone }`, `request.user: AuthUser`
  (`{ id, tenantId, role, name, email, jobTitle }`), `request.platformAdmin`.
- Guards (`core/http/guards.ts`): `app.authenticate`, `requireRole(...roles)`, `requirePermission(perm)`,
  `requireStaff` (= qualquer papel ≠ patient), `requirePlatformAdmin`.
- Onboarding do paciente: a equipe cadastra o paciente → `POST /api/patients/:id/invite` gera link
  `https://<host>/convite/<token>` (token opaco, hash no banco, 7 dias) + link `wa.me` pronto para enviar
  pelo WhatsApp da clínica + envio por e-mail se SMTP estiver configurado. Paciente define a senha, aceita
  os termos e a política da versão mostrada (§5.1) e entra. Mesmo fluxo para convidar equipe (sem aceite).
  Convite só ativa conta que nunca teve senha. Recuperação de senha por e-mail (“Esqueci minha senha”) ou
  por link de recuperação gerado pela equipe (“reenviar convite” em conta ativa = redefinição de senha,
  enviada só ao e-mail da pessoa quando há SMTP; nunca registra consentimento).

### 4.5 Papéis e permissões
Definidos em `packages/shared/src/roles.ts`: `ROLES = ['admin','doctor','staff','patient']`,
`PERMISSIONS` (strings `area.acao`) e `ROLE_PERMISSIONS` (mapa padrão). Módulos podem declarar
permissões próprias (`journey.templates.manage`, `agenda.manage`, `chat.reply`, ...) — todas listadas
no arquivo shared para o front poder esconder ações.

### 4.6 Banco de dados
- Drizzle ORM, schema em TS. **Toda tabela de tenant** tem `tenant_id uuid not null references tenants(id) on delete cascade`
  + índice. **Todo acesso** filtra por `tenantId` (funções de serviço recebem `tenantId` como 1º argumento).
  Teste de isolamento entre tenants é obrigatório em cada módulo.
- PK `id uuid default gen_random_uuid()`. Timestamps `timestamptz` (`created_at`, `updated_at` default now()).
  Colunas snake_case no banco, camelCase no TS.
- Tabelas de módulo usam prefixo: `journey_*`, `chat_*`, `agenda_*`.
- **Migrações por escopo** (cada módulo é dono das suas):
  - Core: schema `src/core/db/schema.ts`, migrações `src/core/db/migrations/`.
  - Módulo X: schema `src/modules/X/schema.ts`, migrações `src/modules/X/migrations/`.
  - Gerar: `DRIZZLE_SCOPE=X pnpm --filter @jornada/api db:generate` (o `drizzle.config.ts` lê o escopo).
  - Aplicar: `pnpm db:migrate` roda `core` e depois cada módulo (ordem de `dependsOn`), usando o migrator do
    drizzle com tabela de controle própria por escopo (`migrationsTable: '__migrations_<scope>'`).
  - Todas as tabelas de todos os módulos existem em todas as instalações; ligar/desligar é flag por tenant.
  - Nunca edite uma migração já commitada; gere uma nova.

### 4.7 Testes (API)
- Vitest com Postgres real. `DATABASE_URL_TEST` (padrão `postgres://jornada:jornada@localhost:5432/jornada_test`).
  Agentes trabalhando em paralelo usam bancos próprios (`jornada_test_<nome>`), criados com `createdb`.
- `src/test/helpers.ts` expõe `buildTestApp()` → `{ app, db, jobs, push, mail, factory, login(user) }` onde
  `factory` cria tenant/usuários/pacientes e `login()` devolve headers (cookie + `X-Requested-With`).
  Migrações aplicadas uma vez por execução; tabelas truncadas entre testes. `fileParallelism: false`.
- Em testes: `jobs` é uma implementação em memória (`send` registra; `drain()` executa handlers),
  `push` e `mail` são fakes que registram envios. Integrações externas (Google) sempre atrás de interface com fake.

## 5. Núcleo (core) — modelo de dados

| Tabela | Campos principais |
|---|---|
| `tenants` | id, slug (único), name, status (`active`/`suspended`), timezone, theme (jsonb — `ThemeConfig`), created_at, updated_at |
| `tenant_domains` | id, tenant_id, domain (único, minúsculo, sem porta), is_primary |
| `tenant_modules` | tenant_id, module_key, enabled, settings (jsonb), updated_at — PK (tenant_id, module_key) |
| `tenant_assets` | tenant_id, kind (`logo`,`logo_dark`,`icon_source`,`icon_192`,`icon_512`,`icon_maskable_512`,`apple_touch_180`,`favicon_32`), file_id |
| `users` | id, tenant_id, role, name, email (único por tenant, minúsculo), password_hash (null até aceitar convite), phone, phone_e164 (derivado de `phone` por `toE164`, ver abaixo), job_title (ex.: “Atendimento”, “Anestesista”), avatar_file_id, is_professional (aparece na agenda), color, status (`invited`/`active`/`disabled`), last_login_at |
| `patient_profiles` | user_id (PK), tenant_id, birth_date, cpf (opcional), notes, consent_at (resumo do último aceite dado pela própria paciente), anonymized_at |
| `tenant_documents` | id, tenant_id, kind (`terms`/`privacy`), version, content_md, text_sha256, is_default, published_by, published_at — imutável; publicar = nova versão |
| `patient_consents` | id, tenant_id, user_id, document_kind, document_version, text_sha256, channel (`invite`/`app`), ip, user_agent, accepted_at, revoked_at — nunca sobrescrito |
| `data_requests` | id, tenant_id, patient_id, kind (`export`/`deletion`), status (`open`/`done`/`rejected`), message, resolution, resolved_by, resolved_at, created_at |
| `sessions` | id, tenant_id (null p/ platform), user_id / platform_admin_id, refresh_hash, user_agent, ip, expires_at, revoked_at |
| `user_tokens` | id, tenant_id, user_id, kind (`invite`/`password_reset`), token_hash, expires_at, used_at |
| `files` | id, tenant_id, uploaded_by (user), patient_id (titular, nullable), purpose (string, ex. `journey.exam`), storage_key, original_name, mime, size, created_at |
| `push_subscriptions` | id, tenant_id, user_id, session_id (FK sessions, cascade), endpoint (único), p256dh, auth, user_agent, created_at |
| `notifications` | id, tenant_id, user_id, type, title, body, url, data (jsonb), read_at, created_at |
| `audit_logs` | id, tenant_id, actor_type, actor_id, action, entity, entity_id, metadata (jsonb), ip, created_at |
| `platform_admins` | id, email (único), name, password_hash, created_at |

Regras de acesso a arquivos: equipe do tenant lê qualquer arquivo do tenant; paciente lê arquivos que
enviou ou cujo `patient_id` é ele. Download sempre via `GET /api/files/:id` autenticado (nunca URL pública),
com `Content-Disposition` e `Cache-Control: private`. Armazenamento local em `STORAGE_DIR/<tenantId>/...`
atrás da interface `FileStorage` (permite trocar por S3 depois). Uploads via `@fastify/multipart`,
limite `UPLOAD_MAX_MB` (padrão 15), mimes permitidos: imagens, PDF. Um módulo pode ampliar a lista para um
`purpose` dele com `filePurposes: { '<purpose>': { allowedMimes } }` na definição (o chat aceita também
áudio — `audio/ogg|mpeg|mp4|aac|amr` — e vídeo — `video/mp4|3gpp` — em `chat.attachment`, lista
`CHAT_ATTACHMENT_MIME` de `@jornada/shared`); o MIME é sempre o detectado pelos bytes (`sniffMime`), nunca o
declarado. O download aceita `Range: bytes=` (206 + `Content-Range`, 416 fora do arquivo, `If-Range` por ETag),
necessário para `<audio>`/`<video>` no Safari/iOS; só a requisição sem `Range` ou a partir do byte 0 gera a
auditoria `file.download`.

Telefone normalizado: `users.phone` continua como digitado; `users.phone_e164` (índice parcial por tenant para
`role = 'patient'`) é preenchido por `toE164` (`@jornada/shared/phone`: Brasil por padrão, `+55` + DDD +
número como digitado — 8 dígitos continuam com 8; `brPhoneVariants` gera as formas com e sem o 9º dígito para
busca, porque o `wa_id` de contas antigas do WhatsApp vem sem ele) em toda escrita
de telefone (`phoneColumns` em `core/users/phone.ts`) e pela função SQL `core_phone_to_e164` no backfill da
migração `core/0003_phone_e164` (mesmo resultado que o TS — teste de paridade). Mudou o número → evento
`user.phone.changed`. Duplicidade **só avisa**: `GET /api/patients/phone-lookup?phone=&excludeId=`
(`patients.read`, auditado sem o número) e o formulário de paciente mostra “Este telefone já está cadastrado
para …”.

Auditoria (LGPD): registrar em `audit_logs` login, visualização de ficha de paciente, download de arquivo,
alterações de equipe/aparência/módulos e ações sensíveis dos módulos. Logs do pino com `redact` para
senha, tokens, cookies. Erros passam pelo serializer `err` de `core/logging` (`serializeError`): tipo,
mensagem e stack sem os parâmetros SQL que o drizzle põe na mensagem (`params: [REDACTED]`), e-mails mascarados
(`m***@dominio`), só campos de uma lista permitida (`code`, `constraint_name`… — nunca `detail` do Postgres nem
`config`/`response` de clientes HTTP) e a cadeia `cause` até 3 níveis. Corpos de requisição nunca são logados.

Operação (`server.ts`, `config/startup.ts`, `core/lifecycle.ts`):
- **Variáveis**: `loadEnv` junta todos os problemas e o servidor sai com uma mensagem por variável, em pt-BR, com
  o comando que gera o valor e a dica de corrigir `deploy/.env` (sem stack). Em produção só `DATABASE_URL`,
  `JWT_SECRET` e `APP_ENCRYPTION_KEY` são obrigatórios; `DATABASE_URL` com senha que quebra a URL, `PLATFORM_HOST`
  com `https://`, `TLS_ASK_TOKEN` fora de `[A-Za-z0-9_-]`, `SMTP_URL` sem esquema e par VAPID incompleto são recusados.
- **Na subida**: uma linha por integração opcional (e-mail, push, Google, WhatsApp) dizendo se está ativa e o que
  falta, e avisos para `PLATFORM_HOST`/`TLS_ASK_TOKEN` vazios, `COOKIE_SECURE=false` e `DEFAULT_TENANT_SLUG`. Falhas
  conhecidas (banco fora do ar, senha recusada, banco inexistente, porta ocupada, pasta sem permissão) viram uma
  frase com o próximo passo; a senha da URL nunca aparece.
- **Desligamento** (SIGTERM do `docker compose`, `stop_grace_period: 30s`): HTTP + Socket.IO (os sockets são
  fechados no `preClose`, senão o `server.close()` esperaria cada WebSocket), depois os workers do pg-boss (até 10 s)
  e o pool do banco; sai com 0, ou 1 em erro/estouro de 25 s.
- **Migrações**: idempotentes e serializadas por advisory lock; sem a pasta de migrações do core (`meta/_journal.json`)
  o `migrate` falha em vez de subir com o banco vazio.
- **Proxy**: `trustProxy` só para pares de rede local/privada (`TRUSTED_PROXIES` em `app.ts`:
  `loopback,linklocal,uniquelocal`). O Caddy, na rede interna do Docker, substitui o `X-Forwarded-*` do cliente;
  um par público (porta 3000 publicada por engano) não forja IP nem `X-Forwarded-Host`/tenant (DECISIONS SC3).
  IP real na auditoria e nos limites, `https` nos links, cookies `Secure` (`COOKIE_SECURE`, padrão em produção).
- **Limites por usuário** nas rotas autenticadas (chave `<rota>|<id do usuário>`, IP só sem sessão:
  `perUserRateLimit` de `core/http/rate-limit.ts` no envio de arquivo, troca de senha e inscrição de push; a
  mesma chave no envio do chat e no pedido de remarcação): a equipe inteira de uma clínica costuma sair pelo
  mesmo IP. Login por clínica + e-mail; links de convite/redefinição por IP.

### 5.1 Privacidade (LGPD) — `core/privacy/`
- **Documentos**: termos de uso e política de privacidade por clínica, versionados (`tenant_documents`).
  A versão 1 é o texto padrão da plataforma (`core/privacy/defaults.ts`, com a marca) gravado na
  primeira leitura; a clínica publica novas versões em Configurações → Privacidade
  (`POST /api/admin/legal/:kind`, `clinic.settings.manage`). Leitura pública: `GET /api/public/legal`
  (páginas `/termos` e `/privacidade`, linkadas no convite).
- **Consentimento**: aceitar o convite grava um registro por documento em `patient_consents` (versão,
  hash do texto, IP, user agent, canal `invite`); a página envia as versões que mostrou e uma versão
  nova publicada no meio responde 409 `LEGAL_VERSION_CHANGED`. `GET /api/me/consents` diz o que está
  pendente; o web (`ConsentGate`) pede o aceite da versão atual (`POST /api/me/consents`, canal `app`).
  Revogar (`POST /api/me/consents/:id/revoke`) só carimba `revoked_at` e avisa os admins. Histórico
  para a equipe: `GET /api/patients/:id/consents` (auditado).
- **Recuperação ≠ convite**: “reenviar convite” para conta já ativa gera link de redefinição de senha
  (sem consentimento); com SMTP vai só para o e-mail da pessoa (`inviteUrl: null`). Concluir encerra as
  sessões, avisa a pessoa e audita `auth.recovery_completed` com quem emitiu (§4.4).
- **Exportação** (acesso/portabilidade): `GET /api/me/export` (paciente) e `GET /api/patients/:id/export`
  (`patients.privacy`, admin) devolvem um JSON (`jornada.patient-export.v1`) com conta, perfil,
  consentimentos, sessões, notificações, arquivos (metadados + caminho de download autenticado),
  pedidos, trilha de auditoria sobre a paciente e os dados de cada módulo (`exportPatientData`).
- **Anonimização**: `POST /api/patients/:id/anonymize` (`patients.privacy`; nome completo + palavra
  `ANONIMIZAR`) apaga nome, e-mail, telefone, CPF, nascimento, observações, foto, senha, sessões, push,
  tokens e notificações, desativa a conta e chama `anonymizePatient` de cada módulo (ex.: a agenda
  reenvia os eventos do Google). **Prontuário fica** (jornada, exames, agenda, mensagens), ligado ao id
  pseudônimo: a guarda do prontuário (CFM Res. 1.821/2007, 20 anos) prevalece sobre a eliminação
  (LGPD art. 16, I). Paciente anonimizado não pode ser reativado.
- **Pedidos do titular**: `POST/GET /api/me/data-requests` (paciente, em Conta → Privacidade e meus
  dados); `GET /api/admin/data-requests` + `POST /api/admin/data-requests/:id/resolve` (admin). Novo
  pedido notifica os admins; a resposta notifica a paciente.
- **Retenção**: job diário `core.retention` (`core/privacy/retention.ts`): sessões revogadas/expiradas e
  tokens usados/expirados há mais de 30 dias, notificações lidas há mais de 180 dias, e o
  `purgeExpiredData` de cada módulo (chat: texto de mensagens excluídas há mais de 30 dias).
  Prontuário e auditoria não são purgados.

## 6. Sistema de módulos

### 6.1 Catálogo compartilhado (`packages/shared/src/modules.ts`)
```ts
export const MODULE_KEYS = ['journey', 'chat', 'agenda', 'whatsapp'] as const; // whatsapp dependsOn chat
export type ModuleKey = (typeof MODULE_KEYS)[number];
export const MODULE_CATALOG: Record<ModuleKey, { name: string; description: string; dependsOn: ModuleKey[] }>;
```
Para adicionar um módulo novo: chave no catálogo + pasta em `apps/api/src/modules/<key>` + pasta em
`apps/web/src/modules/<key>` + registro nas duas listas `modules/index.ts`. Documentar em `docs/MODULES.md`.

### 6.2 Contrato da API (`apps/api/src/core/modules/types.ts`)
```ts
export interface ApiModuleDefinition<S extends z.ZodTypeAny = z.ZodTypeAny> {
  key: ModuleKey;
  dependsOn?: ModuleKey[];
  settingsSchema: S;                       // configurações por tenant (z.object com defaults)
  publicSettings?: (s: z.infer<S>) => Record<string, unknown>; // o que vai no bootstrap público
  publicState?: (ctx: ModuleContext, tenantId: string) => Promise<Record<string, unknown>>; // estado vivo mesclado ao publicSettings no bootstrap (ex.: whatsapp { connected, displayPhone }); falha = log, sem quebrar o bootstrap
  clinicEditableSettings?: (keyof z.infer<S>)[]; // campos que o admin da clínica pode editar
  routes?: (app: FastifyInstance, ctx: ModuleContext) => Promise<void>;       // montado em /api/m/<key>, guard automático
  publicRoutes?: (app: FastifyInstance, ctx: ModuleContext) => Promise<void>; // montado em /api/m/<key>/public
  onReady?: (ctx: ModuleContext) => Promise<void>;  // registrar jobs, listeners de eventos, handlers socket, serviços
  seedDemo?: (ctx: ModuleContext, tenant: { id: string; slug: string }) => Promise<void>;
  // LGPD (§5.1) — chamados para todo módulo instalado, sempre filtrando por tenantId:
  exportPatientData?: (ctx: ModuleContext, input: { tenantId: string; patientId: string }) => Promise<Record<string, unknown>>;
  anonymizePatient?: (ctx: ModuleContext, input: { tenantId: string; patientId: string }) => Promise<void>; // nunca apaga prontuário
  purgeExpiredData?: (ctx: ModuleContext, now: Date) => Promise<Record<string, number>>; // job diário core.retention
}
export interface ModuleContext {
  db: Db; env: Env; logger: FastifyBaseLogger;
  modules: { isEnabled(tenantId: string, key: ModuleKey): Promise<boolean>;
             getSettings<T>(tenantId: string, key: ModuleKey): Promise<T>;
             enabledTenants(key: ModuleKey): Promise<string[]> };
  events: EventBus;          // tipado, ver 6.4
  services: ServiceRegistry; // ver 6.5
  jobs: Jobs;                // register(name, handler), send(name, data, opts?), schedule(name, cron, data?)
  realtime: Realtime;        // toUser(tenantId, userId, event, payload), toStaff(tenantId, event, payload), toRoom(room, ...), onConnection(handler)
  notify: Notifier;          // notify({ tenantId, userIds? | roles?, type, title, body, url?, data? }) → in-app + push + socket
  files: FilesService;       // save(...), get(...), assertCanRead(user, fileId)
  audit: Audit;              // log({...})
  mail: Mailer;              // send({...}) — no-op/log se SMTP ausente
}
```
O core: (a) monta `routes` sob `/api/m/<key>` com `preHandler` que exige sessão e verifica
`tenant_modules.enabled` (cache em memória com invalidação quando o platform admin altera);
(b) jobs/listeners de um módulo **devem checar** `ctx.modules.isEnabled(tenantId, key)` antes de agir;
(c) settings são validados com `settingsSchema` ao salvar e ao ler (`parse` com defaults);
(d) ao habilitar um módulo, `dependsOn` precisa estar habilitado (senão 409).

### 6.3 Contrato do Web (`apps/web/src/core/modules/types.ts`)
```ts
export interface NavItem { id: string; to: string; label: string; icon: LucideIcon; order: number;
  useBadge?: () => number | undefined; permission?: Permission }
export interface WebModuleDefinition {
  key: ModuleKey;
  patient?: {
    routes?: RouteObject[];          // filhas do PatientLayout (raiz "/"), ex. path "orientacoes"
    tabs?: NavItem[];                // barra inferior (Início é do core, order 0)
    homeSections?: { id: string; order: number; Component: ComponentType; greeting?: boolean }[]; // blocos da Home; greeting = a seção tem a própria saudação (<h1>)
  };
  staff?: {
    routes?: RouteObject[];          // filhas do StaffLayout ("/painel"), ex. path "agenda"
    nav?: NavItem[];                 // menu lateral (Painel=0 e Pacientes=90 são do core)
    dashboardStats?: { id: string; order: number; Component: ComponentType }[];   // cards KPI do Painel
    dashboardPanels?: { id: string; order: number; area: 'main' | 'side'; Component: ComponentType }[];
    patientTabs?: { id: string; label: string; order: number; Component: ComponentType<{ patientId: string }> }[];
    settings?: { id: string; label: string; order: number; path: string; Component: ComponentType;
      editsModuleSettings?: boolean }[]; // /painel/configuracoes/<path>; editsModuleSettings = substitui o formulário genérico (MODULES.md)
  };
  platform?: { settingsPanel?: ComponentType<PlatformSettingsPanelProps> };
  slots?: Partial<Record<SlotName, ComponentType<any>>>;
  i18n?: Record<string, string>;     // chaves "journey.*" etc. (pt-BR padrão)
}
// state = PlatformModuleDto.state: o publicState do módulo para aquele tenant (ex.: whatsapp { connected, displayPhone }), ou null
// errors = erros de validação do último “Salvar” recusado pela API ({ "optOutKeywords": "…" }, chave = ajuste);
// o painel mostra cada um no campo (junto com as próprias validações) — a aba Módulos mostra o aviso geral
export interface PlatformSettingsPanelProps { tenantId: string; settings: unknown; onChange(v: unknown): void;
  state?: Record<string, unknown> | null; errors?: Record<string, string> }
```
`SlotName` (core) inclui: `'patient.summary'` (bloco de resumo clínico — fornecido por journey; usado no chat
e na agenda), `'patient.actions'` (botões de ação — chat fornece “Abrir conversa”, agenda “Ver na agenda”/
“Novo agendamento”), `'patient.header.badges'`, `'chat.thread.banner'` (`{ conversation, patient, appOnly? }`,
faixa acima do composer da conversa na equipe — ex.: janela de 24 h do WhatsApp; `appOnly` = a equipe ligou
“Responder só pelo app”), `'account.sections'`
(`{ userId, role }`, seções extras em `/conta` do paciente, antes de “Segurança”), `'auth.invite.fields'`
(`AuthInviteFieldsSlotProps { role, phoneE164, values, setValue(moduleKey, value), disabled }`, campos extras na
tela de convite; os valores vão em `extensions` no aceite) e `'agenda.appointment.reminder'`
(`AgendaAppointmentReminderSlotProps { appointmentId, patientId, patientName, whatsappUrl, fallback, onReminded }`,
a ação principal de lembrete no painel do agendamento: o módulo desenha o próprio botão — o `whatsapp` envia o
modelo aprovado pelo número da clínica — ou devolve `fallback`, o link `wa.me` da agenda; `onReminded` registra o
lembrete manual na agenda). `<Slot name="patient.actions" props={{ patientId }} />`
renderiza as contribuições dos módulos **habilitados** na ordem do registro; nada se nenhum. Sem contribuição, a
agenda mostra o próprio `fallback`.
Hooks do core: `useTenant()`, `useTheme()`, `useAuth()`, `useModuleEnabled(key)`, `useModuleSettings(key)`,
`useT()`, `useSocketEvent(event, handler)`, `api.get/post/put/patch/del` (client fetch que trata erros e CSRF).

### 6.4 Eventos de domínio (`apps/api/src/core/events`)
EventBus em processo, tipado via *declaration merging*:
```ts
export interface DomainEvents { 'patient.created': { tenantId: string; patientId: string }; /* ... */ }
// módulo: declare module '../../core/events/types.js' { interface DomainEvents { 'agenda.appointment.changed': {...} } }
```
`events.emit(name, payload)` (assíncrono, erros de listeners são logados e não derrubam o emissor).

Eventos do core e dos contratos entre módulos usados por canais externos (WhatsApp):

| Evento | Emissor | Payload |
|---|---|---|
| `user.phone.changed` | core (pacientes, equipe, `/me`, plataforma, anonimização) | `{ tenantId, userId, role, phoneE164, previousPhoneE164, changedBy }` |
| `user.invite.accepted` | core (aceite de convite) | `{ tenantId, userId, role, extensions, ip, userAgent, at }` — `extensions` só com chaves de módulos instalados **e** ligados no tenant |
| `chat.conversation.read` | chat (equipe marcou como lida) | `{ tenantId, conversationId, patientId, readBy, at }` |
| `agenda.reminder.sent` | agenda (lembrete automático ou manual “pelo app”) | `{ tenantId, appointmentId, patientId, startsAt, endsAt, locationName, needsConfirmation, manual, chatMessageId }` |
| `journey.task.reminder.sent` | journey (lembrete diário de tarefas) | `{ tenantId, patientId, caseId, count, dueAt }` |
| `whatsapp.button.reply` | canal externo (módulo `whatsapp`) | `{ tenantId, patientId, payload, at }` — a agenda trata `agenda.confirm:<id>` / `agenda.reschedule:<id>` com as regras do app |

O convite aceita `extensions` (`InviteExtensionsSchema`: chave = módulo, até 10 chaves e 2 KB de JSON); o
core não interpreta o conteúdo, só filtra pelos módulos ligados e repassa no evento.

### 6.5 Serviços entre módulos
`ctx.services.provide('chat', chatService)` no `onReady`; consumidor faz `ctx.services.get('chat')`
(tipado por *declaration merging* em `interface ModuleServices`) e **deve** checar se o módulo está ligado no
tenant. Ex.: agenda usa `chat.postMessage()` para lembretes; chat usa `journey.getPatientSummary()`.

Canais externos do chat (contrato em `core/services/contracts.ts`): um módulo de canal (ex.: `whatsapp`)
registra um `ChannelAdapter { channel, send(ChannelOutboundMessage) → ChannelSendResult }` com
`chat.registerChannel(adapter)` no `onReady`, entrega mensagens recebidas com
`chat.receiveInbound(tenantId, { patientId, body, fileIds?, externalId?, clientId?, channel })` (idempotente por
`externalId`) e informa o status de entrega com `chat.setDeliveryStatus(tenantId, { channel, messageId |
externalId, status, at?, reason?, error? })` (monotônico: `queued` < `skipped` < `sent` < `delivered` < `read` <
`failed`). Regras de entrega em `docs/MODULES.md` (módulo chat).

Implementação de referência: módulo `whatsapp` (`docs/modules/whatsapp.md`). O adaptador devolve `skipped`
com o motivo (`not_connected`, `staff_replies_off`, `patient_unavailable`, `no_phone`, `opted_out`,
`window_closed`) ou `queued` (+ `suppressAppNotification` quando a clínica desliga o sino do app) e envia
num job próprio, que depois chama `setDeliveryStatus` com o `wamid`. A agenda e a jornada não conhecem o
WhatsApp: o módulo escuta `agenda.reminder.sent` e `journey.task.reminder.sent`.

### 6.6 Bootstrap público
`GET /api/public/bootstrap` (tenant pelo Host) →
`{ tenant: { id, slug, name, timezone }, theme: ThemeConfig, assets: { logoUrl, logoDarkUrl, iconUrl },
   modules: { key: ModuleKey; settings: Record<string, unknown> }[], push: { publicKey: string | null } }`.
Só módulos habilitados aparecem. O front monta menus/rotas/slots a partir disso. `settings` = `publicSettings`
mesclado com `publicState` (quando o módulo define), nunca segredos. O painel da plataforma
(`GET /api/platform/tenants/:id/modules`) devolve o mesmo `publicState` em `state` de cada módulo ligado
(`PlatformModuleDto.state`, `null` se o módulo não define ou se a leitura falhou) e o repassa ao
`platform.settingsPanel` do módulo.

## 7. White label

### 7.1 `ThemeConfig` (`packages/shared/src/theme.ts`, Zod com defaults = visual do protótipo)
```ts
{
  brand: { name, shortName, wordmark: { text, letterSpacing, weight, uppercase } },
  colors: { bg, surface, surfaceMuted, border, text, textMuted, primary, primaryFg, accent, accentSoft, accentFg,
            success, successSoft, warning, warningSoft, danger, dangerSoft, info, infoSoft,
            sidebarBg, sidebarFg, sidebarMuted, sidebarActive,
            eventSurgery, eventSurgeryFg, eventConsult, eventConsultBorder, eventReturn, eventReturnBorder },
  typography: { fontSans, fontHeading, googleFontsUrl | null, baseSize },
  shape: { radiusCard, radiusControl, radiusInput },           // px; botões “pílula” = 999
  pwa: { appName, shortName, themeColor, backgroundColor },
  copy: Record<string, string>,                                  // sobrescreve qualquer chave de i18n
}
```
Valores do protótipo: bg `#F3F3F1`, surface `#FFFFFF`, surfaceMuted `#ECECE9`, border `#E4E4E0`,
text `#1F2321`, textMuted `#6C706E`, primary `#2B302E`, accent `#C0592E`, accentSoft `#FBE9E0`,
success `#2F6B48`, successSoft `#E6EEE8`, info `#45507A`, infoSoft `#E2E7F2`, fonte Montserrat,
radiusCard 22, radiusControl 999, wordmark “FADEL CLINIC” com `letterSpacing: 0.32em`.

### 7.2 Aplicação
- CSS: variáveis `--jr-*` no `:root`; Tailwind 4 `@theme inline { --color-bg: var(--jr-bg); ... }` → classes
  `bg-bg`, `bg-surface`, `text-text-muted`, `bg-primary`, `text-accent`, `rounded-card`, `font-sans` etc.
  **Proibido** usar cores literais do Tailwind (`bg-gray-100`, `#fff`) em componentes — sempre tokens.
  Raios também: `rounded-card`/`rounded-control`/`rounded-input` ou `rounded-[min(<px>,var(--jr-radius-*))]`
  (`rounded-full` só para círculos). Títulos usam `font-heading`, rótulos em caixa alta (`eyebrow`) `font-sans`.
  `cn()` usa `tailwind-merge` configurado com esses tokens: a classe passada por quem usa o componente vence.
- **Tintas (texto pequeno colorido)**: `themeToCssVars` também emite `--jr-{accent,success,warning,danger,info}-ink`
  e `--jr-text-muted-ink` (`themeInkColors`/`ensureContrast` em `@jornada/shared`): a cor do tom misturada em OKLab
  com preto ou branco só o necessário para ≥ 4,5:1 sobre o `*Soft` do tom e sobre `surface`, `bg` e `surfaceMuted`
  (a cor que já passa fica igual). Texto colorido usa `text-<tom>-ink` (`text-warning-ink` sobre `bg-warning-soft`),
  nunca `text-<tom>`; `text-text-muted` já aponta para a tinta. Fundos sólidos (`bg-accent`, botões) seguem a cor
  original. Um teste varre o código atrás de `text-<tom>` e confere AA em todos os modelos e em paletas arbitrárias.
- `color-scheme` (controles nativos) e o estilo da barra de status do iOS seguem o tema (`themeColorScheme`).
- Sem “flash” de marca: em produção a API serve o `index.html` substituindo `<!--tenant-head-->` por
  `<title>`, `<meta name="theme-color">`, `<meta name="color-scheme">`, `<meta name="apple-mobile-web-app-status-bar-style">`,
  `<meta name="apple-mobile-web-app-title">`, `<link rel="manifest">`,
  `<link rel="apple-touch-icon">`, favicon, `<link>` do Google Fonts e `<style>:root{--jr-...}</style>` e
  `window.__BOOTSTRAP__` (mesmo payload do bootstrap). No dev (Vite), o `ThemeProvider` aplica após o fetch.
- Textos: `t('chave', vars)` com dicionário pt-BR do core + `i18n` dos módulos + `theme.copy` do tenant.
- Editor de aparência em `/plataforma/clinicas/:id/aparencia` com **pré-visualização ao vivo** (mock das
  telas do paciente e do painel), upload de logo e de ícone do app (gera 192/512/maskable/apple-touch/favicon
  via sharp; sem upload, gera ícone com as iniciais e a cor primária).

## 8. PWA (Android + iOS)
- `GET /manifest.webmanifest` por tenant: `name`, `short_name`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`,
  `theme_color`, `background_color`, `lang: "pt-BR"`, ícones 192/512/maskable. `id` estável por tenant.
- iOS: `apple-touch-icon` 180px, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`,
  `viewport-fit=cover` + `env(safe-area-inset-*)` na barra inferior e cabeçalhos.
- Service worker (`src/sw.ts`, injectManifest): precache do app shell (sem `index.html`, que é dinâmico),
  navegação `NetworkFirst` com fallback de cache, **nunca** cachear `/api/*` (dados de saúde), handlers de
  `push` e `notificationclick` (abre/foca a URL). No logout: mensagem ao SW para limpar caches.
- Instalação: banner “Instalar app” na Home da paciente e linha “Instalar app” em `/conta` (Android via
  `beforeinstallprompt`; iOS com instrução “Compartilhar → Adicionar à Tela de Início”, só fora do modo
  standalone, dispensável por 30 dias). No iOS, `iosBrowser()` ajusta os passos: Chrome/Firefox/Edge têm o botão
  na barra de endereço; no navegador interno de apps (Instagram, Facebook, app do Google…) o primeiro passo é
  “Abra esta página no Safari”, porque ali não há “Adicionar à Tela de Início”.
- Atualização: `registerServiceWorker` (workbox-window) procura versão nova a cada hora e ao voltar para o app;
  com um worker esperando, toast “Nova versão disponível — Atualizar” → `SKIP_WAITING` → recarrega.
- Push: `web-push` com VAPID (`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`). No iOS (16.4+) só
  funciona com o app instalado e pedido de permissão por gesto do usuário — botão “Ativar notificações”.
  A assinatura fica ligada à sessão (`push_subscriptions.session_id`, cascata): o logout remove a assinatura do
  aparelho e, após o login, uma permissão já concedida é reassociada ao novo usuário. A equipe vê as
  notificações em `/painel/notificacoes` (sino no menu lateral e na barra móvel).
- Offline: faixa “sem conexão” nos layouts; telas sem dados em cache avisam que carregam quando a internet
  voltar (as consultas do TanStack retomam sozinhas) e a tela de erro de inicialização tenta de novo no evento `online`.
  Abrir o app instalado sem internet carrega o shell do SW, mas a sessão (`/api/auth/me`) não pode ser conferida:
  a tela “Não foi possível abrir o app” diz que o aparelho está sem conexão e confere de novo sozinha no evento
  `online` (o `onlineManager` do TanStack começa “online” e não percebe a volta).

## 9. Tempo real
Socket.IO no mesmo servidor (`/socket.io`). Handshake autenticado pelo cookie `jr_at` (e tenant pelo Host).
Salas: `t:<tenantId>:u:<userId>` e `t:<tenantId>:staff`. Eventos do core: `notification:new`.
Módulos registram handlers via `ctx.realtime.onConnection((socket, user) => ...)`.
Eventos do módulo `whatsapp`: `whatsapp:unmatched` e `whatsapp:contact` (sala da equipe), `whatsapp:account`
(cada admin) — `WHATSAPP_SOCKET_EVENTS` em `@jornada/shared`.

## 10. Jobs
pg-boss sobre o mesmo Postgres. Nome de fila prefixado pelo módulo (`agenda.google.pull`); o core tem
`core.retention` (diário, §5.1).
`ctx.jobs.register(name, handler, { teamSize?, retryLimit?, retryDelay?, retryBackoff?, expireInSeconds?,
deleteAfterSeconds? })`, `send(name, data, { startAfter?, singletonKey? })`, `schedule(name, cron, data?)`.
`deleteAfterSeconds` (repassado ao pg-boss na criação da fila) apaga jobs concluídos mais cedo — usado pelo
`whatsapp` para não guardar conteúdo de mensagens na tabela de jobs. Em testes, implementação em memória.

## 11. Variáveis de ambiente (`apps/api/src/config/env.ts`, exemplo em `deploy/.env.example`)
`NODE_ENV`, `PORT` (3000), `HOST` (0.0.0.0), `DATABASE_URL`, `DATABASE_URL_TEST`, `JWT_SECRET` (≥32 chars),
`APP_ENCRYPTION_KEY` (32 bytes base64 — criptografa tokens OAuth e as credenciais do WhatsApp de cada clínica), `COOKIE_SECURE` (true em prod),
`DEFAULT_TENANT_SLUG` (fallback quando o Host não casa — dev/localhost), `PLATFORM_HOST` (host do painel da
plataforma e dos callbacks OAuth, opcional), `PUBLIC_BASE_URL_TEMPLATE` (opcional), `STORAGE_DIR` (./storage),
`UPLOAD_MAX_MB` (15), `WEB_DIST_DIR` (../web/dist), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`,
`SMTP_URL`, `MAIL_FROM`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URL`,
`TLS_ASK_TOKEN` (protege o endpoint de verificação do on-demand TLS), `WHATSAPP_GRAPH_VERSION` (`v25.0`),
`WHATSAPP_GRAPH_BASE_URL` (`https://graph.facebook.com`; mock local em testes), `WHATSAPP_FAKE_GATEWAY` (só
dev/teste; recusado em produção), `LOG_LEVEL`. O WhatsApp não tem segredo de plataforma: token e App Secret
são de cada clínica, guardados criptografados no banco (modo manual).

## 12. Seed de demonstração (`pnpm db:seed`)
- Tenant `fadel` (“Fadel Clinic”, tema do protótipo, domínios `localhost` e `fadel.localhost`), todos os
  módulos ligados. Usuários (senha `demo1234`): `admin@fadel.demo` (admin), `ana@fadel.demo` (staff, “Atendimento”),
  `samir@fadel.demo` e `samuel@fadel.demo` (doctor, profissionais), pacientes `mariana@fadel.demo`,
  `juliana@…`, `carla@…`, `beatriz@…`, `fernanda@…`, `paula@…`, `livia@…`.
- WhatsApp na `fadel`: conta `demo` (gateway falso, número “+55 11 4000-1234”, modelos aprovados); as
  conversas da Carla e da Juliana estão no canal `whatsapp` (opt-in registrado, ticks de entrega/leitura).
  `POST /api/m/whatsapp/demo/inbound` simula uma mensagem recebida.
- Tenant `aurora` (“Clínica Aurora”, outro tema — azul-marinho + dourado, fonte serifada nos títulos,
  domínio `aurora.localhost`), só `journey` e `agenda` ligados (WhatsApp desligado) — demonstra white label e modularidade.
- Platform admin `admin@plataforma.demo` / `demo1234`.
- Cada módulo contribui com `seedDemo` reproduzindo os dados do protótipo.
- Horários: datas futuras são relativas ao dia do seed; a atividade recente (mensagens, exames enviados e
  revisados, tarefas concluídas, confirmações, pedido de remarcação, sinos) é ancorada em horário comercial no
  fuso da clínica (`core/demo/dates.ts`: `demoActivityShift`, `demoLocalAt`, `demoRecentAt`, `demoNotFuture`).
  Se o último horário roteirizado de hoje ainda não passou, a conversa inteira vai para o dia anterior; nada
  fica no futuro.
- CLI: `--reset` e `--domain <clínica>=<domínio>` (repetível, `parseDemoDomains`; o último domínio da clínica
  é o principal). Em produção (FA5) a senha é aleatória e os domínios `*.localhost` não são cadastrados.

## 13. Interface (baseada no protótipo `docs/prototype/`)
- **Paciente (mobile-first, max-w ~480px centralizado no desktop)**: cabeçalho com wordmark + sino de
  notificações (ponto de não lidas); barra inferior fixa com Início + abas dos módulos (Orientações, Mensagens,
  Agenda), ícone + rótulo, ativo em negrito, badge numérico (accent). Cards brancos com raio grande, botões pílula
  (primário escuro preenchido, secundário contornado). Títulos grandes (“Sua cirurgia está **chegando.**”),
  rótulos de seção em caixa alta com letter-spacing.
- **Equipe (desktop-first, responsivo)**: sidebar escura com wordmark, itens com ícone e badge; conteúdo com
  data por extenso + saudação (“Bom dia, Ana”), busca de paciente e botão primário (“+ Novo agendamento”),
  cards KPI, tabelas limpas com badges de fase, painéis laterais de detalhe.
- Acessibilidade: contraste AA (texto colorido com as tintas `text-<tom>-ink`, §7.2), foco visível, `aria-label` em
  botões de ícone, alvos de toque ≥ 44px. `Dialog`, `Sheet` e o visualizador de imagem do chat devolvem o foco a quem
  os abriu (`useReturnFocus`). Em telas de 375px: placeholders de busca com até 30 caracteres (o nome acessível do
  campo traz a frase completa — teste `searchPlaceholders`); `Switch` com `descriptionFrom="sm"` esconde a descrição
  no celular (continua no leitor de tela); a faixa de seções das configurações rola até a seção atual.
- Estados vazios, de carregamento (skeleton) e de erro em toda tela.
