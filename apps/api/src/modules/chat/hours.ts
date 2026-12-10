import { CHAT_WEEKDAYS, type ChatBusinessHours, type ChatBusinessInterval, type ChatWeekday } from '@jornada/shared';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Week day (0 = Sunday) and minutes since midnight of `date` in the time zone. */
export function zonedClock(date: Date, timeZone: string): { weekday: number; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = formatterFor(timeZone).formatToParts(date);
  } catch {
    parts = formatterFor('America/Sao_Paulo').formatToParts(date);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { weekday: WEEKDAY_INDEX[get('weekday')] ?? 0, minutes: hour * 60 + minute };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

/** True when `date` falls inside one of the intervals of its week day (tenant time zone; end exclusive). */
export function isWithinBusinessHours(hours: ChatBusinessHours, date: Date, timeZone: string): boolean {
  const { weekday, minutes } = zonedClock(date, timeZone);
  const day = CHAT_WEEKDAYS[weekday]!;
  return (hours[day] ?? []).some((i) => minutes >= toMinutes(i.start) && minutes < toMinutes(i.end));
}

// ------------------------------------------------------------------------------------ label

/** Display order (Monday first) and pt-BR abbreviations. */
const DISPLAY_ORDER: ChatWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_ABBR: Record<ChatWeekday, string> = { mon: 'seg', tue: 'ter', wed: 'qua', thu: 'qui', fri: 'sex', sat: 'sáb', sun: 'dom' };

/** “08:00” → “8h”, “08:30” → “8h30”. */
function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':');
  return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`;
}

function formatIntervals(intervals: ChatBusinessInterval[]): string {
  return intervals.map((i) => `${formatTime(i.start)} às ${formatTime(i.end)}`).join(' e ');
}

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1);
}

/**
 * pt-BR label generated from the opening hours, grouping consecutive days with the same intervals:
 * “Seg a sex, 8h às 18h”, “Seg a sex, 8h às 12h e 14h às 18h · Sáb, 8h às 12h”. Empty when closed every day.
 */
export function businessHoursLabel(hours: ChatBusinessHours): string {
  const groups: { days: ChatWeekday[]; key: string; intervals: ChatBusinessInterval[] }[] = [];
  for (const day of DISPLAY_ORDER) {
    const intervals = [...(hours[day] ?? [])].sort((a, b) => a.start.localeCompare(b.start));
    if (intervals.length === 0) continue;
    const key = JSON.stringify(intervals);
    const last = groups[groups.length - 1];
    const prevDay = DISPLAY_ORDER[DISPLAY_ORDER.indexOf(day) - 1];
    if (last && last.key === key && prevDay && last.days[last.days.length - 1] === prevDay) {
      last.days.push(day);
    } else {
      groups.push({ days: [day], key, intervals });
    }
  }
  return groups
    .map((g) => {
      const first = DAY_ABBR[g.days[0]!];
      const lastDay = DAY_ABBR[g.days[g.days.length - 1]!];
      const days = g.days.length === 1 ? first : g.days.length === 2 ? `${first} e ${lastDay}` : `${first} a ${lastDay}`;
      return `${capitalize(days)}, ${formatIntervals(g.intervals)}`;
    })
    .join(' · ');
}

// ------------------------------------------------------------------------------------ dates

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock parts of `date` in the time zone. */
export function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  let f = dateFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    dateFormatters.set(timeZone, f);
  }
  const parts = f.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute') };
}

/**
 * UTC instant of a wall-clock time in the time zone (`month` 1-12; day overflow is normalized, so
 * `day: today + 3` works). Resolves DST by re-checking the offset at the guessed instant.
 */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const diff = wanted - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}
