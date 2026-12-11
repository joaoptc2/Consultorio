# Módulo `chat` — Mensagens (API e Web)

Complementa `docs/MODULES.md → Módulo chat` (o contrato) com o que foi implementado na API. Código em
`apps/api/src/modules/chat/`, DTOs em `packages/shared/src/dto/chat.ts` (tudo prefixado `Chat`/`CHAT_`).

## Visão geral

- Uma conversa por paciente (`chat_conversations`, único por `tenant_id + patient_id`), atendida pela equipe.
- Toda mensagem fica em `chat_messages`, qualquer que seja o canal. Hoje só existe o canal `app` (a PWA).
- Rotas em `/api/m/chat` (guard do core: sessão + módulo ligado → `403 MODULE_DISABLED`).
- Permissões: `chat.self` (paciente), `chat.read` / `chat.reply` / `chat.assign` (admin, médico, equipe) e
  `chat.quick_replies.manage` (só admin).

## Modelo de dados (`migrations/0000_init.sql`, `0001_delivery_status.sql`)

| Tabela | Observações |
| --- | --- |
| `chat_conversations` | Campos do contrato + `assigned_at`, `last_patient_message_at`, `last_staff_message_at` (para “aguardando resposta”), `auto_reply_at` (janela de 12h), `closed_at`, `closed_by`, `updated_at`. Índices `(tenant_id, last_message_at desc, id desc)` e `(tenant_id, assigned_to)`. |
| `chat_messages` | Campos do contrato + `kind` (`message`/`auto_reply`), `external_id` (id no provedor externo), `client_id` (idempotência do envio, único por conversa), `metadata` (jsonb), `deleted_by`, `delivery_status`/`delivery_updated_at`/`delivery_error` (entrega pelo canal externo; `0001`, com check dos valores e índice único `(tenant_id, channel, external_id)` quando `external_id` não é nulo). `created_at` usa `clock_timestamp()` (microssegundos) e os cursores carregam essa precisão. |
| `chat_message_files` | `(message_id, file_id)`, `position`; um arquivo só pode estar em uma mensagem. |
| `chat_quick_replies` | `title`, `body`, `sort_order` (campo `order` no DTO), `created_by`. Máx. 100 por clínica. |

## Configurações (`ChatSettingsSchema`)

| Chave | Padrão | Notas |
| --- | --- | --- |
| `teamName` | `''` | Vazio → “Equipe {nome da clínica}”. |
| `teamInitials` | `''` | Vazio → iniciais do nome da clínica (“Fadel Clinic” → “FC”). Máx. 3. |
| `businessHoursLabel` | `''` | Vazio → gerado de `businessHours` (“Seg a sex, 8h às 18h”). |
| `businessHours` | seg–sex 08:00–18:00 | `{ sun..sat: [{ start: 'HH:MM', end: 'HH:MM' }] }`, fim exclusivo, fuso da clínica, até 4 intervalos por dia. |
| `outOfHoursAutoReply` | texto padrão | `''`/`null` desliga. Aceita `{horario}` e `{equipe}`. |
| `whatsappNotice` | `null` | Banner da tela do paciente. |
| `allowAttachments` | `true` | Anexos (imagem/PDF) para paciente e equipe. |
| `notifyRoles` | `['admin', 'staff']` | Quem é avisado de mensagem do paciente quando a conversa não tem responsável. |

Todas são editáveis pela clínica. Configurações públicas (bootstrap): `teamName`, `teamInitials`,
`businessHoursLabel` (já resolvido), `whatsappNotice`, `allowAttachments`. Nome e iniciais com fallback já
resolvido vêm em `GET /me/conversation → team`.

## Regras implementadas

- **Rótulos**: equipe para o paciente = “{primeiro nome} · {cargo}”; médico = nome completo (“Dr. Samir
  Fádels”); mensagens `system` = nome da equipe. `senderShortName` (“Dr. Samir”, “Ana”) para a visão da equipe.
- **Não lidas**: paciente = mensagens `staff`/`system` depois de `patient_last_read_at`; equipe = mensagens do
  paciente depois de `staff_last_read_at` (marcador compartilhado pela equipe). Enviar mensagem marca como lido
  para quem enviou. Ler a conversa também marca como lidas as notificações `chat.*` dela no sino.
- **Aguardando resposta**: conversa aberta cuja última mensagem do paciente é posterior à última da equipe
  (resposta automática e mensagens `system` não contam como resposta).
- **Fora do horário**: job `chat.auto-reply` após mensagem do paciente; envia `system`/`auto_reply` se o horário
  de recebimento (fuso da clínica) estiver fora de `businessHours`, se ninguém da equipe respondeu nesse meio
  tempo e se não houve resposta automática nas últimas 12h (reserva atômica de `auto_reply_at`). Sem push.
- **Notificações** (job `chat.notify`, assíncrono): mensagem do paciente → responsável (se ativo) ou
  `notifyRoles`; mensagem da equipe/sistema → adaptador do canal (`app` = sino + Web Push, `url: /mensagens`,
  `tag: chat-<conversa>`). Se o outro lado já leu a mensagem quando o job roda, o sino/push do canal `app` é
  pulado. Encaminhar (`assign`) notifica o novo responsável (`chat.assigned`), exceto se ele mesmo se atribuiu.
- **Mensagens de outros módulos**: `ctx.services.get('chat').postMessage(...)` (agenda etc.). Corpo
  sanitizado e cortado em 4000; `403 MODULE_DISABLED` se o chat estiver desligado; paciente desativado → `409`.
- **Envio**: corpo sanitizado (controle/zero-width removidos, quebras normalizadas). `clientId` opcional torna o
  envio idempotente (repetição → `200` com a mesma mensagem). Limite de 60 envios/min por usuário.
- **Anexos**: upload pelo core (`POST /api/files`, `purpose: 'chat.attachment'`, `patientId` = paciente da
  conversa; a equipe precisa enviar `patientId`). O arquivo precisa ter sido enviado por quem manda a mensagem.
- **Apagar**: só o autor, até 24h; exclusão lógica (`body: ''` e `deletedAt` no DTO, evento
  `chat:message:updated`, auditado). Prévia vira “Mensagem apagada” se era a última.
- **Fechar/reabrir**: mensagem do paciente reabre a conversa. Por padrão a caixa lista só abertas.
- **Subtítulo** (“Mastopexia com prótese · Dr. Samir”): via `ctx.services.get('journey').getPatientSummaries`
  somente quando o journey está ligado; falhas viram `null`.
- **Auditoria**: `chat.conversation.view` (primeira página de mensagens aberta pela equipe),
  `chat.conversation.assign`, `chat.conversation.close|reopen`, `chat.message.delete`, `chat.quick_reply.*`.

## API (`/api/m/chat`)

Paciente (`chat.self`):

| Rota | Corpo/consulta → resposta |
| --- | --- |
| `GET /me/conversation` | → `ChatPatientConversation` (cria se não existir) |
| `GET /me/messages?before=&limit=` | → `ChatMessagePage` (`items` do mais antigo ao mais novo; `nextCursor` para as anteriores) |
| `POST /me/messages` | `ChatSendMessageBody { body, fileIds?, clientId? }` → `201 ChatMessage` (`200` se repetido) |
| `DELETE /me/messages/:messageId` | → `ChatMessage` apagada |
| `POST /me/read` | → `ChatReadResponse { ok, readAt, unreadCount }` |
| `GET /me/unread-count` | → `{ count }` |

Equipe:

| Rota | Permissão | Corpo/consulta → resposta |
| --- | --- | --- |
| `GET /conversations?filter=all\|unread\|awaiting\|mine&q=&status=open\|closed\|all&cursor=&limit=` | `chat.read` | → `ChatConversationListResponse` |
| `GET /conversations/:id` | `chat.read` | → `ChatConversationDetail` |
| `GET /conversations/:id/messages?before=&limit=` | `chat.read` | → `ChatMessagePage` |
| `POST /conversations/:id/messages` | `chat.reply` | `ChatSendMessageBody` → `201 ChatMessage` |
| `DELETE /conversations/:id/messages/:messageId` | `chat.reply` | → `ChatMessage` |
| `POST /conversations/:id/read` | `chat.read` | → `ChatReadResponse` |
| `POST /conversations/:id/assign` | `chat.assign` | `{ userId: uuid \| null }` → `ChatConversationSummary` |
| `POST /conversations/:id/close` · `/reopen` | `chat.reply` | → `ChatConversationSummary` |
| `GET /patients/:patientId/conversation` | `chat.read` | → `ChatConversationDetail` (cria se não existir) |
| `GET /unread-count` | `chat.read` | → `{ count, conversations }` |
| `GET /stats` | `chat.read` | → `ChatStats { awaitingReply, byChannel, unreadConversations, unreadMessages, openConversations, mine }` |
| `GET /quick-replies` | `chat.reply` | → `{ items: ChatQuickReply[] }` |
| `POST /quick-replies` | `chat.quick_replies.manage` | `{ title, body }` → `201 ChatQuickReply` |
| `PATCH /quick-replies/:id` | `chat.quick_replies.manage` | `{ title?, body? }` → `ChatQuickReply` |
| `PUT /quick-replies/order` | `chat.quick_replies.manage` | `{ ids }` (todas, uma vez cada) → `{ items }` |
| `DELETE /quick-replies/:id` | `chat.quick_replies.manage` | → `{ ok: true }` |

## Tempo real (Socket.IO)

| Evento | Direção | Payload |
| --- | --- | --- |
| `chat:message` | servidor → paciente e `t:<tenant>:staff` | `ChatMessageEvent` (`conversation` resumida só na sala da equipe) |
| `chat:message:updated` | idem | `ChatMessageEvent` (mensagem apagada ou status de entrega alterado — `message.delivery`) |
| `chat:read` | servidor → paciente e equipe | `ChatReadEvent { conversationId, patientId, reader, userId, readAt }` |
| `chat:conversation` | servidor → equipe | `ChatConversationEvent { change: assigned\|closed\|reopened\|read, conversation }` |
| `chat:typing` | cliente → servidor | `{ conversationId?, typing }` (paciente omite o id; equipe envia) |
| `chat:typing` | servidor → cliente | `ChatTypingEvent`; para o paciente sem identidade (`userId/name: null`), para a equipe com `name` |

`typing: true` é limitado a um repasse a cada 2 s por socket/conversa; `typing: false` sempre passa.

## Serviço, eventos e jobs

- `ctx.services.provide('chat')`: `postMessage`, `getUnreadForPatient`, `getConversationIdForPatient`,
  `registerChannel`, `receiveInbound`, `setDeliveryStatus`.
- Eventos `chat.message.created { tenantId, conversationId, messageId, patientId, senderType }` e
  `chat.conversation.read { tenantId, conversationId, patientId, readBy, at }` (equipe marcou como lida e algo mudou).
- Jobs: `chat.notify` (3 tentativas, backoff) e `chat.auto-reply` (singleton por conversa).

## Canais externos (WhatsApp e outros)

`channels.ts` reexporta o contrato de `core/services/contracts.ts` (`ChannelAdapter`, `ChannelOutboundMessage`,
`ChannelSendResult`) e mantém o `ChannelRegistry`: `app` é fixo (só o sino/push), `register()` recusa `app`,
`external(channel)` devolve o adaptador registrado ou `null`. Um módulo de canal (ex.: `whatsapp`) não importa
este módulo: usa `ctx.services.get('chat')`.

- **Saída** (`deliverNotifications`, job `chat.notify`): para mensagem da equipe/sistema com `channel ≠ app` e
  sem status, chama `adapter.send({ tenantId, conversationId, patient: { id, name, phone, phoneE164 }, message
  (ChatMessage com anexos), title, preview, readByPatient })`. Resultado → `setDeliveryStatus` (sem adaptador = `skipped`
  `no_adapter`; exceção = `failed` `adapter_error`; `externalId` sem `status` = `sent`). Depois manda o sino/push do
  app, a menos que `suppressAppNotification` ou o job tenha `app: false` (resposta automática numa conversa
  externa). Uma nova tentativa manual do job reenvia o sino, mas não reenvia pelo canal (status já gravado).
- **Canal da mensagem**: equipe com `via: 'auto'` usa o canal da conversa; `via: 'app'` grava `app`.
  `postMessage({ notify, external })`: `external` padrão = `notify`; `false` → canal `app` (dá para ligar o
  status depois com `setDeliveryStatus({ messageId, externalId })` se o canal mandar por conta própria, ex.: um
  modelo aprovado).
- **Entrada**: `receiveInbound(tenantId, { patientId, body, fileIds?, externalId?, clientId?, channel })` →
  `{ conversationId, messageId, created }`. Mesmo caminho do `POST /me/messages` (`receivePatientMessage`): muda o
  canal da conversa, reabre, notifica a equipe e agenda a resposta automática. Duplicado por `externalId` (pré-checagem
  + índice único) devolve a mensagem existente com `created: false`. Erros: 404 paciente, 409 `PATIENT_DISABLED`,
  `MODULE_DISABLED` sem o chat.
- **Status**: `setDeliveryStatus(tenantId, { channel, messageId?, externalId?, status, at?, reason?, error? })` →
  `{ messageId, conversationId, status, changed } | null`. `null` = mensagem não encontrada ou do paciente.
  Atualização condicional por posto (`DELIVERY_STATUS_RANK`: queued 0, skipped 1, sent 2, delivered 3, read 4,
  failed 5), então webhooks fora de ordem não regridem o status. `externalId` já usado por outra mensagem → 409
  `EXTERNAL_ID_IN_USE`.
- **Anexos**: `filePurposes['chat.attachment'].allowedMimes = CHAT_ATTACHMENT_MIME` (imagens, PDF, áudio
  ogg/mpeg/mp4/aac/amr e vídeo mp4/3gpp). O canal salva mídia recebida com `ctx.files.save({ purpose:
  'chat.attachment', allowedMimes: CHAT_ATTACHMENT_MIME, ... })`.

## Dados de demonstração

`seedDemo` (Clínica Fadel): 5 respostas rápidas e as conversas do protótipo (Mariana, Carla, Juliana, Beatriz,
Fernanda) com horários relativos ao dia da carga no fuso da clínica — 5 aguardando resposta, 3 com mensagens
não lidas pela equipe (Carla, Juliana, Beatriz). Nada fica no futuro: se a carga roda cedo, a conversa é
deslocada para terminar 2 min antes. Tudo pelo canal `app`.

## Web (`apps/web/src/modules/chat/`)

Registro em `index.tsx` (`defineWebModule`). Todas as telas são carregadas sob demanda; textos em `i18n.ts`
(chaves `chat.*`, cobertas por teste que acusa chave faltando ou sem uso).

| Superfície | Onde | O que faz |
| --- | --- | --- |
| Aba do paciente "Mensagens" | `patient.tabs` (ordem 20) | Badge = mensagens da equipe não lidas (`GET /me/unread-count`). |
| `/mensagens` | `patient/PatientChatPage.tsx` | Tela cheia (`hideTabBar`, `fullBleed`): cabeçalho escuro com voltar, iniciais e nome da equipe e horário (`subtitle` da API); faixa do WhatsApp (se ligada); separadores de dia; bolhas com "Nome · Cargo" e anexos (miniaturas de imagem e chips de PDF); composer com clipe, campo em pílula e botão redondo. Envio otimista com repetir em caso de falha, rolagem infinita para cima, tempo real, marca como lida (com debounce) e indicador "digitando". |
| Bloco da Home | `patient.homeSections` | Só aparece quando há mensagens não lidas. |
| Menu "Mensagens" da equipe | `staff.nav` (`chat.read`) | Badge = conversas com mensagem não lida pela equipe. |
| `/painel/mensagens/*` | `staff/InboxPage.tsx` | Três colunas: lista (busca e menu de filtros com contagens, pílula do filtro ativo), conversa (chips de resposta rápida com `{nome}` preenchido, "Responder como {nome} · {cargo}", encerrar e reabrir) e coluna do paciente (`Slot patient.summary`, `Slot patient.actions`, "Encaminhar ao médico", abrir ficha). Abaixo de `xl` a coluna do paciente vira Sheet; no celular a lista e a conversa ficam empilhadas (`/painel/mensagens/:id`, `/painel/mensagens/:id/paciente`). |
| KPI "Mensagens sem resposta" | `staff.dashboardStats` (ordem 40) | `GET /stats`. |
| Ação "Abrir conversa" | slot `patient.actions` | Some dentro da própria caixa de entrada. |
| Aba "Mensagens" da ficha | `staff.patientTabs` | Conversa compacta do paciente (`GET /patients/:id/conversation` cria se não existir). |
| `/painel/configuracoes/mensagens` | `settings/ChatSettingsPage.tsx` | Respostas rápidas (CRUD e ordem, `chat.quick_replies.manage`) e configurações do módulo (`clinic.settings.manage`): nome da equipe, horário de atendimento por dia, aviso do WhatsApp e resposta automática fora do horário. Salva só o que mudou, valida antes de enviar e leva o foco ao primeiro erro (local ou da API). |
| Painel da plataforma | `platform.settingsPanel` | Edição das configurações do chat de uma clínica pelo superadmin. |

Dados e tempo real:

- Chaves TanStack sempre `['chat', ...]` (`chatKeys` em `api.ts`); caminhos via `moduleApi('chat', ...)`.
- Configurações lidas e gravadas pelas rotas do core (`GET /api/admin/modules`, `PUT /api/admin/modules/chat/settings`);
  equipe para encaminhamento em `GET /api/staff`; anexos sobem por `POST /api/files` (`purpose: chat.attachment`).
- Eventos `CHAT_SOCKET_EVENTS` (`message`, `messageUpdated`, `read`, `typing`, `conversation`) atualizam o cache
  direto; após reconexão as consultas do chat são revalidadas.
- Fora das telas do chat, os hooks dos badges (sempre montados no menu/barra de abas) marcam como velhas
  (`markUnobservedStale`, sem refazer a busca) as listas e conversas em cache que nenhuma tela observa. Assim, ao
  voltar para Mensagens dentro do `staleTime`, a tela busca de novo e mostra (e marca como lido) o que chegou
  enquanto o usuário estava em outra página.
- Um evento aplicado enquanto a mesma consulta está sendo buscada reinicia essa busca (`restartIfFetching`),
  para que a resposta, montada antes do evento, não apague a mensagem recém-inserida.
- Módulo desligado (ex.: Clínica Aurora): nada é registrado no menu, nas abas, no KPI ou nos slots, e a API
  responde `403 MODULE_DISABLED`.

Testes em `*.test.ts(x)` ao lado do código (Vitest + Testing Library, socket simulado em `test/render.tsx`).
Capturas de tela da verificação em `docs/screenshots/chat/`.
