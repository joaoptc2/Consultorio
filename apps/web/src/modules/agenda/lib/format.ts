/**
 * Presentation helpers of the agenda (pure): status/kind tones, the lines shown on cards and
 * panels, KPI hints and conflict parsing. Texts come from `t()` (module dictionary + theme copy).
 */
import {
  AGENDA_ERROR_CODES,
  AGENDA_STATUS_TONES,
  type AgendaAppointmentDto,
  type AgendaAppointmentKind,
  type AgendaAppointmentStatus,
  type AgendaConflict,
  type AgendaPatientAppointmentDto,
  type AgendaStatsDto,
} from '@jornada/shared';
import { isApiError } from '@/core/api';
import type { Translate } from '@/core/i18n';
import { formatTime } from '@/core/lib/format';
import type { BadgeTone } from '@/core/ui';
import { dayKeyOf, formatDuration, weekdayLong } from './time';

/** Visual family of an appointment kind — colors come from the theme `event*` tokens. */
export type KindFamily = 'surgery' | 'consult' | 'return' | 'neutral';

export function kindFamily(kind: AgendaAppointmentKind): KindFamily {
  switch (kind) {
    case 'surgery':
      return 'surgery';
    case 'consultation':
    case 'exam':
      return 'consult';
    case 'return':
      return 'return';
    default:
      return 'neutral';
  }
}

export function statusTone(status: AgendaAppointmentStatus): BadgeTone {
  return AGENDA_STATUS_TONES[status] ?? 'neutral';
}

export function statusLabel(t: Translate, status: AgendaAppointmentStatus): string {
  return t(`agenda.status.${status}`);
}

/** Lower-case status for running text ("Dr. Samir · aguardando confirmação"). */
export function statusLabelLower(t: Translate, status: AgendaAppointmentStatus): string {
  return statusLabel(t, status).toLocaleLowerCase('pt-BR');
}

/** Statuses that still allow changes in the team panel. */
export function isActiveStatus(status: AgendaAppointmentStatus): boolean {
  return status === 'pending_confirmation' || status === 'confirmed' || status === 'reschedule_requested';
}

/**
 * Patient card "when" line (prototype 4):
 * - surgery with admission → "Quinta, internação às 06:00";
 * - return with a professional → "Quinta, 14:30 · Dr. Samir Fádels";
 * - otherwise → "Sábado, 10:00 · 30 min".
 */
export function patientWhenLine(t: Translate, appointment: AgendaPatientAppointmentDto, timeZone: string): string {
  const weekday = weekdayLong(dayKeyOf(appointment.startsAt, timeZone));
  const time = formatTime(appointment.startsAt, timeZone);
  if (appointment.kind === 'surgery') {
    return appointment.admissionAt
      ? t('agenda.patient.when.admission', { weekday, time: formatTime(appointment.admissionAt, timeZone) })
      : t('agenda.patient.when.time', { weekday, time });
  }
  if (appointment.kind === 'return' && appointment.professional) {
    return t('agenda.patient.when.withProfessional', { weekday, time, professional: appointment.professional.name });
  }
  return t('agenda.patient.when.withDuration', { weekday, time, duration: formatDuration(appointment.durationMin) });
}

/** Main line of a grid item / list row: patient name, or the block title. */
export function itemName(appointment: Pick<AgendaAppointmentDto, 'patient' | 'title' | 'typeName'>): string {
  return appointment.patient?.name ?? (appointment.title || appointment.typeName);
}

/** Second line of a grid item: the procedure for surgeries, otherwise the type ("Retorno 14 dias"). */
export function itemDetail(appointment: Pick<AgendaAppointmentDto, 'kind' | 'patient' | 'title' | 'typeName'>): string {
  if (!appointment.patient) return appointment.typeName;
  if (appointment.kind === 'surgery' && appointment.title && appointment.title !== appointment.typeName) return appointment.title;
  return appointment.typeName;
}

/**
 * "Hoje" panel lines (prototype 5):
 * - "Cirurgia · Paula Antunes" / "Prótese de mama · Dr. Samuel";
 * - "Primeira consulta · Lívia Santos" / "Dr. Samir · aguardando confirmação".
 */
export function todayLines(t: Translate, appointment: AgendaAppointmentDto): { title: string; subtitle: string } {
  const professional = appointment.professional?.shortName ?? null;
  if (!appointment.patient) {
    return { title: appointment.title || appointment.typeName, subtitle: [professional, appointment.typeName].filter(Boolean).join(' · ') };
  }
  const title = `${appointment.typeName} · ${appointment.patient.name}`;
  if (appointment.kind === 'surgery') {
    const procedure = appointment.title && appointment.title !== appointment.typeName ? appointment.title : null;
    return { title, subtitle: [procedure, professional].filter(Boolean).join(' · ') || statusLabel(t, appointment.status) };
  }
  return { title, subtitle: [professional, statusLabelLower(t, appointment.status)].filter(Boolean).join(' · ') };
}

/** KPI hint "2 com Dr. Samir · 2 com Dr. Samuel" (top 3, then "+N"). */
export function surgeriesByProfessionalHint(t: Translate, stats: AgendaStatsDto['surgeriesNextWeek']): string {
  if (stats.total === 0) return t('agenda.stats.surgeries.none');
  const parts = stats.byProfessional.slice(0, 3).map((p) => t('agenda.stats.surgeries.byProfessional', { count: p.count, name: p.shortName }));
  const rest = stats.byProfessional.slice(3).reduce((sum, p) => sum + p.count, 0);
  if (rest > 0) parts.push(t('agenda.stats.surgeries.others', { count: rest }));
  return parts.join(' · ');
}

/** KPI hint of "Consultas hoje": "3 aguardando confirmação" / "Todas confirmadas" / "Nenhuma consulta hoje". */
export function consultationsHint(t: Translate, stats: AgendaStatsDto['consultationsToday']): string {
  if (stats.total === 0) return t('agenda.stats.consultations.none');
  if (stats.awaitingConfirmation === 0) return t('agenda.stats.consultations.allConfirmed');
  return t.plural('agenda.stats.consultations.awaiting', stats.awaitingConfirmation);
}

/** Overlapping items of a `409 AGENDA_CONFLICT`, or null for any other error. */
export function conflictsOf(error: unknown): AgendaConflict[] | null {
  if (!isApiError(error) || error.code !== AGENDA_ERROR_CODES.conflict) return null;
  const details = error.details as { conflicts?: unknown } | null | undefined;
  const list = Array.isArray(details?.conflicts) ? (details.conflicts as AgendaConflict[]) : [];
  return list;
}

/** "07:00–11:30 · Juliana Prado (Cirurgia)" / "09:00–10:00 · Ocupado (Google Agenda)". */
export function conflictLine(t: Translate, conflict: AgendaConflict, timeZone: string): string {
  const range = `${formatTime(conflict.startsAt, timeZone)}–${formatTime(conflict.endsAt, timeZone)}`;
  if (conflict.type === 'external') return t('agenda.conflict.external', { range, title: conflict.title || t('agenda.grid.busy') });
  return conflict.patientName
    ? t('agenda.conflict.appointment', { range, name: conflict.patientName, title: conflict.title })
    : t('agenda.conflict.block', { range, title: conflict.title });
}

/** wa.me links only (the reminder link comes from the API; never open anything else). */
export function isSafeWhatsappUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === 'wa.me' || parsed.hostname === 'api.whatsapp.com');
  } catch {
    return false;
  }
}
