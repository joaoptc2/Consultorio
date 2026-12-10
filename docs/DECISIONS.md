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
