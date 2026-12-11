# Módulo `whatsapp` — especificação (modo manual)

> **Contrato obrigatório** para quem implementar o módulo, junto com `docs/ARCHITECTURE.md` e
> `docs/MODULES.md`. A Parte A (escopo e correções) **prevalece** sobre a Parte B (desenho técnico
> detalhado) sempre que houver conflito.

## Parte A — Escopo desta entrega, decisões e correções

### A.1 Escopo: modo manual

- **Dentro:** cada clínica tem o **próprio app Meta** (tipo Business, caso de uso WhatsApp) dentro do
  **próprio portfólio empresarial** e usa o acesso padrão (sem App Review). O operador da plataforma
  (ou a própria clínica) faz a configuração na Meta e **cola as credenciais** no Jornada:
  `WABA ID`, `Phone Number ID`, **token permanente de usuário do sistema** e **App Secret** do app.
  O Jornada gera, por conta, um **verify token** e mostra a **URL do webhook**, que são colados no
  app da clínica (campo `messages` assinado; também `message_template_status_update`,
  `template_category_update`, `phone_number_quality_update`, `account_update` quando disponíveis).
- **Fora (agora):** Embedded Signup / Tech Provider / coexistência com o app WhatsApp Business,
  Calling API, Pagamentos, Marketing Messages API, robô com IA. O modelo de dados deve **permitir**
  acrescentar o Embedded Signup depois sem retrabalho (coluna `mode`: `manual` | `demo`, futuramente
  `embedded`). Ignore na Parte B tudo que é específico de Embedded Signup (§5.1, `META_APP_ID`,
  `META_ES_CONFIG_ID`, página pública de signup, webhook único da plataforma).
- **Um número por clínica** nesta versão (`whatsapp_accounts.tenant_id` único).

### A.2 Webhook no modo manual

- Rota pública **por conta**: `GET|POST /api/m/whatsapp/public/webhook/:accountId`
  (o `accountId` é um UUID aleatório). Deve funcionar em qualquer host servido pela instalação
  (domínio da clínica ou `PLATFORM_HOST`); o tenant vem da **conta**, nunca do Host. Se o Host for
  o domínio de outra clínica, recuse (404).
- `GET`: `hub.mode=subscribe` e `hub.verify_token` comparado em tempo constante com o verify token
  da conta (guardar **hash** do verify token; mostrar o valor em claro só na criação/regeneração).
- `POST`: HMAC-SHA256 do **corpo cru** com o App Secret **daquela conta** (`X-Hub-Signature-256`).
  Assinatura ausente/inválida → 401 sem processar. Conferir também que `metadata.phone_number_id`
  (e `entry.id` = WABA) batem com a conta; senão descartar com log (sem conteúdo).
- Responder 200 rápido e processar em job (`whatsapp.webhook`), com dedupe por `wamid`.
- A UI mostra a URL usando o domínio principal da clínica (`https://<domínio>/api/m/whatsapp/public/webhook/<id>`).

### A.3 Variáveis de ambiente (substituem as `META_*` da Parte B §3)

| Variável | Padrão | Uso |
|---|---|---|
| `WHATSAPP_GRAPH_VERSION` | `v25.0` | Versão fixa da Graph API (v25 de fev/2026; v26 e v27 já existem; v21 sai em jan/2027). |
| `WHATSAPP_GRAPH_BASE_URL` | `https://graph.facebook.com` | Base da Graph API (permite apontar para um mock em testes/e2e). |
| `WHATSAPP_FAKE_GATEWAY` | `false` | Só desenvolvimento/teste: força o gateway falso para todas as contas. **Recusado em `NODE_ENV=production`** (falha ao iniciar). |

Sem segredos de plataforma nesta versão: os segredos são de cada clínica e ficam criptografados no
banco (`core/crypto`, AES-256-GCM com `APP_ENCRYPTION_KEY`).

### A.4 Conta de demonstração (`mode: 'demo'`)

- O seed cria, para a clínica `fadel`, o módulo `whatsapp` **ligado** com uma conta `mode='demo'`
  (número fictício, nome "Fadel Clinic"), que **sempre** usa o gateway falso, em qualquer ambiente.
  Contas `demo` **não** podem ser criadas pela API (só pelo seed) e o seed já recusa produção sem
  `ALLOW_PRODUCTION_SEED`.
- O gateway falso simula a Meta: aceita envios, devolve `wamid`, e avança os status
  `sent → delivered → read` com pequenos atrasos (via jobs), e permite **simular mensagem recebida**
  (rota de staff/admin só disponível para contas `demo`: `POST /api/m/whatsapp/demo/inbound`), para
  demonstrações e testes e2e.
- No seed, as conversas de **Carla** e **Juliana** passam a ser do canal WhatsApp (como no protótipo,
  tela 7 "Via WhatsApp"), com contatos e opt-in registrados; Mariana continua pelo app.
- `aurora` fica com o módulo desligado.

### A.5 Fatos atualizados (dez/2026) — prevalecem sobre a Parte B §2

- API oficial = **WhatsApp Cloud API** (a On-Premises acabou em 23/10/2025). Bibliotecas que imitam o
  WhatsApp Web são proibidas (risco de banimento) — não usar.
- Cobrança **por mensagem entregue** (desde 1/7/2025), por categoria e país:
  - Desde **1/10/2026** as mensagens livres (service) dentro da janela de 24h são cobradas **após
    1.000 grátis por número por mês**; templates **utility enviados com a janela aberta voltaram a ser
    cobrados**. Valores de referência Brasil (out/2026, confirmar no painel da Meta): utility/auth/
    service ≈ US$ 0,0068 (≈ R$ 0,035); marketing ≈ US$ 0,0625 (≈ R$ 0,32).
  - **Nunca** grave preços no código; textos de UI podem dizer "mensagens iniciadas pela clínica são
    cobradas pela Meta conforme a tabela vigente" e linkar a documentação.
- Sem forma de pagamento na conta Meta, mensagens pagas não são entregues (erro do lado da Meta →
  status `failed` com código; mostrar a mensagem de erro amigável).
- Janela de atendimento: 24h a partir da **última mensagem recebida do paciente**. Fora dela, só
  templates aprovados.
- **Usernames / BSUID:** webhooks podem passar a não trazer o telefone (`wa_id`); guarde `wa_id` e,
  quando vier, o identificador por empresa (`user_id`/BSUID) no contato; o matching por telefone é
  um dos caminhos, não o único.
- Throughput padrão ≈ 80 msg/s por número (não é um problema para clínicas; ainda assim, envio em fila).
- Limite inicial de mensagens iniciadas pela empresa: 250 destinatários/24h até a verificação da
  empresa da clínica (documentar no guia).
- Política: telemedicina e dado de saúde sensível são proibidos onde a regulação exige proteção
  reforçada → **templates sem dado clínico** (nunca procedimento, exame, resultado), WhatsApp para
  logística; exames e fotos ficam no app. Opt-in registrado que **nomeie a clínica**, opt-out
  imediato (PARAR/SAIR/STOP/CANCELAR), caminho para humano. Proibido pedir CPF/cartão no chat.
- LGPD: clínica controladora, plataforma operadora, Meta suboperadora com transferência
  internacional (cláusulas-padrão da ANPD, Res. 19/2024, incorporadas nos termos da Meta). O guia deve
  recomendar ativar o **armazenamento local no Brasil** da Cloud API (ou o modo sem armazenamento).

### A.6 Regras de implementação

- Sem dependências npm novas (Node 22: `fetch`, `FormData`, `Blob`; `sharp` já existe).
- Módulos não importam código de outros módulos: agenda/journey **emitem eventos**; o whatsapp
  escuta; respostas de botão viram evento `whatsapp.button.reply` que a agenda escuta. Contratos
  novos (eventos, serviços, ChannelAdapter) vão para `apps/api/src/core/services/contracts.ts` /
  `core/events` por declaration merging, como os existentes.
- Migrações por escopo: registrar `whatsapp` em `SCOPES` de `apps/api/drizzle.config.ts`; mudanças no
  chat e no core são novas migrações nos escopos deles (nunca editar migração existente).
- Toda tabela com `tenant_id` + índice; toda query filtra por tenant.
- UI só com tokens do tema e textos via `t()` (pt-BR), inclusive chaves de settings
  (`whatsapp.settings.<key>`), notificações em `NOTIFICATION_COPY`, módulos com
  `editsModuleSettings` quando têm página própria.
- Tudo testável com o gateway falso e `MemoryJobs.drain()`; o gateway real deve ser coberto por
  testes contra um servidor HTTP local que imita a Graph API (`WHATSAPP_GRAPH_BASE_URL`).

### A.7 Documentação a entregar

- `docs/WHATSAPP.md` (pt-BR, para o operador): passo a passo do modo manual por clínica — portfólio
  empresarial da clínica e acesso do operador, criar app Business com caso de uso WhatsApp, adicionar
  e verificar o número (número **não pode** estar ativo no app WhatsApp Business no modo manual),
  nome de exibição, usuário do sistema e token permanente com `whatsapp_business_messaging` e
  `whatsapp_business_management`, App Secret, colar no Jornada, configurar webhook e campos,
  forma de pagamento, verificação da empresa (sair do limite de 250/24h), modelos (criação e
  aprovação), custos (com data e link para a página oficial de preços), LGPD/política,
  armazenamento local no Brasil, solução de problemas (códigos de erro comuns: 131047 janela
  expirada, 131026 não entregável, 131049 limite de marketing, 131056 limite por par, 190 token
  inválido, 100 parâmetro, 132xxx template), limitações (sem coexistência no modo manual) e como
  migrar depois para o botão "Conectar" (Embedded Signup). Marcar com "(confirme no painel da Meta)"
  os nomes de menus que podem ter mudado.
- Atualizar `docs/MODULES.md` (seção do módulo + "WhatsApp fora do escopo" vira histórico),
  `docs/ARCHITECTURE.md` (catálogo, contratos novos, env), `docs/DECISIONS.md` (nova decisão que
  substitui a #6 quanto ao WhatsApp), `README.md`, `deploy/.env.example`, `docs/modules/whatsapp.md`.

---

## Parte B — Desenho técnico detalhado (referência)

## 1. Onde fica: módulo `whatsapp` (dependsOn `chat`), não código dentro do chat

- O contrato pede que integrações externas sejam plugáveis e ligadas por tenant (§1.3), e o próprio `channels.ts` já descreve isso. O chat continua dono de conversas e mensagens; o whatsapp é dono do provedor: contas, webhook, contatos, opt-in, templates e status.
- Chave `whatsapp` em `MODULE_CATALOG`, com `dependsOn: ['chat']`. Lembretes da agenda e da jornada entram por **eventos**, então não há dependência de agenda nem de journey.
- Arquivos novos: `apps/api/src/modules/whatsapp/{index.ts, schema.ts, migrations/, gateway.ts (interface), real-gateway.ts (fetch na Graph API), fake-gateway.ts, webhook.ts, inbound.ts, outbound.ts, templates.ts, consent.ts, signup.ts, routes/{admin,staff,patient,public}.ts, privacy.ts, seed.ts}` e `apps/web/src/modules/whatsapp/`.
- **Nenhuma dependência npm nova.** Node 22 já tem `fetch`, `FormData` e `Blob`, e não vale a pena usar SDK da Meta (mesma lógica do AG1).

## 2. Modelo comercial e pré-requisitos (Meta)

- A plataforma tem **um app Meta** e passa a ser **Tech Provider**: verificação da empresa, App Review das permissões `whatsapp_business_management` e `whatsapp_business_messaging`, e configuração de Embedded Signup (`config_id`).
- Cada clínica tem a **própria WABA e o próprio número**, e paga a Meta diretamente com forma de pagamento própria no WhatsApp Manager.
- Desde jul/2025 a cobrança é por mensagem de template. Mensagens de atendimento dentro da janela e templates utility enviados com a janela aberta não são cobrados. Confirmar a tabela vigente.
- Número que hoje está no app WhatsApp Business: ou migra (o número sai do app), ou usa o **onboarding com coexistência** do Embedded Signup (app e Cloud API no mesmo número, com eco das mensagens enviadas pelo app). Esta segunda opção tem limitações; avaliar.
- Um app Meta separado para staging (o webhook do app é um só).

## 3. Variáveis de ambiente da plataforma (`config/env.ts`, `deploy/.env.example`)

| Variável | Uso |
|---|---|
| `META_APP_ID` | JS SDK do Embedded Signup e troca do code |
| `META_APP_SECRET` | troca do code e **HMAC do webhook** (`X-Hub-Signature-256`) |
| `META_WEBHOOK_VERIFY_TOKEN` | handshake GET `hub.verify_token` |
| `META_ES_CONFIG_ID` | configuração do Embedded Signup |
| `META_GRAPH_API_VERSION` | ex. `v23.0` ou mais nova, fixada e revisada a cada depreciação |

- Regra: `META_APP_ID` exige `META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN`. Sem as variáveis, o módulo funciona só no modo manual ou mostra "não configurado", como acontece com o Google.
- `PLATFORM_HOST` passa a ser obrigatório para o Embedded Signup.

## 4. Dados

### 4.1 Tabelas do módulo (prefixo `whatsapp_`, todas com `tenant_id ... on delete cascade` + índice; `DRIZZLE_SCOPE=whatsapp`, registrar em `drizzle.config.ts`)

**`whatsapp_accounts`** (um número por clínica na v1)
- Identificação: id, tenant_id (único), mode (`embedded` | `manual`), business_id, waba_id, **phone_number_id (único global, usado para rotear o webhook)**, display_phone_number, verified_name, name_status.
- Credenciais: `access_token_enc`, `token_expires_at` (null quando é token de sistema), `app_secret_enc` e `verify_token_hash` (só no modo manual), `pin_enc` (2FA do número).
- Saúde e estado: status (`pending` | `active` | `disconnected` | `error` | `restricted`), quality_rating, messaging_limit_tier, webhook_subscribed_at, last_error.
- Controle: connected_by, connected_at, created_at, updated_at.

**`whatsapp_contacts`**
- Colunas: id, tenant_id, patient_id (FK users cascade), **wa_id**, phone_e164, profile_name, last_inbound_at (**janela de 24h = last_inbound_at + 24h**), last_outbound_at.
- Unicidade: (tenant_id, wa_id) e (tenant_id, patient_id).
- Guarde o `wa_id` (e o futuro ID por empresa/BSUID que a Meta anunciou junto com nomes de usuário), não só o telefone.

**`whatsapp_opt_ins`** (prova de consentimento, só inserção, nunca sobrescrita, como `patient_consents`)
- Colunas: id, tenant_id, patient_id, phone_e164, action (`opt_in` | `opt_out`), source (`app` | `invite` | `staff` | `whatsapp_keyword` | `whatsapp_inbound`), text_version, text_sha256, ip, user_agent, recorded_by (equipe, para consentimento verbal ou em papel), created_at.
- Estado atual = último registro do par paciente + telefone.

**`whatsapp_messages`** (dados do provedor)
- Colunas: id, tenant_id, account_id, patient_id, chat_message_id (uuid lógico, **sem FK entre módulos**, como `case_id` da agenda), part (vários anexos viram várias mensagens), direction (`in` | `out`), **wamid (único)**, type, template_key, status (`queued` | `sent` | `delivered` | `read` | `failed` | `skipped`), error_code, error_title, pricing_category, sent_at, delivered_at, read_at, failed_at, created_at.

**`whatsapp_templates`**
- Colunas: id, tenant_id, account_id, key (catálogo da plataforma ou `custom`), name, language (`pt_BR`), category (`UTILITY` | `MARKETING` | `AUTHENTICATION`), components (jsonb), meta_template_id, status (`PENDING` | `APPROVED` | `REJECTED` | `PAUSED` | `DISABLED`), rejected_reason, updated_at.

**`whatsapp_unmatched`** (número desconhecido ou ambíguo)
- Colunas: id, tenant_id, wa_id, profile_name, candidates (jsonb com ids, quando há mais de um paciente com o número), last_message_at, preview, count, status (`open` | `linked` | `ignored`), linked_patient_id.
- As mensagens ficam em `whatsapp_messages` com `chat_message_id` null e são reenviadas ao chat quando a equipe vincula o número a um paciente.

### 4.2 Mudanças no chat (migração `DRIZZLE_SCOPE=chat`, 0001)
- `chat_messages`: `delivery_status`, `delivery_updated_at`, `delivery_error` (jsonb) e índice único parcial (tenant_id, channel, external_id) where external_id is not null.
- A coluna `channel` já existe nas duas tabelas e `CHAT_CHANNELS` já inclui `whatsapp`: a tag "Via WhatsApp" (`ChannelTag`, i18n `chat.channel.via.whatsapp`) e `stats.byChannel` funcionam assim que `conversation.channel = 'whatsapp'`.
- DTO `ChatMessage.delivery`. Mudanças de status reutilizam o evento de socket `chat:message:updated`.

### 4.3 Mudanças no core (migração `DRIZZLE_SCOPE=core`, 0003)
- `users.phone_e164`: backfill a partir de `phone` com DDI padrão 55 e índice (tenant_id, phone_e164) where role='patient'.
- `toE164()` em `@jornada/shared`, usado por `PhoneSchema` e por `phoneForWhatsapp`.

## 5. Conexão de cada clínica

### 5.1 Embedded Signup (principal)

**Por que no PLATFORM_HOST:** o SDK do Facebook exige domínios autorizados no app, e não dá para cadastrar o domínio de cada clínica. Então o fluxo roda num domínio só, o mesmo modelo do redirect único do Google.

**Passo a passo:**
1. O admin, em `/painel/configuracoes/whatsapp`, clica em "Conectar WhatsApp Business".
2. `POST /api/m/whatsapp/connect/start` devolve `https://<PLATFORM_HOST>/api/m/whatsapp/public/signup?state=<JWT>`. O JWT leva `{tenantId, userId, sid, returnBase, nonce}`, expira em 10 min e copia `agenda/google/state.ts`.
3. Essa rota pública serve uma página HTML mínima (como o `errorPage` da agenda), não a SPA, porque a W8 redireciona tudo no PLATFORM_HOST. Ela tem:
   - CSP própria: `script-src 'nonce-…' https://connect.facebook.net`, `frame-src https://www.facebook.com https://web.facebook.com`, `connect-src https://graph.facebook.com https://www.facebook.com`;
   - **`Cross-Origin-Opener-Policy: same-origin-allow-popups`**, porque o padrão do helmet (same-origin) quebra o popup.
4. A página chama `FB.login({config_id, response_type:'code', override_default_response_type:true, extras:{sessionInfoVersion:…}})` e escuta `message` vindo de facebook.com com `type:'WA_EMBEDDED_SIGNUP'` para obter `waba_id` e `phone_number_id`.
5. A página redireciona para `https://<clinica>/painel/configuracoes/whatsapp?wa=finish&state&code&waba_id&phone_number_id`, com `referrer-policy: no-referrer`.
6. A tela da clínica chama `POST /api/m/whatsapp/connect/finish` **na mesma sessão** (regra FA9; sessão diferente é recusa auditada). O servidor então:
   1. `GET /oauth/access_token?client_id&client_secret&code` → token de negócio;
   2. `POST /{waba_id}/subscribed_apps`;
   3. `POST /{phone_number_id}/register {messaging_product:'whatsapp', pin}` (PIN gerado e guardado criptografado);
   4. `GET /{phone_number_id}` → nome verificado, qualidade, tier;
   5. cria os templates do catálogo (§9);
   6. grava a conta e audita `whatsapp.account.connect`.

### 5.2 Manual (alternativa ou cliente com app Meta próprio)
- Formulário com WABA ID, Phone Number ID, token permanente de System User e App Secret do app da clínica.
- A plataforma gera um verify token e mostra a URL **por conta** `https://<PLATFORM_HOST>/api/m/whatsapp/public/webhook/a/<accountId>`. O webhook desse app é assinado com o secret **dele**.
- Validação com `GET /{phone_number_id}`.

### 5.3 Desconectar
- Apaga os tokens, `DELETE /{waba_id}/subscribed_apps`, status `disconnected`.
- Conversas voltam a sair pelo app (o adaptador cai no app).

## 6. Webhook (`publicRoutes`)

**Endereços:**
- `GET /webhook`: `hub.mode=subscribe` + `safeEqual(hub.verify_token, META_WEBHOOK_VERIFY_TOKEN)` → devolve `hub.challenge` em text/plain.
- `POST /webhook` (app da plataforma) e `POST /webhook/a/:accountId` (modo manual).

**Processamento do POST:**
- Sub-escopo com `removeAllContentTypeParsers()` + `addContentTypeParser('application/json', {parseAs:'buffer', bodyLimit: 3 MiB})`, padrão de `agenda/routes/public.ts`. Assim o HMAC é calculado sobre os **bytes crus**: `sha256=` + HMAC-SHA256(app_secret, raw), comparado com `safeEqual`. Assinatura inválida → 401, sem processar nada.
- Para cada `entry[].changes[]`:
  - `field=messages` → `value.metadata.phone_number_id` → conta → tenantId. Número desconhecido: log e 200.
  - Se o tenant está suspenso ou o módulo desligado: descartar com log, sem conteúdo no log.
  - Enfileirar `whatsapp.webhook` com `{tenantId, accountId, change}` e responder **200 rápido**; a Meta reenvia por bastante tempo se não receber 2xx.
  - Outros campos: `message_template_status_update`, `template_category_update`, `phone_number_quality_update`, `account_update` → mesmo job.
- Rate limit alto (ex. 3000/min) e `redact` do corpo no pino.
- O dedupe é feito pelo `wamid` único, então reentregas da Meta não duplicam nada.
- Tenancy e CSRF já isentam `/api/m/*/public` (`core/tenancy/plugin.ts`, `core/http/csrf.ts`).

## 7. Entrada (paciente → clínica)

**1. Identificar o paciente**
- Primeiro `whatsapp_contacts(tenant, wa_id)`.
- Senão, candidatos de `wa_id` em E.164, com **as duas formas do celular brasileiro (com e sem o 9º dígito)**, porque o `wa_id` de contas antigas vem com 12 dígitos. Comparar com `users.phone_e164` de pacientes do tenant que não estejam desativados nem anonimizados.
- Exatamente 1 → cria o contato. 0 ou mais de 1 → `whatsapp_unmatched`, notificação para `notifyRoles` e socket `whatsapp:unmatched`. A equipe vincula a um paciente existente, cria um novo pelo fluxo do core ou ignora.

**2. Janela de 24h**
- `last_inbound_at = timestamp` da mensagem.

**3. Tipos de mensagem**
- `text` → body.
- `image`, `audio`, `video`, `document`, `sticker`:
  1. `GET /{media_id}` → URL válida por cerca de 5 min;
  2. download com o Bearer;
  3. `ctx.files.save({purpose:'chat.attachment', patientId, uploadedBy: patientId, allowedMimes: imagens + PDF + áudio + vídeo})`. Hoje `assertAttachments` exige `uploadedBy` igual ao remetente; `sniffMime` precisa reconhecer OGG, MP4 e outros.
- Caption → body.
- Se a clínica desligou anexos (`allowAttachments = false`), gravar o texto "[mídia recebida pelo WhatsApp]" em vez de falhar com 403.
- `location`, `contacts`, `reaction` e `interactive` viram texto descritivo; `unsupported` vira "[mensagem não suportada]".
- `button` ou `interactive.button_reply` → emitir `whatsapp.button.reply {tenantId, patientId, payload}`. A agenda escuta `agenda.confirm:<id>` e `agenda.reschedule:<id>`; o whatsapp não conhece a agenda.

**4. Entrada no chat**
- `chat.receiveInbound(tenantId, {patientId, body, fileIds, externalId: wamid, clientId: 'wa:'+wamid, channel:'whatsapp'})`.
- O índice único (conversa, client_id) já garante idempotência.
- `createMessage` já marca `conversation.channel='whatsapp'`, reabre a conversa, emite `chat:message` e `chat.message.created`, notifica a equipe e agenda a resposta fora do horário.

**5. Opt-out por palavra**
- `PARAR`, `SAIR`, `STOP` ou `CANCELAR` (configurável) → registro `opt_out` em `whatsapp_opt_ins` + resposta de confirmação (permitida, a janela está aberta).

**6. Leitura (opcional)**
- Quando a equipe abre a conversa (novo evento `chat.conversation.read`), enviar `{status:'read', message_id}`.

## 8. Saída (clínica → paciente)

**O adaptador**
- No `onReady`, o whatsapp faz `chat.registerChannel(new WhatsAppChannelAdapter(...))`.
- Hoje o `ChannelRegistry` é global e escolhe **um** adaptador. A mudança em `deliverNotifications` é: **sempre** `AppChannelAdapter` (sino e push, que ele mesmo pula quando já foi lido) **e**, se `conversation.channel !== 'app'`, o adaptador externo.
- Como o registro é por processo, o adaptador WhatsApp precisa checar `isEnabled(tenant,'whatsapp')` e conta `active`. Senão devolve `skipped` com motivo `not_connected`.

**`WhatsAppChannelAdapter.send()`** só enfileira `whatsapp.send` com `singletonKey = messageId` e devolve `queued`. Assim, um retry do `chat.notify` não reenvia o push nem a mensagem. O job `whatsapp.send`:
- se o paciente está desativado ou anonimizado, ou não tem contato/telefone → `skipped`;
- **janela aberta** (`now < last_inbound_at + 24h`) → mensagem livre:
  - `type:'text'` (até 4096 caracteres; o chat limita a 4000);
  - anexos: `POST /{phone_number_id}/media` (multipart, porque nossos arquivos nunca têm URL pública) e depois `image` ou `document` com caption de até 1024 caracteres, uma mensagem por anexo;
  - HEIC, GIF ou WebP → JPEG via `sharp`, ou envio como `document` se o sharp não decodificar.
- **janela fechada** → nada de texto livre. Status `skipped`, motivo `window_closed`. A mensagem já está no app com push.
  - A interface mostra "Não enviada pelo WhatsApp (fora da janela de 24h) — entregue no app" e oferece o template `jr_nova_mensagem` ("a equipe respondeu, responda aqui para continuar").
  - Esse template só sai com **opt-in** registrado.
- Erro da Meta → `failed` com código (ex. 131047 janela expirada, 131026 não entregável, 131056 limite por par, erros de token) → `chat.setDeliveryStatus(...)`.
- Erro de token → conta `error` + notificação aos admins.

**Ajustes no chat**
- `autoReply` usa `deliver:false`: liberar para canal externo, senão o paciente no WhatsApp nunca recebe a resposta fora do horário.
- `ChatSendMessageBody.via` permite à equipe escolher "responder pelo app".

## 9. Status de entrega
- O webhook `statuses[]` (`sent`, `delivered`, `read`, `failed` + `errors[]` + `pricing`) atualiza `whatsapp_messages` pelo wamid.
- Depois, `chat.setDeliveryStatus(tenantId, {channel:'whatsapp', messageId, status, at, error})`. O status agregado da mensagem é o pior entre as partes; só avança, nunca volta.
- O chat atualiza as colunas e emite `chat:message:updated` (salas do paciente e da equipe).
- `MessageRow` mostra ✓ / ✓✓ / ✓✓ em `text-info` / "Falhou" em `text-danger`, só com tokens do tema.

## 10. Templates (catálogo da plataforma, criado em cada WABA)
- Templates pertencem a cada WABA e são aprovados por WABA. A plataforma mantém o catálogo em código (`templates.ts`), cria os templates no connect (`POST /{waba_id}/message_templates`), sincroniza todo dia (`GET`) e acompanha aprovação e mudança de categoria pelo webhook.
- Nomes em minúsculas com `_`, idioma `pt_BR`, categoria UTILITY.
- Parâmetros não podem ter quebra de linha nem tabulação (sanitizar).

**Catálogo inicial, com conteúdo de saúde mínimo:**

| key | Texto | Botões |
|---|---|---|
| `jr_lembrete_compromisso` | "Olá, {{1}}! Lembrete da {{2}}: você tem um compromisso em {{3}} às {{4}}." | resposta rápida "Confirmar presença" / "Preciso remarcar" |
| `jr_orientacoes_pendentes` | "Olá, {{1}}. Você tem orientações da {{2}} para concluir até amanhã. Abra o app para ver." | URL com o domínio da clínica |
| `jr_nova_mensagem` | reabre a conversa (risco de ser recategorizado como marketing) | — |
| `jr_convite` | convite do app | URL dinâmica `https://<domínio>/convite/{{1}}` |
| (futuro) AUTHENTICATION | OTP de login (decisão #5) | — |

- **Regra:** nunca procedimento, tipo de cirurgia, exame ou resultado no template. "Compromisso", nunca "Cirurgia de mastopexia". O texto livre `agenda.reminder.text` (theme.copy) **não** serve como template.
- Envio manual pela equipe: `POST /api/m/whatsapp/patients/:id/templates/send {key, params}` (permissão `whatsapp.templates.send`), com opt-in obrigatório. Também posta no chat uma cópia (`system`, `notify:false`) ligada ao wamid para aparecer com os ticks no inbox.

## 11. Lembretes da agenda e da jornada por eventos (sem dependência entre módulos)
- A agenda emite `agenda.reminder.sent {tenantId, appointmentId, patientId, startsAt, locationName, needsConfirmation, manual, chatMessageId}` dentro de `sendReminder`, tanto no automático quanto no manual (`remind`).
- A jornada emite `journey.task.reminder.sent {tenantId, patientId, caseId, count, dueAt}`.
- O whatsapp escuta, confere `isEnabled`, a configuração `appointmentReminders` / `journeyReminders`, o opt-in e o template APPROVED, e envia `jr_lembrete_compromisso` com {primeiro nome, marca, data, hora no fuso do tenant} e payloads `agenda.confirm:<id>` / `agenda.reschedule:<id>`. Liga ao `chatMessageId` para mostrar o status.
- Na agenda, `remind(via:'whatsapp')` passa a enviar pela API quando o módulo está ligado e há opt-in. O `whatsappUrl` (wa.me) continua como alternativa.
- O `AgendaService` ganha `confirmByPatient` / `requestReschedule`, ou a agenda escuta `whatsapp.button.reply`.
- Opcional na fase 3: `NotifyInput` com `externalChannels` para notificações genéricas.

## 12. Configurações (`settingsSchema`, jsonb em `tenant_modules`, **sem segredos**)
- `staffRepliesViaWhatsapp` (true), `alsoPushInApp` (true), `appointmentReminders` (true), `journeyReminders` (false), `inviteViaWhatsapp` (false), `optOutKeywords`, `optInTextVersion`, `unknownContactPolicy` (`queue` | `ignore`), `unknownContactAutoReply` (texto | null), `inboundMedia` (true).
- `clinicEditableSettings`: todas as acima.
- `publicSettings`: `{ connected, displayPhone }`. O app do paciente mostra "Fale conosco no WhatsApp" e o aviso do chat.
- Credenciais **só** em `whatsapp_accounts`, criptografadas. Settings aparecem em `/api/admin/modules` e na plataforma.

## 13. Segredos
- `encrypt`/`decrypt` de `core/crypto` (AES-256-GCM `v1.`, `APP_ENCRYPTION_KEY`) para access token, app secret e PIN.
- Descriptografar só no worker e nunca devolver ao web (o DTO mostra só "conectado / últimos 4 dígitos").
- `META_APP_SECRET` só em env.
- Pino com `redact` em `authorization`, `access_token`, `hub.verify_token` e no corpo do webhook.
- Não há rotação de `APP_ENCRYPTION_KEY` (versão única `v1`), hoje e também para o Google.

## 14. Jobs (pg-boss, prefixo `whatsapp.`)
- `whatsapp.webhook`: teamSize 4, retry com backoff, processa uma change.
- `whatsapp.send`: retry 5 com backoff, singleton por mensagem do chat; respeitar cerca de 80 msg/s por número.
- `whatsapp.template.send`.
- `whatsapp.templates.sync`: diário + no connect.
- `whatsapp.account.health`: diário (token, qualidade, tier).
- Todos checam `ctx.modules.isEnabled(tenantId,'whatsapp')`.
- Configurar a retenção do arquivo do pg-boss: os payloads têm conteúdo de mensagens.

## 15. Tempo real e notificações
- Reuso total do chat: `chat:message`, `chat:message:updated` (status) e `chat:conversation`.
- Novos: `whatsapp:unmatched` (sala staff) e `whatsapp:account` (admins).
- Notificações: número desconhecido (notifyRoles), template rejeitado ou pausado, conta com erro ou qualidade baixa (admins). Tipos `whatsapp.*` com copy em `NOTIFICATION_COPY` (FA12).

## 16. Interface

**Equipe**
- `/painel/configuracoes/whatsapp` (`editsModuleSettings: true`):
  - botão Embedded Signup e aba "Credenciais manuais";
  - cartão do número (nome verificado, qualidade, limite);
  - lista de templates com status;
  - interruptores de lembretes;
  - texto do opt-in.
- Slot novo `chat.thread.banner` acima do Composer: "Janela aberta até 14:32" / "Janela encerrada — envie um modelo aprovado" + seletor de template + estado do opt-in.
- `MessageRow`: marcador "WhatsApp" por bolha + ticks.
- `Attachments`: players de áudio e vídeo.
- Nav "Não identificados" (badge) com a fila de `whatsapp_unmatched` (vincular, criar paciente, ignorar).
- Slot `patient.header.badges`: "WhatsApp autorizado" / "sem autorização".
- Slot `patient.actions`: "Registrar consentimento WhatsApp".
- `PatientForm`: telefone normalizado + aviso de duplicado.
- Agenda: botão de lembrete pela API.

**Paciente**
- Opção "Receber avisos pelo WhatsApp" em Conta (slot `account.sections`) e um card na Home enquanto ela não decidiu (`homeSections`, renderiza null depois).
- No convite: checkbox **desmarcada por padrão**, separada do aceite dos termos.
- Texto versionado com marca, finalidade, Meta como operadora e como sair ("responda PARAR").

**Plataforma**
- `platform.settingsPanel`: estado das META_* ("não configurado"), conta da clínica, desconectar, últimos erros.

## 17. LGPD
- **Papéis:** a clínica é controladora; a plataforma é operadora; a Meta é suboperadora, com transferência internacional (Termos de Processamento de Dados do WhatsApp Business). Atualizar a seção 5 de `core/privacy/defaults.ts`, ou exigir nova versão da política ao ligar o módulo.
- **Opt-in:** específico e em destaque (dado de saúde, art. 11), registrado em `whatsapp_opt_ins` com versão e hash do texto, IP, user agent e canal. A Meta também exige opt-in para mensagens iniciadas pela empresa.
- **Opt-out:** respeitado na hora. Trocar o telefone invalida o opt-in anterior.
- **Minimização:** templates sem dado clínico. O conteúdo livre só vai dentro da janela, por iniciativa da paciente.
- **`exportPatientData`:** contato (wa_id, número, nome de perfil), histórico de opt-in, metadados de envio e status, templates enviados.
- **`anonymizePatient`:** apaga wa_id, profile_name e telefone em contacts e opt-ins (mantém datas e versão como prova) e bloqueia envios. O prontuário (mensagens no chat) fica, como no §5.1.
- **`purgeExpiredData`:** `whatsapp_unmatched` ignorado ou vinculado há mais de 90 dias, erros brutos antigos, conteúdo de mensagens não vinculadas.
- **Auditoria:** `whatsapp.account.connect/disconnect`, `whatsapp.template.send`, `whatsapp.consent.record/revoke`, `whatsapp.unmatched.link`.

## 18. Testes
- `WhatsAppGateway` com fake, como o `GoogleCalendarGateway`.
- Webhook com payload assinado (válido, inválido, sem assinatura).
- Isolamento: `phone_number_id` do tenant A nunca grava no B.
- Dedupe por wamid, matching com e sem o 9º dígito, número ambíguo indo para a fila.
- Janela aberta/fechada, opt-out por palavra, status agregados.
- Lembrete por evento, desligar o módulo voltando ao app.
- Tudo com `MemoryJobs.drain()` e Postgres real.

