/**
 * iCalendar (RFC 5545) export of one appointment ("Adicionar ao calendário").
 *
 * Times are written in UTC (`…Z`), which every calendar app accepts without a VTIMEZONE block;
 * text values are escaped (§3.3.11) and content lines folded at 75 octets (§3.1) without splitting
 * UTF-8 sequences. Lines end with CRLF.
 */

export interface IcsEventInput {
  /** Globally unique and stable (`<appointmentId>@<tenant-slug>.jornada`). */
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  description?: string | null;
  location?: string | null;
  status: 'CONFIRMED' | 'TENTATIVE' | 'CANCELLED';
  /** Revision of the event (incremented on every change). */
  sequence: number;
  /** Last modification (DTSTAMP / LAST-MODIFIED). */
  updatedAt: Date;
  createdAt?: Date;
  /** Clinic name: used in PRODID-independent X-WR-CALNAME and ORGANIZER CN. */
  calendarName?: string | null;
  /** Display alarms, minutes before the start. */
  alarmsMinutesBefore?: number[];
  url?: string | null;
}

/** Escapes a TEXT value: backslash, semicolon, comma and line breaks. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** `20261212T130000Z` */
export function formatIcsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '');
}

/** Folds a content line at 75 octets (continuation lines start with one space). */
export function foldIcsLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (currentBytes + size > limit) {
      out.push(current);
      current = '';
      currentBytes = 0;
      limit = 74; // continuation lines carry the leading space
    }
    current += ch;
    currentBytes += size;
  }
  if (current) out.push(current);
  return out.join('\r\n ');
}

function alarmDuration(minutes: number): string {
  if (minutes % 1440 === 0) return `-P${minutes / 1440}D`;
  if (minutes % 60 === 0) return `-PT${minutes / 60}H`;
  return `-PT${minutes}M`;
}

/** Builds a VCALENDAR with one VEVENT. */
export function buildIcs(event: IcsEventInput): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Jornada//Agenda//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  if (event.calendarName) lines.push(`X-WR-CALNAME:${escapeIcsText(event.calendarName)}`);
  lines.push(
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(event.uid)}`,
    `DTSTAMP:${formatIcsUtc(event.updatedAt)}`,
    `DTSTART:${formatIcsUtc(event.start)}`,
    `DTEND:${formatIcsUtc(event.end)}`,
    `SUMMARY:${escapeIcsText(event.summary)}`,
  );
  if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push(`STATUS:${event.status}`, `SEQUENCE:${Math.max(0, Math.trunc(event.sequence))}`, 'TRANSP:OPAQUE');
  if (event.createdAt) lines.push(`CREATED:${formatIcsUtc(event.createdAt)}`);
  lines.push(`LAST-MODIFIED:${formatIcsUtc(event.updatedAt)}`);
  if (event.status !== 'CANCELLED') {
    for (const minutes of event.alarmsMinutesBefore ?? []) {
      if (!(minutes > 0)) continue;
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcsText(event.summary)}`, `TRIGGER:${alarmDuration(minutes)}`, 'END:VALARM');
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
