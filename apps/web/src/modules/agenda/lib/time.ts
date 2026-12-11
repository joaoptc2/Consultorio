/**
 * Calendar math of the agenda in the clinic time zone. Days are handled as `YYYY-MM-DD` keys (wall
 * calendar of the clinic) and converted to UTC instants only at the edges, so the week grid never
 * depends on the browser time zone.
 */
import { type DateInput, dateKey, formatTime, timezoneOffsetMinutes, toDate } from '@/core/lib/format';

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` → UTC midnight timestamp of that calendar day (pure calendar arithmetic). */
function keyToUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function utcToKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** True for a well-formed `YYYY-MM-DD` that is a real calendar date. */
export function isDayKey(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return utcToKey(keyToUtc(value)) === value;
}

/** Calendar day of an instant in the clinic time zone. */
export function dayKeyOf(input: DateInput, timeZone: string): string {
  return dateKey(input, timeZone);
}

export function addDays(key: string, days: number): string {
  return utcToKey(keyToUtc(key) + days * DAY_MS);
}

/** `Date.getDay()` of a calendar day (0 = domingo … 6 = sábado). */
export function weekdayOf(key: string): number {
  return new Date(keyToUtc(key)).getUTCDay();
}

/** Monday of the week that contains the day (weeks start on Monday, like the prototype). */
export function mondayOf(key: string): string {
  const weekday = weekdayOf(key);
  return addDays(key, weekday === 0 ? -6 : 1 - weekday);
}

/** Whole days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
  return Math.round((keyToUtc(b) - keyToUtc(a)) / DAY_MS);
}

/** "HH:MM" → minutes since midnight (NaN when malformed). */
export function parseTimeOfDay(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return Number.NaN;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 24 || m > 59 || (h === 24 && m > 0)) return Number.NaN;
  return h * 60 + m;
}

/** Minutes since midnight → "HH:MM" (clamped to 00:00–23:59). */
export function formatTimeOfDay(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/** Minutes since midnight of an instant in the clinic time zone. */
export function minutesOfDay(input: DateInput, timeZone: string): number {
  return parseTimeOfDay(formatTime(input, timeZone));
}

/**
 * UTC instant (ISO) of a wall-clock time on a calendar day in the clinic time zone
 * (`zonedIso('2026-12-17', '07:00', 'America/Sao_Paulo')` → `2026-12-17T10:00:00.000Z`).
 * `minutes` may be ≥ 1440 (rolls over to the next day).
 */
export function zonedIso(key: string, time: string | number, timeZone: string): string {
  const minutes = typeof time === 'number' ? time : parseTimeOfDay(time);
  const wall = keyToUtc(key) + (Number.isFinite(minutes) ? minutes : 0) * 60_000;
  // Two passes handle instants next to an offset change (DST transitions).
  let instant = wall - timezoneOffsetMinutes(wall, timeZone) * 60_000;
  instant = wall - timezoneOffsetMinutes(instant, timeZone) * 60_000;
  return new Date(instant).toISOString();
}

/** Start (inclusive) and end (exclusive) instants of a range of calendar days. */
export function rangeIso(firstDay: string, lastDay: string, timeZone: string): { from: string; to: string } {
  return { from: zonedIso(firstDay, 0, timeZone), to: zonedIso(addDays(lastDay, 1), 0, timeZone) };
}

/** Duration in minutes between two instants. */
export function durationMinutes(startsAt: DateInput, endsAt: DateInput): number {
  return Math.round((toDate(endsAt).getTime() - toDate(startsAt).getTime()) / 60_000);
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WEEKDAYS_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function parts(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return { y, m, d };
}

/** Day of month of a key ("17"). */
export function dayNumber(key: string): string {
  return String(parts(key).d);
}

/** "seg", "ter"… (the grid header uppercases it). */
export function weekdayShort(key: string): string {
  return WEEKDAYS_SHORT[weekdayOf(key)]!;
}

/** "Segunda", "Terça"… */
export function weekdayLong(key: string): string {
  return WEEKDAYS_LONG[weekdayOf(key)]!;
}

/** "17 de dezembro" */
export function dayMonthLong(key: string): string {
  const { m, d } = parts(key);
  return `${d} de ${MONTHS[m - 1]}`;
}

/** "15/12" */
export function dayMonthNumeric(key: string): string {
  const { m, d } = parts(key);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

/**
 * Header period of the week grid: "14 a 19 de dezembro", "28 de dezembro a 2 de janeiro",
 * "29 de dezembro de 2026 a 3 de janeiro de 2027" (years only when they differ).
 */
export function formatDayRange(first: string, last: string): string {
  const a = parts(first);
  const b = parts(last);
  if (first === last) return dayMonthLong(first);
  if (a.y !== b.y) return `${a.d} de ${MONTHS[a.m - 1]} de ${a.y} a ${b.d} de ${MONTHS[b.m - 1]} de ${b.y}`;
  if (a.m !== b.m) return `${a.d} de ${MONTHS[a.m - 1]} a ${b.d} de ${MONTHS[b.m - 1]}`;
  return `${a.d} a ${b.d} de ${MONTHS[b.m - 1]}`;
}

/**
 * Days shown by the week grid: the clinic working days (`weekDays`, `Date.getDay()` numbers) of the
 * week starting at `monday`, plus any other day of that week that has items (`extraDays`), in order.
 * Falls back to Monday–Saturday when `weekDays` is empty.
 */
export function visibleWeekDays(monday: string, weekDays: readonly number[], extraDays: Iterable<string> = []): string[] {
  const working = new Set(weekDays.length > 0 ? weekDays : [1, 2, 3, 4, 5, 6]);
  const extra = new Set(extraDays);
  const out: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDays(monday, i);
    if (working.has(weekdayOf(key)) || extra.has(key)) out.push(key);
  }
  return out;
}

/** "4h30", "1h", "30 min" */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

/** "07:00–11:30" in the clinic time zone. */
export function formatTimeRange(startsAt: DateInput, endsAt: DateInput, timeZone: string): string {
  return `${formatTime(startsAt, timeZone)}–${formatTime(endsAt, timeZone)}`;
}
