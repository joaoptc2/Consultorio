# Módulo `journey` — Jornada do paciente (API e web)

Complementa `docs/MODULES.md → Módulo journey` (o contrato) com o que foi implementado. Código da API em
`apps/api/src/modules/journey/`, do web em `apps/web/src/modules/journey/`, DTOs em
`packages/shared/src/dto/journey.ts` (tudo prefixado `Journey`/`JOURNEY_`). A parte web está em [Web](#web).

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
- **Pendência** (slot `patient.summary`, aba Jornada, agenda): coerente com a fase — exames obrigatórios a enviar só
  antes da cirurgia e fora de `evaluation` (os exames copiados do modelo não vencem enquanto a cirurgia nem foi
  marcada e perdem o sentido depois dela); senão tarefas obrigatórias vencidas **da fase atual** (uma tarefa de pré
  nunca marcada não aparece no pós); `null` quando nada está pendente ou o caso está encerrado.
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
- Eventos emitidos: `journey.case.updated`, `journey.exam.submitted` (só quando o paciente envia) e
  `journey.task.reminder.sent { tenantId, patientId, caseId, count, dueAt }` (um por paciente lembrado no job
  diário; `dueAt` = menor prazo entre as tarefas lembradas), para um canal externo mandar o aviso.
- Escuta `agenda.appointment.changed` (só `kind = surgery`, só com o módulo ligado): vincula por `caseId`, pelo
  `surgery_appointment_id` salvo, pela mesma data, ou ao caso ativo sem data; cancelamento de cirurgia futura limpa a data.
- Jobs: `journey.tick` (cron `7 * * * *`) enfileira `journey.tenant-tick` por tenant com o módulo ligado; cada um
  avança status, persiste status das etapas e, a partir de `reminderHour` (fuso da clínica), envia **um** push por
  paciente com as tarefas pendentes que vencem amanhã (uma vez por data).
- Notificações: `journey.exam.submitted` (equipe admin/staff + cirurgião do caso), `journey.exam.approved`,
  `journey.exam.rejected`, `journey.exam.resend`, `journey.case.surgery_date`, `journey.task.reminder` (paciente).
- Serviço `journey` (contrato do core): `getPatientSummary` / `getPatientSummaries` — só caso **ativo**; retornam
  vazio quando o módulo está desligado para o tenant.
- `GET /api/m/journey/patients/:patientId/summary` (`journey.cases.read`, sem auditoria): o mesmo resumo do serviço
  + `phase` e `statusLabel`, para o slot web `patient.summary`; `{ summary: null }` sem caso ativo.

## Dados de demonstração (`seed.ts`)

Fadel: modelos “Cirurgia de mama” e “Lipoaspiração”; procedimentos Mastopexia com prótese, Prótese de mama, Mom
makeover, Lipo tecnológica, Lipo U-Graft + miniabdômen. Casos (datas relativas a hoje): Mariana (cirurgia em 8 dias,
Glicemia e ECG enviados, 3 de 6 orientações), Juliana (6 dias, tudo pronto, nota “Enviar lembrete de jejum”), Carla
(pós · 6º dia, retorno amanhã 14:00), Beatriz (pós · 19º dia, falta a foto do 3º curativo), Fernanda (avaliação, sem
data), Paula (cirurgia hoje), Lívia (alta). Aurora: “Protocolo padrão”, Luísa (pré), Camila (pós · 10º dia), Isabela
(avaliação). Idempotente por tenant.

## Web

Definição em `index.tsx` (`journeyWebModule`). Textos em `i18n.ts` (`journey.*`, pt-BR); só tokens de tema.
Endpoints e chaves TanStack em `api.ts` (`journeyPaths`, `journeyKeys`; toda chave começa com `'journey'`).

### Paciente

- **Início** (`homeSections` → `journey.home`, ordem 10): saudação com a frase da fase (“Sua cirurgia está
  **chegando.**”), cartão do procedimento (contagem de dias, data, internação, local — o endereço aparece em linha
  menor), “Para fazer agora” (enviar exames → `/orientacoes/exames`, leituras abrem uma folha com o markdown e o
  botão “Li e entendi”, envios abrem a câmera/galeria) e a linha do tempo “Sua jornada”.
- **Orientações** (aba `/orientacoes`, ordem 10): alternância Antes da cirurgia / Pós-operatório, progresso,
  cartões de tarefa (marcar com atualização otimista; leitura; envio de foto) e atalho para os exames.
- **Exames** (`/orientacoes/exames`): por exame, status, motivo da recusa, arquivos e envio (fotos/PDF, até
  `maxFilesPerExam`). Com `patientExamUpload = false` o envio some e aparece o aviso para levar à clínica.
- Sem caso: estado vazio acolhedor; caso encerrado: somente leitura.

### Equipe

- **Painel**: KPI “Exames pendentes” (ordem 30) e painel “Pacientes em acompanhamento” (tabela no desktop, lista
  no celular; “Ver todos” → `/painel/jornada`, lista paginada com busca e filtros). O KPI de reserva “Cirurgias na
  próxima semana” só aparece se o módulo `agenda` estiver desligado (a agenda tem o seu).
- **Ficha do paciente → aba “Jornada”** (`patientTabs`, `?aba=journey.case`): resumo do caso (editar/reabrir,
  aplicar modelo, dar alta, cancelar), exames (analisar com pré-visualização de imagem/PDF via `/api/files/:id`,
  aprovar, recusar com motivo, pedir reenvio, anexar arquivo), orientações (marcar em nome do paciente, criar/editar
  com markdown e pré-visualização, reordenar) e etapas (status manual ou automático, data manual). Histórico de casos
  quando há mais de um. “Criar jornada” a partir de procedimento + modelo.
- **Configurações → Jornada do paciente** (`/painel/configuracoes/jornada`, `journey.templates.manage`): modelos
  (criar, duplicar, ativar/desativar, excluir; editor em `?modelo=<id>` com etapas, orientações e exames) e
  procedimentos (modelo padrão, ativo). Lembretes/KPI/envio pelo app ficam no formulário genérico de Módulos.
- **Slots**: `patient.summary` (`{ patientId, compact? }` — completo na ficha, compacto no chat/agenda; não
  renderiza nada sem `journey.cases.read`) e `patient.header.badges` (pílula da fase).
- **Classes**: `cn` (core) é `clsx` puro, sem `tailwind-merge` — duas classes da mesma propriedade disputam pela ordem
  da folha de estilos. Por isso o slot de resumo escolhe **uma** cor por linha (`tone`) e as sobreposições da
  geometria do `Badge`/`Skeleton` do core usam o modificador `!` (ex.: `rounded-[0.875rem]!`).

### Tempo real e cache

- `useJourneyRealtime()` escuta `journey:case.updated` e invalida `['journey','me']`, `stats`, `cases`,
  `['journey','patient',id]` e `['journey','case',id]` (com `cancelRefetch: false`).
- Edições da própria tela são otimistas; um registro local (`markLocalCaseEdit` em `hooks/staff.ts`) evita que o
  eco do socket refaça o fetch do caso logo após a resposta do PATCH (a resposta já traz o detalhe atualizado).
- Módulos desligados: sem `agenda`, o painel fica em largura total; sem `chat`, nada muda; com o próprio `journey`
  desligado o core não monta nada do módulo.

### Testes e telas

- `pnpm --filter @jornada/web exec vitest run src/modules/journey` — formatação/datas (inclui DST), formulários,
  markdown seguro (links só http(s)/mailto/tel/caminho do site; recusa `//host`, `/\host`, espaços e caracteres de
  controle), chaves de i18n usadas × dicionário, cache/otimismo, Home do paciente, aba Jornada (aprovar,
  recusar com motivo, marcar tarefa, somente leitura, criar jornada), slot de resumo e pré-visualização de arquivos.
- Capturas (Playwright, 390×844 paciente e 1440×900 / 375 equipe, Fadel e Aurora) em `docs/screenshots/journey/`.
