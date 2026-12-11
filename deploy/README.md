# deploy/

Arquivos de produção da Jornada (VPS Ubuntu 24.04 + Docker Compose + Caddy).
Guia completo, passo a passo: [`../docs/DEPLOY-HOSTINGER.md`](../docs/DEPLOY-HOSTINGER.md).

| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Imagem única da aplicação (API + webapp), multi-stage, usuário não-root, healthcheck em `/api/health`. Build a partir da raiz do repositório. |
| `docker-entrypoint.sh` | Aplica as migrações e inicia o servidor; com argumentos, executa o comando informado. |
| `docker-compose.yml` | Serviços `db` (Postgres 16), `app` e `caddy` (HTTPS automático, inclusive on-demand TLS para domínios de clínicas). |
| `Caddyfile` | Proxy reverso, certificados, compressão, cabeçalhos de segurança, bloqueio de `/internal/*`, limite de upload. |
| `.env.example` | Todas as variáveis, comentadas. Copie para `deploy/.env` (nunca faça commit do `.env`). |
| `scripts/install-server.sh` | Prepara um VPS novo (Docker, firewall, usuário `deploy`, swap, atualizações automáticas). |
| `scripts/deploy.sh` | Primeiro deploy e atualizações (confere o `.env`, `git pull`, backup, build, subida, healthcheck). Use `--no-pull` para aplicar uma mudança no `.env` e `--check` para só conferir o arquivo. |
| `scripts/backup.sh` / `scripts/restore.sh` | Backup e restauração do banco e dos arquivos enviados (com retenção e cópia externa via rclone). |
| `scripts/create-platform-admin.sh` | Cria/atualiza o administrador da plataforma. |
| `scripts/logs.sh` | Logs e status dos serviços. |

Uso rápido (no servidor, em `~/jornada`):

```bash
cp deploy/.env.example deploy/.env && nano deploy/.env
./deploy/scripts/deploy.sh
./deploy/scripts/create-platform-admin.sh
```

Mudou o `deploy/.env`? Aplique com `./deploy/scripts/deploy.sh --no-pull` (não com `docker compose
up -d` direto): o script confere o arquivo antes de recriar os containers.

CI e verificação local dos arquivos de deploy: `.github/scripts/check-deploy-config.sh` (testa o
`deploy.sh --check`, o `docker-compose.yml` e o `Caddyfile` numa cópia temporária, sem tocar no
`deploy/.env`).
