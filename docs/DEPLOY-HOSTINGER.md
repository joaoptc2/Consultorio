# Implantação em VPS Hostinger — passo a passo

Este guia leva a Jornada do zero até o ar em um **VPS da Hostinger**, com HTTPS automático para a
plataforma e para o domínio de cada clínica. Foi escrito para quem **não é especialista**: siga na
ordem e copie os comandos.

Ao final você terá:

- `https://plataforma.seudominio.com.br/plataforma` — o seu painel de operador;
- `https://app.suaclinica.com.br` — o app da clínica (pacientes) e `/painel` (equipe);
- certificados HTTPS renovados sozinhos, backups diários e atualização com um comando.

Tempo estimado: **1 a 2 horas** (a maior parte esperando DNS e o primeiro build).

Você vai precisar de:

- uma conta na Hostinger e um **domínio** (pode ser registrado na própria Hostinger ou em outro
  lugar, como o Registro.br);
- um computador com terminal (Windows: *PowerShell*; macOS: *Terminal*; Linux: qualquer terminal);
- acesso ao repositório do projeto (GitHub ou similar).

## Sumário

1. [Escolher o plano do VPS](#escolher-o-plano-do-vps)
2. [Instalar o sistema operacional](#instalar-o-sistema-operacional)
3. [Acesso SSH](#acesso-ssh)
4. [Preparar o servidor](#preparar-o-servidor)
5. [Clonar o repositório](#clonar-o-repositório)
6. [DNS na Hostinger](#dns-na-hostinger)
7. [Configurar o deploy/.env](#configurar-o-deployenv)
8. [Primeiro deploy](#primeiro-deploy)
9. [Criar o administrador da plataforma](#criar-o-administrador-da-plataforma)
10. [Primeira clínica e o domínio dela](#primeira-clínica-e-o-domínio-dela)
11. [Notificações push (VAPID)](#notificações-push-vapid)
12. [E-mail (SMTP)](#e-mail-smtp)
13. [Google Agenda](#google-agenda)
14. [Backups](#backups)
15. [Atualizações](#atualizações)
16. [Monitoramento e logs](#monitoramento-e-logs)
17. [Solução de problemas](#solução-de-problemas)
18. [Instalar o app nos celulares dos pacientes](#instalar-o-app-nos-celulares-dos-pacientes)
19. [Segurança e LGPD](#segurança-e-lgpd)
20. [Referência rápida de comandos](#referência-rápida-de-comandos)

---

## Escolher o plano do VPS

No site da Hostinger, em **VPS**, os planos KVM têm (valores de referência — confira os atuais no
site):

| Plano | vCPU | RAM | Disco NVMe | Indicado para |
|---|---|---|---|---|
| KVM 1 | 1 | 4 GB | 50 GB | Testes ou **uma** clínica pequena. |
| **KVM 2** | 2 | 8 GB | 100 GB | **Recomendado.** Várias clínicas com folga. |
| KVM 4 | 4 | 16 GB | 200 GB | Muitas clínicas ou alto volume de uploads. |
| KVM 8 | 8 | 32 GB | 400 GB | Grande escala. |

**Por que o KVM 2?**

- o **build** da aplicação (TypeScript + Vite) acontece no próprio servidor e usa 2–3 GB de RAM
  por alguns minutos — com 8 GB isso não afeta o sistema no ar;
- o servidor roda **Postgres + Node + Caddy** ao mesmo tempo, além dos jobs (lembretes,
  sincronização do Google Agenda);
- **100 GB** acomodam os exames e fotos enviados pelos pacientes e os backups locais;
- 2 vCPUs mantêm o app responsivo enquanto um backup ou build está rodando.

Na contratação:

- **Localização do servidor**: escolha o data center no **Brasil (São Paulo)**, se disponível —
  menor latência para os pacientes e facilita a conformidade com a LGPD.
- Período mais longo costuma sair mais barato por mês.

---

## Instalar o sistema operacional

Na configuração inicial do VPS (ou depois, em *hPanel → VPS → Sistema operacional*):

- **Opção A (recomendada):** *Sistema operacional puro* → **Ubuntu 24.04 LTS**.
- **Opção B:** *Aplicativo/template* → **Ubuntu 24.04 with Docker**. Também funciona: o script de
  preparação detecta que o Docker já está instalado.
- **Evite** templates com painel de controle (CyberPanel, cPanel, etc.): eles ocupam as portas
  80/443, que o Caddy precisa.

Defina uma **senha de root** forte e, se a tela oferecer, já cadastre sua **chave SSH** (próxima
seção). Anote o **IP do VPS** mostrado no hPanel (ex.: `203.0.113.10`).

---

## Acesso SSH

SSH é a forma de “entrar” no servidor pelo terminal. O mais seguro é usar **chave SSH** em vez de
senha.

1. **Crie uma chave** no seu computador (se ainda não tiver). Funciona igual no PowerShell
   (Windows), macOS e Linux:
   ```bash
   ssh-keygen -t ed25519 -C "seu-email@exemplo.com"
   ```
   Aperte Enter para aceitar o local padrão e, se quiser, defina uma frase-senha.
2. **Copie a chave pública**:
   ```bash
   cat ~/.ssh/id_ed25519.pub
   ```
   (no PowerShell: `Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub`)
3. **Cadastre no hPanel**: *VPS → Configurações → Chaves SSH → Adicionar chave SSH* e cole o
   conteúdo (os nomes do menu podem variar um pouco).
4. **Conecte**:
   ```bash
   ssh root@203.0.113.10
   ```
   Na primeira vez, confirme a impressão digital digitando `yes`.

> Sem terminal à mão? O hPanel tem um **terminal no navegador** (*VPS → Terminal do navegador*).

---

## Preparar o servidor

O script `deploy/scripts/install-server.sh` deixa um Ubuntu 24.04 novo pronto: atualiza o sistema,
instala o **Docker** e o **Docker Compose** (repositório oficial da Docker), configura o
**firewall** (libera apenas SSH, 80, 443 e 443/UDP), cria o usuário **`deploy`** (com as suas
chaves SSH), cria **swap** se a memória for pequena, ativa **atualizações automáticas de
segurança** e o **fail2ban**, e cria a pasta de backups. Pode ser executado de novo sem problemas.

1. Envie o script do seu computador para o servidor (na pasta do projeto):
   ```bash
   scp deploy/scripts/install-server.sh root@203.0.113.10:/root/
   ```
   (Se o repositório for público, pode baixar direto no servidor com
   `curl -fsSLO https://raw.githubusercontent.com/SUA-ORG/jornada/main/deploy/scripts/install-server.sh`.)
2. No servidor, como root:
   ```bash
   bash /root/install-server.sh
   ```
3. Ao terminar, o script mostra os próximos passos. **Saia** (`exit`) e entre de novo como o
   usuário de deploy:
   ```bash
   ssh deploy@203.0.113.10
   ```

Opções (variáveis antes do comando), por exemplo
`TIMEZONE=America/Manaus DISABLE_SSH_PASSWORD=1 bash /root/install-server.sh`:

| Variável | Padrão | Para quê |
|---|---|---|
| `DEPLOY_USER` | `deploy` | Nome do usuário que roda a aplicação. |
| `TIMEZONE` | `America/Sao_Paulo` | Fuso do servidor (horário do cron dos backups). |
| `SSH_PORT` | `22` | Porta do SSH liberada no firewall. |
| `SWAP_SIZE_MB` / `SWAP_WHEN_RAM_BELOW_MB` | `2048` / `2048` | Cria 2 GB de swap se a RAM for menor que 2 GB. Para forçar: `SWAP_WHEN_RAM_BELOW_MB=999999`. |
| `DISABLE_SSH_PASSWORD` | `0` | `1` desativa login SSH por senha (só faça se a sua chave já funciona!). |
| `AUTO_REBOOT` | `0` | `1` reinicia sozinho às 04:00 quando uma atualização de segurança exigir. |
| `INSTALL_FAIL2BAN` | `1` | `0` para não instalar o fail2ban. |

> **Firewall da Hostinger:** além do `ufw`, o hPanel tem um firewall próprio (*VPS → Firewall*).
> Se você ativá-lo, crie regras liberando **TCP 22, 80, 443** e **UDP 443**.

---

## Clonar o repositório

Ainda como `deploy` no servidor.

**Repositório público:**

```bash
git clone https://github.com/SUA-ORG/jornada.git ~/jornada
```

**Repositório privado (GitHub)** — use uma *deploy key* (chave só de leitura, exclusiva do
servidor):

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_jornada -N "" -C "deploy@vps-jornada"
cat ~/.ssh/github_jornada.pub
```

Copie a saída e cadastre no GitHub: *repositório → Settings → Deploy keys → Add deploy key*
(deixe **Allow write access desmarcado**). Depois:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_jornada
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config
git clone git@github.com:SUA-ORG/jornada.git ~/jornada
```

Os demais comandos deste guia assumem que você está em `~/jornada`:

```bash
cd ~/jornada
```

---

## DNS na Hostinger

Escolha o domínio do **seu painel de operador**, por exemplo `plataforma.seudominio.com.br` — ele
será o `PLATFORM_HOST`. É também por ele que o Google Agenda faz os retornos de autorização.

Se o domínio está na Hostinger: *hPanel → Domínios → (seu domínio) → DNS / Servidores de nomes →
Gerenciar registros DNS* e adicione:

| Tipo | Nome | Aponta para | TTL |
|---|---|---|---|
| `A` | `plataforma` | IP do VPS (ex.: `203.0.113.10`) | `300` (ou o padrão) |

Cuidados:

- se já existir outro registro `A`, `AAAA` ou `CNAME` com o mesmo nome, **remova-o**;
- não crie `AAAA` (IPv6), a menos que aponte para o IPv6 deste mesmo VPS;
- se o domínio estiver em outro provedor (Registro.br, Cloudflare...), crie o mesmo registro lá
  (na Cloudflare, deixe como **DNS only**, nuvem cinza).

Cada **clínica** também vai precisar de um registro apontando para o VPS (ex.: `app.suaclinica.com.br`
→ `CNAME` para `plataforma.seudominio.com.br`). Os detalhes estão no
[guia do operador](WHITELABEL.md#4-domínio-da-clínica-com-https-automático).

**Confira a propagação** (no servidor ou no seu computador):

```bash
dig +short plataforma.seudominio.com.br
# deve responder: 203.0.113.10
```

Ou use <https://dnschecker.org>. Faça o DNS **antes** do primeiro deploy: assim o certificado HTTPS
é emitido assim que o Caddy subir (se o DNS ainda não tiver propagado, ele tenta de novo sozinho).

---

## Configurar o deploy/.env

Todas as configurações da produção ficam em **`deploy/.env`** (nunca vai para o git).

```bash
cd ~/jornada
cp deploy/.env.example deploy/.env
```

Gere os segredos automaticamente (o comando só preenche valores que ainda estão vazios — pode
rodar de novo sem perigo):

```bash
sed -i \
  -e "s|^POSTGRES_PASSWORD=$|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
  -e "s|^JWT_SECRET=$|JWT_SECRET=$(openssl rand -base64 48)|" \
  -e "s|^APP_ENCRYPTION_KEY=$|APP_ENCRYPTION_KEY=$(openssl rand -base64 32)|" \
  -e "s|^TLS_ASK_TOKEN=$|TLS_ASK_TOKEN=$(openssl rand -hex 32)|" \
  deploy/.env
chmod 600 deploy/.env
```

Agora edite o arquivo e ajuste os domínios e e-mails:

```bash
nano deploy/.env
```

(No `nano`: as setas movem o cursor; **Ctrl+O** e **Enter** salvam; **Ctrl+X** sai.)

O mínimo para o primeiro deploy:

| Variável | Exemplo | O que é |
|---|---|---|
| `PLATFORM_HOST` | `plataforma.seudominio.com.br` | Domínio do seu painel (sem `https://`). |
| `ACME_EMAIL` | `voce@seudominio.com.br` | E-mail para o Let's Encrypt. |
| `POSTGRES_PASSWORD` | *(gerado)* | Senha do banco. |
| `JWT_SECRET` | *(gerado)* | Segredo das sessões. |
| `APP_ENCRYPTION_KEY` | *(gerado)* | Chave que criptografa os tokens do Google. |
| `TLS_ASK_TOKEN` | *(gerado)* | Protege a emissão automática de certificados. |
| `GOOGLE_OAUTH_REDIRECT_URL` | `https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback` | Troque o domínio pelo seu `PLATFORM_HOST`. |

Push, e-mail e Google Agenda são opcionais e podem ser configurados depois (seções abaixo). Cada
variável está explicada em comentários dentro do próprio arquivo.

> **Mudou o `deploy/.env` depois?** Aplique sempre com `./deploy/scripts/deploy.sh --no-pull` (na
> pasta `~/jornada`), não com um `docker compose up -d` direto: o script confere o arquivo **antes**
> de recriar os containers. Um valor inválido (ex.: `UPLOAD_MAX_MB=15.5`) impediria o Caddy ou a
> aplicação de subir e tiraria todas as clínicas do ar. Para só conferir, sem mexer nos containers:
> `./deploy/scripts/deploy.sh --check`.

> **Guarde uma cópia do `deploy/.env` em um gerenciador de senhas.** Sem o `APP_ENCRYPTION_KEY`
> original, as conexões com o Google Agenda precisam ser refeitas; sem o `POSTGRES_PASSWORD`, um
> backup restaurado em outro servidor precisa de ajustes.

---

## Primeiro deploy

```bash
cd ~/jornada
./deploy/scripts/deploy.sh
```

O script confere o `deploy/.env`, constrói a imagem da aplicação, sobe os três serviços
(**db** — Postgres, **app** — API e webapp, **caddy** — HTTPS), aplica as migrações do banco,
espera a aplicação ficar saudável e mostra o status. O **primeiro build leva de 5 a 15 minutos**;
os próximos são mais rápidos.

Confira:

```bash
cd ~/jornada/deploy && docker compose ps
```

Os três serviços devem estar `Up` (o `app` e o `db` com `(healthy)`). No navegador, abra
`https://plataforma.seudominio.com.br/api/health` — deve aparecer `{"ok":true}` com o cadeado do
HTTPS.

> Dica: dentro de `~/jornada/deploy` você pode usar `docker compose ...` diretamente (ele lê o
> `docker-compose.yml` e o `.env` dessa pasta).

---

## Criar o administrador da plataforma

```bash
cd ~/jornada
./deploy/scripts/create-platform-admin.sh
```

Responda às perguntas: e-mail, nome e senha (mínimo 8 caracteres). Se deixar a senha **em
branco**, uma senha aleatória forte é gerada e mostrada **uma única vez** — anote-a. Também dá para
passar tudo direto: `./deploy/scripts/create-platform-admin.sh --email voce@seudominio.com.br --name
"Seu Nome"`. Rodar de novo com o mesmo e-mail **atualiza** o nome e a senha (serve para redefinir
uma senha esquecida).

Depois, acesse **`https://plataforma.seudominio.com.br/plataforma`** e entre.

---

## Primeira clínica e o domínio dela

Resumo (o passo a passo detalhado está no [guia do operador](WHITELABEL.md)):

1. No painel da plataforma: **Clínicas → Nova clínica** (nome, identificador, fuso horário).
2. Em **Domínios**, cadastre o domínio da clínica (ex.: `app.suaclinica.com.br`) e marque como
   principal.
3. No DNS do domínio da clínica, crie o registro (`CNAME app → plataforma.seudominio.com.br`, ou
   `A app → IP do VPS`) e confira com `dig +short app.suaclinica.com.br`.
4. Abra `https://app.suaclinica.com.br`. **O certificado é emitido automaticamente no primeiro
   acesso** (on-demand TLS) — o primeiro carregamento pode levar alguns segundos a mais.
5. Configure **aparência**, **logo/ícone** e **módulos**.
6. Convide o **admin da clínica**, que passa a cadastrar equipe e pacientes em `/painel`.

---

## Notificações push (VAPID)

As notificações push (novas mensagens, lembretes de consultas, exames aprovados...) usam o padrão
Web Push, que precisa de um par de chaves **VAPID** — gerado **uma única vez**.

1. Gere as chaves (depois do primeiro deploy, pois usa a imagem já construída):
   ```bash
   cd ~/jornada/deploy
   docker compose run --rm --no-deps app node dist/scripts/generate-vapid.js
   ```
   (Alternativa em qualquer computador com Node: `npx web-push generate-vapid-keys`.)
2. Copie os valores para o `deploy/.env`:
   ```
   VAPID_PUBLIC_KEY=BAbc...
   VAPID_PRIVATE_KEY=xyz...
   VAPID_SUBJECT=mailto:voce@seudominio.com.br
   ```
3. Aplique (o script confere o `.env` antes de recriar os containers):
   ```bash
   cd ~/jornada && ./deploy/scripts/deploy.sh --no-pull
   ```

> **Não troque as chaves depois** que os pacientes ativarem as notificações: as inscrições
> existentes deixariam de funcionar e todos teriam de ativar de novo.

Requisitos nos aparelhos:

- **Android**: Chrome (ou outro navegador moderno), com notificações permitidas para o site/app.
- **iPhone/iPad**: **iOS 16.4 ou mais recente**, app **instalado na tela de início** pelo Safari,
  aberto **pelo ícone**, e o paciente precisa tocar em **“Ativar notificações”** (a Apple só
  permite pedir a permissão após um toque do usuário). No navegador comum, sem instalar, o iOS não
  entrega push.

---

## E-mail (SMTP)

O e-mail é usado para convites e recuperação de senha. **É opcional**: sem SMTP, o painel gera o
link do convite para você enviar pelo WhatsApp.

### Usando o e-mail da Hostinger

1. Crie uma caixa de e-mail em *hPanel → E-mails* (ex.: `nao-responda@seudominio.com.br`).
2. Configurações SMTP da Hostinger:

   | Item | Valor |
   |---|---|
   | Servidor | `smtp.hostinger.com` |
   | Porta | `465` (SSL) — ou `587` (STARTTLS) |
   | Usuário | o endereço completo (`nao-responda@seudominio.com.br`) |
   | Senha | a senha da caixa de e-mail |

3. No `deploy/.env`, o `@` do usuário vira `%40` (e caracteres especiais da senha também precisam
   ser codificados):
   ```
   SMTP_URL=smtps://nao-responda%40seudominio.com.br:SUA_SENHA@smtp.hostinger.com:465
   MAIL_FROM="Jornada <nao-responda@seudominio.com.br>"
   ```
   Para codificar uma senha com símbolos:
   ```bash
   python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' 'Minha$enha#2025'
   ```
4. Aplique: `cd ~/jornada && ./deploy/scripts/deploy.sh --no-pull`. Teste convidando alguém da equipe.

### Outras opções

| Provedor | `SMTP_URL` (exemplo) | Observações |
|---|---|---|
| Google Workspace / Gmail | `smtps://usuario%40dominio.com:SENHA_DE_APP@smtp.gmail.com:465` | Exige verificação em 2 etapas e uma **senha de app**. |
| Brevo | `smtp://LOGIN:CHAVE_SMTP@smtp-relay.brevo.com:587` | Plano gratuito com limite diário. |
| Amazon SES | `smtps://USUARIO_SMTP:SENHA_SMTP@email-smtp.sa-east-1.amazonaws.com:465` | Região São Paulo; precisa sair do *sandbox*. |
| Resend | `smtps://resend:CHAVE_API@smtp.resend.com:465` | Simples de configurar. |

Para os e-mails não caírem no spam, o domínio do remetente precisa de registros **SPF**, **DKIM** e
**DMARC** (o provedor de e-mail informa quais criar; na Hostinger eles são criados automaticamente
quando o DNS também está na Hostinger).

---

## Google Agenda

A sincronização com o Google Agenda (módulo `agenda`) precisa de um **cliente OAuth** do Google
Cloud. É feito **uma vez para a plataforma inteira**: todas as clínicas usam o mesmo cliente, e
cada clínica conecta as próprias contas do Google pelo painel. Sem isso, a agenda funciona
normalmente, só sem sincronizar (o painel mostra “Google Agenda não configurado”).

### 1. Projeto e API

1. Acesse <https://console.cloud.google.com> com uma conta Google sua (do operador).
2. Crie um projeto (ex.: “Jornada”).
3. Em **APIs e serviços → Biblioteca**, procure **Google Calendar API** e clique em **Ativar**.

### 2. Tela de consentimento (Google Auth Platform)

Em **APIs e serviços → Tela de consentimento OAuth** (nas versões novas do console:
*Google Auth Platform → Branding / Público-alvo / Acesso a dados*):

1. **Tipo de usuário / Público-alvo:** *Externo*.
2. **Informações do app:** nome (ex.: “Jornada — Agenda”), e-mail de suporte, logo (opcional).
3. **Domínios autorizados:** o domínio raiz do seu `PLATFORM_HOST` (ex.: `seudominio.com.br`).
   Informe também links de página inicial e política de privacidade nesse domínio.
4. **Escopos / Acesso a dados → Adicionar escopos:**
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
5. **Status de publicação:** clique em **Publicar app** (*Em produção*).
   - **Importante:** em modo *Teste*, o Google invalida as autorizações a cada **7 dias** e a
     sincronização para. Publique o app.
   - Como `calendar.events` é um escopo sensível, até o Google verificar o app, quem conectar verá
     um aviso “O Google não verificou este app” (é possível continuar em *Avançado → Acessar*).
     Para remover o aviso, solicite a **verificação** pelo próprio console (exige política de
     privacidade publicada e um vídeo demonstrando o uso). Apps não verificados têm limite de 100
     usuários conectados — suficiente para muitas clínicas.

### 3. Credenciais

1. **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**.
2. **Tipo de aplicativo:** *Aplicativo da Web*. Nome: “Jornada”.
3. **URIs de redirecionamento autorizados → Adicionar URI:**
   ```
   https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback
   ```
   (exatamente o seu `PLATFORM_HOST`, com `https://`, sem barra no final). Não é preciso preencher
   “Origens JavaScript autorizadas”.
4. Clique em **Criar** e copie o **ID do cliente** e a **chave secreta do cliente**.

### 4. Configurar o servidor

No `deploy/.env`:

```
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_OAUTH_REDIRECT_URL=https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback
```

O `GOOGLE_OAUTH_REDIRECT_URL` precisa ser **idêntico** ao cadastrado no Google. Aplique (o script
também confere o endereço de retorno):

```bash
cd ~/jornada && ./deploy/scripts/deploy.sh --no-pull
```

### 5. Conectar as agendas (por clínica)

O **admin da clínica** acessa `/painel/configuracoes/agenda` → **Conectar Google Agenda**, autoriza
a conta (ex.: a agenda da clínica ou a de cada médico) e mapeia cada **profissional → calendário**.
A partir daí, agendamentos criados no app aparecem no Google e eventos criados no Google aparecem
como “Ocupado” na agenda da clínica. Detalhes técnicos em
[`GOOGLE-CALENDAR.md`](GOOGLE-CALENDAR.md).

---

## Backups

O que precisa de backup:

- o **banco de dados** (pacientes, jornadas, mensagens, agenda...);
- os **arquivos enviados** (exames, fotos, logos, ícones) — volume `storage`;
- o **`deploy/.env`** (segredos) — guarde em um gerenciador de senhas, não junto com os backups.

### Backup manual

```bash
cd ~/jornada
./deploy/scripts/backup.sh            # banco + arquivos
./deploy/scripts/backup.sh --db-only  # só o banco
```

Os arquivos ficam em `/var/backups/jornada` (`jornada-db-*.sql.gz`, `jornada-storage-*.tar.gz` e
um `.sha256` de conferência). Backups com mais de **14 dias** são apagados automaticamente
(ajuste `BACKUP_RETENTION_DAYS` e `BACKUP_DIR` no `deploy/.env`). O `deploy.sh` também faz um
backup do banco **antes de cada atualização**.

### Backup automático diário

Como `deploy`:

```bash
crontab -e
```

Adicione a linha (todo dia às 03:30, horário do servidor) e salve:

```
30 3 * * * /home/deploy/jornada/deploy/scripts/backup.sh >> /home/deploy/backup.log 2>&1
```

Confira no dia seguinte com `tail -n 20 ~/backup.log` e `ls -lh /var/backups/jornada`.

### Cópia fora do servidor (recomendado)

Um backup que fica só no VPS não protege contra perda do VPS. Use o **rclone** para enviar uma
cópia para outro lugar (Google Drive, Backblaze B2, Amazon S3, etc.):

```bash
sudo apt install -y rclone
rclone config            # crie um remote (ex.: "b2") e, por cima dele, um remote "crypt"
```

Prefira um remote do tipo **crypt** (criptografa os arquivos antes de enviar — dados de saúde!).
Depois, no `deploy/.env`:

```
BACKUP_RCLONE_REMOTE=backupcrypt:jornada
```

O `backup.sh` passa a copiar cada backup para lá e aplica a mesma retenção no destino.

Complemento: a Hostinger oferece **backups e snapshots do VPS** pelo hPanel (*VPS → Backups e
monitoramento*). Faça um snapshot antes de mudanças grandes.

### Restaurar

```bash
cd ~/jornada
ls -lh /var/backups/jornada
./deploy/scripts/restore.sh \
  --db /var/backups/jornada/jornada-db-20250110-033000.sql.gz \
  --storage /var/backups/jornada/jornada-storage-20250110-033000.tar.gz
```

O script confere os arquivos, pede confirmação (digite `RESTAURAR`), faz um **backup de segurança
do estado atual**, para a aplicação, recria o banco, importa o dump, substitui os arquivos e sobe
tudo de novo. Para restaurar só o banco, omita `--storage`.

**Em um servidor novo:** prepare o servidor, clone o repositório, coloque o **mesmo
`deploy/.env`** do servidor antigo, rode `./deploy/scripts/deploy.sh` uma vez e então o
`restore.sh`. Por fim, aponte o DNS para o IP novo.

> Teste a restauração de vez em quando (por exemplo, em um VPS temporário). Backup que nunca foi
> testado não é backup.

---

## Atualizações

Para publicar uma nova versão do código:

```bash
cd ~/jornada
./deploy/scripts/deploy.sh
```

O script faz `git pull`, backup do banco, rebuild da imagem, aplica as migrações e só termina
quando a aplicação está saudável. Durante a troca de container o app fica indisponível por alguns
segundos.

**Voltar para uma versão anterior:**

```bash
git log --oneline -n 10                  # escolha o commit
git checkout <commit>
./deploy/scripts/deploy.sh --no-pull
```

As migrações do banco só andam para frente: se a versão nova já alterou o banco, restaure também o
backup feito pelo `deploy.sh` antes da atualização (`restore.sh --db ...`). Para voltar à versão
mais recente depois: `git checkout main && ./deploy/scripts/deploy.sh`.

**Sistema operacional:** as atualizações de segurança são instaladas sozinhas. De tempos em tempos:

```bash
sudo apt update && sudo apt upgrade -y
sudo reboot          # os containers voltam sozinhos após o reinício
```

**Postgres:** a versão principal (16) é fixa de propósito. Uma mudança de versão principal exige
backup e restauração; não altere a imagem `postgres:16` sem planejar.

---

## Monitoramento e logs

```bash
cd ~/jornada
./deploy/scripts/logs.sh                 # todos os serviços (Ctrl+C para sair)
./deploy/scripts/logs.sh app             # aplicação
./deploy/scripts/logs.sh caddy           # HTTPS/certificados/proxy
./deploy/scripts/logs.sh db              # banco
./deploy/scripts/logs.sh app --since 1h --no-follow
./deploy/scripts/logs.sh --status --no-follow -n 0   # só o status dos containers
```

Saúde do servidor:

```bash
cd ~/jornada/deploy && docker compose ps   # status e healthcheck
docker stats --no-stream                   # CPU/memória por container
df -h /                                    # disco
docker system df                           # espaço usado pelo Docker
free -h                                    # memória
```

Os logs dos containers são rotacionados automaticamente (10 MB × 5 arquivos por serviço).

**Monitor externo (recomendado):** cadastre `https://plataforma.seudominio.com.br/api/health` em
um serviço gratuito como UptimeRobot ou Better Stack (verificação a cada 5 minutos, alerta por
e-mail/WhatsApp). O hPanel também mostra gráficos de CPU, memória e rede do VPS.

---

## Solução de problemas

### O certificado HTTPS não é emitido

Sintomas: aviso de “conexão não segura”, `ERR_SSL_PROTOCOL_ERROR` ou a página não abre em
`https://`.

1. **DNS:** `dig +short dominio.com.br` precisa responder o IP do VPS. Se não, corrija o registro
   e aguarde a propagação.
2. **Portas:** `sudo ufw status` deve listar 80, 443 e 443/udp como `ALLOW`. Se o firewall do
   hPanel estiver ativo, libere as mesmas portas lá.
3. **Domínio de clínica cadastrado?** Certificados de clínicas só são emitidos para domínios
   cadastrados em alguma clínica no painel da plataforma (sem `https://`, sem `www` se o DNS não
   tem `www`).
4. **IPv6:** um registro `AAAA` apontando para outro lugar faz a validação falhar. Remova-o.
5. **Cloudflare:** com o proxy (nuvem laranja) ativo, a validação pode falhar. Use **DNS only**.
6. **Logs do Caddy:**
   ```bash
   ./deploy/scripts/logs.sh caddy --since 30m --no-follow | grep -iE "error|acme|certificate|dominio.com.br"
   ```
7. **Teste da autorização interna** (deve responder `200` para domínio cadastrado e `404` para
   desconhecido):
   ```bash
   cd ~/jornada/deploy
   TOKEN=$(grep '^TLS_ASK_TOKEN=' .env | cut -d= -f2-)
   docker compose exec caddy wget -S -O- "http://app:3000/internal/tls-ask?token=$TOKEN&domain=app.suaclinica.com.br" 2>&1 | head -3
   ```
8. **Limites do Let's Encrypt:** após várias falhas seguidas para o mesmo domínio, o Let's Encrypt
   bloqueia novas tentativas por cerca de 1 hora. Corrija a causa e aguarde. **Nunca apague o
   volume `caddy_data`** (ele guarda os certificados já emitidos).

### 502 Bad Gateway

O Caddy está no ar, mas a aplicação não responde.

```bash
cd ~/jornada/deploy && docker compose ps
~/jornada/deploy/scripts/logs.sh app -n 200 --no-follow
```

- `Invalid environment: ...` → corrija o `deploy/.env` conforme a mensagem e rode
  `cd ~/jornada && ./deploy/scripts/deploy.sh --no-pull`.
- erro nas migrações / banco → veja `./deploy/scripts/logs.sh db`; confira se o `db` está
  `(healthy)`.
- o container reinicia sem parar após uma atualização → volte para a versão anterior (seção
  *Atualizações*).
- falta de memória → `sudo dmesg | grep -i -E "killed process|out of memory"`; considere swap ou um
  plano maior.
- logo após um deploy, aguarde ~1 minuto: as migrações rodam antes do servidor iniciar.

### Mensagens não chegam em tempo real (WebSocket)

O Caddy repassa WebSockets automaticamente; não há nada a configurar no servidor.

- Se houver um proxy na frente (ex.: Cloudflare com nuvem laranja), ele precisa permitir
  WebSockets — ou use **DNS only**.
- Redes corporativas que bloqueiam WebSocket fazem o app usar *long-polling* (funciona, só um
  pouco mais lento).
- Veja os logs: `./deploy/scripts/logs.sh app | grep -i socket`.

### Notificações push não chegam

- Confira se `VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY` estão no `deploy/.env` (o `deploy.sh` avisa
  quando não estão).
- **iPhone:** iOS 16.4+; app adicionado à tela de início **pelo Safari**; aberto **pelo ícone**;
  o paciente tocou em **“Ativar notificações”** e permitiu; em *Ajustes → Notificações → (app)* as
  notificações estão ativadas; modo Foco/Não perturbe desligado. Exige HTTPS válido.
- **Android:** notificações do Chrome/app permitidas; desative a “otimização de bateria” agressiva
  de alguns fabricantes para o Chrome.
- Se as chaves VAPID foram trocadas, cada usuário precisa ativar as notificações de novo.

### O login não se mantém / volta sempre para a tela de login

- Acesse sempre por **`https://`** e pelo domínio — com `COOKIE_SECURE=true` (obrigatório em
  produção), cookies não funcionam via `http://` ou pelo IP.
- Relógio do servidor errado invalida sessões: `timedatectl` deve mostrar
  `System clock synchronized: yes`.
- Trocar o `JWT_SECRET` desconecta todos os usuários (esperado).

### “Clínica não encontrada”

O domínio acessado não está cadastrado em nenhuma clínica. Cadastre-o (exatamente como aparece no
navegador, sem `https://`) no painel da plataforma.

### O build falha com “Killed” ou código 137

Falta de memória durante o build. Crie swap (`SWAP_WHEN_RAM_BELOW_MB=999999 sudo bash
deploy/scripts/install-server.sh`) ou use um plano com mais RAM.

### “toomanyrequests” / “429 Too Many Requests” no build

O Docker Hub limita downloads anônimos. Aguarde alguns minutos, ou crie uma conta gratuita no
Docker Hub e rode `docker login` no servidor.

### Upload de arquivo falha (arquivo grande)

O limite é `UPLOAD_MAX_MB` (padrão 15 MB). Para aumentar, altere no `deploy/.env` — **número
inteiro de 1 a 200, sem casas decimais**: o Caddy soma uma folga ao valor (`15` vira `15.9MiB`) e
`15.5` o impediria de subir, tirando todas as clínicas do ar. Aplique com:

```bash
cd ~/jornada && ./deploy/scripts/deploy.sh --no-pull
```

O script recusa um valor inválido antes de recriar os containers; com um valor válido, a aplicação
e o Caddy passam a usar o novo limite. Se o Caddy já estiver parado com
`parsing max_size: ... invalid syntax` nos logs (`./deploy/scripts/logs.sh caddy`), corrija o
valor e rode o mesmo comando.

### Disco cheio

```bash
docker system df
docker image prune -f && docker builder prune -f
ls -lh /var/backups/jornada        # reduza BACKUP_RETENTION_DAYS se necessário
```

---

## Instalar o app nos celulares dos pacientes

A Jornada é um **PWA**: não está nas lojas de aplicativos; o paciente instala direto do navegador,
em segundos, e o ícone fica na tela de início como um app comum (com a marca da clínica).

Fluxo recomendado para a equipe da clínica:

1. Cadastre o paciente em `/painel` → **Convidar** → envie o link pelo **WhatsApp** (botão pronto)
   ou por e-mail.
2. O paciente abre o link, define a senha e instala o app:

**Android (Chrome)**

1. Abra o link no **Chrome**.
2. Toque em **Instalar app** no aviso que aparece na parte de baixo — ou no menu **⋮** (três
   pontos) → **Instalar app** / **Adicionar à tela inicial**.
3. Confirme em **Instalar**. O ícone aparece na tela de início.

**iPhone / iPad (Safari)**

1. Abra o link no **Safari** (no iPhone, use o Safari para instalar).
2. Toque no botão **Compartilhar** (quadrado com uma seta para cima), na barra inferior.
3. Role e toque em **Adicionar à Tela de Início** → **Adicionar**.
4. Abra o app **pelo ícone** e toque em **Ativar notificações** → **Permitir**.

Dicas:

- O app também mostra um aviso “Instalar app” com essas instruções para quem ainda não instalou.
- Nas primeiras consultas, vale a equipe ajudar o paciente a instalar ali mesmo, no consultório.
- Se o paciente trocar de celular, basta entrar com o mesmo e-mail e senha e instalar de novo.

---

## Segurança e LGPD

- `deploy/.env` com permissão `600` (o `deploy.sh` corrige) e cópia em gerenciador de senhas.
- Acesso SSH por **chave**; considere `DISABLE_SSH_PASSWORD=1` no `install-server.sh`.
- Apenas as portas 22, 80 e 443 abertas; o Postgres não é exposto à internet.
- Atualizações automáticas de segurança ativas; atualize a aplicação regularmente.
- Backups diários com cópia **criptografada** fora do servidor; teste a restauração.
- Prefira o data center do **Brasil**.
- A aplicação registra auditoria de acessos sensíveis (login, visualização de ficha, download de
  arquivo, alterações de equipe/aparência/módulos) e nunca expõe arquivos por URL pública.
- Nos termos com cada clínica, deixe claro o papel de cada parte na LGPD: em geral a clínica é a
  **controladora** dos dados dos pacientes e você, como operador da plataforma, o **operador**.

---

## Referência rápida de comandos

| Tarefa | Comando (a partir de `~/jornada`) |
|---|---|
| Atualizar / reimplantar | `./deploy/scripts/deploy.sh` |
| Reimplantar sem `git pull` | `./deploy/scripts/deploy.sh --no-pull` |
| Status dos serviços | `cd deploy && docker compose ps` |
| Logs | `./deploy/scripts/logs.sh [app\|caddy\|db]` |
| Backup | `./deploy/scripts/backup.sh` |
| Restaurar | `./deploy/scripts/restore.sh --db <arquivo> [--storage <arquivo>]` |
| Criar admin da plataforma | `./deploy/scripts/create-platform-admin.sh` |
| Gerar chaves VAPID | `cd deploy && docker compose run --rm --no-deps app node dist/scripts/generate-vapid.js` |
| Aplicar mudança no `.env` | `./deploy/scripts/deploy.sh --no-pull` (confere o `.env` antes de recriar os containers) |
| Só conferir o `.env` | `./deploy/scripts/deploy.sh --check` |
| Reiniciar a aplicação | `cd deploy && docker compose restart app` |
| Parar tudo | `cd deploy && docker compose down` (os dados ficam nos volumes) |
| Shell no container da aplicação | `cd deploy && docker compose exec app sh` |
| Console do banco | `cd deploy && docker compose exec db psql -U jornada jornada` |
