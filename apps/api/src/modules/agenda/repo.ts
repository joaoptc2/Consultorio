import { type SQL, and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { parseThemeSafe } from '@jornada/shared';
import type {
  AgendaAppointmentDto,
  AgendaAppointmentKind,
  AgendaAppointmentStatus,
  AgendaAppointmentTypeDto,
  AgendaLocationDto,
  AgendaLocationKind,
  AgendaPatientAppointmentDto,
  AgendaProfessionalRef,
  AgendaSyncState,
} from '@jornada/shared';
import type { AgendaAppointmentSummary } from '../../core/services/contracts.js';
import type { Db } from '../../core/db/client.js';
import { tenants, users } from '../../core/db/schema.js';
import { appointmentLabel, shortName, typeNameFor } from './labels.js';
import {
  type AgendaAppointmentRow,
  type AgendaAppointmentTypeRow,
  type AgendaLocationRow,
  agendaAppointmentTypes,
  agendaAppointments,
  agendaLocations,
  agendaRescheduleRequests,
} from './schema.js';
import { minutesBetween } from './time.js';

const patientUser = alias(users, 'agenda_patient');
const professionalUser = alias(users, 'agenda_professional');

/** Appointment with everything the DTOs need (one query, no N+1). */
export interface AppointmentView {
  row: AgendaAppointmentRow;
  typeName: string | null;
  requiresConfirmation: boolean;
  location: AgendaLocationRow | null;
  patient: { id: string; name: string; phone: string | null } | null;
  professional: { id: string; name: string; jobTitle: string | null; color: string | null } | null;
  reschedule: { id: string; message: string; preferredPeriods: string | null; createdAt: Date } | null;
}

export function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

/** Anything that can run a select: the module db or a transaction (`db.transaction(tx => …)`). */
export type DbReader = Pick<Db, 'select'>;

/** Loads appointments of the tenant matching `where` (always combined with the tenant filter). */
export async function loadAppointmentViews(
  db: DbReader,
  tenantId: string,
  where?: SQL,
  opts: { orderBy?: 'asc' | 'desc'; limit?: number } = {},
): Promise<AppointmentView[]> {
  const a = agendaAppointments;
  const t = agendaAppointmentTypes;
  const rr = agendaRescheduleRequests;
  const query = db
    .select({
      row: a,
      typeName: t.name,
      typeRequiresConfirmation: t.requiresConfirmation,
      location: agendaLocations,
      patientName: patientUser.name,
      patientPhone: patientUser.phone,
      professionalName: professionalUser.name,
      professionalJobTitle: professionalUser.jobTitle,
      professionalColor: professionalUser.color,
      rrId: rr.id,
      rrMessage: rr.message,
      rrPreferred: rr.preferredPeriods,
      rrCreatedAt: rr.createdAt,
    })
    .from(a)
    .leftJoin(t, and(eq(t.id, a.typeId), eq(t.tenantId, a.tenantId)))
    .leftJoin(agendaLocations, and(eq(agendaLocations.id, a.locationId), eq(agendaLocations.tenantId, a.tenantId)))
    .leftJoin(patientUser, and(eq(patientUser.id, a.patientId), eq(patientUser.tenantId, a.tenantId)))
    .leftJoin(professionalUser, and(eq(professionalUser.id, a.professionalId), eq(professionalUser.tenantId, a.tenantId)))
    .leftJoin(rr, and(eq(rr.appointmentId, a.id), eq(rr.tenantId, a.tenantId), eq(rr.status, 'open')))
    .where(where ? and(eq(a.tenantId, tenantId), where) : eq(a.tenantId, tenantId))
    .orderBy(opts.orderBy === 'desc' ? desc(a.startsAt) : asc(a.startsAt), asc(a.id))
    .$dynamic();
  if (opts.limit) query.limit(opts.limit);
  const rows = await query;
  return rows.map((r) => ({
    row: r.row,
    typeName: r.typeName,
    requiresConfirmation: r.typeRequiresConfirmation ?? true,
    location: r.location,
    patient: r.row.patientId ? { id: r.row.patientId, name: r.patientName ?? 'Paciente', phone: r.patientPhone ?? null } : null,
    professional: r.row.professionalId
      ? { id: r.row.professionalId, name: r.professionalName ?? 'Profissional', jobTitle: r.professionalJobTitle ?? null, color: r.professionalColor ?? null }
      : null,
    reschedule: r.rrId ? { id: r.rrId, message: r.rrMessage ?? '', preferredPeriods: r.rrPreferred ?? null, createdAt: r.rrCreatedAt ?? new Date() } : null,
  }));
}

export async function loadAppointmentView(db: Db, tenantId: string, id: string): Promise<AppointmentView | null> {
  const [view] = await loadAppointmentViews(db, tenantId, eq(agendaAppointments.id, id));
  return view ?? null;
}

export function professionalRef(p: { id: string; name: string; jobTitle: string | null; color: string | null }): AgendaProfessionalRef {
  return { id: p.id, name: p.name, shortName: shortName(p.name), jobTitle: p.jobTitle, color: p.color };
}

export function locationDto(row: AgendaLocationRow): AgendaLocationDto {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    kind: row.kind as AgendaLocationKind,
    active: row.active,
    order: row.sortOrder,
  };
}

export function typeDto(row: AgendaAppointmentTypeRow): AgendaAppointmentTypeDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as AgendaAppointmentKind,
    defaultDurationMin: row.defaultDurationMin,
    requiresConfirmation: row.requiresConfirmation,
    active: row.active,
    order: row.sortOrder,
  };
}

export function viewTypeName(v: AppointmentView): string {
  return typeNameFor({ typeName: v.typeName, kind: v.row.kind, hasPatient: v.patient !== null });
}

export function viewLabel(v: AppointmentView): string {
  return appointmentLabel(viewTypeName(v), v.row.title);
}

export function toStaffDto(v: AppointmentView): AgendaAppointmentDto {
  const r = v.row;
  const typeName = viewTypeName(v);
  return {
    id: r.id,
    kind: r.kind as AgendaAppointmentKind,
    status: r.status as AgendaAppointmentStatus,
    typeId: r.typeId,
    typeName,
    title: r.title,
    label: appointmentLabel(typeName, r.title),
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    durationMin: minutesBetween(r.startsAt, r.endsAt),
    admissionAt: iso(r.admissionAt),
    patient: v.patient,
    professional: v.professional ? professionalRef(v.professional) : null,
    location: v.location ? locationDto(v.location) : null,
    notes: r.notes,
    patientNotes: r.patientNotes,
    caseId: r.caseId,
    requiresConfirmation: v.requiresConfirmation,
    confirmedAt: iso(r.confirmedAt),
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    lastReminderAt: iso(r.lastReminderAt),
    origin: r.origin === 'google' ? 'google' : 'app',
    sync: {
      state: r.syncState as AgendaSyncState,
      error: r.syncError,
      syncedAt: iso(r.googleSyncedAt),
      inGoogle: r.googleEventId !== null,
    },
    rescheduleRequest: v.reschedule
      ? { id: v.reschedule.id, message: v.reschedule.message, preferredPeriods: v.reschedule.preferredPeriods, createdAt: v.reschedule.createdAt.toISOString() }
      : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function toPatientDto(v: AppointmentView, opts: { now: Date; patientCanReschedule: boolean }): AgendaPatientAppointmentDto {
  const r = v.row;
  const typeName = viewTypeName(v);
  const future = r.startsAt.getTime() > opts.now.getTime();
  const status = r.status as AgendaAppointmentStatus;
  return {
    id: r.id,
    kind: r.kind as AgendaAppointmentKind,
    status,
    typeName,
    title: r.title,
    label: appointmentLabel(typeName, r.title),
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    durationMin: minutesBetween(r.startsAt, r.endsAt),
    admissionAt: iso(r.admissionAt),
    professional: v.professional ? { id: v.professional.id, name: v.professional.name, jobTitle: v.professional.jobTitle } : null,
    location: v.location ? { name: v.location.name, address: v.location.address, kind: v.location.kind as AgendaLocationKind } : null,
    patientNotes: r.patientNotes,
    confirmedAt: iso(r.confirmedAt),
    canConfirm: future && (status === 'pending_confirmation' || status === 'reschedule_requested'),
    canReschedule: future && opts.patientCanReschedule && (status === 'pending_confirmation' || status === 'confirmed'),
    rescheduleRequest: v.reschedule
      ? { id: v.reschedule.id, message: v.reschedule.message, preferredPeriods: v.reschedule.preferredPeriods, createdAt: v.reschedule.createdAt.toISOString() }
      : null,
  };
}

export function toSummary(v: AppointmentView): AgendaAppointmentSummary {
  const r = v.row;
  return {
    id: r.id,
    kind: r.kind as AgendaAppointmentKind,
    title: viewLabel(v),
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    admissionAt: iso(r.admissionAt),
    status: r.status as AgendaAppointmentStatus,
    professionalId: r.professionalId,
    professionalName: v.professional?.name ?? null,
    locationName: v.location?.name ?? null,
  };
}

/**
 * Clinic identity + time zone (for texts and "por dia" calculations). `name` is the brand name
 * (`theme.brand.name`) — what patients see in reminders, .ics files and calendar events — and
 * `registeredName` the clinic's registered name (internal).
 */
export async function tenantInfo(db: Db, tenantId: string): Promise<{ name: string; registeredName: string; timezone: string; slug: string }> {
  const [row] = await db
    .select({ name: tenants.name, timezone: tenants.timezone, slug: tenants.slug, theme: tenants.theme })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const registeredName = row?.name ?? 'Clínica';
  const brand = parseThemeSafe(row?.theme ?? {}).brand.name;
  return { name: brand || registeredName, registeredName, timezone: row?.timezone || 'America/Sao_Paulo', slug: row?.slug ?? 'clinica' };
}

/** Active users of the tenant by id (validation of patients/professionals). */
export async function tenantUsers(db: Db, tenantId: string, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: users.id, role: users.role, name: users.name, phone: users.phone, status: users.status, isProfessional: users.isProfessional, jobTitle: users.jobTitle, color: users.color })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, [...new Set(ids)])));
}
