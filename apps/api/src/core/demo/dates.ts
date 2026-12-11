/**
 * Anchor dates of the demo data shared by the module seeds (MV-5). Each module seeds its own tables,
 * but a few demo events appear in more than one module (Mariana's anesthetic evaluation is a journey
 * stage, an agenda appointment and a chat message): they all take the day from here, so the three
 * screens agree whatever weekday the seed runs on. Days are counted from "today" in the clinic time
 * zone; the demo clinics work Monday to Saturday (the agenda default).
 */

/** `Date.getDay()` numbers of the demo working days (agenda default `weekDays`). */
export const DEMO_WORKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6];

/** Mariana: surgery 8 days from today, anesthetic evaluation 5 days before it (prototype). */
export const DEMO_MARIANA_SURGERY_DAYS = 8;
const ANESTHESIA_DAYS_BEFORE_SURGERY = 5;

function localWeekday(now: Date, days: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day') + days)).getUTCDay();
}

/** `days` moved to the nearest demo working day in direction `dir` (days from today). */
export function demoWorkdayOffset(now: Date, days: number, timeZone: string, dir: 1 | -1 = 1): number {
  let offset = days;
  for (let i = 0; i < 7 && !DEMO_WORKDAYS.includes(localWeekday(now, offset, timeZone)); i++) offset += dir;
  return offset;
}

/** Days from today of Mariana's anesthetic evaluation (5 days before the surgery, previous working day). */
export function demoMarianaAnesthesiaOffset(now: Date, timeZone: string): number {
  return demoWorkdayOffset(now, DEMO_MARIANA_SURGERY_DAYS - ANESTHESIA_DAYS_BEFORE_SURGERY, timeZone, -1);
}
