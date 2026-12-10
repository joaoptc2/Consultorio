# Módulo `journey` — Jornada do paciente (API)

Complementa `docs/MODULES.md → Módulo journey` (o contrato) com o que foi implementado na API. Código em
`apps/api/src/modules/journey/`, DTOs em `packages/shared/src/dto/journey.ts` (tudo prefixado `Journey`/`JOURNEY_`).

## Visão geral

- Um paciente pode ter vários casos; **no máximo um ativo** (`evaluation`, `pre_op`, `surgery_scheduled`, `post_op`),
  garantido por índice único parcial. O “caso atual” do paciente é o ativo; sem ativo, o último encerrado (Alta).
- Rotas em `/api/m/journey` (guard do core: sessão + módulo ligado → `403 MODULE_DISABLED`).
- Permissões: `journey.self` (paciente), `journey.cases.read` / `journey.cases.manage` / `journey.exams.review`
  (admin, médico, equipe) e `journey.templates.manage` (só admin). O catálogo (modelos/procedimentos) é **lido**
  com `journey.cases.read` e **alterado** com `journey.templates.manage`.
- Auditoria: toda escrita da equipe, a leitura do detalhe do caso (`journey.case.view`), envio de exame
  (`journey.exam.submit`) e de arquivo de orientação (`journey.task.upload`) pelo paciente, e mudanças vindas
  da agenda (`journey.case.surgery_synced` / `journey.case.surgery_unscheduled`, ator `system`).

## Modelo de dados (`migrations/0000_journey_init.sql`)

Tabelas do contrato, todas com `tenant_id` + índice. Diferenças/acréscimos:

| Tabela | Observações |
| --- | --- |
| `journey_cases` | `surgery_appointment_id` (referência lógica ao agendamento de cirurgia da agenda, sem FK), `created_by`, `updated_at`. `admission_time` é texto (“06:00”). |
| `journey_case_stages` | `offset_days`, `manual_date` (data definida pela equipe, preservada quando a cirurgia muda), `status_locked` (status definido pela equipe; senão o status é calculado). |
| `journey_case_tasks` | `due_offset_days`, `manual_date`, `reminder_sent_at` (lembrete enviado para o `due_at` atual; zera quando a data muda). |
| `journey_case_task_files`, `journey_case_exam_files` | `(item, file_id)` único, `attached_by`, `created_at`. |
| Todas com ordem | coluna `sort_order` (campo `order` nos DTOs). |

## Configurações (`journeySettingsSchema`)

| Chave | Padrão | Clínica edita | Pública |
| --- | --- | --- | --- |
| `pendingExamsWindowDays` | 10 | sim | — |
| `todoWindowDays` | 10 | sim | — |
| `taskReminders` | `true` | sim | — |
| `reminderHour` | 9 | sim | — |
| `notifyStaffOnExamSubmitted` | `true` | sim | — |
| `patientExamUpload` | `true` | sim | sim |
| `maxFilesPerExam` | 10 | não (só plataforma) | sim |

## Regras implementadas

- **Datas**: `due_at` = `surgery_at` + offset em dias **no fuso da clínica, mantendo o horário da cirurgia**.
  Alterar `surgery_at` (PATCH ou agenda) recalcula tudo que não tem `manual_date`. `dueAt: null` num PATCH de
  etapa/tarefa volta ao automático.
- **Status automático** (job + na leitura): cirurgia iniciada → `post_op`; `evaluation` com data futura → `pre_op`.
  Data vinda da agenda (agendamento `surgery`) → `surgery_scheduled`. Reagendar para o futuro um caso `post_op`
  volta a `pre_op` (PATCH) ou `surgery_scheduled` (agenda).
- **Fase** (`phase.key/label/tone`): `evaluation` “Avaliação feita” (info) · `pre_pending` “Pré · exames pendentes”
  (accent — exame obrigatório não enviado ou tarefa obrigatória vencida) · `pre_ready` “Pré · tudo pronto” (success) ·
  `pre_no_date` “Pré · aguardando data” (info) · `surgery_day` “Cirurgia hoje” (warning) · `post` “Pós · Nº dia”
  (neutral) · `completed` “Alta” (success) · `cancelled` “Cancelado” (neutral).
- **Etapas**: travadas pela equipe mantêm o status; senão `done` por regra (exames: todos obrigatórios aprovados;
  cirurgia: iniciada; demais: dia já passou; etapa sem data antes da cirurgia: caso já saiu de `evaluation`).
  A primeira não concluída é `current`.
- **“Para fazer agora”**: item de exames (pré-op, com data ou fora de `evaluation`), leituras/envios com prazo em até
  `todoWindowDays`, checks vencidos ou para até amanhã — da fase atual; vencidos primeiro.
- **Próximo passo**: `next_step_note` ou calculado (“Agendar data da cirurgia”, “Cobrar hemograma e coagulograma”,
  “Revisar 2 exames enviados”, “Lembrar paciente: …”, “Confirmar horário de internação”, “Acompanhar a cirurgia de
  hoje”, “Aguardando foto do 3º curativo”, “Retorno de 7 dias amanhã, 14:00”).
- **KPI “Exames pendentes”**: exames obrigatórios não aprovados (inclui enviados aguardando revisão) de casos ativos com
  cirurgia entre hoje e hoje + `pendingExamsWindowDays`.
- **Arquivos**: o app envia por `POST /api/files` (purpose `journey.exam` ou `journey.task_upload`) e depois anexa os
  `fileIds`. O arquivo precisa ser do tenant, ter purpose `journey.*` e `patientId` = paciente do caso
  (`400 JOURNEY_INVALID_FILE`). A equipe anexa em nome do paciente enviando com `patientId`.
- **Casos encerrados** são somente leitura (`409 JOURNEY_CASE_CLOSED`); a equipe pode reabrir via `PATCH status`.

## Tempo real, eventos, jobs e serviço

- Socket: `journey:case.updated` `{ caseId, patientId, reason }` para o paciente e para a sala da equipe a cada
  mudança (`case.created`, `case.updated`, `status.auto`, `case.surgery_synced`, `content.updated`,
  `task.completed`, `task.uncompleted`, `exam.submitted`, `exam.reviewed`). O web refaz o fetch.
- Eventos emitidos: `journey.case.updated`, `journey.exam.submitted` (só quando o paciente envia).
- Escuta `agenda.appointment.changed` (só `kind = surgery`, só com o módulo ligado): vincula por `caseId`, pelo
  `surgery_appointment_id` salvo, pela mesma data, ou ao caso ativo sem data; cancelamento de cirurgia futura limpa a data.
- Jobs: `journey.tick` (cron `7 * * * *`) enfileira `journey.tenant-tick` por tenant com o módulo ligado; cada um
  avança status, persiste status das etapas e, a partir de `reminderHour` (fuso da clínica), envia **um** push por
  paciente com as tarefas pendentes que vencem amanhã (uma vez por data).
- Notificações: `journey.exam.submitted` (equipe admin/staff + cirurgião do caso), `journey.exam.approved`,
  `journey.exam.rejected`, `journey.exam.resend`, `journey.case.surgery_date`, `journey.task.reminder` (paciente).
- Serviço `journey` (contrato do core): `getPatientSummary` / `getPatientSummaries` — só caso **ativo**; retornam
  vazio quando o módulo está desligado para o tenant.

## Dados de demonstração (`seed.ts`)

Fadel: modelos “Cirurgia de mama” e “Lipoaspiração”; procedimentos Mastopexia com prótese, Prótese de mama, Mom
makeover, Lipo tecnológica, Lipo U-Graft + miniabdômen. Casos (datas relativas a hoje): Mariana (cirurgia em 8 dias,
Glicemia e ECG enviados, 3 de 6 orientações), Juliana (6 dias, tudo pronto, nota “Enviar lembrete de jejum”), Carla
(pós · 6º dia, retorno amanhã 14:00), Beatriz (pós · 19º dia, falta a foto do 3º curativo), Fernanda (avaliação, sem
data), Paula (cirurgia hoje), Lívia (alta). Aurora: “Protocolo padrão”, Luísa (pré), Camila (pós · 10º dia), Isabela
(avaliação). Idempotente por tenant.
