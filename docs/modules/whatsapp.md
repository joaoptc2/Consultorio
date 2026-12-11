# Módulo `whatsapp` — WhatsApp oficial no modo manual (API)

Complementa `docs/MODULES.md → Módulo whatsapp` (o contrato) com o que foi implementado na API e no web
(seção “Web”, no fim). O passo
a passo para o operador (criar o app na Meta, token, webhook, modelos, custos) fica em `docs/WHATSAPP.md`.
Código em `apps/api/src/modules/whatsapp/`, DTOs em `packages/shared/src/dto/whatsapp.ts` (prefixo
`WhatsApp`/`WHATSAPP_`). Especificação: `docs/specs/whatsapp.md` (a Parte A prevalece sobre a Parte B).

## Visão geral

- WhatsApp Cloud API oficial da Meta com o **número da própria clínica**. **Modo manual**: cada clínica
  cria o próprio app na Meta e cola as credenciais no Jornada. Não há segredo da plataforma: tudo fica
  criptografado por clínica no banco (AES-256-GCM com `APP_ENCRYPTION_KEY`).
- Depende do `chat`: registra o canal `whatsapp` (`ChannelAdapter`) e entrega as mensagens recebidas
  com `chat.receiveInbound`. Não importa código de outros módulos (eventos, `ctx.services`, slots).
- Modos da conta: `manual` (Graph API de verdade) e `demo` (gateway falso, sem credenciais, só no seed
  e em `POST /demo/inbound`).
- Rotas da equipe/paciente em `/api/m/whatsapp` (sessão + módulo ligado); rotas públicas em
  `/api/m/whatsapp/public` (webhook da Meta e texto do consentimento).
- Permissões: `whatsapp.self` (paciente), `whatsapp.read`, `whatsapp.templates.send`,
  `whatsapp.consent.manage`, `whatsapp.unmatched.manage` (admin, médico e equipe) e `whatsapp.manage`
  (só admin).

## Variáveis de ambiente

| Variável | Padrão | Uso |
| --- | --- | --- |
| `WHATSAPP_GRAPH_VERSION` | `v25.0` | Versão fixa da Graph API usada em todas as chamadas. |
| `WHATSAPP_GRAPH_BASE_URL` | `https://graph.facebook.com` | Base da Graph API. Aceita `http://` só para apontar para um mock local (testes/e2e). |
| `WHATSAPP_FAKE_GATEWAY` | `false` | Desenvolvimento/teste: força o gateway falso para **todas** as contas. Com `NODE_ENV=production` o servidor não inicia. |

## Credenciais coladas pela clínica (`PUT /account`)

| Campo | Formato | Onde fica |
| --- | --- | --- |
| `wabaId` | só dígitos (5–30) | `whatsapp_accounts.waba_id` |
| `phoneNumberId` | só dígitos (5–30), único na plataforma | `whatsapp_accounts.phone_number_id` |
| `accessToken` | token permanente de **usuário do sistema** com `whatsapp_business_messaging` e `whatsapp_business_management` (20–2048, `[A-Za-z0-9._-]`) | `access_token_enc` (criptografado) + `token_last4` |
| `appSecret` | App Secret do app da Meta (16–128 alfanuméricos) | `app_secret_enc` (criptografado) |

- Na reconexão do **mesmo** `phoneNumberId`, `accessToken`/`appSecret` podem ficar vazios (mantém os
  guardados). Número novo sem os dois → `400 WHATSAPP_SECRETS_REQUIRED`.
- Validação na Meta, nesta ordem: `GET /{phone_number_id}` (nome verificado, qualidade, limite),
  `GET /{waba_id}/phone_numbers` (o número pertence à WABA) e `POST /{waba_id}/subscribed_apps` (inscreve
  o app nos webhooks da WABA). Erros: `WHATSAPP_INVALID_TOKEN` (códigos 190, 102, 0, 3, 10, 200 ou HTTP
  401), `WHATSAPP_INVALID_PHONE_NUMBER_ID`, `WHATSAPP_PHONE_NOT_IN_WABA`, `WHATSAPP_SUBSCRIBE_FAILED`,
  `WHATSAPP_UNREACHABLE` (502: rede/timeout), `WHATSAPP_PHONE_IN_USE` (409: número de outra clínica).
  `error.details` traz `metaCode`, `metaSubcode`, `metaTitle` e `metaMessage` (sem token).
- Depois de conectar: job `whatsapp.templates.sync {createMissing: true}` cria os modelos do catálogo na
  WABA e lê o status.

## Webhook (um por conta)

- **URL:** `https://<domínio principal da clínica>/api/m/whatsapp/public/webhook/<accountId>`
  (`accountId` = id aleatório da conta, também em `GET /account → webhookUrl`). A base vem de
  `tenantBaseUrl`: o domínio principal renderizado com `PUBLIC_BASE_URL_TEMPLATE` (placeholder `{domain}`,
  padrão `https://{domain}`); só sem nenhum domínio cadastrado cai em `https://PLATFORM_HOST`.
- **Campos para assinar no app da Meta** (`webhookFields`): `messages`, `message_template_status_update`,
  `template_category_update`, `phone_number_quality_update`, `account_update`.
- **Verify token:** gerado no primeiro `PUT /account` (ou quando a conta não era manual) e em
  `POST /account/verify-token`; aparece **uma vez** na resposta e fica só o SHA-256
  (`verify_token_hash`). Gerar outro invalida o anterior.
- **Handshake** `GET …/webhook/:accountId?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`:
  compara o hash em tempo constante; `hub.challenge` precisa casar com `^[A-Za-z0-9._-]{1,200}$`; responde
  o challenge em `text/plain` (200) e grava `webhook_verified_at`; senão `403`. Conta inexistente → `404`.
- **POST**: corpo cru (até 3 MiB) → `X-Hub-Signature-256` = `sha256=` HMAC-SHA256 do corpo cru com o App
  Secret da conta (comparação em tempo constante). Sem assinatura ou assinatura errada → `401`. JSON
  inválido → `400`. Conta suspensa, módulo desligado ou conta desconectada → `200` e descarta. `Host` de
  outra clínica → `404`. `entry[].id` diferente da WABA ou `metadata.phone_number_id` diferente do número
  da conta → mudança ignorada (log). Cada `change` válida vira um job `whatsapp.webhook` e a resposta `200`
  sai logo. Grava `last_webhook_at`. Rate limit de 3000/min por IP.
- Logs: `x-hub-signature-256`, `hub.verify_token` e `hub.challenge` são mascarados (`core/logging`).

## Modelo de dados (`migrations/0000_whatsapp_init.sql`, escopo `whatsapp`)

| Tabela | Observações |
| --- | --- |
| `whatsapp_accounts` | Uma por tenant (`tenant_id` único) e `phone_number_id` único na plataforma. `mode` (`manual`/`demo`), `status` (`pending`/`active`/`restricted`/`error`/`disconnected`), dados do número, segredos criptografados, `verify_token_hash`, `last_error` (jsonb `{code, subcode, title, message, at}`), datas de webhook/saúde/conexão. |
| `whatsapp_contacts` | Identidade WhatsApp do paciente: `wa_id`, `bsuid` (id por empresa, lido de forma tolerante), `phone_e164`, `profile_name`, `last_inbound_at` (janela de 24 h), `last_outbound_at`. Únicos `(tenant, patient)`, `(tenant, wa_id)`, `(tenant, bsuid)`. |
| `whatsapp_opt_ins` | Registro imutável de consentimento: `action` (`opt_in`/`opt_out`), `source` (`app`, `invite`, `staff`, `whatsapp_keyword`, `whatsapp_inbound`, `phone_changed`), `phone_e164`, `text_version`, `text_sha256`, `ip`, `user_agent`, `recorded_by`, `method` (`verbal`/`paper`/`other`), `note`. |
| `whatsapp_unmatched` | Fila de números sem paciente (ou com vários): `wa_id`, `bsuid`, `profile_name`, `candidates` (ids), `preview`, `count`, `status` (`open`/`linked`/`ignored`), `linked_patient_id`, `resolved_by/at`, `auto_replied_at`. Uma entrada aberta por número. |
| `whatsapp_messages` | Metadados de cada mensagem Meta (entrada e saída, uma linha por parte): `wamid` (único), `chat_message_id`, `unmatched_id`, `part`, `direction`, `type`, `template_key`, `status`, erro (`code`/`title`/`detail`), `pricing_category`, datas. `content` só existe para mensagens ainda não vinculadas (fila). |
| `whatsapp_templates` | Modelos da WABA: `key` (do catálogo ou `custom`), `name`, `language`, `category`, `components`, `meta_template_id`, `status` (da Meta ou `NOT_CREATED` no DTO), `rejected_reason`. |

## Configurações (`WhatsAppSettingsSchema`, todas editáveis pela clínica)

| Chave | Padrão | Notas |
| --- | --- | --- |
| `staffRepliesViaWhatsapp` | `true` | Resposta da equipe numa conversa do WhatsApp sai pelo WhatsApp (dentro da janela). |
| `alsoPushInApp` | `true` | Também toca o sino/push do app. Com `false`, o sino só sai se o WhatsApp falhar ou for pulado. |
| `appointmentReminders` | `true` | Lembretes da agenda também vão como `jr_lembrete_compromisso` (precisa de opt-in). |
| `journeyReminders` | `false` | Lembretes de tarefas da jornada vão como `jr_orientacoes_pendentes`. |
| `inviteViaWhatsapp` | `false` | Libera `POST /patients/:id/invite`. |
| `optOutKeywords` | `PARAR`, `SAIR`, `STOP`, `CANCELAR` | Comparação sem acento/caixa/pontuação. |
| `optInTextVersion` | `'1'` | Versão gravada com o hash do texto em cada opt-in. |
| `unknownContactPolicy` | `queue` | `queue` (fila “Não identificados”) ou `ignore` (descarta). |
| `unknownContactAutoReply` | `null` | Resposta automática a número desconhecido (uma vez por entrada da fila). |
| `inboundMedia` | `true` | Baixa fotos/áudio/vídeo/documentos; desligado → texto “[mídia recebida pelo WhatsApp]”. |

Bootstrap (`publicSettings`): `{ connected, displayPhone }`, calculados da conta pelo hook novo
`publicState` (cache de 30 s, invalidado em toda mudança de conta). Nunca ids nem segredos.

## Regras implementadas

- **Entrada (§7):** `messages[]` do webhook → dedupe por `wamid` (`whatsapp_messages`) → paciente pelo
  contato (`wa_id`/`bsuid`), senão por telefone (`findPatientsByPhone`, com e sem o 9º dígito, ignora
  desativados). Exatamente um paciente → cria/atualiza o contato e entrega no chat
  (`receiveInbound`, `clientId = wa:<wamid>`, idempotente). Zero ou vários → fila `whatsapp_unmatched`
  (notificação `whatsapp.unmatched` uma vez por entrada, evento de socket). Tipos: texto, legenda de
  mídia, localização, contatos, reação (vazia = ignorada), interativo/botão (texto do botão),
  desconhecidos com um texto padrão. Mídia: `GET /{media_id}` + download com Bearer (limite pelo
  `files` do core, áudio/vídeo/documento/imagem conforme `CHAT_ATTACHMENT_MIME`); anexos desligados no
  chat, `inboundMedia` desligado ou mídia expirada → texto padrão no lugar.
- **Botões:** resposta rápida → evento `whatsapp.button.reply {tenantId, patientId, payload, at}`
  (a agenda trata `agenda.confirm:<id>`/`agenda.reschedule:<id>`); o texto do botão aparece no chat.
- **Opt-out por palavra:** grava `opt_out` (`whatsapp_keyword`), responde a confirmação pelo WhatsApp
  e posta uma cópia `system` no chat ligada ao wamid. Texto livre fica bloqueado até a paciente escrever
  de novo; modelos precisam de novo opt-in.
- **Saída (§8, adaptador):** `freeTextBlocked` na ordem `not_connected` → `staff_replies_off` →
  `patient_unavailable` → `no_phone` → `opted_out` → `window_closed`. Bloqueado → `skipped` com o motivo
  (o sino do app sai normalmente). Liberado → job `whatsapp.send` (`singletonKey` = id da mensagem) e
  `queued`. No job: re-checa as regras, uma mensagem Meta por anexo (legenda quando há um único anexo
  não-áudio e o texto cabe em 1024), WebP/GIF/HEIC → JPEG com `sharp`, imagem ≤ 5 MB, áudio/vídeo ≤
  16 MB, resto como documento (≤ 100 MB). Retoma do ponto em que parou (partes já enviadas não repetem).
- **Erros de envio:** rede/timeout/5xx/429/limites → nova tentativa (até 5); token inválido →
  conta em `error` + notificação `whatsapp.account.error` aos admins (uma vez por transição) + evento
  `whatsapp:account`; 131042/131031 (pagamento/conta bloqueada) → `last_error` da conta; demais →
  mensagem `failed` com o código e o título pt-BR (`whatsappErrorMessage`). Falha com `alsoPushInApp=false`
  → sino do app como reserva.
- **Status (§9):** `statuses[]` atualiza a parte pelo wamid (só avança; `failed` é final); agregado da
  mensagem = qualquer `failed` → `failed`, senão a parte menos avançada; `chat.setDeliveryStatus` emite
  `chat:message:updated`. Wamid desconhecido e recente (até 15 min) volta para a fila: a Meta pode avisar
  “entregue” antes de o job de envio gravar a linha em `whatsapp_messages`, então só os status sem dono são
  reenfileirados em `whatsapp.webhook` com `statusRetry` (3 tentativas, depois de 3 s, 15 s e 60 s;
  `STATUS_RETRY_DELAYS_SECONDS`). Esgotadas as tentativas, ou se o status for antigo, ele é descartado com
  um log `info` (sem conteúdo).
- **Leitura:** `chat.conversation.read` → job `whatsapp.mark.read` (marca a última mensagem recebida não
  lida, até ~29 dias).
- **Modelos (§10):** catálogo em `templates.ts` (pt_BR, UTILITY, sem dado clínico):
  `jr_lembrete_compromisso` (nome, marca, data, hora + “Confirmar presença”/“Preciso remarcar”),
  `jr_orientacoes_pendentes` (nome, marca + botão URL `/{{1}}` → `orientacoes`), `jr_nova_mensagem`
  (reabre a conversa, resposta rápida `whatsapp.reopen`), `jr_convite` (nome, marca + URL
  `/convite/{{1}}` com o token). Parâmetros sem quebra de linha/tab. Sync diário e pelo webhook
  (REJECTED/PAUSED/DISABLED/FLAGGED notificam os admins).
- **Envio manual da equipe:** exige opt-in e modelo APPROVED; posta a cópia `system` (`notify:false`,
  `external:false`) e liga ao wamid quando o job envia (ticks no inbox).
- **Lembretes (§11):** `agenda.reminder.sent` (se `appointmentReminders`) e `journey.task.reminder.sent`
  (se `journeyReminders`) → job `whatsapp.template.send`. Sem opt-in/modelo/conta, nada sai e a cópia do
  lembrete no chat continua como mensagem do app (sem “não enviado”). Data/hora no fuso do tenant.
- **Consentimento:** paciente (`PUT /me/consent`, idempotente, confere versão/hash do texto), equipe
  (`POST /patients/:id/consent`, verbal/papel com observação obrigatória no opt-in), convite (extensão
  `whatsapp: {optIn, textVersion, textSha256}` no aceite, checkbox desmarcada por padrão), palavra de
  saída. Troca de telefone (`user.phone.changed`): apaga o contato se o `wa_id` não for do número novo e
  grava `opt_out` (`phone_changed`) para o número anterior se havia opt-in.
- **Fila de números não identificados** (no web, menu “A identificar”): listar, contar, vincular (cria o contato e reenvia as mensagens
  guardadas ao chat na ordem, apaga o conteúdo da fila; `409` se já resolvida) e ignorar. Nova mensagem do
  número depois de ignorado abre outra entrada.
- **Demo:** conta `demo` usa sempre o gateway falso (envios viram `wamid.FAKE…` e status simulados
  `sent → delivered → read` em ~2/6/15 s por jobs). `POST /demo/inbound` simula uma mensagem recebida.

## API (`/api/m/whatsapp`)

| Método e rota | Permissão | Notas |
| --- | --- | --- |
| `GET /account` | `whatsapp.manage` | `{ account: WhatsAppAccountDto \| null, graphVersion, fakeGateway }`. Nunca segredos. |
| `PUT /account` | `whatsapp.manage` | `WhatsAppManualCredentialsBody` → `{ account, verifyToken \| null }`. Auditoria `whatsapp.account.connect` (sem segredos). |
| `POST /account/verify-token` | `whatsapp.manage` | `{ verifyToken, webhookUrl }`. Auditoria `whatsapp.account.verify_token`. `409` sem conta manual. |
| `POST /account/test` | `whatsapp.manage` | Reconsulta o número: `{ ok, account, error }`. Erro de token → conta em `error`. |
| `DELETE /account?confirm=DESCONECTAR` | `whatsapp.manage` | Cancela a inscrição (melhor esforço), apaga segredos, `status = disconnected`. Auditoria `whatsapp.account.disconnect`. |
| `GET /templates` | `whatsapp.manage` | Catálogo + status (`NOT_CREATED` antes de criar) + modelos `custom` da WABA. |
| `POST /templates/create` | `whatsapp.manage` | Cria os que faltam e sincroniza: `{ items, created, failed }`. Auditoria `whatsapp.templates.create`. |
| `POST /templates/sync` | `whatsapp.manage` | Lê os modelos da WABA (paginado). |
| `GET /patients/:id` | `whatsapp.read` | `WhatsAppPatientStatus`: janela, consentimento, contato, motivos de bloqueio, modelos enviáveis e `inviteAvailable` (opcional): `true` só quando o convite pelo WhatsApp sairia agora — `inviteViaWhatsapp` ligado, conta ativa sem bloqueio, `jr_convite` aprovado, paciente com opt-in e ainda sem acesso ao app (sem senha e não ativa) e quem pergunta tem `patients.invite` + `whatsapp.templates.send`. |
| `GET /patients/:id/consents` | `whatsapp.read` | Histórico; auditoria `whatsapp.consent.view`. |
| `POST /patients/:id/consent` | `whatsapp.consent.manage` | `{ action, method, note }`. Auditoria `whatsapp.consent.record`/`revoke`. |
| `POST /patients/:id/templates/send` | `whatsapp.templates.send` | `{ key, params: { appointmentId? } }` → `202 { chatMessageId, status: 'queued' }`. Auditoria `whatsapp.template.send`. |
| `POST /patients/:id/invite` | `whatsapp.templates.send` + `patients.invite` | `jr_convite` com token de convite novo → `202 { status, expiresAt }`. Exige `inviteViaWhatsapp` e opt-in. |
| `GET /unmatched?status=&limit=` | `whatsapp.unmatched.manage` | `{ items, openCount }` com candidatos. |
| `GET /unmatched/count` | `whatsapp.read` | `{ count }` (badge do menu). |
| `POST /unmatched/:id/link` | `whatsapp.unmatched.manage` | `{ patientId }` → `{ item, replayed, conversationId }`. Auditoria `whatsapp.unmatched.link`. |
| `POST /unmatched/:id/ignore` | `whatsapp.unmatched.manage` | Auditoria `whatsapp.unmatched.ignore`. |
| `POST /demo/inbound` | equipe | Só conta `demo`: `{ patientId \| phone, text \| buttonPayload, profileName? }` → `202 { wamid, queued }`. |
| `GET /me/consent` / `PUT /me/consent` | `whatsapp.self` | Texto versionado (`{version, text, sha256}`), estado, `available`, `displayPhone`, `hasPhone`. |
| `GET /public/consent-text` | público | Texto para a página de convite (tenant pelo `Host`). |
| `GET`/`POST /public/webhook/:accountId` | público | Ver “Webhook”. |

Códigos de erro: `WHATSAPP_ERROR_CODES` (`WHATSAPP_NOT_CONNECTED`, `WHATSAPP_CONSENT_REQUIRED`,
`WHATSAPP_TEMPLATE_NOT_APPROVED`, `WHATSAPP_TEMPLATE_PARAMS`, `WHATSAPP_NO_PHONE`,
`WHATSAPP_PATIENT_UNAVAILABLE`, `WHATSAPP_DEMO_ONLY`, `WHATSAPP_INVITE_DISABLED`,
`WHATSAPP_PATIENT_ALREADY_ACTIVE`, `WHATSAPP_CONSENT_VERSION_CHANGED`, `WHATSAPP_UNMATCHED_RESOLVED`,
`WHATSAPP_CONFIRM_REQUIRED` e os de conexão acima).

## Tempo real e notificações

- `whatsapp:unmatched` (sala da equipe): `{ change: created|updated|linked|ignored, item, openCount }`.
- `whatsapp:account` (cada admin): `{ status, qualityRating }`.
- `whatsapp:contact` (sala da equipe): `{ patientId, lastInboundAt, windowExpiresAt }` a cada mensagem recebida.
- Notificações (`NOTIFICATION_COPY`, personalizáveis em `theme.copy`): `whatsapp.unmatched` (url
  `/painel/whatsapp/nao-identificados`), `whatsapp.account.error`, `whatsapp.account.restricted`,
  `whatsapp.account.quality`, `whatsapp.template.rejected`, `whatsapp.template.paused` (url
  `/painel/configuracoes/whatsapp`).

## Jobs

| Job | Quando | Notas |
| --- | --- | --- |
| `whatsapp.webhook` | cada mudança do webhook | 4 em paralelo, 5 tentativas, apagado 1 h depois (tem conteúdo). |
| `whatsapp.send` | resposta da equipe | 5 tentativas com backoff, apagado 1 h depois. |
| `whatsapp.template.send` | lembrete, envio manual, convite | idem. |
| `whatsapp.templates.sync` | diário 04:17 (São Paulo) e após conectar | `createMissing` cria os que faltam. |
| `whatsapp.account.health` | diário 05:43 | Reconsulta número/qualidade; RED notifica. |
| `whatsapp.fake.status` | após envio pelo gateway falso | Status simulados. |
| `whatsapp.mark.read` | equipe leu a conversa | Ticks azuis. |

`deleteAfterSeconds` (novo em `RegisterJobOptions`, repassado ao pg-boss na criação da fila) evita guardar
conteúdo de mensagens na tabela de jobs.

## LGPD (hooks de privacidade)

- `exportPatientData`: contato, histórico de consentimento, metadados das mensagens (sem conteúdo) e modelos enviados.
- `anonymizePatient`: apaga `wa_id`, `bsuid`, número e nome de perfil do contato; número/IP/user agent/
  observação dos consentimentos (mantém datas, versão e hash como prova); conteúdo pendente e detalhes de
  erro; dados da fila vinculada. Paciente anonimizada fica `patient_unavailable` (nada sai).
- `purgeExpiredData`: fila aberta há mais de 90 dias → ignorada; conteúdo 30 dias após resolver; entradas
  resolvidas há mais de 90 dias (com as mensagens nunca vinculadas); `error_detail` com mais de 90 dias.

## Testes

`apps/api/src/modules/whatsapp/*.test.ts` (Postgres real + `MemoryJobs.drain()`):
webhook (assinatura válida/inválida/ausente, bytes crus, isolamento entre clínicas, Host, dedupe,
módulo desligado), entrada (tipos, 9º dígito, ambíguo → fila → vincular, desconhecido, mídia, botões,
opt-out), saída (janela aberta/fechada, status agregados, mídia/WebP, erros Meta, token, retomada,
módulo desligado voltando ao app, ticks azuis, status simulados da demo), admin (credenciais,
validações, verify token, teste, desconectar, modelos, webhooks de modelo/qualidade/conta),
consentimento/modelos/lembretes/convite/troca de telefone/privacidade/bootstrap, seed da demo e o
`RealWhatsAppGateway` contra um servidor HTTP local que imita a Graph API (`WHATSAPP_GRAPH_BASE_URL`).

## Web (`apps/web/src/modules/whatsapp`)

| Arquivo | O que faz |
| --- | --- |
| `index.tsx` | `whatsappWebModule`: Home do paciente (order 15), nav “A identificar” (order 21, badge), rota `whatsapp/nao-identificados`, configuração `whatsapp` (`editsModuleSettings`), painel da plataforma (lazy) e os slots `chat.thread.banner`, `patient.header.badges`, `patient.actions`, `account.sections`, `auth.invite.fields`, `agenda.appointment.reminder`. |
| `api.ts`, `hooks/queries.ts`, `hooks/realtime.ts` | Caminhos, chaves do TanStack Query (`['whatsapp', …]`) e mutações; `whatsapp:unmatched` atualiza fila e badge, `whatsapp:contact` recarrega o status do paciente (janela), `whatsapp:account` recarrega a conta. |
| `settings/*` | Página de configurações (conta, credenciais, webhook, modelos, passo a passo, simulador da demo) e o formulário das 10 configurações (`draft.ts` normaliza, compara e valida antes do `PUT /api/admin/modules/whatsapp/settings`). |
| `staff/*` | Faixa da conversa (`ThreadBanner`), diálogo de modelo (`TemplateDialog`), consentimento (`ConsentBadge`, `ConsentAction`, com o bloco “Convite do app pelo WhatsApp” → `POST /patients/:id/invite` para quem tem `patients.invite`, mostrando as recusas 409 da API como vêm), fila (`UnmatchedPage`) e lembrete da agenda (`AppointmentReminder`). |
| `patient/*` | Bloco da Home, seção de Conta, checkbox do convite e `useDecideConsent` (409 de versão trocada → recarrega o texto e avisa). |
| `lib/format.ts`, `lib/links.ts` | Rótulos tolerantes de qualidade/limite/status (valores desconhecidos da Meta viram “Desconhecido”/o próprio texto), janela “até 14:32 / amanhã, 08:47 / 12 dez, 08:47”, prévia dos modelos (`WHATSAPP_TEMPLATE_TEXTS` de `@jornada/shared`, com teste de paridade na API) e os links da Meta. |

- Prévia do modelo = mesmo texto que a API envia: `WHATSAPP_TEMPLATE_TEXTS` + `fillWhatsAppTemplate` em
  `@jornada/shared` (teste `whatsapp.web.test.ts` confere com o catálogo da API).
- Compromissos do lembrete vêm de `GET /patients/:id` (`appointments`, até 10 próximos, pelo serviço da
  agenda), sem o web chamar a API da agenda.
- “Agora não” do bloco da Home fica em `localStorage` (`jr.whatsapp.homeCard.dismissed.<userId>`); a API só
  registra decisões.
- Números de telefone no texto do paciente usam espaço sem quebra e *word joiner* depois do hífen
  (`unbreakablePhone`) para não quebrar “4000-1234” em cartões estreitos.
- Testes (Vitest + Testing Library, `fetch` com tabela de rotas em `test/render.tsx`): `i18n.test.ts`
  (toda chave usada existe), `lib/format.test.ts`, `settings/draft.test.ts`, `settings/settingsPage.test.tsx`
  (credenciais, erros da Meta, Meta fora do ar, verify token, DESCONECTAR, simulador, modelos, salvar
  configurações, sem permissão, painel da plataforma), `staff/staff.test.tsx` (faixa nos estados de janela,
  realtime, contraste da faixa, envio de modelo, consentimento, convite pelo WhatsApp, fila, lembrete da agenda) e `patient/patient.test.tsx`
  (Conta, 409 de versão, Home, convite). No core: `pages/staff/Patients.test.tsx` (`?novo=1&nome=&telefone=`).

## Limitações conhecidas

- Formatos da Graph API seguidos pela documentação pública até dez/2026; a leitura dos webhooks é
  tolerante (campos desconhecidos ignorados, opcionais tratados como ausentes, BSUID lido de
  `messages[].from_user_id` ou `contacts[].user_id`). Não foi validado contra a Meta real neste ambiente.
- Sem coexistência (número no app WhatsApp Business) e sem Embedded Signup nesta versão (modo manual).
- `markRead` não envia indicador de digitação.
- Web: o compromisso do modelo de lembrete só pode ser escolhido entre os 10 próximos; o item “A identificar”
  aparece no menu assim que o módulo é ligado, mesmo antes de conectar (a fila fica vazia); as palavras de
  saída são configuráveis, mas os textos para o paciente citam “PARAR”.
