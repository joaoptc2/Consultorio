import { AGENDA_KIND_LABELS, type AgendaAppointmentKind } from '@jornada/shared';
import { formatLongDate, formatWhen, localTime, relativeDayLabel } from './time.js';

/** "Dr. Samir Fádels" → "Dr. Samir"; "Dra. Helena Duarte" → "Dra. Helena"; "Ana Ribeiro" → "Ana". */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0] ?? name;
  if (/^(dr|dra|prof|profa|enf)\.?$/i.test(first) && parts[1]) return `${first} ${parts[1]}`;
  return first;
}

/** First name without honorifics ("Dr. Samir Fádels" → "Samir"). */
export function firstName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length > 1 && /^(dr|dra|prof|profa|enf|sr|sra)\.?$/i.test(parts[0]!)) return parts[1]!;
  return parts[0] ?? name;
}

/** Type name shown for an appointment (blocks without type → "Bloqueio"). */
export function typeNameFor(input: { typeName: string | null; kind: string; hasPatient: boolean }): string {
  if (input.typeName) return input.typeName;
  if (!input.hasPatient) return 'Bloqueio';
  return AGENDA_KIND_LABELS[input.kind as AgendaAppointmentKind] ?? 'Agendamento';
}

/** "Cirurgia · Mastopexia com prótese" or just "Avaliação anestésica" when the title is the type name. */
export function appointmentLabel(typeName: string, title: string): string {
  const t = title.trim();
  if (!t || t.toLocaleLowerCase('pt-BR') === typeName.toLocaleLowerCase('pt-BR')) return typeName;
  return `${typeName} · ${t}`;
}

export function locationText(location: { name: string; address: string | null } | null): string | null {
  if (!location) return null;
  return location.address ? `${location.name} · ${location.address}` : location.name;
}

export interface ReminderTextInput {
  patientName: string;
  clinicName: string;
  label: string;
  kind: string;
  startsAt: Date;
  admissionAt: Date | null;
  locationName: string | null;
  needsConfirmation: boolean;
  now: Date;
  timeZone: string;
}

/** Template vars for `theme.copy['agenda.reminder.text']` and friends. */
export function reminderVars(input: ReminderTextInput): Record<string, string> {
  const time = input.kind === 'surgery' && input.admissionAt ? localTime(input.admissionAt, input.timeZone) : localTime(input.startsAt, input.timeZone);
  return {
    firstName: firstName(input.patientName),
    name: input.patientName,
    clinic: input.clinicName,
    label: input.label,
    day: relativeDayLabel(input.startsAt, input.now, input.timeZone),
    date: formatLongDate(input.startsAt, input.timeZone),
    time,
    location: input.locationName ?? input.clinicName,
  };
}

/**
 * Ready reminder (WhatsApp link, chat message): "Olá, Mariana! Lembrete da Fadel Clinic:
 * Avaliação anestésica amanhã (sábado, 12 de dezembro), às 10:00. Local: Fadel Clinic. Por favor,
 * confirme sua presença pelo app." Surgeries mention the admission time.
 */
export function defaultReminderText(input: ReminderTextInput): string {
  const v = reminderVars(input);
  const day = v.day === 'hoje' || v.day === 'amanhã' ? `${v.day} (${v.date})` : v.date;
  const when = input.kind === 'surgery' && input.admissionAt ? `${day}, com internação às ${v.time}` : `${day}, às ${v.time}`;
  const confirm = input.needsConfirmation ? ' Por favor, confirme sua presença pelo app.' : ' Qualquer dúvida, é só responder.';
  return `Olá, ${v.firstName}! Lembrete da ${v.clinic}: ${input.label} ${when}. Local: ${v.location}.${confirm}`;
}

/** Push/in-app body: "Sábado, 12 dez às 10:00 · Fadel Clinic". */
export function whenAndWhere(startsAt: Date, timeZone: string, locationName: string | null): string {
  const when = formatWhen(startsAt, timeZone);
  return locationName ? `${when} · ${locationName}` : when;
}
