# Módulo `agenda` — Agenda cirúrgica (API)

Complementa `docs/MODULES.md → Módulo agenda` (o contrato) com o que foi implementado na API. Código em
`apps/api/src/modules/agenda/`, DTOs em `packages/shared/src/dto/agenda.ts` (tudo prefixado `Agenda`/`AGENDA_`).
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
- **Paciente**: vê só os próprios (`upcoming` = não cancelados que ainda não terminaram; `recent` = terminados nos
  últimos 30 dias). Confirmar (`pending_confirmation`/`reschedule_requested` → `confirmed`, idempotente); remarcar
  cria/atualiza o pedido, status `reschedule_requested`, notifica admin + equipe + profissional (sino/push) e, com
  chat ligado, posta mensagem `system` na conversa. Agendamento de outro paciente → 404; cancelado/passado → 409.
- **Pedidos de remarcação (equipe)**: mudar o horário do agendamento resolve o pedido como
  `rescheduled`; `kept` volta o status anterior e avisa o paciente; `cancelled` cancela o agendamento.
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
| `agenda:sync` | equipe | `AgendaSyncSocketPayload` (`overall` do Google) |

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
