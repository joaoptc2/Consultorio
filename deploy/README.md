# deploy/

Arquivos de produção da Jornada (VPS Ubuntu 24.04 + Docker Compose + Caddy).
Guia completo, passo a passo: [`../docs/DEPLOY-HOSTINGER.md`](../docs/DEPLOY-HOSTINGER.md).

| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Imagem única da aplicação (API + webapp), multi-stage, usuário não-root, healthcheck em `/api/health`, sem `apt-get`. Build a partir da raiz do repositório. |
| `fonts/` | Fonte DejaVu Sans (licença livre, em `fonts/LICENSE`) + `fonts.conf` embutidos na imagem: as letras dos ícones gerados para as clínicas. O build falha se a fonte não desenhar (`fonts/check-render.mjs`). |
| `docker-entrypoint.sh` | Aplica as migrações e inicia o servidor; com argumentos, executa o comando informado. |
| `docker-compose.yml` | Serviços `db` (Postgres 16), `app` e `caddy` (HTTPS automático, inclusive on-demand TLS para domínios de clínicas). Só o Caddy publica portas; Postgres numa rede interna sem internet; containers com `no-new-privileges` e `cap_drop: [ALL]`. |
| `Caddyfile` | Proxy reverso, certificados, compressão, cabeçalhos de segurança, bloqueio de `/internal/*`, limite de upload. |
| `.env.example` | Todas as variáveis, comentadas. Vira o `deploy/.env` (nunca faça commit do `.env`). |
| `scripts/install-server.sh` | Prepara um VPS novo (Docker, firewall, usuário `deploy`, swap, SSH, atualizações automáticas). |
| `scripts/init-env.sh` | Cria/completa o `deploy/.env` com segredos aleatórios e chaves de push; sem domínio, usa `painel.<IP>.sslip.io`. Nunca troca um segredo já definido. |
| `scripts/deploy.sh` | Primeiro deploy e atualizações (confere o `.env`, `git pull`, backup, build, subida, healthcheck). Use `--no-pull` para aplicar uma mudança no `.env` e `--check` para só conferir o arquivo. |
| `scripts/backup.sh` / `scripts/restore.sh` | Backup e restauração do banco e dos arquivos enviados (com retenção e cópia externa via rclone). |
| `scripts/create-platform-admin.sh` | Cria/atualiza o administrador da plataforma. |
| `scripts/demo-data.sh` | Clínicas de demonstração (Fadel e Aurora) com domínio próprio — automático com sslip.io — e confere o certificado sob demanda. |
| `scripts/logs.sh` | Logs e status dos serviços. |

Uso rápido (no servidor, em `~/jornada`):

```bash
./deploy/scripts/init-env.sh --email voce@seudominio.com.br   # o SEU e-mail; --host painel.seudominio.com.br
./deploy/scripts/deploy.sh
./deploy/scripts/demo-data.sh      # ou ./deploy/scripts/create-platform-admin.sh
```

Mudou o `deploy/.env`? Aplique com `./deploy/scripts/deploy.sh --no-pull` (não com `docker compose
up -d` direto): o script confere o arquivo antes de recriar os containers.

CI e verificação local dos arquivos de deploy: `.github/scripts/check-deploy-config.sh` (testa o
`deploy.sh --check`, o `docker-compose.yml` e o `Caddyfile` numa cópia temporária, sem tocar no
`deploy/.env`).

Segurança: `.github/scripts/check-deploy-security.sh` confere as proteções do `docker-compose.yml`, do
`Caddyfile` e do `Dockerfile` (também no CI); com `--live https://painel... --clinic https://clinica...`
testa a instalação no ar como um visitante qualquer (seção “Segurança e LGPD” do guia).

Ajustes só deste servidor (portas, espelhos de imagem, CA de um proxy) vão em
`deploy/docker-compose.override.yml`: os scripts o carregam automaticamente e ele fica fora do git.
Imagens base trocáveis pelo `deploy/.env` (`NODE_IMAGE`, `POSTGRES_IMAGE`, `CADDY_IMAGE`), para
quando o Docker Hub responder 429.

Instalação do servidor testada num Ubuntu 24.04 descartável: `.github/scripts/test-install-server.sh`
(também roda no CI).
