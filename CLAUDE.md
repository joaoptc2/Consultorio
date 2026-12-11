# Jornada — guia rápido para agentes

Plataforma PWA white label e modular de jornada cirúrgica (clínicas de cirurgia plástica).
**Contrato obrigatório:** `docs/ARCHITECTURE.md` (arquitetura) e `docs/MODULES.md` (módulos). Protótipo visual: `docs/prototype/*.png`.

Regras que mais quebram:
- Código/identificadores em inglês; textos de UI e docs em pt-BR.
- Toda query de tabela de tenant filtra por `tenantId`. Módulos não importam código de outros módulos (use eventos, `ctx.services`, slots).
- Front: só tokens de tema (`bg-surface`, `text-text-muted`, `bg-primary`…), nunca cores literais. Textos via `t()`.
- Não adicione dependências sem necessidade real (registre em `docs/DECISIONS.md`). Use `import type` (verbatimModuleSyntax).
- Migrações por escopo: `DRIZZLE_SCOPE=<core|journey|chat|agenda|whatsapp> pnpm --filter @jornada/api db:generate`. Nunca edite migração existente.
- Testes da API usam Postgres real local: `postgres://jornada:jornada@localhost:5432/<db>`; cada agente paralelo usa seu próprio banco (`createdb -h localhost -U jornada jornada_test_<nome>`, senha `jornada`) via `DATABASE_URL_TEST`. Se o Postgres estiver parado: `service postgresql start`.
- Comandos: `pnpm typecheck`, `pnpm test`, `pnpm build` (raiz) ou `pnpm --filter @jornada/api test`.
- Navegador para verificação visual: Playwright/Chromium já instalados (`require('playwright')`).
