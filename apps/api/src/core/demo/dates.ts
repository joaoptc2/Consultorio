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

// ------------------------------------------------------------------------------------------------
// Past activity (messages, uploads, reviews, confirmations): plausible business hours, never future
// ------------------------------------------------------------------------------------------------

/** Minimum distance between a seeded "past" moment and the instant the seed runs. */
const DEMO_PAST_MARGIN_MS = 2 * 60_000;

function zonedWallClock(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute') };
}

/**
 * UTC instant of the local wall-clock `time` ("HH:MM") `days` after today in `timeZone`
 * (day overflow normalized; DST resolved by re-checking the offset at the guessed instant).
 */
export function demoLocalAt(now: Date, timeZone: string, days: number, time: string): Date {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const today = zonedWallClock(now, timeZone);
  const wanted = Date.UTC(today.year, today.month - 1, today.day + days, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedWallClock(new Date(guess), timeZone);
    const diff = wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/**
 * Day shift (0 = as written, -1 = one day earlier) of a scripted group of PAST demo activity whose
 * moments are written relative to "today" in the clinic time zone (the messages of one conversation,
 * an exam upload and its review…): 0 when its latest moment has already passed, else -1 — the same
 * business-hours wall-clock times on the previous day. So the activity never lands in the future,
 * never moves to odd hours (a seed run at 03:00 does not produce "today 01:05" messages) and its
 * latest moment stays within the past 24 h (the WhatsApp window of the demo conversations is open).
 */
export function demoActivityShift(now: Date, timeZone: string, latest: { day: number; time: string }): number {
  let shift = 0;
  while (shift > -7 && demoLocalAt(now, timeZone, latest.day + shift, latest.time).getTime() > now.getTime() - DEMO_PAST_MARGIN_MS) shift -= 1;
  return shift;
}

/**
 * A past moment at the local wall-clock `time`, `daysAgo` days before the latest day it already
 * happened on (today when `time` has passed, else the previous day).
 */
export function demoRecentAt(now: Date, timeZone: string, time: string, daysAgo = 0): Date {
  const shift = demoActivityShift(now, timeZone, { day: -daysAgo, time });
  return demoLocalAt(now, timeZone, -daysAgo + shift, time);
}

/** Safety net for derived moments (`x + 2 h`): never later than the margin before `now`. */
export function demoNotFuture(now: Date, at: Date): Date {
  const limit = now.getTime() - DEMO_PAST_MARGIN_MS;
  return at.getTime() > limit ? new Date(limit) : at;
}
