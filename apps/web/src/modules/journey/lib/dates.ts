/**
 * Date ⇄ form helpers in the clinic time zone. Inputs use `<input type="date">` (YYYY-MM-DD) and
 * `<input type="time">` (HH:mm); the API takes ISO-8601 instants.
 */
import { dateKey, formatTime, timezoneOffsetMinutes } from '@/core/lib/format';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidDateInput(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [, y, mo, d] = m.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export function isValidTimeInput(value: string): boolean {
  return TIME_RE.test(value);
}

/**
 * Wall-clock date + time in `timeZone` → UTC ISO instant. Two passes handle DST changes.
 * `zonedToIso('2026-12-17', '07:00', 'America/Sao_Paulo')` → `2026-12-17T10:00:00.000Z`.
 */
export function zonedToIso(date: string, time: string, timeZone: string): string {
  if (!isValidDateInput(date)) throw new RangeError(`invalid date: ${date}`);
  if (!isValidTimeInput(time)) throw new RangeError(`invalid time: ${time}`);
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi, 0, 0);
  let instant = wall - timezoneOffsetMinutes(wall, timeZone) * 60_000;
  instant = wall - timezoneOffsetMinutes(instant, timeZone) * 60_000;
  return new Date(instant).toISOString();
}

/** UTC ISO instant → `{ date: 'YYYY-MM-DD', time: 'HH:mm' }` in `timeZone`. */
export function isoToZoned(iso: string | null | undefined, timeZone: string): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  return { date: dateKey(iso, timeZone), time: formatTime(iso, timeZone) };
}

/** Today (YYYY-MM-DD) in the time zone. */
export function todayInput(timeZone: string, now: Date = new Date()): string {
  return dateKey(now, timeZone);
}
