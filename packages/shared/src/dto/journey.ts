/**
 * DTOs of the "journey" module shared by API and web (owned by the journey module).
 *
 * Endpoints live under `/api/m/journey` (see docs/MODULES.md → Módulo `journey`). Every timestamp
 * is an ISO-8601 string in UTC; "per day" rules (overdue, countdown, post-op day) use the clinic
 * time zone (`tenant.timezone`).
 */
import { z } from 'zod';
import { FileDtoSchema } from './file.js';
import { IsoDateTime, PaginationQuerySchema, paginatedSchema } from './common.js';

// ------------------------------------------------------------------------------------------------
// Enums and labels
// ------------------------------------------------------------------------------------------------

export const JOURNEY_CASE_STATUSES = ['evaluation', 'pre_op', 'surgery_scheduled', 'post_op', 'completed', 'cancelled'] as const;
export const JourneyCaseStatusSchema = z.enum(JOURNEY_CASE_STATUSES);
export type JourneyCaseStatusValue = z.infer<typeof JourneyCaseStatusSchema>;

/** Statuses of an "active" case (one per patient at a time — the patient's current case). */
export const JOURNEY_ACTIVE_CASE_STATUSES = ['evaluation', 'pre_op', 'surgery_scheduled', 'post_op'] as const;

export const JOURNEY_CASE_STATUS_LABELS: Record<JourneyCaseStatusValue, string> = {
  evaluation: 'Avaliação',
  pre_op: 'Pré-operatório',
  surgery_scheduled: 'Cirurgia agendada',
  post_op: 'Pós-operatório',
  completed: 'Alta',
  cancelled: 'Cancelado',
};

export const JOURNEY_STAGE_KINDS = ['milestone', 'exams', 'surgery', 'appointment', 'post_op'] as const;
export const JourneyStageKindSchema = z.enum(JOURNEY_STAGE_KINDS);
export type JourneyStageKind = z.infer<typeof JourneyStageKindSchema>;

export const JOURNEY_STAGE_KIND_LABELS: Record<JourneyStageKind, string> = {
  milestone: 'Marco',
  exams: 'Exames',
  surgery: 'Cirurgia',
  appointment: 'Consulta',
  post_op: 'Pós-operatório',
};

/** Display status of a stage. `current` = first stage that is neither done nor skipped. */
export const JOURNEY_STAGE_STATUSES = ['upcoming', 'current', 'done', 'skipped'] as const;
export const JourneyStageStatusSchema = z.enum(JOURNEY_STAGE_STATUSES);
export type JourneyStageStatus = z.infer<typeof JourneyStageStatusSchema>;

export const JOURNEY_TASK_PHASES = ['pre', 'post'] as const;
export const JourneyTaskPhaseSchema = z.enum(JOURNEY_TASK_PHASES);
export type JourneyTaskPhase = z.infer<typeof JourneyTaskPhaseSchema>;

export const JOURNEY_TASK_PHASE_LABELS: Record<JourneyTaskPhase, string> = {
  pre: 'Antes da cirurgia',
  post: 'Pós-operatório',
};

export const JOURNEY_TASK_KINDS = ['check', 'reading', 'upload'] as const;
export const JourneyTaskKindSchema = z.enum(JOURNEY_TASK_KINDS);
export type JourneyTaskKind = z.infer<typeof JourneyTaskKindSchema>;

export const JOURNEY_TASK_KIND_LABELS: Record<JourneyTaskKind, string> = {
  check: 'Marcar como feito',
  reading: 'Leitura',
  upload: 'Envio de foto/arquivo',
};

export const JOURNEY_EXAM_STATUSES = ['pending', 'submitted', 'approved', 'rejected'] as const;
export const JourneyExamStatusSchema = z.enum(JOURNEY_EXAM_STATUSES);
export type JourneyExamStatus = z.infer<typeof JourneyExamStatusSchema>;

export const JOURNEY_EXAM_STATUS_LABELS: Record<JourneyExamStatus, string> = {
  pending: 'Pendente',
  submitted: 'Enviado',
  approved: 'Aprovado',
  rejected: 'Recusado',
};

/** Badge tone (mapped to theme tokens by the web). Same values as the core `Tone`. */
export const JOURNEY_TONES = ['neutral', 'accent', 'success', 'info', 'warning', 'danger'] as const;
export const JourneyToneSchema = z.enum(JOURNEY_TONES);
export type JourneyTone = z.infer<typeof JourneyToneSchema>;

/**
 * Computed phase (`getCasePhase`):
 * - `evaluation` "Avaliação feita" (info) — no surgery date, status evaluation
 * - `pre_pending` "Pré · exames pendentes" (accent) — required exam not sent/approved or required task overdue
 * - `pre_ready` "Pré · tudo pronto" (success)
 * - `pre_no_date` "Pré · aguardando data" (info) — pre-op without surgery date and nothing pending
 * - `surgery_day` "Cirurgia hoje" (warning)
 * - `post` "Pós · Nº dia" (neutral) — N = days since surgery in the clinic time zone (surgery day = 0)
 * - `completed` "Alta" (success) · `cancelled` "Cancelado" (neutral)
 */
export const JOURNEY_PHASE_KEYS = [
  'evaluation',
  'pre_pending',
  'pre_ready',
  'pre_no_date',
  'surgery_day',
  'post',
  'completed',
  'cancelled',
] as const;
export const JourneyPhaseKeySchema = z.enum(JOURNEY_PHASE_KEYS);
export type JourneyPhaseKey = z.infer<typeof JourneyPhaseKeySchema>;

export const JourneyPhaseSchema = z.object({
  key: JourneyPhaseKeySchema,
  /** pt-BR label, e.g. "Pré · exames pendentes", "Pós · 6º dia". */
  label: z.string(),
  tone: JourneyToneSchema,
  /** Days since surgery (≥ 1) when key = `post` with a known date, else null. */
  postOpDay: z.number().int().nullable(),
});
export type JourneyPhase = z.infer<typeof JourneyPhaseSchema>;

/**
 * What the patient Home headline should say:
 * `evaluation` "Vamos planejar sua cirurgia." · `pre` "Sua cirurgia está chegando." ·
 * `surgery_day` "Hoje é o grande dia." · `post` "Boa recuperação." · `completed` / `cancelled`.
 */
export const JOURNEY_HEADLINES = ['evaluation', 'pre', 'surgery_day', 'post', 'completed', 'cancelled'] as const;
export const JourneyHeadlineSchema = z.enum(JOURNEY_HEADLINES);
export type JourneyHeadline = z.infer<typeof JourneyHeadlineSchema>;

/** Realtime events (Socket.IO) emitted by the journey module. */
export const JOURNEY_SOCKET_EVENTS = {
  /** Something in a case changed (case fields, stages, tasks, exams). Sent to the patient and to the staff room. */
  caseUpdated: 'journey:case.updated',
} as const;

export const JourneyCaseSocketPayloadSchema = z.object({
  caseId: z.uuid(),
  patientId: z.uuid(),
  /** e.g. `case.updated`, `task.completed`, `exam.submitted`, `exam.reviewed`, `content.updated`. */
  reason: z.string(),
});
export type JourneyCaseSocketPayload = z.infer<typeof JourneyCaseSocketPayloadSchema>;

/** Suggested file purposes for `POST /api/files` (any `journey.*` purpose is accepted). */
export const JOURNEY_FILE_PURPOSES = {
  exam: 'journey.exam',
  taskUpload: 'journey.task_upload',
} as const;

// ------------------------------------------------------------------------------------------------
// Settings (module settings; see `settingsSchema` in the API)
// ------------------------------------------------------------------------------------------------

export interface JourneySettings {
  /** KPI "Exames pendentes": patients with surgery within N days. Default 10. */
  pendingExamsWindowDays: number;
  /** "Para fazer agora": readings/uploads due within N days. Default 10. */
  todoWindowDays: number;
  /** Push the patient the day before a pending task is due (once). Default true. */
  taskReminders: boolean;
  /** Local hour (clinic time zone) after which reminders are sent. Default 9. */
  reminderHour: number;
  /** Notify the team when a patient sends an exam. Default true. */
  notifyStaffOnExamSubmitted: boolean;
  /** Patients may send exams through the app. Default true. */
  patientExamUpload: boolean;
  /** Max files attached to one exam. Default 10. */
  maxFilesPerExam: number;
}

/** Public settings (bootstrap `modules[].settings` for `journey`). */
export interface JourneyPublicSettings {
  patientExamUpload: boolean;
  maxFilesPerExam: number;
}

// ------------------------------------------------------------------------------------------------
// Shared pieces
// ------------------------------------------------------------------------------------------------

export const JourneyPersonRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  jobTitle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type JourneyPersonRef = z.infer<typeof JourneyPersonRefSchema>;

/** File attached to an exam or task (core FileDto + when it was attached). */
export const JourneyFileDtoSchema = FileDtoSchema.extend({ attachedAt: IsoDateTime });
export type JourneyFileDto = z.infer<typeof JourneyFileDtoSchema>;

export const JourneyProgressSchema = z.object({ done: z.number().int(), total: z.number().int() });
export type JourneyProgress = z.infer<typeof JourneyProgressSchema>;

export const JourneyStageDtoSchema = z.object({
  id: z.uuid(),
  order: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  kind: JourneyStageKindSchema,
  /** Days relative to the surgery (negative = before; null = no automatic date). */
  offsetDays: z.number().int().nullable(),
  /** Computed from surgeryAt + offsetDays, or set manually (`manualDate`). Show "até {dia}" for `exams`. */
  dueAt: IsoDateTime.nullable(),
  manualDate: z.boolean(),
  /** Display status (computed unless `statusLocked`). */
  status: JourneyStageStatusSchema,
  /** True when the team set the status by hand (automatic rules no longer apply). */
  statusLocked: z.boolean(),
  completedAt: IsoDateTime.nullable(),
  /** `exams` stages: exams sent (submitted or approved) out of all exams — "2 de 4 enviados". */
  progress: z.object({ done: z.number().int(), total: z.number().int(), label: z.string() }).nullable(),
});
export type JourneyStageDto = z.infer<typeof JourneyStageDtoSchema>;

export const JourneyTaskDtoSchema = z.object({
  id: z.uuid(),
  caseId: z.uuid(),
  phase: JourneyTaskPhaseSchema,
  order: z.number().int(),
  kind: JourneyTaskKindSchema,
  title: z.string(),
  description: z.string().nullable(),
  /** Markdown (for `reading`). */
  content: z.string().nullable(),
  estimatedMinutes: z.number().int().nullable(),
  dueOffsetDays: z.number().int().nullable(),
  dueAt: IsoDateTime.nullable(),
  manualDate: z.boolean(),
  required: z.boolean(),
  /** For `upload` tasks, e.g. "curativo". */
  uploadCategory: z.string().nullable(),
  completedAt: IsoDateTime.nullable(),
  completedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Not completed and the due day already passed (clinic time zone). */
  overdue: z.boolean(),
  files: z.array(JourneyFileDtoSchema),
});
export type JourneyTaskDto = z.infer<typeof JourneyTaskDtoSchema>;

export const JourneyExamDtoSchema = z.object({
  id: z.uuid(),
  caseId: z.uuid(),
  order: z.number().int(),
  name: z.string(),
  instructions: z.string().nullable(),
  required: z.boolean(),
  status: JourneyExamStatusSchema,
  rejectionReason: z.string().nullable(),
  submittedAt: IsoDateTime.nullable(),
  reviewedAt: IsoDateTime.nullable(),
  reviewedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Newest first. Files attached after `reviewedAt` belong to the latest submission. */
  files: z.array(JourneyFileDtoSchema),
});
export type JourneyExamDto = z.infer<typeof JourneyExamDtoSchema>;

export const JourneyExamsSummarySchema = z.object({
  total: z.number().int(),
  required: z.number().int(),
  /** Sent = submitted + approved (the "2 de 4 enviados" numerator). */
  sent: z.number().int(),
  approved: z.number().int(),
  /** Submitted and waiting for the team's review. */
  awaitingReview: z.number().int(),
  rejected: z.number().int(),
  /** pending + rejected (all exams, required or not). */
  toSend: z.number().int(),
  /** Names of required exams still to send (pending or rejected), in order. */
  missingRequired: z.array(z.string()),
});
export type JourneyExamsSummary = z.infer<typeof JourneyExamsSummarySchema>;

/** "Para fazer agora" item on the patient Home. */
export const JourneyTodoItemSchema = z.object({
  /** `exams` or `task:<taskId>`. */
  id: z.string(),
  type: z.enum(['exams', 'task']),
  /** `send_exams` → /orientacoes/exames · `read` → open the reading sheet · `upload` → send a file · `check` → mark done. */
  action: z.enum(['send_exams', 'read', 'upload', 'check']),
  /** pt-BR, ready to show: "Enviar 2 exames", "Jejum de 8 horas". */
  title: z.string(),
  /** pt-BR: "Hemograma e coagulograma", "Leva 3 minutos". */
  description: z.string().nullable(),
  taskId: z.uuid().nullable(),
  taskKind: JourneyTaskKindSchema.nullable(),
  /** For `send_exams`: ids and names of the exams to send. */
  examIds: z.array(z.uuid()),
  examNames: z.array(z.string()),
  estimatedMinutes: z.number().int().nullable(),
  dueAt: IsoDateTime.nullable(),
  overdue: z.boolean(),
});
export type JourneyTodoItem = z.infer<typeof JourneyTodoItemSchema>;

// ------------------------------------------------------------------------------------------------
// Patient endpoints
// ------------------------------------------------------------------------------------------------

/** Current case as seen by the patient (Home: hero, "Para fazer agora", timeline, counters). */
export const JourneyPatientCaseDtoSchema = z.object({
  id: z.uuid(),
  status: JourneyCaseStatusSchema,
  statusLabel: z.string(),
  procedureName: z.string(),
  surgeon: JourneyPersonRefSchema.nullable(),
  /** null = "A definir". */
  surgeryAt: IsoDateTime.nullable(),
  /** Free text such as "06:00". */
  admissionTime: z.string().nullable(),
  location: z.string().nullable(),
  phase: JourneyPhaseSchema,
  headline: JourneyHeadlineSchema,
  /** Calendar days until the surgery (clinic time zone): 8 → "8 DIAS"; 0 = today; negative after. */
  daysUntilSurgery: z.number().int().nullable(),
  /** Days since the surgery (≥ 1) after it, else null → "Pós · 6º dia". */
  postOpDay: z.number().int().nullable(),
  todo: z.array(JourneyTodoItemSchema),
  timeline: z.array(JourneyStageDtoSchema),
  tasks: z.object({ pre: JourneyProgressSchema, post: JourneyProgressSchema }),
  exams: JourneyExamsSummarySchema,
  completedAt: IsoDateTime.nullable(),
});
export type JourneyPatientCaseDto = z.infer<typeof JourneyPatientCaseDtoSchema>;

/** `GET /me/current` — the active case, or the latest completed one ("Alta"), or null. */
export const JourneyMeCurrentResponseSchema = z.object({ case: JourneyPatientCaseDtoSchema.nullable() });
export type JourneyMeCurrentResponse = z.infer<typeof JourneyMeCurrentResponseSchema>;

/** `GET /me/tasks?phase=pre|post` (phase defaults to the case's current phase). */
export const JourneyMeTasksQuerySchema = z.object({ phase: JourneyTaskPhaseSchema.optional() });
export type JourneyMeTasksQuery = z.infer<typeof JourneyMeTasksQuerySchema>;

export const JourneyMeTasksResponseSchema = z.object({
  caseId: z.uuid().nullable(),
  procedureName: z.string().nullable(),
  phase: JourneyTaskPhaseSchema,
  /** Phase the patient is in now (pre before the surgery, post after) — default tab. */
  currentPhase: JourneyTaskPhaseSchema,
  /** Case is closed (completed/cancelled): read-only. */
  readOnly: z.boolean(),
  progress: JourneyProgressSchema,
  items: z.array(JourneyTaskDtoSchema),
});
export type JourneyMeTasksResponse = z.infer<typeof JourneyMeTasksResponseSchema>;

/** `POST /me/tasks/:id/complete` — `fileIds` (from `POST /api/files`, purpose `journey.*`) required for `upload` tasks. */
export const JourneyCompleteTaskBodySchema = z
  .object({ fileIds: z.array(z.uuid()).max(10).optional() })
  .nullish();
export type JourneyCompleteTaskBody = z.infer<typeof JourneyCompleteTaskBodySchema>;

/** `GET /me/exams` */
export const JourneyMeExamsResponseSchema = z.object({
  caseId: z.uuid().nullable(),
  procedureName: z.string().nullable(),
  readOnly: z.boolean(),
  /** Clinic allows sending exams through the app. */
  uploadEnabled: z.boolean(),
  maxFilesPerExam: z.number().int(),
  summary: JourneyExamsSummarySchema,
  items: z.array(JourneyExamDtoSchema),
});
export type JourneyMeExamsResponse = z.infer<typeof JourneyMeExamsResponseSchema>;

/** `POST /me/exams/:id/files` and staff `POST /cases/:id/exams/:examId/files`. */
export const JourneyAttachFilesBodySchema = z.object({
  fileIds: z.array(z.uuid()).min(1, 'Envie pelo menos um arquivo').max(10),
});
export type JourneyAttachFilesBody = z.infer<typeof JourneyAttachFilesBodySchema>;

// ------------------------------------------------------------------------------------------------
// Staff endpoints
// ------------------------------------------------------------------------------------------------

export const JourneyNextStepSourceSchema = z.enum(['note', 'computed']);

export const JourneyCaseListItemSchema = z.object({
  id: z.uuid(),
  patient: z.object({ id: z.uuid(), name: z.string(), avatarUrl: z.string().nullable() }),
  procedureName: z.string(),
  surgeon: JourneyPersonRefSchema.nullable(),
  surgeryAt: IsoDateTime.nullable(),
  status: JourneyCaseStatusSchema,
  phase: JourneyPhaseSchema,
  /** `next_step_note` when filled, else computed ("Cobrar hemograma e coagulograma"). */
  nextStep: z.string().nullable(),
  nextStepSource: JourneyNextStepSourceSchema.nullable(),
  exams: z.object({ toSend: z.number().int(), awaitingReview: z.number().int() }),
  updatedAt: IsoDateTime,
});
export type JourneyCaseListItem = z.infer<typeof JourneyCaseListItemSchema>;

export const JOURNEY_CASE_SORTS = ['surgery_at', 'name', 'updated_at'] as const;

/** `GET /cases` — "Pacientes em acompanhamento". Default: active cases by surgery date (desc, undated last). */
export const JourneyCaseListQuerySchema = PaginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  /** A status, `active` (default: evaluation/pre_op/surgery_scheduled/post_op) or `all`. */
  status: z.union([JourneyCaseStatusSchema, z.enum(['active', 'all'])]).default('active'),
  q: z.string().trim().max(100).optional(),
  surgeonId: z.uuid().optional(),
  sort: z.enum(JOURNEY_CASE_SORTS).default('surgery_at'),
  /** Default: `desc` for surgery_at/updated_at, `asc` for name. Undated cases always come last. */
  order: z.enum(['asc', 'desc']).optional(),
});
export type JourneyCaseListQuery = z.input<typeof JourneyCaseListQuerySchema>;

export const JourneyCaseListResponseSchema = paginatedSchema(JourneyCaseListItemSchema);
export type JourneyCaseListResponse = z.infer<typeof JourneyCaseListResponseSchema>;

export const JourneyCaseSummaryDtoSchema = z.object({
  id: z.uuid(),
  procedureName: z.string(),
  surgeon: JourneyPersonRefSchema.nullable(),
  surgeryAt: IsoDateTime.nullable(),
  status: JourneyCaseStatusSchema,
  phase: JourneyPhaseSchema,
  active: z.boolean(),
  startedAt: IsoDateTime,
  completedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type JourneyCaseSummaryDto = z.infer<typeof JourneyCaseSummaryDtoSchema>;

/** `GET /patients/:patientId/cases` — newest first; `currentCaseId` = active case (if any). */
export const JourneyPatientCasesResponseSchema = z.object({
  currentCaseId: z.uuid().nullable(),
  items: z.array(JourneyCaseSummaryDtoSchema),
});
export type JourneyPatientCasesResponse = z.infer<typeof JourneyPatientCasesResponseSchema>;

/**
 * `GET /patients/:patientId/summary` — clinical summary of the patient's ACTIVE case (slot
 * `patient.summary`, chat sidebar, agenda detail). Same fields as the core `JourneyPatientSummary`
 * contract plus `statusLabel` and the computed `phase` (key/label/tone/postOpDay). Not audited
 * (same data as the case list); the full case detail (`GET /cases/:id`) is.
 */
export const JourneyPatientSummaryDtoSchema = z.object({
  caseId: z.uuid(),
  procedureName: z.string(),
  surgeonId: z.uuid().nullable(),
  surgeonName: z.string().nullable(),
  surgeryAt: IsoDateTime.nullable(),
  admissionTime: z.string().nullable(),
  location: z.string().nullable(),
  status: JourneyCaseStatusSchema,
  statusLabel: z.string(),
  phase: JourneyPhaseSchema,
  phaseLabel: z.string(),
  phaseTone: JourneyToneSchema,
  /** e.g. "Hemograma e coagulograma"; null when nothing is pending. */
  pendingLabel: z.string().nullable(),
  nextStep: z.string().nullable(),
});
export type JourneyPatientSummaryDto = z.infer<typeof JourneyPatientSummaryDtoSchema>;

export const JourneyPatientSummaryResponseSchema = z.object({ summary: JourneyPatientSummaryDtoSchema.nullable() });
export type JourneyPatientSummaryResponse = z.infer<typeof JourneyPatientSummaryResponseSchema>;

export const JourneyCaseDetailDtoSchema = z.object({
  id: z.uuid(),
  patient: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    phone: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    status: z.string(),
  }),
  procedureId: z.uuid().nullable(),
  procedureName: z.string(),
  templateId: z.uuid().nullable(),
  surgeon: JourneyPersonRefSchema.nullable(),
  surgeryAt: IsoDateTime.nullable(),
  admissionTime: z.string().nullable(),
  location: z.string().nullable(),
  status: JourneyCaseStatusSchema,
  statusLabel: z.string(),
  active: z.boolean(),
  phase: JourneyPhaseSchema,
  nextStepNote: z.string().nullable(),
  nextStep: z.string().nullable(),
  nextStepSource: JourneyNextStepSourceSchema.nullable(),
  pendingLabel: z.string().nullable(),
  daysUntilSurgery: z.number().int().nullable(),
  postOpDay: z.number().int().nullable(),
  /** Agenda appointment the surgery date came from (logical reference, no FK). */
  surgeryAppointmentId: z.uuid().nullable(),
  startedAt: IsoDateTime,
  completedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  stages: z.array(JourneyStageDtoSchema),
  tasks: z.array(JourneyTaskDtoSchema),
  exams: z.array(JourneyExamDtoSchema),
  examsSummary: JourneyExamsSummarySchema,
  taskProgress: z.object({ pre: JourneyProgressSchema, post: JourneyProgressSchema }),
});
export type JourneyCaseDetailDto = z.infer<typeof JourneyCaseDetailDtoSchema>;

const OptionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const RequiredText = (max: number, message: string) => z.string().trim().min(1, message).max(max);
const OffsetDays = z.number().int().min(-3650).max(3650);
const IsoInstant = z.iso.datetime({ offset: true, error: 'Data/hora inválida (ISO-8601)' });

/** Statuses the team can create a case with. */
export const JourneyCreatableStatusSchema = z.enum(['evaluation', 'pre_op', 'surgery_scheduled', 'post_op']);

/**
 * `POST /cases` — from a procedure (its default template) and/or an explicit template.
 * `templateId: null` creates an empty case; omitted → the procedure's default template.
 */
export const JourneyCreateCaseBodySchema = z
  .object({
    patientId: z.uuid(),
    procedureId: z.uuid().nullable().optional(),
    templateId: z.uuid().nullable().optional(),
    /** Required without procedureId; overrides the procedure name otherwise. */
    procedureName: z.string().trim().min(1).max(160).optional(),
    surgeonId: z.uuid().nullable().optional(),
    surgeryAt: IsoInstant.nullable().optional(),
    admissionTime: OptionalText(40),
    location: OptionalText(200),
    nextStepNote: OptionalText(500),
    /** Default: `pre_op` when surgeryAt is given, else `evaluation`. */
    status: JourneyCreatableStatusSchema.optional(),
  })
  .refine((b) => Boolean(b.procedureId) || Boolean(b.procedureName), {
    message: 'Informe o procedimento',
    path: ['procedureName'],
  });
export type JourneyCreateCaseBody = z.input<typeof JourneyCreateCaseBodySchema>;

/** `PATCH /cases/:id` — changing `surgeryAt` recalculates due dates (except manual ones). */
export const JourneyUpdateCaseBodySchema = z.object({
  procedureId: z.uuid().nullable().optional(),
  procedureName: z.string().trim().min(1).max(160).optional(),
  surgeonId: z.uuid().nullable().optional(),
  surgeryAt: IsoInstant.nullable().optional(),
  admissionTime: OptionalText(40),
  location: OptionalText(200),
  nextStepNote: OptionalText(500),
  status: JourneyCaseStatusSchema.optional(),
});
export type JourneyUpdateCaseBody = z.input<typeof JourneyUpdateCaseBodySchema>;

/** `POST /cases/:id/template` — appends the template's stages, tasks and exams to the case. */
export const JourneyApplyTemplateBodySchema = z.object({ templateId: z.uuid() });
export type JourneyApplyTemplateBody = z.infer<typeof JourneyApplyTemplateBodySchema>;

export const JourneyStageInputSchema = z.object({
  title: RequiredText(160, 'Informe o título'),
  description: OptionalText(1000),
  kind: JourneyStageKindSchema,
  offsetDays: OffsetDays.nullable().optional(),
});
export type JourneyStageInput = z.input<typeof JourneyStageInputSchema>;

export const JourneyTaskInputSchema = z.object({
  phase: JourneyTaskPhaseSchema,
  kind: JourneyTaskKindSchema,
  title: RequiredText(160, 'Informe o título'),
  description: OptionalText(1000),
  content: OptionalText(20000),
  estimatedMinutes: z.number().int().min(1).max(600).nullable().optional(),
  dueOffsetDays: OffsetDays.nullable().optional(),
  required: z.boolean().optional(),
  uploadCategory: OptionalText(60),
});
export type JourneyTaskInput = z.input<typeof JourneyTaskInputSchema>;

export const JourneyExamInputSchema = z.object({
  name: RequiredText(120, 'Informe o nome do exame'),
  instructions: OptionalText(1000),
  required: z.boolean().optional(),
});
export type JourneyExamInput = z.input<typeof JourneyExamInputSchema>;

/** Case stage: `dueAt` set → manual date; `dueAt: null` → back to automatic (surgery + offset). */
export const JourneyCaseStageCreateBodySchema = JourneyStageInputSchema.extend({ dueAt: IsoInstant.nullable().optional() });
export type JourneyCaseStageCreateBody = z.input<typeof JourneyCaseStageCreateBodySchema>;

/** `status: 'auto'` removes the manual lock (automatic rules apply again). */
export const JourneyCaseStageUpdateBodySchema = JourneyCaseStageCreateBodySchema.partial().extend({
  status: z.enum(['auto', 'upcoming', 'done', 'skipped']).optional(),
});
export type JourneyCaseStageUpdateBody = z.input<typeof JourneyCaseStageUpdateBodySchema>;

export const JourneyCaseTaskCreateBodySchema = JourneyTaskInputSchema.extend({ dueAt: IsoInstant.nullable().optional() });
export type JourneyCaseTaskCreateBody = z.input<typeof JourneyCaseTaskCreateBodySchema>;

/** `completed` lets the team mark a task done/undone on behalf of the patient. */
export const JourneyCaseTaskUpdateBodySchema = JourneyCaseTaskCreateBodySchema.partial().extend({
  completed: z.boolean().optional(),
});
export type JourneyCaseTaskUpdateBody = z.input<typeof JourneyCaseTaskUpdateBodySchema>;

export const JourneyCaseExamCreateBodySchema = JourneyExamInputSchema;
export type JourneyCaseExamCreateBody = z.input<typeof JourneyCaseExamCreateBodySchema>;

/** `status: 'pending'` asks the patient to send the exam again (clears the review). */
export const JourneyCaseExamUpdateBodySchema = JourneyExamInputSchema.partial().extend({
  status: z.literal('pending').optional(),
});
export type JourneyCaseExamUpdateBody = z.input<typeof JourneyCaseExamUpdateBodySchema>;

/** `POST /cases/:id/exams/:examId/review` */
export const JourneyReviewExamBodySchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((b) => b.decision === 'approve' || Boolean(b.reason && b.reason.length > 0), {
    message: 'Informe o motivo da recusa',
    path: ['reason'],
  });
export type JourneyReviewExamBody = z.input<typeof JourneyReviewExamBodySchema>;

/** Reorder endpoints: every id of the list, in the new order. */
export const JourneyReorderBodySchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });
export type JourneyReorderBody = z.infer<typeof JourneyReorderBodySchema>;

/** `PUT /cases/:id/tasks/order` — tasks of one phase. */
export const JourneyReorderTasksBodySchema = JourneyReorderBodySchema.extend({ phase: JourneyTaskPhaseSchema });
export type JourneyReorderTasksBody = z.infer<typeof JourneyReorderTasksBodySchema>;

/** `GET /stats` — staff dashboard KPIs. */
export const JourneyStatsDtoSchema = z.object({
  /** KPI "Exames pendentes": required exams not approved yet of active cases with surgery today … +windowDays. */
  pendingExams: z.object({
    count: z.number().int(),
    /** Distinct patients behind `count`. */
    patients: z.number().int(),
    /** Not sent yet (pending/rejected). */
    toSend: z.number().int(),
    /** Sent, waiting for review. */
    awaitingReview: z.number().int(),
    windowDays: z.number().int(),
  }),
  /** Exams waiting for review in every active case. */
  awaitingReview: z.number().int(),
  activeCases: z.number().int(),
  byStatus: z.object({
    evaluation: z.number().int(),
    preOp: z.number().int(),
    postOp: z.number().int(),
  }),
  surgeriesToday: z.number().int(),
  /** Rolling window (now → now + 7 days); the agenda's `surgeriesNextWeek` is the next Monday–Sunday. */
  surgeriesNext7Days: z.number().int(),
});
export type JourneyStatsDto = z.infer<typeof JourneyStatsDtoSchema>;

// ------------------------------------------------------------------------------------------------
// Admin: procedures and templates (permission `journey.templates.manage`; reads: `journey.cases.read`)
// ------------------------------------------------------------------------------------------------

export const JourneyProcedureDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  defaultTemplateId: z.uuid().nullable(),
  defaultTemplateName: z.string().nullable(),
  active: z.boolean(),
  /** Cases created with this procedure (any status). */
  casesCount: z.number().int(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JourneyProcedureDto = z.infer<typeof JourneyProcedureDtoSchema>;

export const JourneyProcedureListQuerySchema = z.object({
  includeInactive: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
});
export const JourneyProcedureListResponseSchema = z.object({ items: z.array(JourneyProcedureDtoSchema) });
export type JourneyProcedureListResponse = z.infer<typeof JourneyProcedureListResponseSchema>;

export const JourneyProcedureBodySchema = z.object({
  name: RequiredText(160, 'Informe o nome do procedimento'),
  description: OptionalText(1000),
  defaultTemplateId: z.uuid().nullable().optional(),
  active: z.boolean().optional(),
});
export type JourneyProcedureBody = z.input<typeof JourneyProcedureBodySchema>;
export const JourneyProcedureUpdateBodySchema = JourneyProcedureBodySchema.partial();
export type JourneyProcedureUpdateBody = z.input<typeof JourneyProcedureUpdateBodySchema>;

export const JourneyTemplateStageDtoSchema = z.object({
  id: z.uuid(),
  order: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  kind: JourneyStageKindSchema,
  offsetDays: z.number().int().nullable(),
});
export type JourneyTemplateStageDto = z.infer<typeof JourneyTemplateStageDtoSchema>;

export const JourneyTemplateTaskDtoSchema = z.object({
  id: z.uuid(),
  phase: JourneyTaskPhaseSchema,
  order: z.number().int(),
  kind: JourneyTaskKindSchema,
  title: z.string(),
  description: z.string().nullable(),
  content: z.string().nullable(),
  estimatedMinutes: z.number().int().nullable(),
  dueOffsetDays: z.number().int().nullable(),
  required: z.boolean(),
  uploadCategory: z.string().nullable(),
});
export type JourneyTemplateTaskDto = z.infer<typeof JourneyTemplateTaskDtoSchema>;

export const JourneyTemplateExamDtoSchema = z.object({
  id: z.uuid(),
  order: z.number().int(),
  name: z.string(),
  instructions: z.string().nullable(),
  required: z.boolean(),
});
export type JourneyTemplateExamDto = z.infer<typeof JourneyTemplateExamDtoSchema>;

export const JourneyTemplateSummaryDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  active: z.boolean(),
  counts: z.object({
    stages: z.number().int(),
    preTasks: z.number().int(),
    postTasks: z.number().int(),
    exams: z.number().int(),
  }),
  /** Procedures using this template as default. */
  procedures: z.array(z.object({ id: z.uuid(), name: z.string() })),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JourneyTemplateSummaryDto = z.infer<typeof JourneyTemplateSummaryDtoSchema>;

export const JourneyTemplateDetailDtoSchema = JourneyTemplateSummaryDtoSchema.extend({
  stages: z.array(JourneyTemplateStageDtoSchema),
  /** Pre tasks first, then post tasks, each by order. */
  tasks: z.array(JourneyTemplateTaskDtoSchema),
  exams: z.array(JourneyTemplateExamDtoSchema),
});
export type JourneyTemplateDetailDto = z.infer<typeof JourneyTemplateDetailDtoSchema>;

export const JourneyTemplateListQuerySchema = JourneyProcedureListQuerySchema;
export const JourneyTemplateListResponseSchema = z.object({ items: z.array(JourneyTemplateSummaryDtoSchema) });
export type JourneyTemplateListResponse = z.infer<typeof JourneyTemplateListResponseSchema>;

/** `POST /templates` and `PUT /templates/:id` (full replacement; array order = display order). */
export const JourneyTemplateBodySchema = z.object({
  name: RequiredText(160, 'Informe o nome do modelo'),
  description: OptionalText(1000),
  active: z.boolean().optional(),
  stages: z.array(JourneyStageInputSchema).max(60).default([]),
  tasks: z.array(JourneyTaskInputSchema).max(150).default([]),
  exams: z.array(JourneyExamInputSchema).max(60).default([]),
});
export type JourneyTemplateBody = z.input<typeof JourneyTemplateBodySchema>;

/** `PATCH /templates/:id` — metadata only. */
export const JourneyTemplateUpdateBodySchema = z.object({
  name: RequiredText(160, 'Informe o nome do modelo').optional(),
  description: OptionalText(1000),
  active: z.boolean().optional(),
});
export type JourneyTemplateUpdateBody = z.input<typeof JourneyTemplateUpdateBodySchema>;

/** `POST /templates/:id/duplicate` */
export const JourneyDuplicateTemplateBodySchema = z
  .object({ name: z.string().trim().min(1).max(160).optional() })
  .nullish();
