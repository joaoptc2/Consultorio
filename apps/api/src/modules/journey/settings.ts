import { z } from 'zod';
import type { JourneyPublicSettings, JourneySettings } from '@jornada/shared';

/**
 * Per-tenant settings of the journey module (`tenant_modules.settings`). Every field has a default
 * (`parse({})` must succeed). The shape mirrors `JourneySettings` in @jornada/shared.
 */
export const journeySettingsSchema = z.object({
  /** KPI "Exames pendentes": patients with surgery within N days. */
  pendingExamsWindowDays: z.number().int().min(1).max(90).default(10),
  /** "Para fazer agora": readings/uploads due within N days. */
  todoWindowDays: z.number().int().min(1).max(60).default(10),
  /** Push the patient the day before a pending task is due (once per due date). */
  taskReminders: z.boolean().default(true),
  /** Local hour (clinic time zone) after which the daily reminders go out. */
  reminderHour: z.number().int().min(0).max(23).default(9),
  /** Notify the team (admin/staff + the case surgeon) when a patient sends an exam. */
  notifyStaffOnExamSubmitted: z.boolean().default(true),
  /** Patients can send exams through the app. */
  patientExamUpload: z.boolean().default(true),
  /** Max files attached to one exam. */
  maxFilesPerExam: z.number().int().min(1).max(30).default(10),
});

// Compile-time check: the schema output matches the shared interface.
type SchemaSettings = z.infer<typeof journeySettingsSchema>;
const _shapeCheck: SchemaSettings extends JourneySettings ? (JourneySettings extends SchemaSettings ? true : never) : never = true;
void _shapeCheck;

export const JOURNEY_CLINIC_EDITABLE_SETTINGS = [
  'pendingExamsWindowDays',
  'todoWindowDays',
  'taskReminders',
  'reminderHour',
  'notifyStaffOnExamSubmitted',
  'patientExamUpload',
] as const satisfies readonly (keyof JourneySettings)[];

export function journeyPublicSettings(settings: JourneySettings): JourneyPublicSettings {
  return { patientExamUpload: settings.patientExamUpload, maxFilesPerExam: settings.maxFilesPerExam };
}
