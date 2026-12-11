# Módulo `agenda` — Agenda cirúrgica (API e web)

Complementa `docs/MODULES.md → Módulo agenda` (o contrato) com o que foi implementado. Código em
`apps/api/src/modules/agenda/` e `apps/web/src/modules/agenda/` (seção **Web** no fim), DTOs em `packages/shared/src/dto/agenda.ts` (tudo prefixado `Agenda`/`AGENDA_`).
Sincronização com o Google: `docs/GOOGLE-CALENDAR.md`.

## Visão geral

- Cirurgias, consultas, retornos, exames e bloqueios (sem paciente) por profissional (`users.is_professional`).
- Rotas em `/api/m/agenda` (guard do core: sessão + módulo ligado → `403 MODULE_DISABLED`); rotas públicas
  (callback OAuth e webhook do Google) em `/api/m/agenda/public`.
- Permissões: `agenda.self` (paciente), `agenda.read` / `agenda.write` (admin, médico, equipe), `agenda.manage`
  (admin: tipos, locais, todas as conexões Google). Conectar o Google: admin ou profissional (`is_professional`).
- Toda query filtra `tenant_id`; ids de outra clínica respondem 404 (ou 400 com `path` quando vêm no corpo).
- Mutações auditadas (`agenda.appointment.*`, `agenda.reschedule.*`, `agenda.type.*`, `agenda.location.*`,
  `agenda.google.*`); visualizar detalhe/agenda de um paciente também (`agenda.appointment.view`,
  `agenda.patient_appointments.view`).

## Modelo de dados (`migrations/0000_agenda_init.sql`)

| Tabela | Observações |
| --- | --- |
| `agenda_appointment_types` | Campos do contrato + `sort_order`. Nome único por clínica (sem diferenciar maiúsculas). |
| `agenda_locations` | Campos do contrato + `active`, `sort_order`. Nome único por clínica. |
| `agenda_appointments` | Campos do contrato + `revision` (incrementa a cada mudança; evita marcar como sincronizado um envio desatualizado), `sync_attempts`, `sync_next_at` (backoff), `confirmed_at`, `cancelled_at/by`, `cancel_reason`, `last_reminder_at`, `updated_by`. Índices por `(tenant_id, starts_at)`, `(tenant_id, professional_id, starts_at)`, `(tenant_id, patient_id, starts_at)`, `google_event_id`. |
| `agenda_reschedule_requests` | Campos do contrato + `resolution` (`rescheduled`/`kept`/`cancelled`), `resolution_note`, `resolved_at`. No máximo um pedido aberto por agendamento (novo pedido atualiza o aberto). |
| `agenda_google_connections` | Campos do contrato (tokens cifrados AES-256-GCM). Única por `(tenant, dono, e-mail Google)`. |
| `agenda_calendar_links` | Campos do contrato + `last_full_sync_at`, `last_error(_at)`. `channel_token` guarda o **hash** do token do canal. `channel_id` único (resolve o tenant no webhook). |
| `agenda_external_events` | Eventos do Google que não são nossos (“Ocupado”). Único por `(calendar_link_id, google_event_id)`. |
| `agenda_oauth_states` | Nonce (hash) de uso único do `state` OAuth, expira em 10 min. |
| `agenda_reminder_log` | Um registro por `(agendamento, horas antes, início)`: lembrete automático enviado uma vez por horário (remarcar rearma). |

FKs só para o core (`tenants`, `users`) e tabelas do próprio módulo. `case_id` é referência lógica ao journey.

## Configurações (`AgendaSettingsSchema`)

| Chave | Padrão | Notas |
| --- | --- | --- |
| `weekDays` | `[1,2,3,4,5,6]` | Dias de atendimento (`Date.getDay()`), seg–sáb. |
| `dayStart` / `dayEnd` | `07:00` / `19:00` | Janela da grade e da disponibilidade (fim exclusivo). |
| `slotMinutes` | `30` | Tamanho do slot da disponibilidade/grade. |
| `reminderHoursBefore` | `[24]` | Até 4 valores (1 h a 14 dias). |
| `googleEventPrivacy` | `name_and_type` | `full` / `name_and_type` / `type_only` (ver GOOGLE-CALENDAR.md). |
| `patientCanReschedule` | `true` | Botão “Remarcar” do paciente. |

Todas editáveis pela clínica (`PUT /api/admin/modules/agenda/settings`). Públicas (bootstrap
`modules[].settings`): `weekDays`, `dayStart`, `dayEnd`, `slotMinutes`, `patientCanReschedule`.

## Regras implementadas

- **Duração**: `endsAt` ou `durationMin` ou duração padrão do tipo (ou 60). Fim deve ser depois do início (máx. 24 h).
  Internação (`admissionAt`) não pode ser depois do início.
- **Tipo**: o `kind` vem do tipo; sem tipo, de `kind` (bloqueios exigem `title`). Tipos/locais inativos não podem
  ser usados em novos agendamentos (agendamentos antigos continuam com eles).
- **Cirurgia de paciente**: sem `title`/`caseId`, usa procedimento e caso ativo do journey
  (`journey.getPatientSummary`) quando o módulo está ligado.
- **Status inicial**: com paciente e tipo que exige confirmação → `pending_confirmation`; senão `confirmed`.
  Mudar o horário de um agendamento confirmado (tipo que exige confirmação) volta para `pending_confirmation`.
- **Conflito**: mesmo profissional, intervalos sobrepostos (início < fim do outro e vice-versa; encostar não
  conflita), contra agendamentos não cancelados/`no_show` e eventos externos do Google. `409 AGENDA_CONFLICT`
  com `error.details.conflicts: AgendaConflict[]`; `force: true` agenda mesmo assim (auditado com `forced`).
  A checagem e a gravação acontecem na mesma transação, serializadas por profissional
  (`pg_advisory_xact_lock`): dois cadastros simultâneos no mesmo horário não passam os dois. Na edição, o horário
  é checado de novo quando muda, quando troca o profissional ou quando o agendamento volta a ocupar a agenda
  (ex.: `no_show` → `confirmed`).
- **Revisão**: `revision` é incrementada pelo banco (`revision + 1`), então edições simultâneas nunca repetem o
  número — o envio ao Google só marca `synced` se a revisão não mudou durante o envio.
- **Paciente**: vê só os próprios (`upcoming` = não cancelados que ainda não terminaram; `recent` = terminados nos
  últimos 30 dias). Confirmar (`pending_confirmation`/`reschedule_requested` → `confirmed`, idempotente); remarcar
  cria/atualiza o pedido, status `reschedule_requested`, notifica admin + equipe + profissional (sino/push) e, com
  chat ligado, posta mensagem `system` na conversa. Agendamento de outro paciente → 404; cancelado/passado → 409.
- **Pedidos de remarcação (equipe)**: mudar o horário do agendamento resolve o pedido como
  `rescheduled`; `kept` volta o status anterior e avisa o paciente; `cancelled` cancela o agendamento. Dois
  membros resolvendo o mesmo pedido ao mesmo tempo: um resolve, o outro recebe `409`. Pedidos simultâneos do
  paciente para o mesmo agendamento atualizam um único pedido aberto (trava da linha do agendamento). A lista
  `open` vem do mais antigo para o mais novo (fila); `resolved` e `all`, do mais recente (máx. 200).
- **Privacidade dos eventos externos**: o título de um evento do Google só é guardado com `googleEventPrivacy =
  full` e só é devolvido (lista e conflitos) enquanto a clínica mantiver `full`; nos outros modos aparece
  “Ocupado”.
- **Notificações ao paciente** (sino + push, `url: /agenda`): novo agendamento, alteração de horário/local/
  profissional, cancelamento (desligável com `notifyPatient: false`), lembretes.
- **Lembretes automáticos** (cron `agenda.reminders`, a cada 5 min): agendamentos com paciente,
  `pending_confirmation`/`confirmed`, cujo momento (início − h) já passou **e** é posterior à criação (quem acabou
  de agendar não recebe lembrete imediato). Um por horário de início; se vários venceram juntos, só o mais próximo.
  Sino + push (pedindo confirmação quando pendente) + mensagem `system` no chat (se ligado).
- **“Enviar lembrete”**: `via: 'app'` (sino/push + mensagem no chat assinada pelo membro da equipe) ou
  `via: 'whatsapp'` (só registra e devolve o link `https://wa.me/<telefone>?text=...`). Texto pronto em pt-BR,
  personalizável pelo tema (`copy['agenda.reminder.text']`, variáveis `{firstName}`, `{name}`, `{clinic}`, `{label}`,
  `{day}`, `{date}`, `{time}`, `{location}`).
- **Evento de domínio** `agenda.appointment.changed` em criar/alterar/cancelar/confirmar/remarcar e nas mudanças
  vindas do Google (`fromGoogle: true`). O journey usa para manter data/hora/local da cirurgia do caso.
- **Evento** `agenda.reminder.sent { tenantId, appointmentId, patientId, startsAt, endsAt, locationName,
  needsConfirmation, manual, chatMessageId }` a cada lembrete automático (`manual: false`) ou “Lembrar pelo app”
  (`manual: true`); o link `wa.me` não emite. Um canal externo (WhatsApp) usa para mandar o modelo com os botões.
- **Botões do canal externo**: escuta `whatsapp.button.reply { tenantId, patientId, payload, at }` (`buttons.ts`).
  `agenda.confirm:<id>` → `confirm` e `agenda.reschedule:<id>` → `requestReschedule` (mensagem “Pedido de
  remarcação pelo WhatsApp.”), com as mesmas regras do app (status, horário, `patientCanReschedule`), só para
  agendamento daquele paciente naquele tenant, com a agenda ligada e o paciente ativo. Recusa = ignorado e logado
  (nunca lança para o emissor). A auditoria leva `via: 'whatsapp'`; a confirmação responde no chat “Presença
  confirmada: … Obrigado!” e o eco do pedido de remarcação sai também pelo canal externo (`external: true`).
- **ICS** (`text/calendar`, RFC 5545): horários em UTC, textos escapados, linhas dobradas em 75 octetos, `SEQUENCE`
  = revisão, `STATUS` TENTATIVE/CONFIRMED/CANCELLED, alarmes conforme `reminderHoursBefore`.

## API (`/api/m/agenda`)

Paciente (`agenda.self`):

| Rota | Resposta |
| --- | --- |
| `GET /me/appointments` | `AgendaPatientAppointmentsResponse` (`upcoming`, `recent`) |
| `POST /me/appointments/:id/confirm` | `AgendaPatientAppointmentDto` |
| `POST /me/appointments/:id/reschedule` `{ message, preferredPeriods? }` | `AgendaPatientAppointmentDto` (10/h por paciente) |
| `GET /me/appointments/:id/ics` | arquivo `.ics` |

Equipe (`agenda.read`; escrita `agenda.write`):

| Rota | Resposta |
| --- | --- |
| `GET /appointments?from&to&professionalId&patientId&kind&status&includeCancelled` | `{ items: AgendaAppointmentDto[] }` (janela máx. 62 dias) |
| `POST /appointments` (`AgendaCreateAppointmentBody`) | `201 AgendaAppointmentDto` / `409 AGENDA_CONFLICT` |
| `GET /appointments/:id` | `AgendaAppointmentDetail` (journey, conversa, texto do lembrete + link WhatsApp) |
| `PATCH /appointments/:id` (`AgendaUpdateAppointmentBody`) | `AgendaAppointmentDto` |
| `POST /appointments/:id/cancel` `{ reason?, notifyPatient? }` | `AgendaAppointmentDto` (idempotente) |
| `POST /appointments/:id/remind` `{ via: 'app' \| 'whatsapp' }` | `AgendaRemindResponse` |
| `GET /appointments/:id/ics` | arquivo `.ics` |
| `GET /patients/:patientId/appointments` | `{ upcoming, past }` (aba “Agenda” da ficha) |
| `GET /availability?professionalId&date&durationMin&excludeAppointmentId` | `AgendaAvailabilityResponse` |
| `GET /professionals` | `{ items: AgendaProfessionalDto[] }` |
| `GET /types?includeInactive` / `GET /locations?includeInactive` | catálogo |
| `GET /external-events?from&to&professionalId` | `{ items: AgendaExternalEventDto[] }` |
| `GET /today?professionalId` | `AgendaTodayResponse` |
| `GET /stats` | `AgendaStatsDto` |
| `GET /reschedule-requests?status=open\|resolved\|all` | `{ items: AgendaRescheduleRequestDto[] }` |
| `POST /reschedule-requests/:id/resolve` `{ resolution, note? }` | `AgendaRescheduleRequestDto` |

Admin (`agenda.manage`): `POST/PATCH/DELETE /types[/:id]`, `POST/PATCH/DELETE /locations[/:id]`
(`DELETE` de item em uso desativa: `{ deleted: false, deactivated: true }`).

Google (equipe lê o status; conectar/ligar/sincronizar: admin ou o próprio profissional):
`GET /google/status`, `POST /google/connect` → `{ url }`, `GET /google/connections/:id/calendars`,
`PUT /google/links`, `DELETE /google/connections/:id`, `POST /google/sync-now`.
Públicas: `GET /public/google/callback`, `POST /public/google/webhook`.

Códigos de erro: `AGENDA_CONFLICT` (409), `AGENDA_INVALID_STATUS` (409), `AGENDA_RESCHEDULE_DISABLED` (403),
`GOOGLE_NOT_CONFIGURED` (503), `GOOGLE_NOT_CONNECTED` (409), `GOOGLE_ERROR` (502), além dos do core
(`VALIDATION_ERROR` com `details[].path` como `body.startsAt`, `NOT_FOUND`, `FORBIDDEN`, `MODULE_DISABLED`).

## Tempo real (Socket.IO)

| Evento | Sala | Payload |
| --- | --- | --- |
| `agenda:appointment` | equipe + paciente do agendamento | `AgendaAppointmentSocketPayload` (`change`: `created`/`updated`/`cancelled`/`confirmed`/`reschedule_requested`) |
| `agenda:reschedule-request` | equipe | `AgendaRescheduleSocketPayload` |
| `agenda:sync` | equipe | `AgendaSyncSocketPayload` (`overall` do Google); também enviado quando um pull do Google cria, altera ou remove bloqueios externos (“Ocupado”) |

## Jobs

`agenda.reminders` (cron `*/5 * * * *`), `agenda.google.tick` (cron `*/10 * * * *`), `agenda.google.push`,
`agenda.google.pull`, `agenda.google.watch` (ver GOOGLE-CALENDAR.md).

## Serviço (`ctx.services.get('agenda')`)

`getUpcomingForPatient(tenantId, patientId, limit = 5)` e `getNextSurgeryForPatient(tenantId, patientId)` →
`AgendaAppointmentSummary` (`title` já é o rótulo pronto, ex.: “Cirurgia · Mastopexia com prótese”). Retornam vazio
quando o módulo está desligado para a clínica.

## Seed de demonstração

`seedDemo` (idempotente: não faz nada se a clínica já tem tipos). Clínica `fadel`: 8 tipos, 2 locais, ~22
agendamentos relativos a hoje (cirurgias alinhadas aos casos do journey — mesma data, internação e `case_id`;
painel “Hoje” com Tatiane, Lívia, Beatriz e Juliana; agenda da Mariana com avaliação anestésica aguardando
confirmação e retornos; próxima semana com cirurgias do Dr. Samir e do Dr. Samuel; um bloqueio; um pedido de
remarcação aberto da Renata). Clínica `aurora`: catálogo próprio e 5 agendamentos. Outras: só catálogo.
Inserção direta (sem notificações, eventos ou envio ao Google; `sync_state = disabled`).

## Web

Definição em `apps/web/src/modules/agenda/index.tsx` (`agendaWebModule`). Textos em `i18n.ts` (`agenda.*`,
pt-BR); só tokens de tema (`event-surgery|consult|return`, `accent`, `warning-soft`…). Endpoints, parâmetros de URL
e chaves TanStack em `api.ts` (`agendaPaths`, `AGENDA_PARAMS`, `agendaKeys`, todas sob `['agenda', …]`).

### Paciente

- **Aba “Agenda”** (`/agenda`, protótipo 4): “Minha agenda” com os próximos compromissos (bloco de data escuro para
  cirurgia, linha “Sexta, internação às 06:00” / “Sábado, 10:00 · 30 min”, local), status, **Confirmar**
  (otimista, desfeito se a API recusar), **Remarcar** (folha com mensagem + períodos preferidos; some com
  `patientCanReschedule = false`) e “Adicionar ao calendário” (`.ics`). Toque no cartão abre a folha de detalhes
  (internação, duração, profissional, local com “Abrir no mapa”, orientações). Seção “Recentes” e estado vazio.
  `?appointment=<id>` (links das notificações) destaca o cartão e rola até ele.
- **Início** (`homeSections`, ordem 30): com o `journey` ligado aparece só quando há compromisso aguardando
  confirmação (“Confirme sua presença”); sem o `journey`, mostra sempre o próximo compromisso.

### Equipe

- **Agenda** (`/painel/agenda`, protótipo 6): grade semanal Seg–Sáb (dias/horário de `settings`), linhas de 56 px por
  hora, navegação ‹ Hoje ›, filtro por profissional (`?profissional=`), semana em `?semana=AAAA-MM-DD`, legenda,
  pílula “N pedidos de remarcação”, chip de sincronização do Google (só com o Google configurado) e “+ Novo
  agendamento”. Sobreposições: faixas lado a lado; um item que começa ≥ 60 min depois de outro em andamento é
  “aninhado” por cima, recuado (estilo Google Agenda). Horários ocupados vindos do Google aparecem como blocos
  hachurados “Ocupado”. Painel lateral de detalhes (lembrete no WhatsApp via `wa.me`, lembrete pelo app quando o
  chat está ligado, slot `patient.actions` — “Abrir conversa” do chat —, Remarcar, Cancelar, menu com realizado /
  não compareceu / `.ics` / ficha). Sem seleção, o painel mostra a lista de pedidos de remarcação. No celular: seletor
  de dias + lista do dia e detalhes em folha.
- **Diálogo novo/editar**: paciente (busca) ou bloqueio de horário (sem paciente), tipo, profissional, data, início/fim (duração do tipo), horários livres
  (`/availability`), internação (cirurgia), procedimento, local, observações, avisar o paciente. Conflito (`409
  AGENDA_CONFLICT`) mostra os choques e **“Agendar mesmo assim”** (reenvia com `force: true`).
- **Painel** (protótipo 5): KPIs “Cirurgias na próxima semana” e “Consultas hoje” (links para a agenda), painel
  lateral “Hoje” e a ação principal `staff.dashboard.primaryAction` (“+ Novo agendamento”, abre o diálogo no lugar).
- **Ficha do paciente → aba “Agenda”** (`?aba=agenda`): próximos/anteriores e “Novo agendamento” já com o paciente.
  O slot `patient.actions` (fora da página da agenda) oferece “Ver na agenda” (próximo compromisso) ou “Novo
  agendamento”.
- **Configurações → Agenda** (`/painel/configuracoes/agenda`): Google Agenda (aviso “Google Agenda não configurado”
  sem credenciais no servidor; conectar, mapear profissional → calendário, importar ocupados, sincronizar, desconectar),
  tipos e locais (`agenda.manage`), dias/horário/intervalo, lembretes automáticos, remarcação pelo paciente e
  privacidade dos eventos no Google. **Plataforma**: o mesmo formulário de ajustes dentro de Clínica → Módulos.
- **Classes**: `cn` (core) é `clsx` puro, sem `tailwind-merge`; sobrescrever altura/peso/cor de um `Button` do core
  por `className` não funciona de forma confiável. Os botões com medidas do protótipo usam strings próprias em
  `components/parts.tsx` (`panelButtonClasses`, `primaryActionClasses`, `chipClasses`…). Alvos de toque ≥ 44 px
  (pílulas de 40 px visuais têm área de toque estendida com `after:`).

### Tempo real, cache e degradação

- `useAgendaStaffRealtime()` (`agenda:appointment`, `agenda:reschedule-request`, `agenda:sync`) invalida grade, hoje,
  KPIs, pedidos, abas de paciente e disponibilidade (`cancelRefetch: false`); `agenda:sync` atualiza o estado do
  chip do Google e recarrega os bloqueios externos da grade e a disponibilidade. `useAgendaPatientRealtime()` invalida `['agenda','patient']`.
- Otimista: confirmar (paciente), cancelar (sai da grade/“Hoje” na hora), marcar realizado/não compareceu e resolver
  pedido de remarcação — tudo desfeito em caso de erro. Criar/editar esperam a API (por causa do 409 de conflito).
- Módulos desligados: sem `chat`, nada de lembrete pelo app nem “Abrir conversa”; sem `journey`, sem fase/pendência
  no detalhe e a Home mostra sempre o próximo compromisso; sem Google configurado, só o aviso nas configurações.

### Testes e telas

- API: `DATABASE_URL_TEST=... pnpm --filter @jornada/api exec vitest run src/modules/agenda` — equipe, paciente,
  catálogo, jobs, Google (fake), seed, unidades e `agenda.regressions.test.ts` (concorrência: agendamentos
  simultâneos no mesmo horário, revisões, pedidos de remarcação simultâneos; restaurar `no_show`; mais de 200
  pedidos; privacidade dos títulos externos).
- `pnpm --filter @jornada/web exec vitest run src/modules/agenda` — tempo/fuso, semana, layout das faixas e
  aninhamento, formatação e erros de conflito, formulário, rascunho de configurações, i18n (chaves usadas ×
  dicionário), definição do módulo, página do paciente (confirmar otimista e desfeito no 409, remarcar, vazio, Home),
  equipe (KPIs, Hoje, grade, detalhe, lembretes, cancelamento otimista desfeito, degradação sem chat, somente
  leitura, lista no celular, conflito + “Agendar mesmo assim”) e configurações (aviso do Google, mapeamento).
  Infra comum em `test/render.tsx` (providers reais + `fetch` por tabela de rotas) e `test/fixtures.ts`.
- Capturas (Playwright, paciente 390×844, equipe 1440×900 e 375 px; Fadel e Aurora) em `docs/screenshots/agenda/`.
