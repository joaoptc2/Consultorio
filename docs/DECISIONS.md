# Registro de decisões

| # | Decisão | Motivo |
|---|---|---|
| 1 | Multi-tenant por domínio em uma única instalação | Um VPS atende várias clínicas; instalação dedicada é o caso N=1. |
| 2 | API Fastify + SPA React (Vite) em vez de framework SSR | Socket.IO, jobs e webhooks convivem melhor num servidor Node próprio; SPA vira PWA facilmente. A API injeta o cabeçalho do tenant no `index.html` para evitar "flash" de marca. |
| 3 | PostgreSQL + pg-boss (sem Redis) | Menos serviços para operar no VPS; filas e cron no próprio Postgres. |
| 4 | Migrações Drizzle por escopo (core e cada módulo) | Cada módulo é dono das suas tabelas e migrações; permite desenvolvimento paralelo e módulos plugáveis. |
| 5 | Login do paciente por convite + senha | Não depende de provedor de SMS/WhatsApp. Link de convite pode ser enviado pelo WhatsApp da clínica (wa.me). OTP por WhatsApp pode virar módulo no futuro. |
| 6 | WhatsApp fora do escopo inicial | Exige API oficial (Meta/BSP). Chat já tem `channel` e interface de adaptador; lembretes usam link wa.me. |
| 7 | Caddy com on-demand TLS | HTTPS automático para o domínio de cada clínica sem editar configuração. |
| I1 | Imagem Docker única (API + webapp) em `node:22-bookworm-slim`, dependências de produção via `pnpm --filter @jornada/api deploy --prod --legacy`, layout espelhando o monorepo (`/app/apps/api`, `/app/apps/web/dist`) | glibc para `sharp`/`@node-rs/argon2`; o pnpm 10 exige `--legacy` porque o workspace não usa `inject-workspace-packages`; espelhar o monorepo mantém os caminhos padrão (`WEB_DIST_DIR=../web/dist`, raiz do pacote `@jornada/api`) válidos. |
| I2 | O Caddy chama `GET http://app:3000/internal/tls-ask?token=<TLS_ASK_TOKEN>&domain=<d>`; `/internal/*` responde 404 no Caddy para a internet | O `ask` do on-demand TLS não envia cabeçalhos customizados, então o token vai na query `token` (hex, seguro em URL). A API deve exigir `token` igual a `TLS_ASK_TOKEN` quando a variável estiver definida. |
| I3 | Entrypoint do container: sem argumentos aplica as migrações (com novas tentativas) e inicia o servidor; com argumentos executa o comando informado sem migrar; `init: true` no compose | Migração automática a cada deploy, scripts (`generate-vapid`, `create-platform-admin`, `seed`) rodando na mesma imagem, e encaminhamento correto de sinais (parada graciosa). |
| I4 | `DATABASE_URL` montada pelo `docker-compose.yml` a partir de `POSTGRES_*` (sobrescrevível no `.env` para banco externo); senha do Postgres em hex | Fonte única da senha; caracteres de base64 (`/ + =`) quebrariam a URL de conexão. |
| I5 | Limite de corpo no Caddy = `UPLOAD_MAX_MB` + ~0,9 MiB (`{$UPLOAD_MAX_MB}.9MiB`); `UPLOAD_MAX_MB` inteiro | Acompanha o limite da API automaticamente e deixa a API (não o proxy) responder o erro de arquivo grande com mensagem em pt-BR. |
| I6 | Backups com `pg_dump` em SQL puro + gzip e `tar.gz` do volume `storage`; restauração em transação única, com backup de segurança automático antes de restaurar e antes de cada deploy | Formato simples e restaurável com `psql`; nenhuma restauração ou migração acontece sem um ponto de retorno. |
| I7 | Pacotes `fontconfig-config` + `fonts-dejavu-core` na imagem de runtime | O `sharp`/librsvg precisa de fontes do sistema para renderizar texto em SVG (ícone com as iniciais da clínica). |
