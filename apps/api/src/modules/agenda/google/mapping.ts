import type { AgendaGooglePrivacy } from '@jornada/shared';
import { AGENDA_STATUS_LABELS, type AgendaAppointmentStatus } from '@jornada/shared';
import { type AppointmentView, viewLabel, viewTypeName } from '../repo.js';
import { localTime, zonedTimeToUtc } from '../time.js';
import type { GoogleEvent, GoogleEventInput } from './gateway.js';

/** Keys of `extendedProperties.private` that mark an event as created by Jornada. */
export const GOOGLE_PROP_TENANT = 'jrTenant';
export const GOOGLE_PROP_APPOINTMENT = 'jrAppointment';

/**
 * Event title by privacy mode (LGPD: the Google calendar is outside the platform). Blocks always use
 * their own title. `full` = "Cirurgia · Mastopexia com prótese — Mariana Costa";
 * `name_and_type` = "Mariana Costa · Cirurgia" (no procedure); `type_only` = "Cirurgia".
 */
export function eventSummary(view: AppointmentView, privacy: AgendaGooglePrivacy): string {
  const typeName = viewTypeName(view);
  if (!view.patient) return view.row.title || typeName;
  switch (privacy) {
    case 'full':
      return `${viewLabel(view)} — ${view.patient.name}`;
    case 'name_and_type':
      return `${view.patient.name} · ${typeName}`;
    case 'type_only':
      return typeName;
  }
}

export interface EventInputContext {
  tenantId: string;
  clinicName: string;
  timeZone: string;
  privacy: AgendaGooglePrivacy;
  /** Link to the appointment in the staff agenda (null when the tenant has no public URL). */
  appointmentUrl: string | null;
}

/**
 * Google event for an appointment: times in the clinic time zone, `tentative` while waiting for the
 * patient's confirmation, private extended properties identifying tenant + appointment. Internal
 * notes and clinical details (other than the procedure in `full` mode) never leave the platform.
 */
export function buildEventInput(view: AppointmentView, ctx: EventInputContext): GoogleEventInput {
  const r = view.row;
  const status = r.status as AgendaAppointmentStatus;
  const lines: string[] = [];
  if (view.patient) lines.push(`Status: ${AGENDA_STATUS_LABELS[status] ?? status}`);
  // Admission time and the hospital address tell more about the patient's surgery: `full` only (SEC-6).
  const full = ctx.privacy === 'full';
  if (full && r.admissionAt) lines.push(`Internação às ${localTime(r.admissionAt, ctx.timeZone)}`);
  if (view.professional) lines.push(`Profissional: ${view.professional.name}`);
  if (full && view.patient?.phone) lines.push(`Telefone: ${view.patient.phone}`);
  if (ctx.appointmentUrl) lines.push('', `Abrir no ${ctx.clinicName}: ${ctx.appointmentUrl}`);
  lines.push('', 'Criado pelo app da clínica. Alterações de horário feitas aqui voltam para o app.');
  const location = view.location ? (full ? [view.location.name, view.location.address].filter(Boolean).join(', ') : view.location.name) : null;
  return {
    summary: eventSummary(view, ctx.privacy),
    description: lines.join('\n'),
    location,
    start: { dateTime: r.startsAt.toISOString(), timeZone: ctx.timeZone },
    end: { dateTime: r.endsAt.toISOString(), timeZone: ctx.timeZone },
    status: status === 'pending_confirmation' || status === 'reschedule_requested' ? 'tentative' : 'confirmed',
    extendedProperties: { private: { [GOOGLE_PROP_TENANT]: ctx.tenantId, [GOOGLE_PROP_APPOINTMENT]: r.id } },
  };
}

/** Appointment id when the event was created by Jornada for THIS tenant (other tenants' events are foreign). */
export function ourAppointmentId(event: GoogleEvent, tenantId: string): string | null {
  const props = event.extendedProperties?.private;
  if (!props) return null;
  if (props[GOOGLE_PROP_TENANT] !== tenantId) return null;
  const id = props[GOOGLE_PROP_APPOINTMENT];
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

export interface EventTimes {
  start: Date;
  end: Date;
  allDay: boolean;
}

/** Start/end instants of an event; all-day dates are interpreted in the clinic time zone. */
export function eventTimes(event: GoogleEvent, timeZone: string): EventTimes | null {
  const s = event.start;
  const e = event.end;
  if (!s || !e) return null;
  if (s.dateTime && e.dateTime) {
    const start = new Date(s.dateTime);
    const end = new Date(e.dateTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
    return { start, end: end.getTime() > start.getTime() ? end : new Date(start.getTime() + 60_000), allDay: false };
  }
  if (s.date && e.date) {
    try {
      const start = zonedTimeToUtc(s.date, '00:00', timeZone);
      const end = zonedTimeToUtc(e.date, '00:00', timeZone);
      return { start, end: end.getTime() > start.getTime() ? end : new Date(start.getTime() + 86_400_000), allDay: true };
    } catch {
      return null;
    }
  }
  return null;
}
