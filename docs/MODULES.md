# Módulos — especificação funcional

Leia `docs/ARCHITECTURE.md` antes (contratos de módulo, eventos, serviços, slots, testes). Telas de
referência em `docs/prototype/*.png`. Este arquivo descreve **o que** cada módulo faz; as seções
“Como estender” no fim explicam como criar um módulo novo.

---

## Módulo `journey` — Jornada do paciente

Dono do “caso cirúrgico”: procedimento, cirurgião, data da cirurgia, etapas da jornada, orientações
(checklists pré e pós-operatórias), exames exigidos e envio de exames/fotos pelo paciente.

### Modelo de dados (`journey_*`)
- `journey_procedures` — catálogo da clínica: name, description, default_template_id, active.
- `journey_templates` — modelos de jornada: name, description. Conteúdo:
  - `journey_template_stages` — order, title, description, kind (`milestone`|`exams`|`surgery`|`appointment`|`post_op`),
    `offset_days` relativo à cirurgia (negativo antes; null = sem data automática).
  - `journey_template_tasks` — orientações: phase (`pre`|`post`), order, kind (`check`|`reading`|`upload`),
    title, description (curta), content (markdown, para `reading`), estimated_minutes, `due_offset_days`
    (relativo à cirurgia), required (bool), upload_category (para `upload`, ex. foto de curativo).
  - `journey_template_exams` — exames exigidos: name (Hemograma, Coagulograma, Glicemia, ECG), instructions, required.
- `journey_cases` — o caso do paciente: patient_id, procedure_id, procedure_name (cópia), surgeon_id (user),
  status (`evaluation`|`pre_op`|`surgery_scheduled`|`post_op`|`completed`|`cancelled`), surgery_at (nullable = “A definir”),
  admission_time (texto “06:00” ou timestamp), location (texto, ex. nome do hospital), next_step_note (texto livre da equipe),
  started_at, completed_at. Um paciente pode ter vários casos; **um ativo** por vez é o “caso atual”.
- `journey_case_stages` — instâncias copiadas do modelo (editáveis por paciente): order, title, description, kind,
  due_at (calculado a partir de surgery_at + offset ou definido manualmente), status (`upcoming`|`current`|`done`|`skipped`), completed_at.
- `journey_case_tasks` — instâncias das orientações: phase, order, kind, title, description, content, estimated_minutes,
  due_at, required, upload_category, completed_at, completed_by, attachments (via `journey_case_task_files`).
- `journey_case_exams` — exames do caso: name, instructions, required, status (`pending`|`submitted`|`approved`|`rejected`),
  rejection_reason, submitted_at, reviewed_at, reviewed_by; arquivos em `journey_case_exam_files` (file_id).

Criar um caso a partir de um procedimento/modelo **copia** etapas, tarefas e exames para o caso. Alterar
`surgery_at` recalcula `due_at` de etapas/tarefas com offset (exceto as editadas manualmente — flag `manual_date`).

### Regras
- Fase exibida (badge) — calculada (`getCasePhase`):
  - sem `surgery_at` e status `evaluation` → “Avaliação feita” (info)
  - antes da cirurgia: se há exame obrigatório não aprovado/enviado ou tarefa obrigatória pendente vencida →
    “Pré · exames pendentes” (accent); senão “Pré · tudo pronto” (success)
  - dia da cirurgia → “Cirurgia hoje”
  - depois: “Pós · Nº dia” (neutro), N = dias desde a cirurgia no fuso do tenant (dia da cirurgia = dia 0)
  - `completed` → “Alta”
- “Próximo passo” (tabela da equipe): `next_step_note` se preenchido; senão calculado (ex.: “Cobrar Hemograma e
  Coagulograma”, “Revisar 2 exames enviados”, “Agendar data da cirurgia”).
- Paciente marca/desmarca tarefas `check`; `reading` conclui com “Li e entendi”; `upload` conclui ao enviar arquivo.
- Envio de exame: paciente escolhe o exame pendente e anexa 1+ arquivos (imagem/PDF, câmera no celular) →
  status `submitted` → notificação para a equipe → equipe aprova ou recusa com motivo → paciente notificado.
- Etapa `exams` mostra progresso “2 de 4 enviados”; etapa atual = primeira não concluída.
- Status do caso avança automaticamente: `pre_op` quando há data; `post_op` após a data da cirurgia
  (job diário + na leitura); a equipe pode alterar manualmente.
- Lembretes (job): tarefas com `due_at` amanhã ainda pendentes → push ao paciente (uma vez).

### API (`/api/m/journey`)
Paciente: `GET /me/current` (caso atual completo: hero, pendências “Para fazer agora”, timeline, contadores),
`GET /me/tasks?phase=pre|post`, `POST /me/tasks/:id/complete`, `POST /me/tasks/:id/uncomplete`,
`GET /me/exams`, `POST /me/exams/:id/files` (fileIds já enviados via `/api/files`, purpose `journey.exam`).
Equipe: `GET /cases?status=&q=&sort=surgery_at` (lista “Pacientes em acompanhamento” com fase e próximo passo),
`GET /patients/:patientId/cases`, `POST /cases` (de procedimento/modelo), `GET/PATCH /cases/:id`,
CRUD de etapas/tarefas/exames do caso, `POST /cases/:id/exams/:examId/review` (`approve`|`reject`),
`GET /stats` (exames pendentes de pacientes com cirurgia em até N dias, etc.).
Admin (permissão `journey.templates.manage`): CRUD de procedimentos e modelos (com etapas/tarefas/exames).
Serviço exportado (`ctx.services.provide('journey', ...)`): `getPatientSummary(tenantId, patientId)` →
`{ procedureName, surgeonName, surgeryAt, phaseLabel, phaseTone, pendingLabel | null }`, `getCurrentCase(...)`.
Escuta `agenda.appointment.changed`: se o agendamento for `surgery` e estiver ligado a um caso (`caseId`)
ou ao paciente com caso ativo sem data, atualiza `surgery_at`, `location` e recalcula datas.
Emite `journey.case.updated`, `journey.exam.submitted`.

### Web
- Paciente **Início** (`homeSections`): (1) cabeçalho “Olá, {primeiro nome}” + título por fase
  (“Sua cirurgia está **chegando.**” / “Hoje é o grande dia.” / “Boa recuperação.” / “Vamos planejar sua cirurgia.”);
  (2) card escuro do procedimento: rótulo PROCEDIMENTO, nome, cirurgião, contagem regressiva “8 DIAS”
  (ou “Pós · 6º dia”), Data / Internação / Local; (3) “Para fazer agora” com contador “2 pendências” e ações
  (“Enviar” abre o fluxo de exames; “Abrir” abre a leitura); (4) “Sua jornada” — timeline vertical com
  check (feito), anel accent (atual) e pontos (próximas), data à direita (“14 nov”, “até 11 dez”).
- Paciente **Orientações** (aba, ícone `SquareCheck`, rota `/orientacoes`): subtítulo com o procedimento em caixa
  alta, título “Orientações”, segmented control “Antes da cirurgia | Pós-operatório”, card de progresso
  “Preparação 3 de 6”, lista de cards com checkbox (concluída = riscada), leitura em *sheet* com markdown.
  Rota `/orientacoes/exames` para envio de exames.
- Equipe: painel “Pacientes em acompanhamento” (dashboardPanels, área main; colunas Paciente/Procedimento/
  Cirurgia/Fase/Próximo passo, ordenado pela data da cirurgia); KPI “Exames pendentes”; aba “Jornada” na ficha do
  paciente (criar caso, editar data/local/cirurgião/próximo passo, etapas, tarefas, revisar exames com preview
  de imagem/PDF); configurações `/painel/configuracoes/jornada` (procedimentos e modelos).
- Slot `patient.summary`: Procedimento · Cirurgião / Cirurgia / Fase / Pendência (em accent).
- Seed: modelo “Mastopexia com prótese” com orientações do protótipo (Enviar todos os exames; Suspender
  anti-inflamatórios; Parar de fumar; Comprar o sutiã cirúrgico; Jejum de 8 horas; Combinar um acompanhante;
  + pós-operatório), exames Hemograma, Coagulograma, Glicemia, ECG; casos dos pacientes do protótipo
  (Mariana 17 dez pré exames pendentes; Juliana 15 dez pré tudo pronto; Carla pós 6º dia; Beatriz pós 19º dia;
  Fernanda avaliação feita) — datas **relativas à data atual do seed** para a demo sempre fazer sentido.

---

## Módulo `chat` — Mensagens

Conversa do paciente com a equipe da clínica (uma conversa por paciente, atendida pela equipe), em tempo real.

### Modelo de dados (`chat_*`)
- `chat_conversations` — patient_id (único por tenant), channel (`app` | `whatsapp`), status (`open`|`closed`),
  assigned_to (user, opcional — “Encaminhar ao médico”), last_message_at, last_message_preview, last_message_sender_type,
  patient_last_read_at, staff_last_read_at.
- `chat_messages` — conversation_id, sender_type (`patient`|`staff`|`system`), sender_id, body (texto, até 4000),
  channel, external_id (único por tenant + canal quando presente), delivery_status (`queued`|`sent`|`delivered`|
  `read`|`failed`|`skipped`, null = só app), delivery_updated_at, delivery_error (jsonb `{ reason?, code?, title?,
  detail? }`), created_at, edited_at (opcional), deleted_at (opcional). Anexos em `chat_message_files` (file_id):
  imagens, PDF, áudio e vídeo (`CHAT_ATTACHMENT_MIME`).
- `chat_quick_replies` — title (“Lembrete de exames”), body, order. CRUD pelo admin.
- Settings (`settingsSchema`): `teamName` (“Equipe Fadel”), `teamInitials` (“FC”), `businessHoursLabel`
  (“Seg a sex, 8h às 18h”), `businessHours` (por dia da semana), `outOfHoursAutoReply` (texto|null),
  `whatsappNotice` (texto|null — banner “Os avisos também chegam no seu WhatsApp.”), `allowAttachments`.

### Regras
- Mensagens da equipe aparecem para o paciente com rótulo “{nome} · {cargo}” (ex.: “Ana · Atendimento”,
  “Dr. Samir Fádels”). O paciente fala “com a equipe”.
- Tempo real (Socket.IO): `chat:message` para a sala do paciente e `t:<tenant>:staff`; `chat:read`; `chat:typing`
  (opcional). Push para o paciente quando não está com o app aberto (sempre enviar push; o SW decide exibir) e
  para a equipe (ou só para `assigned_to`, se houver).
- Não lidas: para o paciente = mensagens da equipe após `patient_last_read_at`; para a equipe = mensagens do
  paciente após `staff_last_read_at`. Badges na aba Mensagens (paciente) e no menu (equipe).
- “Mensagens sem resposta” (KPI) = conversas abertas cuja última mensagem é do paciente.
- Fora do horário: se `outOfHoursAutoReply`, envia mensagem `system` uma vez a cada 12h.
- Paginação por cursor (mais antigas ao rolar para cima). Sanitizar texto (render como texto puro, links clicáveis).
- Auditoria: leitura de conversa pela equipe.

### API (`/api/m/chat`)
Paciente: `GET /me/conversation` (cria se não existir), `GET /me/messages?before=`, `POST /me/messages`
(`{ body, fileIds? }`), `POST /me/read`, `GET /me/unread-count`.
Equipe: `GET /conversations?filter=all|unread|awaiting|mine&q=`, `GET /conversations/:id/messages?before=`,
`POST /conversations/:id/messages`, `POST /conversations/:id/read`, `POST /conversations/:id/assign` (`{ userId|null }`
→ notifica o médico), `POST /conversations/:id/close|reopen`, `GET /patients/:patientId/conversation`,
`GET /unread-count`, `GET /stats` (`{ awaitingReply, byChannel }`). Admin: CRUD `/quick-replies`.
Serviço: `postMessage(tenantId, { patientId, body, senderType: 'staff'|'system', senderId?, notify?, external? })`,
`getUnreadForPatient(...)`, `registerChannel(adapter)`, `receiveInbound(tenantId, input)`,
`setDeliveryStatus(tenantId, input)`. Emite `chat.message.created` e `chat.conversation.read`.
`POST /conversations/:id/messages` aceita `via: 'auto'|'app'` (padrão `auto`).

### Canais externos (contrato para o módulo `whatsapp`)
- O chat continua dono de conversas e mensagens; o módulo do canal é dono do provedor. Ele registra um
  `ChannelAdapter { channel, send(message) }` com `chat.registerChannel()` (o canal `app` é reservado) e o
  adaptador **deve** checar se o canal está ligado/conectado no tenant (senão devolve `{ status: 'skipped',
  reason: 'not_connected' }`).
- Regra de entrega (job `chat.notify`, uma vez por mensagem): mensagem da equipe/sistema numa conversa cujo
  `channel ≠ app` sai **primeiro** pelo adaptador do canal e **também** gera o sino/push do app, salvo se o
  adaptador responder `suppressAppNotification: true`. Sem adaptador registrado → `skipped`/`no_adapter`;
  adaptador que lança erro → `failed`/`adapter_error`. `send` devolve `{ status?, externalId?, reason?, error?,
  suppressAppNotification? }`; sem `status`, `externalId` presente vale `sent`.
- `via: 'app'` (switch “Responder só pelo app” na conversa) grava a mensagem com canal `app`: nada sai pelo canal
  externo. Resposta automática fora do horário numa conversa externa sai só pelo canal (sem sino).
  `postMessage({ external })` usa `notify` como padrão; com `external: false` a mensagem fica no canal `app`.
- Entrada: `receiveInbound(tenantId, { patientId, body, fileIds?, externalId?, clientId?, channel })` cria a
  mensagem do paciente (mesmas regras do `POST /me/messages`: muda o canal da conversa, reabre, avisa a equipe,
  resposta automática). Idempotente por `externalId` (`created: false` na repetição). Recusa paciente desativado
  (409 `PATIENT_DISABLED`) e tenant sem o chat (`MODULE_DISABLED`).
- Status: `setDeliveryStatus(tenantId, { channel, messageId | externalId, status, at?, reason?, error? })` só
  avança (`queued` < `skipped` < `sent` < `delivered` < `read` < `failed`), ignora mensagens do paciente, liga o
  `externalId` à mensagem quando chamado com os dois, devolve `changed` e emite `chat:message:updated`
  (`ChatMessage` com `delivery`) para a sala do paciente e da equipe. `error` aceita `{ code, title, detail }` do
  provedor (cortados em tamanho seguro).
- Web: bolha com marcador do canal (“Mensagem pelo WhatsApp”; não aparece em mensagem da equipe que não saiu pelo
  canal — `skipped` — nem, para o paciente, nas que falharam), tiques de entrega só para a equipe (relógio,
  ✓, ✓✓, ✓✓ azul, “Falhou” com o motivo e o código no `title` e no texto para leitor de tela, “Só no app”), players
  `<audio>`/`<video>` para anexos de mídia e slot `chat.thread.banner` acima do composer (o contêiner some quando a
  contribuição não renderiza nada). “Responder só pelo app” só aparece com o módulo do canal ligado.

### Web
- Paciente `/mensagens` (aba, ícone `MessageCircle`, badge de não lidas): cabeçalho escuro com voltar, avatar com
  iniciais (ou logo), nome da equipe e horário; banner do WhatsApp (se configurado); separadores de dia (“HOJE”,
  “ONTEM”, data); bolhas (equipe à esquerda em branco com rótulo do remetente; paciente à direita em `primary`);
  horário sob a bolha; composer com clipe (anexo), campo pílula “Escreva sua mensagem” e botão enviar redondo.
  Teclado iOS: composer acima do teclado, `safe-area-inset-bottom`.
- Equipe `/painel/mensagens` (nav, badge): 3 colunas — lista (avatar iniciais, nome, prévia, hora, tag de canal
  “App”/“WhatsApp”, ponto de não lida; filtros), conversa (cabeçalho com nome + slot `patient.summary` compacto +
  tag “Via app”, bolhas — equipe à direita em `primary` com “Ana · 09:22”, paciente à esquerda), chips de respostas
  rápidas, composer “Responder como {nome} · {cargo}”; coluna direita “PACIENTE” com slot `patient.summary` e
  `patient.actions` + “Encaminhar ao médico”. Em telas pequenas vira navegação em pilha.
- KPI “Mensagens sem resposta” (dashboardStats), slot `patient.actions` → “Abrir conversa”.
- Configurações `/painel/configuracoes/mensagens`: respostas rápidas, horário, aviso do WhatsApp, resposta automática.
- Seed: conversas do protótipo (Mariana, Carla, Juliana, Beatriz, Fernanda) com mensagens e horários relativos.
- (Histórico) A primeira entrega não tinha WhatsApp: só `channel` e o `ChannelAdapter` com o adaptador `app`. Os
  pontos de extensão para o módulo `whatsapp` estão em “Canais externos” acima.

---

## Módulo `agenda` — Agenda cirúrgica com sincronização Google

Agenda de cirurgias, consultas e retornos por profissional, com confirmação pelo paciente e sincronização
bidirecional com o Google Agenda.

### Modelo de dados (`agenda_*`)
- `agenda_appointment_types` — name (“Cirurgia”, “Primeira consulta”, “Avaliação anestésica”, “Retorno 7 dias”…),
  kind (`surgery`|`consultation`|`return`|`exam`|`other`), default_duration_min, requires_confirmation, active.
  A cor vem do tema por `kind` (eventSurgery/eventConsult/eventReturn).
- `agenda_locations` — name (“Fadel Clinic”, “Hospital X”), address, kind (`clinic`|`hospital`|`other`).
- `agenda_appointments` — patient_id (nullable para bloqueios), professional_id (user is_professional), type_id, kind,
  title, starts_at, ends_at, admission_at (cirurgias), location_id, notes (interno), patient_notes (visível),
  status (`pending_confirmation`|`confirmed`|`reschedule_requested`|`cancelled`|`completed`|`no_show`),
  confirmed_at, case_id (uuid opcional — referência lógica ao caso do journey, **sem FK** entre módulos),
  created_by, google_event_id, google_calendar_id, google_etag, google_synced_at, sync_state (`pending`|`synced`|`error`|`disabled`),
  sync_error, origin (`app`|`google`).
- `agenda_reschedule_requests` — appointment_id, patient_id, message, preferred_periods (texto), status (`open`|`resolved`), resolved_by.
- `agenda_google_connections` — owner_user_id (quem conectou), google_email, refresh_token_enc (AES-256-GCM com
  `APP_ENCRYPTION_KEY`), access_token_enc, token_expires_at, scopes, status (`active`|`revoked`|`error`), last_error.
- `agenda_calendar_links` — professional_id (único por tenant), connection_id, google_calendar_id, google_calendar_name,
  sync_token, channel_id, channel_resource_id, channel_token, channel_expires_at, last_pull_at, last_push_at,
  import_external (bool, padrão true).
- `agenda_external_events` — calendar_link_id, professional_id, google_event_id, title (conforme privacidade),
  starts_at, ends_at, all_day, status. Eventos criados direto no Google aparecem como bloqueios (“Ocupado”).
- Settings: `weekDays` (seg–sáb), `dayStart` (“07:00”), `dayEnd` (“19:00”), `slotMinutes` (30), `reminderHoursBefore`
  ([24]), `googleEventPrivacy` (`full`|`name_and_type`|`type_only`, padrão `type_only`; modos com dados de pacientes exigem
  confirmação do aviso de LGPD por um admin — `googleEventPrivacyAck`, `PUT /google/privacy`), `patientCanReschedule` (true).

### Regras
- Conflito: impedir sobreposição para o mesmo profissional (agendamentos não cancelados + eventos externos), com
  opção explícita “agendar mesmo assim” (`force: true`) para encaixes.
- Paciente vê seus agendamentos futuros (e passados recentes), pode **Confirmar** (`pending_confirmation` → `confirmed`) e
  **Remarcar** (cria `reschedule_request`, status `reschedule_requested`, notifica a equipe e, se o chat estiver ligado,
  posta mensagem na conversa). Pode baixar `.ics` (“Adicionar ao calendário”).
- Lembretes: job agenda envia push (e mensagem no chat, se ligado) X horas antes; pede confirmação quando pendente.
- Emite `agenda.appointment.changed` `{ tenantId, appointmentId, patientId, kind, startsAt, endsAt, admissionAt,
  locationName, professionalId, caseId, status }` em criar/alterar/cancelar.
- “Enviar lembrete no WhatsApp” (painel de detalhe): abre `https://wa.me/<telefone>?text=<mensagem>` com texto pronto
  (alternativa sempre disponível); se o chat estiver ligado, também há “Enviar lembrete pelo app” (chat + push). Com o
  módulo `whatsapp` ligado e opt-in da paciente, o lembrete (automático ou manual) também sai como modelo aprovado
  pela API oficial (evento `agenda.reminder.sent`). A ação principal do painel passa pelo slot
  `agenda.appointment.reminder`: o `whatsapp` troca o link por “Enviar lembrete pelo WhatsApp” (modelo aprovado) quando
  pode enviar, mantendo “Abrir no meu WhatsApp” como alternativa; sem contribuição, fica o link `wa.me`.
  (Histórico: na primeira entrega não havia integração oficial.)

### Sincronização Google (detalhes em `docs/GOOGLE-CALENDAR.md`, escrito por este módulo)
- OAuth 2.0 (escopos `calendar.events` e `calendar.calendarlist.readonly`, `access_type=offline`, `prompt=consent`).
  Um único redirect URI (`GOOGLE_OAUTH_REDIRECT_URL`, em `/api/m/agenda/public/google/callback`) atende todos os
  tenants: o `state` é um JWT assinado `{ tenantId, userId, returnHost, nonce, sessionId }` (10 min). O callback
  redireciona para `https://<returnHost>/painel/configuracoes/agenda?google=finish&code&state` e a página conclui com
  `POST /google/finish` na mesma sessão que iniciou o fluxo (só então o código é trocado).
- Admin conecta uma conta (ex.: agenda da clínica) e/ou cada profissional conecta a própria; depois mapeia
  **profissional → calendário** (lista via `calendarList`).
- **Saída (app → Google)**: criar/alterar/cancelar agendamento enfileira `agenda.google.push` (singleton por
  agendamento) → `events.insert/patch/delete` no calendário do profissional, com `extendedProperties.private`
  `{ jrTenant, jrAppointment }`, título conforme `googleEventPrivacy`, local, horários com timezone do tenant.
  Guarda `google_event_id` e `etag`.
- **Entrada (Google → app)**: `events.watch` por calendário ligado (webhook `POST /api/m/agenda/public/google/webhook`,
  valida `X-Goog-Channel-Token`) → enfileira `agenda.google.pull`. Pull incremental com `syncToken` (em 410,
  ressincroniza de 30 dias atrás em diante). Para cada evento: se tem `jrAppointment` → é nosso: ignorar se o etag é o
  mesmo que gravamos; se cancelado no Google → marcar `cancelled` (e registrar auditoria); se horário mudou → atualizar
  o agendamento e emitir `agenda.appointment.changed`. Se não é nosso → upsert em `agenda_external_events`.
- Cron (pg-boss): pull de todos os calendários a cada 10 min (fallback se o webhook falhar), renovar canais que
  expiram em < 24h, reprocessar `sync_state = error` com backoff.
- Sem `GOOGLE_CLIENT_ID` a agenda funciona sozinha; a UI mostra “Google Agenda não configurado”.
- Toda chamada ao Google passa pela interface `GoogleCalendarGateway` (implementação real + fake para testes).

### API (`/api/m/agenda`)
Paciente: `GET /me/appointments`, `POST /me/appointments/:id/confirm`, `POST /me/appointments/:id/reschedule`,
`GET /me/appointments/:id/ics`.
Equipe: `GET /appointments?from=&to=&professionalId=`, `POST /appointments` (com checagem de conflito),
`GET/PATCH /appointments/:id`, `POST /appointments/:id/cancel`, `POST /appointments/:id/remind`,
`GET /availability?professionalId=&date=`, `GET /professionals`, `GET /types`, `GET /locations`,
`GET /external-events?from=&to=`, `GET /today`, `GET /stats` (`surgeriesNextWeek` por profissional,
`consultationsToday`, `awaitingConfirmation`), `GET /reschedule-requests`, `POST /reschedule-requests/:id/resolve`.
Admin (`agenda.manage`): CRUD tipos e locais; Google: `GET /google/status`, `POST /google/connect` (→ URL de
autorização), `GET /google/connections/:id/calendars`, `PUT /google/links` (profissional→calendário),
`DELETE /google/connections/:id`, `POST /google/sync-now`.

### Web
- Paciente `/agenda` (aba, ícone `Calendar`): rótulo “PRÓXIMOS COMPROMISSOS”, título “Minha agenda”; cards com bloco
  de data (dia grande + mês; cirurgia em bloco escuro), título (“Cirurgia · Mastopexia com prótese”), linha
  “Quinta, internação às 06:00”, local; badge de status (“Aguardando confirmação” accentSoft / “Confirmado” successSoft);
  botões Confirmar (primário) / Remarcar (contorno, abre sheet com mensagem e períodos preferidos); “Adicionar ao calendário”.
- Equipe `/painel/agenda` (nav): período “14 a 19 de dezembro” + título “Agenda”; chip de status do Google
  (“Sincronizado com Google Agenda” / “Sincronizando…” / “Erro de sincronização” / oculto se não configurado);
  “+ Novo agendamento”; filtros em chips (Todos / por profissional); legenda (Cirurgia/Consulta/Retorno);
  grade semanal (colunas seg–sáb, horas 07:00–18:00, dia atual destacado, eventos posicionados por horário com cor
  por tipo, bloqueios externos hachurados “Ocupado”), navegação semana anterior/próxima/hoje; painel de detalhe à direita
  (tipo, paciente, Quando, Profissional, Procedimento, Status + ações: Enviar lembrete no WhatsApp, Abrir conversa
  (slot do chat), Remarcar (editar), Cancelar). Em telas pequenas: visão por dia em lista.
- Diálogo “Novo agendamento”: busca de paciente, tipo, profissional, data, início/fim (duração padrão do tipo),
  internação (cirurgia), local, observações, aviso de conflito com “agendar mesmo assim”.
- Painel “Hoje” (dashboardPanels, área side, link “Ver agenda”); KPIs “Cirurgias na próxima semana”
  (“2 com Dr. Samir · 2 com Dr. Samuel”) e “Consultas hoje” (“3 aguardando confirmação”).
- Configurações `/painel/configuracoes/agenda`: tipos, locais, horários, privacidade dos eventos no Google, conexão
  Google (conectar, status, mapear profissional → calendário, sincronizar agora, desconectar).
- Slot `patient.actions` → “Ver na agenda” / “Novo agendamento”; aba “Agenda” na ficha do paciente.
- Seed: profissionais Dr. Samir Fádels e Dr. Samuel Fadel, anestesista; tipos; locais (“Fadel Clinic”, “[HOSPITAL]”);
  agendamentos do protótipo com datas relativas à data do seed.

---

## Módulo `whatsapp` — WhatsApp oficial (modo manual)
Depende do `chat`. WhatsApp Cloud API da Meta com o **número da própria clínica**: cada clínica cria o próprio app
na Meta e cola as credenciais (modo manual). Detalhes da API em `docs/modules/whatsapp.md`; passo a passo para o
operador em `docs/WHATSAPP.md`; especificação em `docs/specs/whatsapp.md`.
(Histórico: a decisão #6 deixava o WhatsApp fora do escopo inicial; foi substituída pela WA1 em `docs/DECISIONS.md`.)

### Modelo de dados (`whatsapp_*`)
- `whatsapp_accounts` — uma por tenant: mode (`manual`|`demo`), waba_id, phone_number_id (único na plataforma), dados do
  número (nome verificado, qualidade, limite), token e App Secret criptografados, hash do verify token, status
  (`pending`|`active`|`restricted`|`error`|`disconnected`), último erro, datas de webhook/saúde/conexão.
- `whatsapp_contacts` — paciente ↔ wa_id/bsuid/número, nome de perfil, `last_inbound_at` (janela de 24 h).
- `whatsapp_opt_ins` — consentimento imutável (opt_in/opt_out, origem, versão + SHA-256 do texto, IP, user agent, quem registrou).
- `whatsapp_unmatched` — fila de números sem paciente único (candidatos, prévia, contagem, status, vínculo).
- `whatsapp_messages` — metadados de cada mensagem Meta (wamid único, parte, direção, tipo, status, erro, preço);
  conteúdo só enquanto a mensagem está na fila sem paciente.
- `whatsapp_templates` — modelos da WABA (catálogo `jr_*` ou `custom`), status da Meta, motivo de rejeição.

### Regras
- Conectar (admin): valida token, número e WABA na Graph API, inscreve o app nos webhooks e guarda tudo
  criptografado; o verify token aparece uma vez. Webhook por conta, assinado com o App Secret da clínica.
- Recebida: casa o paciente pelo contato ou telefone (com e sem o 9º dígito); um paciente → conversa do chat no canal
  `whatsapp` (mídia baixada para anexos); zero ou vários → fila “A identificar” (página “Números não identificados”; vincular reenvia ao chat).
- Resposta da equipe numa conversa do WhatsApp sai pelo WhatsApp **só dentro da janela de 24 h** desde a última
  mensagem da paciente; fora dela (ou sem conexão/opt-out/telefone) fica no app com o motivo. Ticks de entrega/leitura
  pelos status da Meta; falhas mostram o código e um texto em pt-BR.
- Mensagens iniciadas pela clínica só com **modelo aprovado e opt-in**: lembretes da agenda
  (`appointmentReminders`, ligado), tarefas da jornada (`journeyReminders`, desligado), envio manual da equipe
  (“nova mensagem”, “orientações pendentes”, “lembrete de compromisso”) e convite do app (`inviteViaWhatsapp`, desligado).
  Modelos sem dado clínico (“compromisso”, nunca o procedimento).
- Consentimento: paciente em Conta, no aceite do convite (checkbox desmarcada) ou registrado pela equipe
  (verbal/papel com observação); “PARAR”/“SAIR”/“STOP”/“CANCELAR” registra a saída na hora; trocar o telefone revoga.
- Botões dos modelos emitem `whatsapp.button.reply` (a agenda confirma/remarca).
- Token inválido → conta em erro + aviso aos admins; desligar o módulo ou desconectar devolve tudo ao app.

### API (`/api/m/whatsapp`)
- Admin (`whatsapp.manage`): `GET|PUT|DELETE /account` (DELETE com `?confirm=DESCONECTAR`), `POST /account/verify-token`,
  `POST /account/test`, `GET /templates`, `POST /templates/create`, `POST /templates/sync`.
- Equipe: `GET /patients/:id` (janela, consentimento, modelos), `GET /patients/:id/consents`,
  `POST /patients/:id/consent`, `POST /patients/:id/templates/send`, `POST /patients/:id/invite`, `GET /unmatched`,
  `GET /unmatched/count`, `POST /unmatched/:id/link`, `POST /unmatched/:id/ignore`, `POST /demo/inbound` (só demo).
- Paciente (`whatsapp.self`): `GET|PUT /me/consent`.
- Público: `GET|POST /public/webhook/:accountId` (Meta), `GET /public/consent-text` (página de convite).
- Bootstrap: `{ connected, displayPhone }`. Socket: `whatsapp:unmatched`, `whatsapp:contact`, `whatsapp:account`.

- Paciente: `GET /api/m/whatsapp/patients/:id` também devolve os próximos compromissos (`appointments`, até 10, via
  serviço da agenda) para o modelo de lembrete.

### Web (`apps/web/src/modules/whatsapp`)
- Configurações `/painel/configuracoes/whatsapp` (admin, `editsModuleSettings`): **Número da clínica** — cartão da
  conexão (status, modo, nome exibido, número, qualidade, limite de envio, “Testar conexão”, “Desconectar” com
  `DESCONECTAR` digitado, “Alterar credenciais”), formulário de credenciais (WABA ID, Phone Number ID, token, App
  Secret; segredos salvos aparecem só como “termina em ••1234”; erro da Meta em pt-BR com o código; “Não foi possível
  falar com a Meta” quando a Graph API não responde), cartão do webhook (URL com copiar, verify token mostrado uma vez,
  gerar de novo com confirmação, campos e status), modelos (status/categoria, prévia com rótulos, “Criar modelos na
  Meta”, “Sincronizar”, link de preços), passo a passo com conferência automática e, na conta `demo`, “Simular
  mensagem recebida” (paciente ou número desconhecido). Abaixo, **Como o WhatsApp funciona na clínica**: as 10
  configurações em quatro grupos (respostas, fora da janela, autorização e saída, números desconhecidos).
- Conversa (slot `chat.thread.banner`): faixa com a janela de 24 h (“Janela do WhatsApp aberta até 14:32” verde,
  “Fora da janela de 24h — a mensagem vai pelo app” amarela), para onde vai a próxima resposta (respeita “Responder só
  pelo app”), selo do consentimento, “Enviar modelo” (diálogo só com modelos aprovados, escolha do compromisso, prévia
  preenchida) e “Registrar consentimento” quando falta opt-in. Em conversas do app a faixa só aparece para paciente
  com opt-in (para chamá-la por modelo). Atualiza sozinha quando a janela fecha e com `whatsapp:contact`.
- Fila **A identificar** (`/painel/whatsapp/nao-identificados`, nav com badge ao vivo por `whatsapp:unmatched`,
  permissão `whatsapp.unmatched.manage`): abas Aguardando/Vinculados/Ignorados; “Vincular a paciente” (sugestões pelo
  número + busca; toast com “Abrir conversa”), “Cadastrar paciente” (abre “Novo paciente” com nome e telefone
  preenchidos por `/painel/pacientes?novo=1&nome=&telefone=`), “Ignorar” com confirmação.
- Ficha/painéis do paciente: selo no cabeçalho (`patient.header.badges`: “WhatsApp autorizado”/“sem autorização”/
  “saiu”) e ação `patient.actions` “Consentimento WhatsApp”/“Registrar consentimento WhatsApp” (diálogo com número,
  janela, histórico auditado, registro verbal/termo/outro com observação obrigatória e o texto para ler ao paciente,
  revogação e, para quem tem `patients.invite` e paciente com opt-in, “Enviar convite” pelo modelo `jr_convite` —
  `POST /patients/:id/invite`; as recusas da API, como convite desligado ou acesso já criado, aparecem como vêm).
- Agenda (slot `agenda.appointment.reminder`): “Enviar lembrete pelo WhatsApp” abre o diálogo do modelo
  `jr_lembrete_compromisso` com o compromisso já escolhido; sem conexão, opt-in ou modelo aprovado, a agenda mostra o
  próprio link `wa.me` (que registra o lembrete manual).
- Paciente: bloco na Home (“Quer receber os avisos também pelo WhatsApp?”, uma vez; “Agora não” fica guardado no
  aparelho), seção **WhatsApp** em Conta (`account.sections`, chave com o texto versionado; 409 de versão trocada recarrega
  o texto) e checkbox opcional, desmarcada, na página de convite (`auth.invite.fields`, envia versão + SHA-256 do texto).
- Plataforma (`platform.settingsPanel`): estado vivo da conta (`state` do módulo: conectado ou não, número) e as
  configurações; as credenciais são só da clínica.
- Textos em `i18n.ts` (pt-BR); links da Meta em `lib/links.ts` (fora do i18n por causa da regra de textos sem `docs/`).
- Telas: `docs/screenshots/whatsapp/`.

### Configurações (todas editáveis pela clínica)
`staffRepliesViaWhatsapp` (true), `alsoPushInApp` (true), `appointmentReminders` (true), `journeyReminders` (false),
`inviteViaWhatsapp` (false), `optOutKeywords`, `optInTextVersion` ('1'), `unknownContactPolicy` (`queue`|`ignore`),
`unknownContactAutoReply` (null), `inboundMedia` (true).

### Seed
`fadel`: conta `demo` (gateway falso), modelos aprovados, conversas da Carla e da Juliana pelo WhatsApp com opt-in.
`aurora`: módulo desligado.

---

## Como criar um módulo novo
1. Adicione a chave em `packages/shared/src/modules.ts` (`MODULE_KEYS` + `MODULE_CATALOG`).
2. API: `apps/api/src/modules/<key>/index.ts` exportando `ApiModuleDefinition`; tabelas em `schema.ts` (prefixo
   `<key>_`, `tenant_id` em todas); registre em `apps/api/src/modules/index.ts`.
3. Migrações: **registre o escopo** no mapa `SCOPES` de `apps/api/drizzle.config.ts`
   (`<key>: { schema: './src/modules/<key>/schema.ts', out: './src/modules/<key>/migrations' }`) — sem isso o
   `db:generate` falha com `Unknown DRIZZLE_SCOPE "<key>"` — e gere com
   `DRIZZLE_SCOPE=<key> pnpm --filter @jornada/api db:generate`. O resto é automático: o migrador (`db:migrate`,
   `dist/scripts/migrate.js` e o entrypoint do container) percorre os módulos do registro, cada um com a própria
   tabela de controle (`drizzle.__migrations_<key>`), e a imagem Docker copia `src/modules/*/migrations`.
4. Web: `apps/web/src/modules/<key>/index.tsx` exportando `WebModuleDefinition` (textos pt-BR em `i18n`, chaves
   `<key>.*`); registre em `apps/web/src/modules/index.ts`.
5. Configurações: se houver `clinicEditableSettings`, rotule cada chave em i18n (`<key>.settings.<chave>`) ou crie a
   página própria com `editsModuleSettings: true` (veja “Convenções de UI” abaixo). Na plataforma (clínica →
   Módulos), o formulário genérico é usado, a menos que o módulo forneça `platform.settingsPanel` (como chat e agenda).
   O painel recebe `errors` (chave do ajuste → mensagem) quando a API recusa o “Salvar” e deve mostrá-los nos
   campos, junto com as próprias validações (`{ ...errors, ...clientErrors }`).
6. LGPD: se o módulo guarda dados de pacientes, implemente `exportPatientData` e `anonymizePatient` (e
   `purgeExpiredData`, se houver retenção) no `ApiModuleDefinition`; filtre sempre por `tenantId`.
7. Ligue o módulo para um tenant em `/plataforma/clinicas/:id/modulos`.

### Convenções de UI para módulos
- **Configurações editáveis pela clínica** (`clinicEditableSettings`): ou o módulo tem uma página própria em
  `staff.settings[]` com `editsModuleSettings: true` (rótulos em pt-BR, controles adequados; Configurações →
  Módulos mostra só o link para ela, como chat e agenda), ou a clínica usa o formulário genérico. Nesse caso,
  rotule **cada** chave em i18n como `<módulo>.settings.<chave>` (e, se quiser, `<módulo>.settings.<chave>.hint`),
  como faz a jornada. Sem rótulo, o formulário mostra o nome técnico da chave.
- **Home do paciente**: uma seção que renderiza a própria saudação (`<h1>`) declara `greeting: true` em
  `homeSections`; sem nenhuma, o core mostra “Olá, {nome}”. Seção sem conteúdo deve renderizar `null`
  (o estado vazio da Home aparece quando todas estão vazias).
- **Tipografia**: títulos de seção e de card usam a fonte de títulos (`SectionTitle`, `CardHeader` ou
  `font-heading`); rótulos em caixa alta usam `SectionLabel`/`eyebrow`. Não force `font-sans` em títulos.
- **Formas**: use `rounded-card`/`rounded-control`/`rounded-input` ou `rounded-[min(<tamanho>,var(--jr-radius-*))]`;
  `rounded-full` só para círculos (avatares, pontos, contadores).
- **Textos padrão** não citam variáveis de ambiente, caminhos do repositório nem cores fixas (as cores vêm do tema).
