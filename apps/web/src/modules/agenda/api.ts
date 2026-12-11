/**
 * Endpoints, in-app paths and TanStack Query keys of the agenda module. Every key starts with
 * `'agenda'` (core rule: module queries are namespaced and purged on logout/user switch).
 */
import { AGENDA_URLS } from '@jornada/shared';
import { moduleApi } from '@/core/api';

const enc = encodeURIComponent;
const m = (path: string) => moduleApi('agenda', path);

export const agendaPaths = {
  // ---- patient (agenda.self)
  meAppointments: m('/me/appointments'),
  meConfirm: (id: string) => m(`/me/appointments/${enc(id)}/confirm`),
  meReschedule: (id: string) => m(`/me/appointments/${enc(id)}/reschedule`),
  meIcs: (id: string) => m(`/me/appointments/${enc(id)}/ics`),
  // ---- staff (agenda.read / agenda.write)
  appointments: m('/appointments'),
  appointment: (id: string) => m(`/appointments/${enc(id)}`),
  cancel: (id: string) => m(`/appointments/${enc(id)}/cancel`),
  remind: (id: string) => m(`/appointments/${enc(id)}/remind`),
  ics: (id: string) => m(`/appointments/${enc(id)}/ics`),
  patientAppointments: (patientId: string) => m(`/patients/${enc(patientId)}/appointments`),
  availability: m('/availability'),
  professionals: m('/professionals'),
  types: m('/types'),
  type: (id: string) => m(`/types/${enc(id)}`),
  locations: m('/locations'),
  location: (id: string) => m(`/locations/${enc(id)}`),
  externalEvents: m('/external-events'),
  today: m('/today'),
  stats: m('/stats'),
  rescheduleRequests: m('/reschedule-requests'),
  resolveReschedule: (id: string) => m(`/reschedule-requests/${enc(id)}/resolve`),
  // ---- Google Calendar
  googleStatus: m('/google/status'),
  googleConnect: m('/google/connect'),
  googleFinish: m('/google/finish'),
  googlePrivacy: m('/google/privacy'),
  googleCalendars: (connectionId: string) => m(`/google/connections/${enc(connectionId)}/calendars`),
  googleConnection: (connectionId: string) => m(`/google/connections/${enc(connectionId)}`),
  googleLinks: m('/google/links'),
  googleSyncNow: m('/google/sync-now'),
} as const;

/** In-app routes. */
export const PATIENT_AGENDA_PATH = AGENDA_URLS.patient;
export const STAFF_AGENDA_PATH = AGENDA_URLS.staff;
export const AGENDA_SETTINGS_PATH = AGENDA_URLS.settings;
/** Patient record tab id (`/painel/pacientes/:id?aba=agenda`). */
export const PATIENT_TAB_ID = 'agenda';

/** Search params of the staff agenda page. */
export const AGENDA_PARAMS = {
  /** Selected appointment (also used by notification links: `/painel/agenda?appointment=<id>`). */
  appointment: 'appointment',
  /** Any day of the visible week (`YYYY-MM-DD`). */
  week: 'semana',
  professional: 'profissional',
  /** Day shown by the mobile day list. */
  day: 'dia',
  /** Opens the "Novo agendamento" dialog (`?novo=1`, optional `&paciente=<id>`). */
  create: 'novo',
  patient: 'paciente',
} as const;

/** Link to one appointment in the staff agenda (its week is resolved by the page). */
export function staffAppointmentPath(appointmentId: string): string {
  return `${STAFF_AGENDA_PATH}?${AGENDA_PARAMS.appointment}=${enc(appointmentId)}`;
}

export function staffWeekPath(day: string): string {
  return `${STAFF_AGENDA_PATH}?${AGENDA_PARAMS.week}=${enc(day)}`;
}

export function patientRecordAgendaPath(patientId: string): string {
  return `/painel/pacientes/${enc(patientId)}?aba=${PATIENT_TAB_ID}`;
}

export interface AppointmentRangeParams {
  from: string;
  to: string;
  professionalId?: string | null;
}

export const agendaKeys = {
  all: ['agenda'] as const,
  // ---- patient
  patient: ['agenda', 'patient'] as const,
  patientAppointments: ['agenda', 'patient', 'appointments'] as const,
  // ---- staff
  staff: ['agenda', 'staff'] as const,
  appointmentsAll: ['agenda', 'staff', 'appointments'] as const,
  appointments: (params: AppointmentRangeParams) =>
    ['agenda', 'staff', 'appointments', { from: params.from, to: params.to, professionalId: params.professionalId ?? null }] as const,
  appointmentAll: ['agenda', 'staff', 'appointment'] as const,
  appointment: (id: string) => ['agenda', 'staff', 'appointment', id] as const,
  externalAll: ['agenda', 'staff', 'external'] as const,
  external: (params: AppointmentRangeParams) =>
    ['agenda', 'staff', 'external', { from: params.from, to: params.to, professionalId: params.professionalId ?? null }] as const,
  today: ['agenda', 'staff', 'today'] as const,
  stats: ['agenda', 'staff', 'stats'] as const,
  rescheduleAll: ['agenda', 'staff', 'reschedule'] as const,
  reschedule: (status: 'open' | 'resolved' | 'all') => ['agenda', 'staff', 'reschedule', status] as const,
  patientRecordAll: ['agenda', 'staff', 'patient'] as const,
  patientRecord: (patientId: string) => ['agenda', 'staff', 'patient', patientId] as const,
  patientNextAll: ['agenda', 'staff', 'patientNext'] as const,
  patientNext: (patientId: string) => ['agenda', 'staff', 'patientNext', patientId] as const,
  patientRef: (patientId: string) => ['agenda', 'staff', 'patientRef', patientId] as const,
  patientSearch: (q: string) => ['agenda', 'staff', 'patientSearch', q] as const,
  availability: (professionalId: string, date: string, durationMin: number, excludeId: string | null) =>
    ['agenda', 'staff', 'availability', { professionalId, date, durationMin, excludeId }] as const,
  availabilityAll: ['agenda', 'staff', 'availability'] as const,
  // ---- catalog (rarely changes; not refetched on socket events)
  catalog: ['agenda', 'catalog'] as const,
  professionals: ['agenda', 'catalog', 'professionals'] as const,
  types: (includeInactive: boolean) => ['agenda', 'catalog', 'types', includeInactive] as const,
  typesAll: ['agenda', 'catalog', 'types'] as const,
  locations: (includeInactive: boolean) => ['agenda', 'catalog', 'locations', includeInactive] as const,
  locationsAll: ['agenda', 'catalog', 'locations'] as const,
  // ---- Google + clinic settings
  google: ['agenda', 'google'] as const,
  googleStatus: ['agenda', 'google', 'status'] as const,
  googleCalendars: (connectionId: string) => ['agenda', 'google', 'calendars', connectionId] as const,
  adminSettings: ['agenda', 'admin', 'settings'] as const,
};
