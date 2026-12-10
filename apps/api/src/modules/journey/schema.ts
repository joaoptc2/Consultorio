/**
 * Tables of the "journey" module (prefix `journey_`). Core tables are imported only for foreign
 * keys; this file exports ONLY the module's tables. Generate migrations with:
 *   DRIZZLE_SCOPE=journey pnpm --filter @jornada/api db:generate
 */
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { files, tenants, users } from '../../core/db/schema.js';

const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ------------------------------------------------------------------------------------------------
// Templates (journey models) and procedures (clinic catalog)
// ------------------------------------------------------------------------------------------------

export const journeyTemplates = pgTable(
  'journey_templates',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('journey_templates_tenant_idx').on(t.tenantId)],
);

export const journeyTemplateStages = pgTable(
  'journey_template_stages',
  {
    id: id(),
    tenantId: tenantId(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => journeyTemplates.id, { onDelete: 'cascade' }),
    order: integer('sort_order').notNull().default(0),
    title: text('title').notNull(),
    description: text('description'),
    /** `milestone` | `exams` | `surgery` | `appointment` | `post_op` */
    kind: text('kind').notNull(),
    /** Days relative to the surgery (negative = before); null = no automatic date. */
    offsetDays: integer('offset_days'),
    createdAt: createdAt(),
  },
  (t) => [
    index('journey_template_stages_tenant_idx').on(t.tenantId),
    index('journey_template_stages_template_idx').on(t.templateId, t.order),
  ],
);

export const journeyTemplateTasks = pgTable(
  'journey_template_tasks',
  {
    id: id(),
    tenantId: tenantId(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => journeyTemplates.id, { onDelete: 'cascade' }),
    /** `pre` | `post` */
    phase: text('phase').notNull(),
    order: integer('sort_order').notNull().default(0),
    /** `check` | `reading` | `upload` */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    /** Markdown (for `reading`). */
    content: text('content'),
    estimatedMinutes: integer('estimated_minutes'),
    dueOffsetDays: integer('due_offset_days'),
    required: boolean('required').notNull().default(false),
    uploadCategory: text('upload_category'),
    createdAt: createdAt(),
  },
  (t) => [
    index('journey_template_tasks_tenant_idx').on(t.tenantId),
    index('journey_template_tasks_template_idx').on(t.templateId, t.phase, t.order),
  ],
);

export const journeyTemplateExams = pgTable(
  'journey_template_exams',
  {
    id: id(),
    tenantId: tenantId(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => journeyTemplates.id, { onDelete: 'cascade' }),
    order: integer('sort_order').notNull().default(0),
    name: text('name').notNull(),
    instructions: text('instructions'),
    required: boolean('required').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index('journey_template_exams_tenant_idx').on(t.tenantId),
    index('journey_template_exams_template_idx').on(t.templateId, t.order),
  ],
);

export const journeyProcedures = pgTable(
  'journey_procedures',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    description: text('description'),
    defaultTemplateId: uuid('default_template_id').references(() => journeyTemplates.id, { onDelete: 'set null' }),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('journey_procedures_tenant_idx').on(t.tenantId)],
);

// ------------------------------------------------------------------------------------------------
// Cases (the patient's surgical journey) and their copied content
// ------------------------------------------------------------------------------------------------

export const journeyCases = pgTable(
  'journey_cases',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    procedureId: uuid('procedure_id').references(() => journeyProcedures.id, { onDelete: 'set null' }),
    templateId: uuid('template_id').references(() => journeyTemplates.id, { onDelete: 'set null' }),
    /** Copy of the procedure name (the case keeps it if the procedure changes or is deleted). */
    procedureName: text('procedure_name').notNull(),
    surgeonId: uuid('surgeon_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** `evaluation` | `pre_op` | `surgery_scheduled` | `post_op` | `completed` | `cancelled` */
    status: text('status').notNull().default('evaluation'),
    /** Null = "A definir". */
    surgeryAt: ts('surgery_at'),
    /** Free text such as "06:00". */
    admissionTime: text('admission_time'),
    location: text('location'),
    nextStepNote: text('next_step_note'),
    /** Agenda appointment the surgery date came from (logical reference — no FK across modules). */
    surgeryAppointmentId: uuid('surgery_appointment_id'),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    startedAt: ts('started_at').notNull().defaultNow(),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('journey_cases_tenant_idx').on(t.tenantId),
    index('journey_cases_tenant_patient_idx').on(t.tenantId, t.patientId),
    index('journey_cases_tenant_status_surgery_idx').on(t.tenantId, t.status, t.surgeryAt),
    /** One active case per patient (the "current case"). */
    uniqueIndex('journey_cases_one_active_uq')
      .on(t.tenantId, t.patientId)
      .where(sql`${t.status} not in ('completed', 'cancelled')`),
  ],
);

export const journeyCaseStages = pgTable(
  'journey_case_stages',
  {
    id: id(),
    tenantId: tenantId(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => journeyCases.id, { onDelete: 'cascade' }),
    order: integer('sort_order').notNull().default(0),
    title: text('title').notNull(),
    description: text('description'),
    kind: text('kind').notNull(),
    offsetDays: integer('offset_days'),
    dueAt: ts('due_at'),
    /** Due date set by hand: not recalculated when the surgery date changes. */
    manualDate: boolean('manual_date').notNull().default(false),
    /** `upcoming` | `current` | `done` | `skipped` (synced from the automatic rules unless locked). */
    status: text('status').notNull().default('upcoming'),
    /** Status set by the team: automatic rules no longer change it. */
    statusLocked: boolean('status_locked').notNull().default(false),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('journey_case_stages_tenant_idx').on(t.tenantId),
    index('journey_case_stages_case_idx').on(t.caseId, t.order),
  ],
);

export const journeyCaseTasks = pgTable(
  'journey_case_tasks',
  {
    id: id(),
    tenantId: tenantId(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => journeyCases.id, { onDelete: 'cascade' }),
    phase: text('phase').notNull(),
    order: integer('sort_order').notNull().default(0),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    content: text('content'),
    estimatedMinutes: integer('estimated_minutes'),
    dueOffsetDays: integer('due_offset_days'),
    dueAt: ts('due_at'),
    manualDate: boolean('manual_date').notNull().default(false),
    required: boolean('required').notNull().default(false),
    uploadCategory: text('upload_category'),
    completedAt: ts('completed_at'),
    completedBy: uuid('completed_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** "Due tomorrow" push already sent for the current due date (reset when the date changes). */
    reminderSentAt: ts('reminder_sent_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('journey_case_tasks_tenant_idx').on(t.tenantId),
    index('journey_case_tasks_case_idx').on(t.caseId, t.phase, t.order),
    index('journey_case_tasks_tenant_due_idx').on(t.tenantId, t.dueAt),
  ],
);

export const journeyCaseTaskFiles = pgTable(
  'journey_case_task_files',
  {
    id: id(),
    tenantId: tenantId(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => journeyCaseTasks.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    attachedBy: uuid('attached_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('journey_case_task_files_tenant_idx').on(t.tenantId),
    uniqueIndex('journey_case_task_files_uq').on(t.taskId, t.fileId),
  ],
);

export const journeyCaseExams = pgTable(
  'journey_case_exams',
  {
    id: id(),
    tenantId: tenantId(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => journeyCases.id, { onDelete: 'cascade' }),
    order: integer('sort_order').notNull().default(0),
    name: text('name').notNull(),
    instructions: text('instructions'),
    required: boolean('required').notNull().default(true),
    /** `pending` | `submitted` | `approved` | `rejected` */
    status: text('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    submittedAt: ts('submitted_at'),
    reviewedAt: ts('reviewed_at'),
    reviewedBy: uuid('reviewed_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('journey_case_exams_tenant_idx').on(t.tenantId),
    index('journey_case_exams_case_idx').on(t.caseId, t.order),
    index('journey_case_exams_tenant_status_idx').on(t.tenantId, t.status),
  ],
);

export const journeyCaseExamFiles = pgTable(
  'journey_case_exam_files',
  {
    id: id(),
    tenantId: tenantId(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => journeyCaseExams.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    attachedBy: uuid('attached_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('journey_case_exam_files_tenant_idx').on(t.tenantId),
    uniqueIndex('journey_case_exam_files_uq').on(t.examId, t.fileId),
  ],
);

export type JourneyTemplateRow = typeof journeyTemplates.$inferSelect;
export type JourneyTemplateStageRow = typeof journeyTemplateStages.$inferSelect;
export type JourneyTemplateTaskRow = typeof journeyTemplateTasks.$inferSelect;
export type JourneyTemplateExamRow = typeof journeyTemplateExams.$inferSelect;
export type JourneyProcedureRow = typeof journeyProcedures.$inferSelect;
export type JourneyCaseRow = typeof journeyCases.$inferSelect;
export type JourneyCaseStageRow = typeof journeyCaseStages.$inferSelect;
export type JourneyCaseTaskRow = typeof journeyCaseTasks.$inferSelect;
export type JourneyCaseExamRow = typeof journeyCaseExams.$inferSelect;
export type JourneyCaseTaskFileRow = typeof journeyCaseTaskFiles.$inferSelect;
export type JourneyCaseExamFileRow = typeof journeyCaseExamFiles.$inferSelect;
