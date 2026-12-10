# Jornada

Plataforma **PWA white label e modular** para clínicas de cirurgia plástica acompanharem a
**jornada cirúrgica do paciente** — da avaliação à alta. O paciente instala o app pela tela de
início do celular (Android e iOS), acompanha as etapas, cumpre as orientações pré e
pós-operatórias, envia exames, conversa com a equipe e confirma seus agendamentos. A equipe
acompanha tudo por um painel web, com agenda cirúrgica sincronizada com o Google Agenda.

Uma única instalação (um VPS) atende **várias clínicas**: cada uma tem domínio, marca, cores,
fontes, ícone do app, textos e módulos próprios.

---

## Destaques

- **White label total** — nome, wordmark, paleta, tipografia (Google Fonts), raios, logo, ícone
  do app (gerado automaticamente em todos os tamanhos), nome do app instalado e qualquer texto da
  interface, por clínica. Nada de marca fixa no código.
- **Multi-tenant por domínio** — `app.clinica-a.com.br` e `app.clinica-b.com.br` no mesmo
  servidor, com HTTPS automático para cada domínio (Caddy + on-demand TLS).
- **Modular** — módulos ligados/desligados por clínica pelo operador da plataforma:
  - `journey` — Jornada do paciente (caso cirúrgico, etapas, orientações, exames);
  - `chat` — Mensagens em tempo real entre paciente e equipe;
  - `agenda` — Agenda cirúrgica com sincronização bidirecional com o Google Agenda.
- **PWA instalável** — Android (Chrome → *Instalar app*) e iOS (Safari → *Compartilhar →
  Adicionar à Tela de Início*), com notificações push (Web Push/VAPID).
- **LGPD** — auditoria de acessos sensíveis, arquivos sempre servidos com autenticação, dados de
  saúde nunca cacheados no aparelho.

## Perfis de usuário

| Perfil | Onde | O que faz |
|---|---|---|
| Administrador da plataforma | `/plataforma` | Você (operador). Cria clínicas e domínios, edita a aparência, liga/desliga módulos. |
| `admin` da clínica | `/painel` | Equipe, pacientes, conteúdos (modelos de jornada, respostas rápidas, tipos de agendamento), integração com o Google. |
| `doctor` | `/painel` | Cirurgião, anestesista — aparece na agenda. |
| `staff` | `/painel` | Atendimento / secretaria. |
| `patient` | `/` (app) | Paciente. |

---

## Arquitetura

```
             Internet (HTTPS, HTTP/3)
                      │
              ┌───────▼────────┐   certificados automáticos (Let's Encrypt)
              │     Caddy      │   PLATFORM_HOST + domínios das clínicas (on-demand TLS)
              └───────┬────────┘
                      │ reverse proxy (HTTP + WebSocket)
              ┌───────▼─────────────────────────────────────────┐
              │ app (Node 22)                                    │
              │  Fastify API  /api/*   ·  Socket.IO /socket.io   │
              │  PWA por clínica: /manifest.webmanifest, /icons  │
              │  SPA React (index.html com a marca injetada)     │
              │  Jobs (pg-boss): lembretes, sync Google Agenda   │
              └───────┬───────────────────────────┬──────────────┘
                      │                           │
              ┌───────▼────────┐          ┌───────▼────────┐
              │ PostgreSQL 16  │          │ volume storage │  exames, fotos, logos
              └────────────────┘          └────────────────┘
```

| Camada | Tecnologias |
|---|---|
| API (`apps/api`) | Node 22, Fastify 5, Zod 4, Drizzle ORM + PostgreSQL 16, pg-boss (filas/cron sem Redis), Socket.IO, web-push, argon2, jose (JWT), sharp, Google Calendar API, nodemailer |
| Web (`apps/web`) | React 19, React Router 7, TanStack Query 5, Tailwind CSS 4 (tokens de tema), Vite, vite-plugin-pwa (Workbox), Radix, lucide-react, date-fns |
| Shared (`packages/shared`) | Schemas Zod e tipos compartilhados: tema, catálogo de módulos, papéis/permissões, DTOs |
| Produção | Docker Compose (Postgres + app + Caddy) em VPS Hostinger com Ubuntu 24.04 |

Estrutura do monorepo (pnpm workspaces):

```
apps/api/          API Fastify (core + módulos em src/modules/<key>)
apps/web/          PWA React (core + módulos em src/modules/<key>)
packages/shared/   tipos e schemas compartilhados
deploy/            Dockerfile, docker-compose.yml, Caddyfile, .env.example, scripts/
docs/              arquitetura, módulos, white label, deploy, protótipo
```

Conceitos principais (detalhes em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)):

- **Clínica = tenant**, resolvida pelo domínio (`Host`) da requisição. Toda tabela de clínica tem
  `tenant_id` e toda consulta filtra por ele.
- **Módulos** não importam código uns dos outros: conversam pelo core (eventos de domínio,
  serviços registrados e *slots* de interface). Desligar um módulo some com rotas, menus, widgets
  e jobs daquela clínica.
- **Tema** (`ThemeConfig`) vira variáveis CSS `--jr-*`, consumidas pelo Tailwind como tokens
  (`bg-surface`, `text-text-muted`, `bg-primary`…). Em produção a API injeta a marca no
  `index.html` — sem “piscar” a marca errada.
- **Migrações por escopo** — core e cada módulo têm as suas (`src/core/db/migrations`,
  `src/modules/<key>/migrations`).

---

## Desenvolvimento local

### Requisitos

- **Node.js 22** (veja `.nvmrc`) e **pnpm 10** (`corepack enable` ativa a versão do `package.json`).
- **PostgreSQL 16** local ou via Docker.

### 1. Banco de dados

Com Docker (mais simples):

```bash
docker run -d --name jornada-postgres \
  -e POSTGRES_USER=jornada -e POSTGRES_PASSWORD=jornada -e POSTGRES_DB=jornada_dev \
  -p 5432:5432 postgres:16

# banco separado para os testes automatizados
docker exec jornada-postgres createdb -U jornada jornada_test
```

Ou com um Postgres já instalado na máquina:

```bash
sudo -u postgres psql -c "CREATE ROLE jornada LOGIN SUPERUSER PASSWORD 'jornada';"
createdb -h localhost -U jornada jornada_dev     # senha: jornada
createdb -h localhost -U jornada jornada_test
```

### 2. Dependências e variáveis de ambiente

```bash
corepack enable
pnpm install
```

Os valores padrão de desenvolvimento já funcionam sem `.env` (banco
`postgres://jornada:jornada@localhost:5432/jornada_dev`, segredos de desenvolvimento, uploads em
`apps/api/storage`). Para personalizar, crie `apps/api/.env` — por exemplo:

```bash
cat > apps/api/.env <<'EOF'
DATABASE_URL=postgres://jornada:jornada@localhost:5432/jornada_dev
DATABASE_URL_TEST=postgres://jornada:jornada@localhost:5432/jornada_test
LOG_LEVEL=debug
# Opcionais: VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY (push), SMTP_URL (e-mail),
# GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_OAUTH_REDIRECT_URL (Google Agenda)
EOF
```

A lista completa de variáveis, com explicações, está em [`deploy/.env.example`](deploy/.env.example).

### 3. Migrações, dados de demonstração e servidor

```bash
pnpm db:migrate   # cria as tabelas (core + módulos)
pnpm db:seed      # clínicas, usuários e dados de demonstração
pnpm dev          # API em :3000 + webapp (Vite) em :5173
```

Abra:

| Endereço | O quê |
|---|---|
| http://localhost:5173 | Clínica **Fadel Clinic** (todos os módulos) — app do paciente e `/painel` da equipe |
| http://aurora.localhost:5173 | Clínica **Clínica Aurora** (outro tema; só `journey` e `agenda`) |
| http://localhost:5173/plataforma | Painel da plataforma (operador) |

> `*.localhost` resolve para a sua máquina no Chrome/Edge/Firefox. Se o seu navegador não resolver,
> adicione `127.0.0.1 aurora.localhost` ao arquivo `hosts`.
> O Vite encaminha `/api`, `/socket.io`, `/manifest.webmanifest`, `/icons` e `/favicon.ico` para a API.

### Logins de demonstração

Senha de todos: **`demo1234`**

| Perfil | E-mail |
|---|---|
| Administrador da plataforma | `admin@plataforma.demo` |
| Admin da clínica (Fadel) | `admin@fadel.demo` |
| Atendimento (staff) | `ana@fadel.demo` |
| Médicos | `samir@fadel.demo`, `samuel@fadel.demo` |
| Pacientes | `mariana@fadel.demo`, `juliana@fadel.demo`, `carla@fadel.demo`, `beatriz@fadel.demo`, `fernanda@fadel.demo`, `paula@fadel.demo`, `livia@fadel.demo` |

### Comandos úteis

```bash
pnpm typecheck                     # checagem de tipos em todo o monorepo
pnpm test                          # testes (API usa Postgres real: DATABASE_URL_TEST)
pnpm build                         # build de produção (web + api)
pnpm --filter @jornada/api test    # só os testes da API
DRIZZLE_SCOPE=journey pnpm --filter @jornada/api db:generate   # nova migração de um escopo
```

Imagem de produção local (opcional): `docker build -f deploy/Dockerfile -t jornada-app .`

---

## Produção

O caminho recomendado é um **VPS Hostinger (KVM 2) com Ubuntu 24.04**, Docker Compose e Caddy:

```bash
sudo bash deploy/scripts/install-server.sh        # uma vez, no servidor novo (como root)
cp deploy/.env.example deploy/.env && nano deploy/.env
./deploy/scripts/deploy.sh                        # build + subida + healthcheck
./deploy/scripts/create-platform-admin.sh         # cria o seu acesso de operador
```

Passo a passo completo — DNS, HTTPS, Google Cloud, push, e-mail, backups, atualizações e solução
de problemas — em [`docs/DEPLOY-HOSTINGER.md`](docs/DEPLOY-HOSTINGER.md).

## Documentação

| Documento | Conteúdo |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Contrato de arquitetura (API, banco, módulos, white label, PWA, variáveis) |
| [`docs/MODULES.md`](docs/MODULES.md) | Especificação dos módulos e como criar um módulo novo |
| [`docs/WHITELABEL.md`](docs/WHITELABEL.md) | Guia do operador: criar clínica, domínio, aparência, ícone, módulos |
| [`docs/DEPLOY-HOSTINGER.md`](docs/DEPLOY-HOSTINGER.md) | Implantação em VPS Hostinger, passo a passo |
| [`docs/GOOGLE-CALENDAR.md`](docs/GOOGLE-CALENDAR.md) | Detalhes da sincronização com o Google Agenda |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Registro de decisões técnicas |
| [`docs/prototype/`](docs/prototype/) | Protótipo visual das telas |
