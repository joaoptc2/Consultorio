/**
 * DTOs of the "agenda" module shared by API and web (owned by the agenda module).
 *
 * Every name is prefixed with `Agenda`/`AGENDA_` because all module DTOs are re-exported from the
 * package root. Dates are ISO-8601 strings (UTC); "por dia" calculations use the clinic time zone.
 * Routes live under `/api/m/agenda` (see docs/MODULES.md → Módulo agenda and docs/modules/agenda.md).
 */
import { z } from 'zod';
import { IsoDate, IsoDateTime } from './common.js';

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

export const AGENDA_APPOINTMENT_KINDS = ['surgery', 'consultation', 'return', 'exam', 'other'] as const;
export const AgendaAppointmentKindSchema = z.enum(AGENDA_APPOINTMENT_KINDS);
export type AgendaAppointmentKind = z.infer<typeof AgendaAppointmentKindSchema>;

export const AGENDA_KIND_LABELS: Record<AgendaAppointmentKind, string> = {
  surgery: 'Cirurgia',
  consultation: 'Consulta',
  return: 'Retorno',
  exam: 'Exame',
  other: 'Outro',
};

export const AGENDA_APPOINTMENT_STATUSES = [
  'pending_confirmation',
  'confirmed',
  'reschedule_requested',
  'cancelled',
  'completed',
  'no_show',
] as const;
export const AgendaAppointmentStatusSchema = z.enum(AGENDA_APPOINTMENT_STATUSES);
export type AgendaAppointmentStatus = z.infer<typeof AgendaAppointmentStatusSchema>;

export const AGENDA_STATUS_LABELS: Record<AgendaAppointmentStatus, string> = {
  pending_confirmation: 'Aguardando confirmação',
  confirmed: 'Confirmado',
  reschedule_requested: 'Remarcação solicitada',
  cancelled: 'Cancelado',
  completed: 'Realizado',
  no_show: 'Não compareceu',
};

/** Badge tone per status (mapped to theme tokens by the web: accent → accentSoft, success → successSoft…). */
export const AGENDA_STATUS_TONES: Record<AgendaAppointmentStatus, 'neutral' | 'accent' | 'success' | 'info' | 'warning' | 'danger'> = {
  pending_confirmation: 'accent',
  confirmed: 'success',
  reschedule_requested: 'warning',
  cancelled: 'danger',
  completed: 'neutral',
  no_show: 'danger',
};

/** Statuses that occupy the professional's time (used by conflict detection and availability). */
export const AGENDA_BLOCKING_STATUSES = ['pending_confirmation', 'confirmed', 'reschedule_requested', 'completed'] as const;

export const AGENDA_LOCATION_KINDS = ['clinic', 'hospital', 'other'] as const;
export const AgendaLocationKindSchema = z.enum(AGENDA_LOCATION_KINDS);
export type AgendaLocationKind = z.infer<typeof AgendaLocationKindSchema>;

/** Google sync state of an appointment. `disabled` = no Google calendar for its professional. */
export const AGENDA_SYNC_STATES = ['pending', 'synced', 'error', 'disabled'] as const;
export const AgendaSyncStateSchema = z.enum(AGENDA_SYNC_STATES);
export type AgendaSyncState = z.infer<typeof AgendaSyncStateSchema>;

export const AGENDA_APPOINTMENT_ORIGINS = ['app', 'google'] as const;
export const AgendaAppointmentOriginSchema = z.enum(AGENDA_APPOINTMENT_ORIGINS);
export type AgendaAppointmentOrigin = z.infer<typeof AgendaAppointmentOriginSchema>;

/**
 * What goes into the Google event title/description (Google is a third party, outside Brazil):
 * - `full`: type, procedure and patient name, phone, location address and admission time;
 * - `name_and_type`: patient name + appointment type;
 * - `type_only` (default, privacy by design): only the appointment type, no personal data.
 * The two modes with personal data only take effect after a clinic admin acknowledges the LGPD
 * notice (`googleEventPrivacyAck`, PUT /api/m/agenda/google/privacy, audited).
 */
export const AGENDA_GOOGLE_PRIVACY_MODES = ['full', 'name_and_type', 'type_only'] as const;
export const AgendaGooglePrivacySchema = z.enum(AGENDA_GOOGLE_PRIVACY_MODES);
export type AgendaGooglePrivacy = z.infer<typeof AgendaGooglePrivacySchema>;

/** Version of the LGPD notice shown before sending patient data to Google (bump when the text changes). */
export const AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION = 1;

/** Who acknowledged sending patient data to Google, for which mode and notice version (server-stamped). */
export const AgendaGooglePrivacyAckSchema = z.object({
  mode: z.enum(['name_and_type', 'full']),
  userId: z.string(),
  userName: z.string(),
  at: z.string(),
  noticeVersion: z.number().int(),
});
export type AgendaGooglePrivacyAck = z.infer<typeof AgendaGooglePrivacyAckSchema>;

const PRIVACY_LEVEL: Record<AgendaGooglePrivacy, number> = { type_only: 0, name_and_type: 1, full: 2 };

/**
 * Mode actually applied to Google events: a mode with personal data counts only when an admin
 * acknowledged at least that level of disclosure for the current notice; otherwise `type_only`
 * (also covers values written by the platform or before the acknowledgement existed).
 */
export function effectiveGooglePrivacy(settings: { googleEventPrivacy: AgendaGooglePrivacy; googleEventPrivacyAck?: AgendaGooglePrivacyAck | null }): AgendaGooglePrivacy {
  const mode = settings.googleEventPrivacy;
  if (mode === 'type_only') return mode;
  const ack = settings.googleEventPrivacyAck;
  if (!ack || ack.noticeVersion < AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION || PRIVACY_LEVEL[ack.mode] < PRIVACY_LEVEL[mode]) return 'type_only';
  return mode;
}

export const AGENDA_RESCHEDULE_STATUSES = ['open', 'resolved'] as const;
export const AgendaRescheduleStatusSchema = z.enum(AGENDA_RESCHEDULE_STATUSES);
export type AgendaRescheduleStatus = z.infer<typeof AgendaRescheduleStatusSchema>;

/** How the team closed a reschedule request. */
export const AGENDA_RESCHEDULE_RESOLUTIONS = ['rescheduled', 'kept', 'cancelled'] as const;
export const AgendaRescheduleResolutionSchema = z.enum(AGENDA_RESCHEDULE_RESOLUTIONS);
export type AgendaRescheduleResolution = z.infer<typeof AgendaRescheduleResolutionSchema>;

/** Max span of `GET /appointments` and `GET /external-events` (days). */
export const AGENDA_MAX_RANGE_DAYS = 62;
/** Patient list: past appointments shown in `recent` (days). */
export const AGENDA_PATIENT_RECENT_DAYS = 30;
export const AGENDA_MAX_DURATION_MIN = 24 * 60;

/** In-app paths used in notifications/push links. */
export const AGENDA_URLS = {
  patient: '/agenda',
  staff: '/painel/agenda',
  settings: '/painel/configuracoes/agenda',
} as const;

/** Socket.IO events of the module (server → client). */
export const AGENDA_SOCKET_EVENTS = {
  /** An appointment was created/changed/cancelled. Staff room + the patient's room. Payload `AgendaAppointmentSocketPayload`. */
  appointment: 'agenda:appointment',
  /** A reschedule request was opened or resolved. Staff room. Payload `AgendaRescheduleSocketPayload`. */
  rescheduleRequest: 'agenda:reschedule-request',
  /**
   * Google sync state changed (connection, link, pull/push result) or a pull added/changed/removed
   * external busy blocks ("Ocupado"). Staff room. Payload `AgendaSyncSocketPayload`.
   */
  sync: 'agenda:sync',
} as const;

/** Error codes specific to the module. */
export const AGENDA_ERROR_CODES = {
  conflict: 'AGENDA_CONFLICT',
  invalidTransition: 'AGENDA_INVALID_STATUS',
  rescheduleDisabled: 'AGENDA_RESCHEDULE_DISABLED',
  /** `caseId` is not a journey case of the appointment's patient in this clinic. */
  invalidCase: 'AGENDA_INVALID_CASE',
  /** A Google privacy mode with personal data was chosen without acknowledging the LGPD notice. */
  privacyAckRequired: 'AGENDA_PRIVACY_ACK_REQUIRED',
  googleNotConfigured: 'GOOGLE_NOT_CONFIGURED',
  googleNotConnected: 'GOOGLE_NOT_CONNECTED',
  googleError: 'GOOGLE_ERROR',
} as const;

// ---------------------------------------------------------------------------------------------
// Settings (`settingsSchema` of the module)
// ---------------------------------------------------------------------------------------------

export const AgendaTimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido (HH:MM)');

export const AgendaSettingsSchema = z
  .object({
    /** Working days, `Date.getDay()` numbers (0 = domingo … 6 = sábado). Default seg–sáb. */
    weekDays: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .default([1, 2, 3, 4, 5, 6])
      .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
    /** Start of the visible/bookable day (clinic time zone). */
    dayStart: AgendaTimeOfDaySchema.default('07:00'),
    /** End of the visible/bookable day (exclusive). */
    dayEnd: AgendaTimeOfDaySchema.default('19:00'),
    /** Grid/availability slot size. */
    slotMinutes: z.number().int().min(5).max(240).default(30),
    /** Automatic reminders, hours before the start (each sent once per start time). */
    reminderHoursBefore: z
      .array(z.number().int().min(1).max(14 * 24))
      .max(4)
      .default([24])
      .transform((hours) => [...new Set(hours)].sort((a, b) => b - a)),
    googleEventPrivacy: AgendaGooglePrivacySchema.default('type_only'),
    /** Set only by PUT /api/m/agenda/google/privacy (never by the generic settings routes of the clinic). */
    googleEventPrivacyAck: AgendaGooglePrivacyAckSchema.nullable().default(null),
    /** Patients may ask to reschedule from the app. */
    patientCanReschedule: z.boolean().default(true),
  })
  .refine((s) => s.dayStart < s.dayEnd, { message: 'O fim do expediente deve ser depois do início', path: ['dayEnd'] });
export type AgendaSettings = z.infer<typeof AgendaSettingsSchema>;

/** Settings exposed in the public bootstrap (`modules[].settings`). */
export interface AgendaPublicSettings {
  weekDays: number[];
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
  patientCanReschedule: boolean;
}

/**
 * Settings the clinic admin edits with PUT /api/admin/modules/agenda/settings. The Google privacy
 * mode has its own endpoint (PUT /api/m/agenda/google/privacy), which requires the LGPD acknowledgement.
 */
export const AGENDA_CLINIC_EDITABLE_SETTINGS = ['weekDays', 'dayStart', 'dayEnd', 'slotMinutes', 'reminderHoursBefore', 'patientCanReschedule'] as const;

// ---------------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------------

const IsoInstant = z.iso.datetime({ offset: true, error: 'Data/hora inválida (ISO-8601)' });
const OptionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));

export const AgendaProfessionalRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** "Dr. Samir" (title + first name) — chips, grid and KPI labels. */
  shortName: z.string(),
  jobTitle: z.string().nullable(),
  /** Hex color chosen for the professional (staff profile), or null. */
  color: z.string().nullable(),
});
export type AgendaProfessionalRef = z.infer<typeof AgendaProfessionalRefSchema>;

export const AgendaPatientRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
});
export type AgendaPatientRef = z.infer<typeof AgendaPatientRefSchema>;

export const AgendaPersonRefSchema = z.object({ id: z.uuid(), name: z.string() });
export type AgendaPersonRef = z.infer<typeof AgendaPersonRefSchema>;

export const AgendaLocationDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  address: z.string().nullable(),
  kind: AgendaLocationKindSchema,
  active: z.boolean(),
  order: z.number().int(),
});
export type AgendaLocationDto = z.infer<typeof AgendaLocationDtoSchema>;

export const AgendaAppointmentTypeDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: AgendaAppointmentKindSchema,
  defaultDurationMin: z.number().int(),
  requiresConfirmation: z.boolean(),
  active: z.boolean(),
  order: z.number().int(),
});
export type AgendaAppointmentTypeDto = z.infer<typeof AgendaAppointmentTypeDtoSchema>;

export const AgendaSyncInfoSchema = z.object({
  state: AgendaSyncStateSchema,
  error: z.string().nullable(),
  syncedAt: IsoDateTime.nullable(),
  /** True when the appointment exists as an event in Google Calendar. */
  inGoogle: z.boolean(),
});
export type AgendaSyncInfo = z.infer<typeof AgendaSyncInfoSchema>;

export const AgendaRescheduleRefSchema = z.object({
  id: z.uuid(),
  message: z.string(),
  preferredPeriods: z.string().nullable(),
  createdAt: IsoDateTime,
});
export type AgendaRescheduleRef = z.infer<typeof AgendaRescheduleRefSchema>;

// ---------------------------------------------------------------------------------------------
// Appointments (staff)
// ---------------------------------------------------------------------------------------------

export const AgendaAppointmentDtoSchema = z.object({
  id: z.uuid(),
  kind: AgendaAppointmentKindSchema,
  status: AgendaAppointmentStatusSchema,
  typeId: z.uuid().nullable(),
  /** Type name ("Cirurgia", "Primeira consulta"); for blocks without type: kind label. */
  typeName: z.string(),
  /** Procedure for surgeries ("Mastopexia com prótese"), otherwise usually the type name. */
  title: z.string(),
  /** Ready label: "Cirurgia · Mastopexia com prótese" or just "Avaliação anestésica". */
  label: z.string(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  durationMin: z.number().int(),
  /** Hospital admission (surgeries), e.g. 06:00 of the surgery day. */
  admissionAt: IsoDateTime.nullable(),
  /** Null = time block ("Bloqueio") without patient. */
  patient: AgendaPatientRefSchema.nullable(),
  professional: AgendaProfessionalRefSchema.nullable(),
  location: AgendaLocationDtoSchema.nullable(),
  /** Internal notes (team only). */
  notes: z.string().nullable(),
  /** Notes visible to the patient. */
  patientNotes: z.string().nullable(),
  /** Logical reference to the journey case (no FK between modules). */
  caseId: z.uuid().nullable(),
  requiresConfirmation: z.boolean(),
  confirmedAt: IsoDateTime.nullable(),
  cancelledAt: IsoDateTime.nullable(),
  cancelReason: z.string().nullable(),
  lastReminderAt: IsoDateTime.nullable(),
  origin: AgendaAppointmentOriginSchema,
  sync: AgendaSyncInfoSchema,
  rescheduleRequest: AgendaRescheduleRefSchema.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AgendaAppointmentDto = z.infer<typeof AgendaAppointmentDtoSchema>;

/** Journey context of the patient (when the journey module is enabled). */
export const AgendaJourneyContextSchema = z.object({
  caseId: z.uuid(),
  procedureName: z.string(),
  surgeonName: z.string().nullable(),
  phaseLabel: z.string(),
  phaseTone: z.enum(['neutral', 'accent', 'success', 'info', 'warning', 'danger']),
  pendingLabel: z.string().nullable(),
});
export type AgendaJourneyContext = z.infer<typeof AgendaJourneyContextSchema>;

/** `GET /appointments/:id` */
export const AgendaAppointmentDetailSchema = AgendaAppointmentDtoSchema.extend({
  journey: AgendaJourneyContextSchema.nullable(),
  /** Chat conversation of the patient (chat enabled and conversation exists). */
  conversationId: z.uuid().nullable(),
  reminder: z.object({
    /** Ready pt-BR reminder text (WhatsApp/app). */
    text: z.string(),
    /** `https://wa.me/<phone>?text=…` — null without patient phone. */
    whatsappUrl: z.string().nullable(),
    /** "Enviar lembrete pelo app" is available (patient + not cancelled). */
    canSendInApp: z.boolean(),
    /** The chat module is enabled (the in-app reminder is also posted in the conversation). */
    chatEnabled: z.boolean(),
  }),
});
export type AgendaAppointmentDetail = z.infer<typeof AgendaAppointmentDetailSchema>;

/** `GET /appointments?from=&to=&professionalId=&patientId=&status=&kind=&includeCancelled=` */
export const AgendaAppointmentListQuerySchema = z.object({
  from: IsoInstant,
  to: IsoInstant,
  professionalId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  kind: AgendaAppointmentKindSchema.optional(),
  status: AgendaAppointmentStatusSchema.optional(),
  includeCancelled: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
});
export type AgendaAppointmentListQuery = z.input<typeof AgendaAppointmentListQuerySchema>;

export const AgendaAppointmentListResponseSchema = z.object({ items: z.array(AgendaAppointmentDtoSchema) });
export type AgendaAppointmentListResponse = z.infer<typeof AgendaAppointmentListResponseSchema>;

/** `GET /patients/:patientId/appointments` (ficha do paciente → aba Agenda). */
export const AgendaPatientAppointmentsStaffResponseSchema = z.object({
  upcoming: z.array(AgendaAppointmentDtoSchema),
  past: z.array(AgendaAppointmentDtoSchema),
});
export type AgendaPatientAppointmentsStaffResponse = z.infer<typeof AgendaPatientAppointmentsStaffResponseSchema>;

const AppointmentWriteFields = {
  /** Null/omitted = time block without patient (requires `title`). */
  patientId: z.uuid().nullable().optional(),
  professionalId: z.uuid(),
  typeId: z.uuid().nullable().optional(),
  /** Only for appointments without type (blocks); otherwise taken from the type. */
  kind: AgendaAppointmentKindSchema.optional(),
  /** Defaults to the type name (surgeries: the journey procedure when available). */
  title: OptionalText(200),
  startsAt: IsoInstant,
  /** Either `endsAt` or `durationMin` (default: the type duration, or 60). */
  endsAt: IsoInstant.optional(),
  durationMin: z.number().int().min(5).max(AGENDA_MAX_DURATION_MIN).optional(),
  admissionAt: IsoInstant.nullable().optional(),
  locationId: z.uuid().nullable().optional(),
  notes: OptionalText(5000),
  patientNotes: OptionalText(2000),
  caseId: z.uuid().nullable().optional(),
  /** Defaults to `pending_confirmation` when the type requires confirmation (with patient), else `confirmed`. */
  status: z.enum(['pending_confirmation', 'confirmed']).optional(),
  /** "Agendar mesmo assim": skip the conflict check (409 AGENDA_CONFLICT otherwise). */
  force: z.boolean().optional(),
  /** Notify the patient (in-app + push). Default true. */
  notifyPatient: z.boolean().optional(),
};

/** `POST /appointments` */
export const AgendaCreateAppointmentBodySchema = z.object(AppointmentWriteFields);
export type AgendaCreateAppointmentBody = z.input<typeof AgendaCreateAppointmentBodySchema>;

/** `PATCH /appointments/:id` — any subset; time/professional changes re-run the conflict check. */
export const AgendaUpdateAppointmentBodySchema = z.object({
  ...AppointmentWriteFields,
  professionalId: z.uuid().optional(),
  startsAt: IsoInstant.optional(),
  status: z.enum(['pending_confirmation', 'confirmed', 'completed', 'no_show']).optional(),
});
export type AgendaUpdateAppointmentBody = z.input<typeof AgendaUpdateAppointmentBodySchema>;

/** `POST /appointments/:id/cancel` */
export const AgendaCancelBodySchema = z.object({
  reason: OptionalText(500),
  notifyPatient: z.boolean().optional(),
});
export type AgendaCancelBody = z.input<typeof AgendaCancelBodySchema>;

/** `POST /appointments/:id/remind` — `app` = in-app/push (+ chat), `whatsapp` = only logs and returns the wa.me link. */
export const AgendaRemindBodySchema = z.object({ via: z.enum(['app', 'whatsapp']).default('app') });
export type AgendaRemindBody = z.input<typeof AgendaRemindBodySchema>;

export const AgendaRemindResponseSchema = z.object({
  via: z.enum(['app', 'whatsapp']),
  text: z.string(),
  whatsappUrl: z.string().nullable(),
  /** In-app notification (and push) delivered. */
  notified: z.boolean(),
  /** Message posted in the chat conversation (chat enabled). */
  chatMessageId: z.string().nullable(),
  remindedAt: IsoDateTime,
});
export type AgendaRemindResponse = z.infer<typeof AgendaRemindResponseSchema>;

/** One overlapping item in `409 AGENDA_CONFLICT` → `error.details.conflicts`. */
export const AgendaConflictSchema = z.object({
  type: z.enum(['appointment', 'external']),
  id: z.uuid(),
  title: z.string(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  professionalId: z.uuid().nullable(),
  patientName: z.string().nullable(),
});
export type AgendaConflict = z.infer<typeof AgendaConflictSchema>;
export interface AgendaConflictErrorDetails {
  conflicts: AgendaConflict[];
}

// ---------------------------------------------------------------------------------------------
// Availability, professionals, catalog, external events, today, stats
// ---------------------------------------------------------------------------------------------

/** `GET /availability?professionalId=&date=YYYY-MM-DD&durationMin=` */
export const AgendaAvailabilityQuerySchema = z.object({
  professionalId: z.uuid(),
  date: IsoDate,
  durationMin: z.coerce.number().int().min(5).max(AGENDA_MAX_DURATION_MIN).optional(),
  /** Appointment being edited (ignored as busy). */
  excludeAppointmentId: z.uuid().optional(),
});
export type AgendaAvailabilityQuery = z.input<typeof AgendaAvailabilityQuerySchema>;

export const AgendaBusyIntervalSchema = z.object({
  type: z.enum(['appointment', 'external']),
  id: z.uuid(),
  title: z.string(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
});
export type AgendaBusyInterval = z.infer<typeof AgendaBusyIntervalSchema>;

export const AgendaAvailabilityResponseSchema = z.object({
  date: IsoDate,
  timezone: z.string(),
  /** The date is one of the clinic working days (`weekDays`). */
  workingDay: z.boolean(),
  dayStart: z.string(),
  dayEnd: z.string(),
  slotMinutes: z.number().int(),
  durationMin: z.number().int(),
  busy: z.array(AgendaBusyIntervalSchema),
  /** Slots between dayStart and dayEnd; `available` = free for `durationMin` and not in the past. */
  slots: z.array(z.object({ startsAt: IsoDateTime, endsAt: IsoDateTime, available: z.boolean() })),
});
export type AgendaAvailabilityResponse = z.infer<typeof AgendaAvailabilityResponseSchema>;

export const AgendaProfessionalDtoSchema = AgendaProfessionalRefSchema.extend({
  avatarUrl: z.string().nullable(),
  /** Google calendar linked to the professional (null when none). */
  google: z.object({ calendarName: z.string().nullable(), connectionStatus: z.string() }).nullable(),
});
export type AgendaProfessionalDto = z.infer<typeof AgendaProfessionalDtoSchema>;
export const AgendaProfessionalListResponseSchema = z.object({ items: z.array(AgendaProfessionalDtoSchema) });
export type AgendaProfessionalListResponse = z.infer<typeof AgendaProfessionalListResponseSchema>;

export const AgendaCatalogQuerySchema = z.object({
  includeInactive: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
});
export const AgendaTypeListResponseSchema = z.object({ items: z.array(AgendaAppointmentTypeDtoSchema) });
export type AgendaTypeListResponse = z.infer<typeof AgendaTypeListResponseSchema>;
export const AgendaLocationListResponseSchema = z.object({ items: z.array(AgendaLocationDtoSchema) });
export type AgendaLocationListResponse = z.infer<typeof AgendaLocationListResponseSchema>;

/** Google events imported as blocks ("Ocupado"). `title` is null unless privacy is `full`. */
export const AgendaExternalEventDtoSchema = z.object({
  id: z.uuid(),
  professionalId: z.uuid(),
  title: z.string().nullable(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  allDay: z.boolean(),
  calendarName: z.string().nullable(),
});
export type AgendaExternalEventDto = z.infer<typeof AgendaExternalEventDtoSchema>;

/** `GET /external-events?from=&to=&professionalId=` */
export const AgendaExternalEventsQuerySchema = z.object({
  from: IsoInstant,
  to: IsoInstant,
  professionalId: z.uuid().optional(),
});
export const AgendaExternalEventListResponseSchema = z.object({ items: z.array(AgendaExternalEventDtoSchema) });
export type AgendaExternalEventListResponse = z.infer<typeof AgendaExternalEventListResponseSchema>;

/** `GET /today?professionalId=` — painel "Hoje" (clinic time zone). */
export const AgendaTodayQuerySchema = z.object({ professionalId: z.uuid().optional() });
export const AgendaTodayResponseSchema = z.object({
  date: IsoDate,
  timezone: z.string(),
  items: z.array(AgendaAppointmentDtoSchema),
});
export type AgendaTodayResponse = z.infer<typeof AgendaTodayResponseSchema>;

/** `GET /stats` — KPIs "Cirurgias na próxima semana" and "Consultas hoje". */
export const AgendaStatsDtoSchema = z.object({
  surgeriesNextWeek: z.object({
    total: z.number().int(),
    /** Next calendar week (Monday 00:00 → next Monday 00:00, clinic time zone). */
    from: IsoDateTime,
    to: IsoDateTime,
    /** "2 com Dr. Samir · 2 com Dr. Samuel" (sorted by count desc, then name). */
    byProfessional: z.array(z.object({ professionalId: z.uuid().nullable(), name: z.string(), shortName: z.string(), count: z.number().int() })),
  }),
  /** Today's consultations, returns and exams with a patient (not cancelled). */
  consultationsToday: z.object({ total: z.number().int(), awaitingConfirmation: z.number().int() }),
  /** Future appointments waiting for the patient's confirmation. */
  awaitingConfirmation: z.number().int(),
  openRescheduleRequests: z.number().int(),
});
export type AgendaStatsDto = z.infer<typeof AgendaStatsDtoSchema>;

// ---------------------------------------------------------------------------------------------
// Reschedule requests
// ---------------------------------------------------------------------------------------------

export const AgendaRescheduleRequestDtoSchema = z.object({
  id: z.uuid(),
  status: AgendaRescheduleStatusSchema,
  message: z.string(),
  preferredPeriods: z.string().nullable(),
  createdAt: IsoDateTime,
  resolvedAt: IsoDateTime.nullable(),
  resolution: AgendaRescheduleResolutionSchema.nullable(),
  resolutionNote: z.string().nullable(),
  resolvedBy: AgendaPersonRefSchema.nullable(),
  patient: AgendaPatientRefSchema,
  appointment: z.object({
    id: z.uuid(),
    kind: AgendaAppointmentKindSchema,
    label: z.string(),
    status: AgendaAppointmentStatusSchema,
    startsAt: IsoDateTime,
    endsAt: IsoDateTime,
    professional: AgendaProfessionalRefSchema.nullable(),
  }),
});
export type AgendaRescheduleRequestDto = z.infer<typeof AgendaRescheduleRequestDtoSchema>;

/** `GET /reschedule-requests?status=open|resolved|all` */
export const AgendaRescheduleListQuerySchema = z.object({
  status: z.enum(['open', 'resolved', 'all']).default('open'),
});
export const AgendaRescheduleListResponseSchema = z.object({ items: z.array(AgendaRescheduleRequestDtoSchema) });
export type AgendaRescheduleListResponse = z.infer<typeof AgendaRescheduleListResponseSchema>;

/** `POST /reschedule-requests/:id/resolve` */
export const AgendaResolveRescheduleBodySchema = z.object({
  /** `kept` returns the appointment to its previous status; `cancelled` cancels it; `rescheduled` only closes the request. */
  resolution: AgendaRescheduleResolutionSchema,
  note: OptionalText(1000),
});
export type AgendaResolveRescheduleBody = z.input<typeof AgendaResolveRescheduleBodySchema>;

// ---------------------------------------------------------------------------------------------
// Patient
// ---------------------------------------------------------------------------------------------

export const AgendaPatientAppointmentDtoSchema = z.object({
  id: z.uuid(),
  kind: AgendaAppointmentKindSchema,
  status: AgendaAppointmentStatusSchema,
  typeName: z.string(),
  title: z.string(),
  label: z.string(),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  durationMin: z.number().int(),
  admissionAt: IsoDateTime.nullable(),
  professional: z.object({ id: z.uuid(), name: z.string(), jobTitle: z.string().nullable() }).nullable(),
  location: z.object({ name: z.string(), address: z.string().nullable(), kind: AgendaLocationKindSchema }).nullable(),
  patientNotes: z.string().nullable(),
  confirmedAt: IsoDateTime.nullable(),
  canConfirm: z.boolean(),
  canReschedule: z.boolean(),
  rescheduleRequest: AgendaRescheduleRefSchema.nullable(),
});
export type AgendaPatientAppointmentDto = z.infer<typeof AgendaPatientAppointmentDtoSchema>;

/** `GET /me/appointments` */
export const AgendaPatientAppointmentsResponseSchema = z.object({
  /** Not cancelled, not finished yet — soonest first. */
  upcoming: z.array(AgendaPatientAppointmentDtoSchema),
  /** Finished in the last AGENDA_PATIENT_RECENT_DAYS days (not cancelled) — latest first. */
  recent: z.array(AgendaPatientAppointmentDtoSchema),
});
export type AgendaPatientAppointmentsResponse = z.infer<typeof AgendaPatientAppointmentsResponseSchema>;

/** `POST /me/appointments/:id/reschedule` */
export const AgendaPatientRescheduleBodySchema = z.object({
  message: z.string().trim().min(1, 'Conte o motivo ou o melhor horário').max(1000),
  /** e.g. "Manhãs, de segunda a quarta". */
  preferredPeriods: OptionalText(300),
});
export type AgendaPatientRescheduleBody = z.input<typeof AgendaPatientRescheduleBodySchema>;

// ---------------------------------------------------------------------------------------------
// Admin catalog (permission agenda.manage)
// ---------------------------------------------------------------------------------------------

export const AgendaTypeCreateBodySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(80),
  kind: AgendaAppointmentKindSchema,
  defaultDurationMin: z.number().int().min(5).max(AGENDA_MAX_DURATION_MIN).default(60),
  requiresConfirmation: z.boolean().default(true),
  active: z.boolean().default(true),
  order: z.number().int().min(0).max(10_000).optional(),
});
export type AgendaTypeCreateBody = z.input<typeof AgendaTypeCreateBodySchema>;

export const AgendaTypeUpdateBodySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(80).optional(),
  kind: AgendaAppointmentKindSchema.optional(),
  defaultDurationMin: z.number().int().min(5).max(AGENDA_MAX_DURATION_MIN).optional(),
  requiresConfirmation: z.boolean().optional(),
  active: z.boolean().optional(),
  order: z.number().int().min(0).max(10_000).optional(),
});
export type AgendaTypeUpdateBody = z.input<typeof AgendaTypeUpdateBodySchema>;

export const AgendaLocationCreateBodySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(120),
  address: OptionalText(300),
  kind: AgendaLocationKindSchema.default('clinic'),
  active: z.boolean().default(true),
  order: z.number().int().min(0).max(10_000).optional(),
});
export type AgendaLocationCreateBody = z.input<typeof AgendaLocationCreateBodySchema>;

export const AgendaLocationUpdateBodySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(120).optional(),
  address: OptionalText(300),
  kind: AgendaLocationKindSchema.optional(),
  active: z.boolean().optional(),
  order: z.number().int().min(0).max(10_000).optional(),
});
export type AgendaLocationUpdateBody = z.input<typeof AgendaLocationUpdateBodySchema>;

/** `DELETE /types/:id` and `/locations/:id`: in-use items are deactivated instead of deleted. */
export const AgendaDeleteResponseSchema = z.object({ deleted: z.boolean(), deactivated: z.boolean() });
export type AgendaDeleteResponse = z.infer<typeof AgendaDeleteResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------------------------

export const AGENDA_GOOGLE_CONNECTION_STATUSES = ['active', 'revoked', 'error'] as const;
export const AgendaGoogleConnectionStatusSchema = z.enum(AGENDA_GOOGLE_CONNECTION_STATUSES);
export type AgendaGoogleConnectionStatus = z.infer<typeof AgendaGoogleConnectionStatusSchema>;

/** Overall chip state of the staff agenda header. */
export const AGENDA_GOOGLE_OVERALL_STATES = ['not_configured', 'not_connected', 'synced', 'syncing', 'error'] as const;
export const AgendaGoogleOverallSchema = z.enum(AGENDA_GOOGLE_OVERALL_STATES);
export type AgendaGoogleOverall = z.infer<typeof AgendaGoogleOverallSchema>;

export const AgendaGoogleConnectionDtoSchema = z.object({
  id: z.uuid(),
  googleEmail: z.string().nullable(),
  status: AgendaGoogleConnectionStatusSchema,
  lastError: z.string().nullable(),
  owner: AgendaPersonRefSchema.nullable(),
  /** The current user may list calendars / map / disconnect it (admin or owner). */
  canManage: z.boolean(),
  createdAt: IsoDateTime,
});
export type AgendaGoogleConnectionDto = z.infer<typeof AgendaGoogleConnectionDtoSchema>;

export const AgendaGoogleLinkDtoSchema = z.object({
  id: z.uuid(),
  professional: AgendaProfessionalRefSchema,
  connectionId: z.uuid(),
  calendarId: z.string(),
  calendarName: z.string().nullable(),
  importExternal: z.boolean(),
  /** `ok` = last pull succeeded; `pending` = never pulled; `error` = last pull failed. */
  state: z.enum(['ok', 'pending', 'error']),
  lastError: z.string().nullable(),
  lastPullAt: IsoDateTime.nullable(),
  lastPushAt: IsoDateTime.nullable(),
  /** Push notifications (webhook channel) active; otherwise only the 10-minute polling. */
  channelActive: z.boolean(),
  channelExpiresAt: IsoDateTime.nullable(),
});
export type AgendaGoogleLinkDto = z.infer<typeof AgendaGoogleLinkDtoSchema>;

/** `GET /google/status` */
export const AgendaGoogleStatusDtoSchema = z.object({
  /** GOOGLE_CLIENT_ID/SECRET/REDIRECT configured on the server. */
  configured: z.boolean(),
  /** Webhook (events.watch) available — requires an https redirect URL. */
  webhookEnabled: z.boolean(),
  /** The current user can manage every connection/link (permission agenda.manage). */
  canManage: z.boolean(),
  /** The current user can connect their own Google account (admin or professional). */
  canConnect: z.boolean(),
  overall: AgendaGoogleOverallSchema,
  lastSyncAt: IsoDateTime.nullable(),
  /** Appointments waiting to be sent / failed. */
  pendingCount: z.number().int(),
  errorCount: z.number().int(),
  /** Mode applied to the events (`type_only` until an admin acknowledges a mode with personal data). */
  privacy: AgendaGooglePrivacySchema,
  /** Mode chosen in the settings (may differ from `privacy` while not acknowledged). */
  privacyRequested: AgendaGooglePrivacySchema,
  privacyAck: AgendaGooglePrivacyAckSchema.nullable(),
  connections: z.array(AgendaGoogleConnectionDtoSchema),
  links: z.array(AgendaGoogleLinkDtoSchema),
});
export type AgendaGoogleStatusDto = z.infer<typeof AgendaGoogleStatusDtoSchema>;

/**
 * `PUT /google/privacy` (clinic admin): modes with personal data require `acknowledged: true` (the
 * admin read the LGPD notice of version AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION). Returns the status.
 */
export const AgendaGooglePrivacyBodySchema = z.object({ mode: AgendaGooglePrivacySchema, acknowledged: z.boolean().default(false) });
export type AgendaGooglePrivacyBody = z.input<typeof AgendaGooglePrivacyBodySchema>;

/** `POST /google/connect` → open `url` (Google consent screen) in the same tab. */
export const AgendaGoogleConnectResponseSchema = z.object({ url: z.string() });
export type AgendaGoogleConnectResponse = z.infer<typeof AgendaGoogleConnectResponseSchema>;

/**
 * Last step of the OAuth flow (SEC-9): the callback sends the browser back to the settings page
 * with `?google=finish&code&state`; the page posts them here with the session that started the
 * flow. A different browser/session (e.g. a victim who got the consent link) is refused.
 */
export const AgendaGoogleFinishBodySchema = z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(4096) });
export type AgendaGoogleFinishBody = z.infer<typeof AgendaGoogleFinishBodySchema>;
export const AgendaGoogleFinishResponseSchema = z.object({
  result: z.enum(['connected', 'error']),
  /** Error code when `result` is `error` (`session_mismatch`, `expired`, `exchange_failed`…). */
  reason: z.string().nullable(),
});
export type AgendaGoogleFinishResponse = z.infer<typeof AgendaGoogleFinishResponseSchema>;

export const AgendaGoogleCalendarDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  primary: z.boolean(),
  accessRole: z.string(),
  timeZone: z.string().nullable(),
  /** Calendar is already linked to this professional id (null when free). */
  linkedProfessionalId: z.uuid().nullable(),
});
export type AgendaGoogleCalendarDto = z.infer<typeof AgendaGoogleCalendarDtoSchema>;
export const AgendaGoogleCalendarListResponseSchema = z.object({ items: z.array(AgendaGoogleCalendarDtoSchema) });
export type AgendaGoogleCalendarListResponse = z.infer<typeof AgendaGoogleCalendarListResponseSchema>;

/**
 * `PUT /google/links` — upsert/remove professional → calendar links. `calendarId: null` unlinks.
 * Professionals without agenda.manage may only map themselves, to calendars of their own connection.
 */
export const AgendaGoogleLinksBodySchema = z.object({
  links: z
    .array(
      z.object({
        professionalId: z.uuid(),
        connectionId: z.uuid().nullable().optional(),
        calendarId: z.string().trim().min(1).max(300).nullable(),
        calendarName: OptionalText(200),
        importExternal: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type AgendaGoogleLinksBody = z.input<typeof AgendaGoogleLinksBodySchema>;

/** `POST /google/sync-now` */
export const AgendaGoogleSyncNowResponseSchema = z.object({ queuedPulls: z.number().int(), queuedPushes: z.number().int() });
export type AgendaGoogleSyncNowResponse = z.infer<typeof AgendaGoogleSyncNowResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Realtime payloads
// ---------------------------------------------------------------------------------------------

export interface AgendaAppointmentSocketPayload {
  appointmentId: string;
  change: 'created' | 'updated' | 'cancelled' | 'confirmed' | 'reschedule_requested';
  status: AgendaAppointmentStatus;
  startsAt: string;
  professionalId: string | null;
  patientId: string | null;
  fromGoogle: boolean;
}

export interface AgendaRescheduleSocketPayload {
  requestId: string;
  appointmentId: string;
  status: AgendaRescheduleStatus;
}

export interface AgendaSyncSocketPayload {
  overall: AgendaGoogleOverall;
}
