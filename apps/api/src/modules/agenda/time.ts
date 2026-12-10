/**
 * Time-zone helpers of the agenda module (no dependency: `Intl` only). Instants are `Date`s (UTC);
 * "local" values are calendar dates `YYYY-MM-DD` and times `HH:MM` in the clinic time zone.
 */

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFormatters.set(timeZone, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of an instant in a time zone. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
  };
}

/** Offset (minutes, east positive) of the time zone at an instant (São Paulo → -180). */
export function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const p = localParts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const whole = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((asUtc - whole) / 60_000);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of an instant in the time zone. */
export function localDateKey(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** `HH:MM` of an instant in the time zone. */
export function localTime(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

function parseDateKey(dateKey: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) throw new Error(`Invalid date key: ${dateKey}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function parseTime(time: string): [number, number] {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) throw new Error(`Invalid time: ${time}`);
  return [Number(m[1]), Number(m[2])];
}

/**
 * Instant of a wall-clock date/time in the time zone. Nonexistent local times (DST gap) move
 * forward; ambiguous ones (DST overlap) resolve to the first occurrence.
 */
export function zonedTimeToUtc(dateKey: string, time: string, timeZone: string): Date {
  const [y, mo, d] = parseDateKey(dateKey);
  const [h, mi] = parseTime(time);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const first = tzOffsetMinutes(new Date(guess), timeZone);
  let result = guess - first * 60_000;
  const second = tzOffsetMinutes(new Date(result), timeZone);
  if (second !== first) result = guess - second * 60_000;
  return new Date(result);
}

/** Adds calendar days to a `YYYY-MM-DD`. */
export function addDays(dateKey: string, days: number): string {
  const [y, m, d] = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Weekday (0 = Sunday) of a `YYYY-MM-DD`. */
export function weekdayOf(dateKey: string): number {
  const [y, m, d] = parseDateKey(dateKey);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** `[start, end)` instants of a local day. */
export function dayRange(dateKey: string, timeZone: string): { start: Date; end: Date } {
  return { start: zonedTimeToUtc(dateKey, '00:00', timeZone), end: zonedTimeToUtc(addDays(dateKey, 1), '00:00', timeZone) };
}

/** Monday (`YYYY-MM-DD`) of the week containing the date. */
export function mondayOf(dateKey: string): string {
  const wd = weekdayOf(dateKey);
  return addDays(dateKey, wd === 0 ? -6 : 1 - wd);
}

/** Minutes between two instants (rounded). */
export function minutesBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}

// ------------------------------------------------------------------------------------------------
// pt-BR formatting (deterministic, independent of the ICU data available)
// ------------------------------------------------------------------------------------------------

export const WEEKDAYS_PT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'] as const;
export const MONTHS_SHORT_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const;
export const MONTHS_LONG_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/** "Sábado" */
export function formatWeekday(instant: Date, timeZone: string): string {
  return WEEKDAYS_PT[localParts(instant, timeZone).weekday]!;
}

/** "12 dez" */
export function formatDayMonth(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${p.day} ${MONTHS_SHORT_PT[p.month - 1]}`;
}

/** "12/12" */
export function formatShortDate(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${pad(p.day)}/${pad(p.month)}`;
}

/** "sábado, 12 de dezembro" */
export function formatLongDate(instant: Date, timeZone: string): string {
  const p = localParts(instant, timeZone);
  return `${WEEKDAYS_PT[p.weekday]!.toLowerCase()}, ${p.day} de ${MONTHS_LONG_PT[p.month - 1]}`;
}

/** "Sábado, 12 dez às 10:00" */
export function formatWhen(instant: Date, timeZone: string): string {
  return `${formatWeekday(instant, timeZone)}, ${formatDayMonth(instant, timeZone)} às ${localTime(instant, timeZone)}`;
}

/** Relative day word for reminders: "hoje", "amanhã" or "sábado, 12 de dezembro". */
export function relativeDayLabel(instant: Date, now: Date, timeZone: string): string {
  const today = localDateKey(now, timeZone);
  const day = localDateKey(instant, timeZone);
  if (day === today) return 'hoje';
  if (day === addDays(today, 1)) return 'amanhã';
  return formatLongDate(instant, timeZone);
}
