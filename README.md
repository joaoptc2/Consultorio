# Jornada

Plataforma **PWA white label e modular** para clínicas de cirurgia plástica acompanharem a
**jornada cirúrgica do paciente** — da avaliação à alta. O paciente instala o app pela tela de
início do celular (Android e iOS), acompanha as etapas, cumpre as orientações pré e
pós-operatórias, envia exames, conversa com a equipe e confirma seus agendamentos. A equipe
acompanha tudo por um painel web, com agenda cirúrgica sincronizada com o Google Agenda.

Uma única instalação (um VPS) atende **várias clínicas**: cada uma tem domínio, marca, cores,
fontes, ícone do app, textos e módulos próprios.

![App do paciente e painel da equipe](docs/screenshots/final/equipe-painel.png)

---

## Início rápido

Requisitos: Node.js 22, pnpm 10 (`corepack enable`) e PostgreSQL 16 com o usuário `jornada` /
senha `jornada` (passo a passo em [Desenvolvimento local](#desenvolvimento-local)).

```bash
corepack enable && pnpm install
createdb -h localhost -U jornada jornada_dev   # senha: jornada
pnpm db:migrate                                # tabelas do core e dos módulos
pnpm db:seed                                   # duas clínicas de demonstração
pnpm dev                                       # API :3000 + app :5173
```

| Abra | Entre com (senha `demo1234`) |
|---|---|
| http://localhost:5173 — app da paciente | `mariana@fadel.demo` |
| http://localhost:5173/painel — painel da equipe | `ana@fadel.demo` (atendimento) ou `admin@fadel.demo` |
| http://aurora.localhost:5173 — segunda clínica (outro tema, sem Mensagens) | `luisa@aurora.demo` |
| http://localhost:5173/plataforma — painel do operador | `admin@plataforma.demo` |

Todos os logins estão em [Logins de demonstração](#logins-de-demonstração).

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
  - `agenda` — Agenda cirúrgica com sincronização bidirecional com o Google Agenda;
  - `whatsapp` — WhatsApp oficial (Cloud API da Meta) com o número da própria clínica.
- **PWA instalável** — Android (Chrome → *Instalar app*) e iOS (Safari → *Compartilhar →
  Adicionar à Tela de Início*), com notificações push (Web Push/VAPID).
- **LGPD** — termos e política de privacidade versionados por clínica, com registro de cada
  aceite; exportação dos dados pelo paciente e pelo admin; anonimização que preserva o prontuário;
  pedidos do titular; retenção automática; auditoria de quem viu cada paciente; arquivos sempre
  servidos com autenticação e dados de saúde fora do cache do aparelho.

---

## Funcionalidades

### Core (sempre ativo)

- **Clínicas por domínio**: a clínica é descoberta pelo `Host` da requisição; uma clínica suspensa
  deixa de abrir o app e o login.
- **Acesso**: a equipe cadastra o paciente e envia o convite (link, e-mail, WhatsApp via `wa.me` ou,
  com o módulo `whatsapp`, pelo modelo oficial);
  o paciente cria a senha e aceita os termos. Recuperação de senha, troca de senha, sessões com
  renovação e bloqueio após tentativas erradas.
- **Painel da equipe**: Painel com indicadores dos módulos, Pacientes (ficha com abas dos
  módulos), Equipe, Notificações e Configurações (clínica, auditoria, privacidade, módulos).
- **Painel da plataforma** (`/plataforma`): clínicas, domínios, administradores, módulos por
  clínica e **editor de aparência** com prévia ao vivo — modelos prontos, marca, 29 cores com aviso
  de contraste, fontes, raios, app instalável, logo, ícone e todos os textos da interface.
- **PWA por clínica**: manifest, ícones gerados, convite para instalar (Android e iOS), aviso de
  nova versão, faixa de “sem conexão”, notificações push e central de notificações.
- **Tempo real e tarefas**: Socket.IO para mensagens e atualizações de tela; pg-boss para
  lembretes, sincronização e retenção de dados.

### Jornada do paciente (`journey`)

- Caso cirúrgico criado a partir de um modelo de jornada (procedimento, cirurgião, data, local).
- Início do paciente com contagem regressiva, “Para fazer agora” e a linha do tempo das etapas.
- Orientações antes e depois da cirurgia: checklists e leituras com “Li e entendi”.
- Envio de exames (foto ou PDF, com câmera no celular); a equipe aprova ou recusa com motivo.
- Painel “Pacientes em acompanhamento” com fase e próximo passo; indicador de exames pendentes;
  modelos e procedimentos editáveis pela clínica; lembrete na véspera de cada orientação.

### Mensagens (`chat`)

- Uma conversa por paciente com a equipe, em tempo real, com anexos e contadores de não lidas.
- Caixa de entrada da equipe em três colunas: filtros, respostas rápidas, “Encaminhar ao médico”
  e o resumo do paciente ao lado da conversa.
- Horário de atendimento com resposta automática fora do expediente e aviso de WhatsApp opcional.
- Indicador “Mensagens sem resposta”. Com o módulo `whatsapp`, a mesma conversa recebe e responde
  pelo WhatsApp (canal externo via `ChannelAdapter`).

### Agenda cirúrgica (`agenda`)

- Grade semanal por profissional (cirurgias, consultas e retornos com as cores do tema), detalhe do
  agendamento, conflito de horário com opção de encaixe, tipos e locais configuráveis.
- O paciente vê os próximos compromissos, confirma presença, pede remarcação e baixa o `.ics`.
- Lembretes automáticos (push e mensagem no chat) e lembrete manual pelo app ou pelo WhatsApp.
- **Google Agenda nos dois sentidos**: cada profissional ou a clínica conecta uma conta; os
  agendamentos vão para o Google e compromissos de lá bloqueiam o horário aqui. Por padrão o Google
  recebe só o tipo do compromisso, sem nome de paciente ([detalhes](docs/GOOGLE-CALENDAR.md)).

### WhatsApp oficial (`whatsapp`)

- Cloud API da Meta com o **número da própria clínica**, no modo manual: a clínica cria o app na
  Meta e cola WABA ID, Phone Number ID, token permanente e App Secret no painel (guardados
  criptografados). Passo a passo para o operador em [`docs/WHATSAPP.md`](docs/WHATSAPP.md).
- Mensagens da paciente pelo WhatsApp caem na conversa do chat (com fotos, áudios e documentos);
  a equipe responde dali dentro da janela de 24 h, com tiques de entrega e leitura.
- Lembretes da agenda (e, se ligado, das orientações da jornada) por modelos aprovados, com botões
  “Confirmar presença” / “Preciso remarcar”; convite do app pelo WhatsApp (opcional).
- Consentimento registrado (LGPD): na Conta da paciente, no bloco da tela Início, no convite ou pela
  equipe (verbal/papel, com observação); “PARAR” sai na hora.
- Faixa na conversa com a janela de 24 h (“Janela do WhatsApp aberta até 14:32” / “Fora da janela
  de 24h”) e **Enviar modelo** com a prévia exata do texto; na agenda, **Enviar lembrete pelo
  WhatsApp** (sem autorização, continua o link `wa.me`).
- Números não identificados vão para a fila **A identificar**: a equipe vincula a uma paciente (com
  sugestões pelo telefone) ou cadastra uma nova já preenchida, e as mensagens entram no chat.
- Página de configurações com credenciais, webhook, modelos (criar/sincronizar na Meta), passo a
  passo e as regras da clínica; o painel da plataforma mostra se a clínica conectou.
- Na demonstração a Fadel Clinic tem uma conta de teste (sem Meta), com simulador de mensagens
  recebidas, e as conversas da Carla e da Juliana estão no WhatsApp.

---

## Telas

Dados de demonstração (`pnpm db:seed`), build de produção.

**App do paciente** — Fadel Clinic, iPhone (390×844)

| Início | Orientações | Exames | Mensagens | Agenda |
|---|---|---|---|---|
| <img src="docs/screenshots/final/paciente-inicio.png" width="160" alt="Início do paciente"> | <img src="docs/screenshots/final/paciente-orientacoes.png" width="160" alt="Orientações"> | <img src="docs/screenshots/final/paciente-exames.png" width="160" alt="Exames"> | <img src="docs/screenshots/final/paciente-mensagens.png" width="160" alt="Mensagens"> | <img src="docs/screenshots/final/paciente-agenda.png" width="160" alt="Agenda do paciente"> |

**Painel da equipe** — 1440×900

| Painel | Agenda |
|---|---|
| <img src="docs/screenshots/final/equipe-painel.png" width="420" alt="Painel da equipe"> | <img src="docs/screenshots/final/equipe-agenda.png" width="420" alt="Agenda da equipe"> |
| **Mensagens** | **Ficha do paciente** |
| <img src="docs/screenshots/final/equipe-mensagens.png" width="420" alt="Mensagens da equipe"> | <img src="docs/screenshots/final/equipe-paciente.png" width="420" alt="Ficha do paciente, aba Jornada"> |

**Plataforma e white label**

| Editor de aparência | Módulos da clínica | Outra clínica (Aurora) |
|---|---|---|
| <img src="docs/screenshots/final/plataforma-aparencia.png" width="340" alt="Editor de aparência"> | <img src="docs/screenshots/final/plataforma-modulos.png" width="340" alt="Módulos da clínica"> | <img src="docs/screenshots/final/aurora-inicio.png" width="160" alt="Início na Clínica Aurora"> |

**WhatsApp oficial** — Fadel Clinic com a conta de demonstração ([mais telas](docs/screenshots/whatsapp/))

| Conversa pelo WhatsApp | Janela fechada | Enviar modelo |
|---|---|---|
| <img src="docs/screenshots/whatsapp/staff-chat-whatsapp.png" width="300" alt="Conversa pelo WhatsApp no painel"> | <img src="docs/screenshots/whatsapp/staff-chat-window-closed.png" width="300" alt="Janela de 24 horas fechada"> | <img src="docs/screenshots/whatsapp/staff-template-dialog.png" width="300" alt="Diálogo de envio de modelo"> |
| **Configurações** | **A identificar** | **Lembrete na agenda** |
| <img src="docs/screenshots/whatsapp/staff-settings-whatsapp.png" width="300" alt="Configurações do WhatsApp"> | <img src="docs/screenshots/whatsapp/staff-unmatched.png" width="300" alt="Fila de números não identificados"> | <img src="docs/screenshots/whatsapp/staff-agenda-reminder.png" width="300" alt="Lembrete pelo WhatsApp na agenda"> |

| Início (paciente) | Conta (paciente) | Convite | Mensagens (paciente) |
|---|---|---|---|
| <img src="docs/screenshots/whatsapp/patient-home-whatsapp.png" width="160" alt="Bloco do WhatsApp na Início"> | <img src="docs/screenshots/whatsapp/patient-account-whatsapp-on.png" width="160" alt="WhatsApp ativado na Conta"> | <img src="docs/screenshots/whatsapp/patient-invite-whatsapp.png" width="160" alt="Autorização no convite"> | <img src="docs/screenshots/whatsapp/patient-chat-whatsapp.png" width="160" alt="Mensagens da paciente com WhatsApp"> |

---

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

| Onde | Perfil | E-mail |
|---|---|---|
| Plataforma (`/plataforma`) | Administrador da plataforma | `admin@plataforma.demo` |
| Fadel Clinic (`localhost`, `fadel.localhost`) — todos os módulos | Admin da clínica | `admin@fadel.demo` |
| | Atendimento (staff) | `ana@fadel.demo` |
| | Médicos | `samir@fadel.demo`, `samuel@fadel.demo`, `helena@fadel.demo` (anestesista) |
| | Pacientes | `mariana@fadel.demo` (pré-operatório, a do protótipo), `juliana@fadel.demo`, `carla@fadel.demo` (pós), `beatriz@fadel.demo`, `fernanda@fadel.demo`, `paula@fadel.demo` (cirurgia hoje), `livia@fadel.demo`, `gabriela@fadel.demo`, `renata@fadel.demo`, `sofia@fadel.demo`, `tatiane@fadel.demo` |
| Clínica Aurora (`aurora.localhost`) — só `journey` e `agenda` | Admin da clínica | `admin@aurora.demo` |
| | Atendimento / médico | `clara@aurora.demo`, `rafael@aurora.demo` |
| | Pacientes | `luisa@aurora.demo`, `camila@aurora.demo`, `isabela@aurora.demo` |

As datas da demonstração são relativas ao dia em que o seed roda (a cirurgia da Mariana fica sempre
8 dias à frente) e a atividade “de hoje” (conversas, exames enviados, confirmações) fica sempre em
horário comercial no fuso da clínica, nunca no futuro: rodando de madrugada, ela aparece no dia anterior.
`pnpm db:seed --reset` apaga tudo e recria; `--domain fadel=clinica.seudominio.com.br` (repetível; clínicas
`fadel` e `aurora`) cadastra o domínio real de uma clínica de demonstração. Com `NODE_ENV=production` o seed só
roda com `ALLOW_PRODUCTION_SEED=true`, usa uma senha aleatória (mostrada uma vez) e não cadastra os domínios
`*.localhost` (decisão FA5). No servidor use `./deploy/scripts/demo-data.sh` (sem domínio próprio, as clínicas
ficam em `*.<IP-com-hífens>.sslip.io`; com domínio: `--base seudominio.com.br` ou `--domain fadel=<domínio>`;
`--help` lista as opções). No fim ele lista as contas de cada clínica (equipe e pacientes) e a senha.

### Comandos úteis

```bash
pnpm typecheck                     # checagem de tipos em todo o monorepo
pnpm test                          # testes (API usa Postgres real: DATABASE_URL_TEST)
pnpm build                         # build de produção (web + api)
pnpm --filter @jornada/api test    # só os testes da API
DRIZZLE_SCOPE=journey pnpm --filter @jornada/api db:generate   # nova migração de um escopo
.github/scripts/check-deploy-config.sh   # arquivos de deploy, como no CI (Docker para Compose/Caddy)
.github/scripts/test-install-server.sh   # install-server.sh num Ubuntu 24.04 descartável (Docker)
```

Módulo novo: o escopo de migração precisa ser registrado em `apps/api/drizzle.config.ts` (passo a passo
em [`docs/MODULES.md`](docs/MODULES.md#como-criar-um-módulo-novo)).

Imagem de produção local (opcional): `docker build -f deploy/Dockerfile -t jornada-app .` (sem
`apt-get`; as imagens base podem vir de um espelho: `--build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim`).

---

## Produção

O caminho recomendado é um **VPS Hostinger com Ubuntu 24.04** (KVM 1 para testes, KVM 2 para
produção), Docker Compose e Caddy. Repositório: <https://github.com/joaoptc2/Consultorio>.

**Teste rápido numa VPS, sem domínio** (as clínicas de demonstração ficam em
`*.<IP-com-hífens>.sslip.io`, com HTTPS de verdade):

```bash
# como root, no servidor novo
curl -fsSL https://raw.githubusercontent.com/joaoptc2/Consultorio/main/deploy/scripts/install-server.sh -o install-server.sh
bash install-server.sh
# como deploy (ssh deploy@IP ou su - deploy)
git clone https://github.com/joaoptc2/Consultorio.git ~/jornada && cd ~/jornada
./deploy/scripts/init-env.sh --email voce@seudominio.com.br   # o SEU e-mail; cria o deploy/.env com os segredos
./deploy/scripts/deploy.sh                                 # build + subida + healthcheck
./deploy/scripts/demo-data.sh                              # clínicas Fadel e Aurora (senha mostrada no fim)
```

**Com domínio próprio:** `./deploy/scripts/init-env.sh --email ... --host painel.seudominio.com.br`
(registro DNS `A` apontando para o VPS), depois `deploy.sh` e
`./deploy/scripts/create-platform-admin.sh` para criar o seu acesso de operador. Depois de mudar o
`deploy/.env`: `./deploy/scripts/deploy.sh --no-pull` (confere o arquivo antes de aplicar).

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
| [`docs/modules/`](docs/modules/) | O que cada módulo implementou: [`journey`](docs/modules/journey.md), [`chat`](docs/modules/chat.md), [`agenda`](docs/modules/agenda.md), [`whatsapp`](docs/modules/whatsapp.md) |
| [`docs/WHATSAPP.md`](docs/WHATSAPP.md) | Guia do operador para ligar o WhatsApp oficial de uma clínica (modo manual) |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Registro de decisões técnicas |
| [`docs/prototype/`](docs/prototype/) | Protótipo visual das telas |
| [`docs/screenshots/final/`](docs/screenshots/final/) | Telas do sistema pronto (as da seção [Telas](#telas)) |
| [`docs/screenshots/whatsapp/`](docs/screenshots/whatsapp/) | Telas do módulo WhatsApp (equipe, paciente, plataforma) |
