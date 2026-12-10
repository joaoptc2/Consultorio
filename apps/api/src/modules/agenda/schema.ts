/**
 * Tables of the "agenda" module (prefix `agenda_`). Import core tables for foreign keys from
 * '../../core/db/schema.js' but export ONLY this module's tables. Generate migrations with:
 *   DRIZZLE_SCOPE=agenda pnpm --filter @jornada/api db:generate
 *
 * Every table has `tenant_id` (cascade) + index and every query filters by it. The journey case is
 * referenced logically (`case_id`, no FK between modules).
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { tenants, users } from '../../core/db/schema.js';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Appointment types of the clinic ("Cirurgia", "Primeira consulta", "Retorno 7 dias"…). Color comes from the theme by `kind`. */
export const agendaAppointmentTypes = pgTable(
  'agenda_appointment_types',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    /** `surgery` | `consultation` | `return` | `exam` | `other` */
    kind: text('kind').notNull(),
    defaultDurationMin: integer('default_duration_min').notNull().default(60),
    requiresConfirmation: boolean('requires_confirmation').notNull().default(true),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_appointment_types_tenant_idx').on(t.tenantId),
    uniqueIndex('agenda_appointment_types_tenant_name_uq').on(t.tenantId, t.name),
  ],
);

/** Places where appointments happen ("Fadel Clinic", "Hospital Vila Serena"). */
export const agendaLocations = pgTable(
  'agenda_locations',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    address: text('address'),
    /** `clinic` | `hospital` | `other` */
    kind: text('kind').notNull().default('clinic'),
    active: boolean('active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('agenda_locations_tenant_idx').on(t.tenantId), uniqueIndex('agenda_locations_tenant_name_uq').on(t.tenantId, t.name)],
);

/**
 * Surgeries, consultations, returns and time blocks (patient null). Google columns keep the
 * mirror event (`google_event_id` + `google_etag`, used for loop prevention on pull).
 */
export const agendaAppointments = pgTable(
  'agenda_appointments',
  {
    id: id(),
    tenantId: tenantId(),
    /** Null for time blocks ("Bloqueio"). */
    patientId: uuid('patient_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Staff user with `is_professional`. */
    professionalId: uuid('professional_id').references(() => users.id, { onDelete: 'set null' }),
    typeId: uuid('type_id').references(() => agendaAppointmentTypes.id, { onDelete: 'set null' }),
    /** Copied from the type (or chosen for blocks). */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    /** Hospital admission (surgeries). */
    admissionAt: ts('admission_at'),
    locationId: uuid('location_id').references(() => agendaLocations.id, { onDelete: 'set null' }),
    /** Internal notes (team only). */
    notes: text('notes'),
    /** Notes visible to the patient. */
    patientNotes: text('patient_notes'),
    /** `pending_confirmation` | `confirmed` | `reschedule_requested` | `cancelled` | `completed` | `no_show` */
    status: text('status').notNull(),
    confirmedAt: ts('confirmed_at'),
    cancelledAt: ts('cancelled_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    cancelReason: text('cancel_reason'),
    /** Logical reference to `journey_cases.id` (no FK between modules). */
    caseId: uuid('case_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    lastReminderAt: ts('last_reminder_at'),
    /** Incremented on every change (ICS `SEQUENCE`). */
    revision: integer('revision').notNull().default(0),
    googleEventId: text('google_event_id'),
    googleCalendarId: text('google_calendar_id'),
    googleEtag: text('google_etag'),
    googleSyncedAt: ts('google_synced_at'),
    /** `pending` | `synced` | `error` | `disabled` */
    syncState: text('sync_state').notNull().default('disabled'),
    syncError: text('sync_error'),
    /** Consecutive push failures (exponential backoff of the retry cron). */
    syncAttempts: integer('sync_attempts').notNull().default(0),
    syncNextAt: ts('sync_next_at'),
    /** `app` | `google` */
    origin: text('origin').notNull().default('app'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_appointments_tenant_idx').on(t.tenantId),
    index('agenda_appointments_tenant_starts_idx').on(t.tenantId, t.startsAt),
    index('agenda_appointments_professional_idx').on(t.tenantId, t.professionalId, t.startsAt),
    index('agenda_appointments_patient_idx').on(t.tenantId, t.patientId, t.startsAt),
    index('agenda_appointments_google_event_idx').on(t.tenantId, t.googleEventId),
    index('agenda_appointments_sync_idx')
      .on(t.tenantId, t.syncState)
      .where(sql`${t.syncState} in ('pending', 'error')`),
    check('agenda_appointments_time_ck', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** "Remarcar" requests sent by patients. */
export const agendaRescheduleRequests = pgTable(
  'agenda_reschedule_requests',
  {
    id: id(),
    tenantId: tenantId(),
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => agendaAppointments.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    message: text('message').notNull(),
    preferredPeriods: text('preferred_periods'),
    /** `open` | `resolved` */
    status: text('status').notNull().default('open'),
    /** `rescheduled` | `kept` | `cancelled` */
    resolution: text('resolution'),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: ts('resolved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_reschedule_requests_tenant_idx').on(t.tenantId, t.status, t.createdAt),
    index('agenda_reschedule_requests_appointment_idx').on(t.appointmentId),
    uniqueIndex('agenda_reschedule_requests_open_uq')
      .on(t.appointmentId)
      .where(sql`${t.status} = 'open'`),
  ],
);

/** Google accounts connected by the clinic admin or by a professional. Tokens are AES-256-GCM encrypted. */
export const agendaGoogleConnections = pgTable(
  'agenda_google_connections',
  {
    id: id(),
    tenantId: tenantId(),
    ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
    googleEmail: text('google_email'),
    refreshTokenEnc: text('refresh_token_enc'),
    accessTokenEnc: text('access_token_enc'),
    tokenExpiresAt: ts('token_expires_at'),
    /** Granted scopes, space separated. */
    scopes: text('scopes'),
    /** `active` | `revoked` | `error` */
    status: text('status').notNull().default('active'),
    lastError: text('last_error'),
    lastErrorAt: ts('last_error_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_google_connections_tenant_idx').on(t.tenantId),
    uniqueIndex('agenda_google_connections_owner_email_uq').on(t.tenantId, t.ownerUserId, t.googleEmail),
  ],
);

/** Professional → Google calendar (one per professional), with incremental sync and watch channel state. */
export const agendaCalendarLinks = pgTable(
  'agenda_calendar_links',
  {
    id: id(),
    tenantId: tenantId(),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => agendaGoogleConnections.id, { onDelete: 'cascade' }),
    googleCalendarId: text('google_calendar_id').notNull(),
    googleCalendarName: text('google_calendar_name'),
    syncToken: text('sync_token'),
    channelId: text('channel_id'),
    channelResourceId: text('channel_resource_id'),
    /** SHA-256 (hex) of the channel token sent by Google in `X-Goog-Channel-Token`. */
    channelToken: text('channel_token'),
    channelExpiresAt: ts('channel_expires_at'),
    lastPullAt: ts('last_pull_at'),
    lastFullSyncAt: ts('last_full_sync_at'),
    lastPushAt: ts('last_push_at'),
    lastError: text('last_error'),
    lastErrorAt: ts('last_error_at'),
    importExternal: boolean('import_external').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_calendar_links_tenant_idx').on(t.tenantId),
    uniqueIndex('agenda_calendar_links_professional_uq').on(t.tenantId, t.professionalId),
    uniqueIndex('agenda_calendar_links_channel_uq')
      .on(t.channelId)
      .where(sql`${t.channelId} is not null`),
    index('agenda_calendar_links_connection_idx').on(t.connectionId),
  ],
);

/** Events created directly in Google (not ours): shown as blocks ("Ocupado") and used by conflict detection. */
export const agendaExternalEvents = pgTable(
  'agenda_external_events',
  {
    id: id(),
    tenantId: tenantId(),
    calendarLinkId: uuid('calendar_link_id')
      .notNull()
      .references(() => agendaCalendarLinks.id, { onDelete: 'cascade' }),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    googleEventId: text('google_event_id').notNull(),
    /** Null unless the privacy mode is `full`. */
    title: text('title'),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    allDay: boolean('all_day').notNull().default(false),
    /** `confirmed` | `tentative` | `cancelled` */
    status: text('status').notNull().default('confirmed'),
    googleEtag: text('google_etag'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agenda_external_events_tenant_idx').on(t.tenantId),
    index('agenda_external_events_professional_idx').on(t.tenantId, t.professionalId, t.startsAt),
    uniqueIndex('agenda_external_events_link_event_uq').on(t.calendarLinkId, t.googleEventId),
  ],
);

/** Pending OAuth flows: the `nonce` of the signed state is single-use (hash stored, 10 min). */
export const agendaOauthStates = pgTable(
  'agenda_oauth_states',
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nonceHash: text('nonce_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('agenda_oauth_states_tenant_idx').on(t.tenantId), uniqueIndex('agenda_oauth_states_nonce_uq').on(t.nonceHash)],
);

/** Automatic reminders already sent (one per appointment × hours-before × start time). */
export const agendaReminderLog = pgTable(
  'agenda_reminder_log',
  {
    id: id(),
    tenantId: tenantId(),
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => agendaAppointments.id, { onDelete: 'cascade' }),
    hoursBefore: integer('hours_before').notNull(),
    startsAt: ts('starts_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('agenda_reminder_log_tenant_idx').on(t.tenantId),
    uniqueIndex('agenda_reminder_log_uq').on(t.appointmentId, t.hoursBefore, t.startsAt),
  ],
);

export type AgendaAppointmentTypeRow = typeof agendaAppointmentTypes.$inferSelect;
export type AgendaLocationRow = typeof agendaLocations.$inferSelect;
export type AgendaAppointmentRow = typeof agendaAppointments.$inferSelect;
export type NewAgendaAppointmentRow = typeof agendaAppointments.$inferInsert;
export type AgendaRescheduleRequestRow = typeof agendaRescheduleRequests.$inferSelect;
export type AgendaGoogleConnectionRow = typeof agendaGoogleConnections.$inferSelect;
export type AgendaCalendarLinkRow = typeof agendaCalendarLinks.$inferSelect;
export type AgendaExternalEventRow = typeof agendaExternalEvents.$inferSelect;
