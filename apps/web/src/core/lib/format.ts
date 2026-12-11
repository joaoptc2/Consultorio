/**
 * Date/number formatting in pt-BR using the tenant timezone (`useTenant().timezone`).
 * Uses Intl (no timezone library needed). Every helper accepts a Date or an ISO string.
 */
export type DateInput = Date | string | number;

const DEFAULT_TZ = 'America/Sao_Paulo';

export function toDate(input: DateInput): Date {
  return input instanceof Date ? input : new Date(input);
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(options: Intl.DateTimeFormatOptions, timeZone: string): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = formatterCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('pt-BR', { ...options, timeZone });
    } catch {
      f = new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: DEFAULT_TZ });
    }
    formatterCache.set(key, f);
  }
  return f;
}

function part(date: Date, options: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes, timeZone: string): string {
  return formatter(options, timeZone).formatToParts(date).find((p) => p.type === type)?.value ?? '';
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Generic formatter: `formatDate(d, tz, { dateStyle: 'short' })`. */
export function formatDate(input: DateInput, timeZone = DEFAULT_TZ, options: Intl.DateTimeFormatOptions = { dateStyle: 'short' }): string {
  return formatter(options, timeZone).format(toDate(input));
}

/** "17 dez" */
export function formatDayMonth(input: DateInput, timeZone = DEFAULT_TZ): string {
  const d = toDate(input);
  const day = part(d, { day: 'numeric' }, 'day', timeZone);
  return `${day} ${formatMonthShort(d, timeZone).toLowerCase()}`;
}

/** "DEZ" style short month (without the trailing dot), capitalized as "Dez". */
export function formatMonthShort(input: DateInput, timeZone = DEFAULT_TZ): string {
  const month = part(toDate(input), { month: 'short' }, 'month', timeZone).replace('.', '');
  return capitalize(month);
}

/** Day of month as number string ("17"). */
export function formatDay(input: DateInput, timeZone = DEFAULT_TZ): string {
  return part(toDate(input), { day: 'numeric' }, 'day', timeZone);
}

/** "06:00" */
export function formatTime(input: DateInput, timeZone = DEFAULT_TZ): string {
  return formatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, timeZone).format(toDate(input));
}

/** "Quinta" */
export function formatWeekday(input: DateInput, timeZone = DEFAULT_TZ): string {
  return capitalize(part(toDate(input), { weekday: 'long' }, 'weekday', timeZone).replace('-feira', ''));
}

/** "Quarta, 9 de dezembro" */
export function formatLongDate(input: DateInput, timeZone = DEFAULT_TZ): string {
  const d = toDate(input);
  const day = part(d, { day: 'numeric' }, 'day', timeZone);
  const month = part(d, { month: 'long' }, 'month', timeZone);
  return `${formatWeekday(d, timeZone)}, ${day} de ${month}`;
}

/** "17/12/2026 às 06:00" */
export function formatDateTime(input: DateInput, timeZone = DEFAULT_TZ): string {
  const d = toDate(input);
  return `${formatDate(d, timeZone, { day: '2-digit', month: '2-digit', year: 'numeric' })} às ${formatTime(d, timeZone)}`;
}

/** Calendar date key in the timezone (`2026-12-17`). */
export function dateKey(input: DateInput, timeZone = DEFAULT_TZ): string {
  const d = toDate(input);
  const f = formatter({ year: 'numeric', month: '2-digit', day: '2-digit' }, timeZone);
  const parts = Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Whole calendar days from `from` to `to` in the timezone (negative when `to` is earlier). */
export function calendarDaysBetween(from: DateInput, to: DateInput, timeZone = DEFAULT_TZ): number {
  const a = Date.parse(`${dateKey(from, timeZone)}T00:00:00Z`);
  const b = Date.parse(`${dateKey(to, timeZone)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Hour of day (0–23) in the timezone. */
export function hourIn(input: DateInput, timeZone = DEFAULT_TZ): number {
  return Number(part(toDate(input), { hour: '2-digit', hourCycle: 'h23' }, 'hour', timeZone)) % 24;
}

/** Greeting period used by `core.greeting.*` keys. */
export function greetingPeriod(input: DateInput = new Date(), timeZone = DEFAULT_TZ): 'morning' | 'afternoon' | 'evening' {
  const h = hourIn(input, timeZone);
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 18) return 'afternoon';
  return 'evening';
}

/** "agora", "há 5 min", "há 2 h", "ontem", "12 dez" — for notification lists. */
export function formatRelative(input: DateInput, timeZone = DEFAULT_TZ, now: Date = new Date()): string {
  const d = toDate(input);
  const diffSec = Math.round((now.getTime() - d.getTime()) / 1000);
  if (diffSec < 60) return 'agora';
  if (diffSec < 3600) return `há ${Math.floor(diffSec / 60)} min`;
  const days = calendarDaysBetween(d, now, timeZone);
  if (days === 0) return `há ${Math.floor(diffSec / 3600)} h`;
  if (days === 1) return 'ontem';
  return formatDayMonth(d, timeZone);
}

/** Leading honorifics that are not part of the person's name (“Dr.”, “Dra.”, “Prof.”, “Sra.”…). */
const HONORIFIC = /^(dr|dra|dr\(a\)|drª|prof|profa|profª|sr|sra|srta|enf|enfa)\.?$/i;

/** Words of a name without leading honorifics ("Dr. Samir Fádel" → ["Samir", "Fádel"]). */
export function nameWords(name: string | null | undefined): string[] {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  let start = 0;
  // Keep at least one word: a name that is only "Dra." stays as is.
  while (start < words.length - 1 && HONORIFIC.test(words[start]!)) start++;
  return words.slice(start);
}

/** First name for greetings ("Mariana Costa" → "Mariana", "Dr. Samir Fádel" → "Samir"). */
export function firstName(name: string | null | undefined): string {
  return nameWords(name)[0] ?? '';
}

/** Initials (max 2 letters): "Mariana Costa" → "MC", "Equipe Fadel" → "EF", "Dr. Samir Fádel" → "SF". */
export function initials(name: string | null | undefined): string {
  const parts = nameWords(name).filter((p) => !/^(d[aeo]s?|e)$/i.test(p));
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

/** Brazilian phone display: "+5511987654321" → "(11) 98765-4321". */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  let digits = phone.replace(/\D/g, '');
  if (digits.length > 11 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return phone;
}

/** "1,2 MB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

/** Minutes the timezone is ahead of UTC at the given instant (e.g. -180 for America/Sao_Paulo). */
export function timezoneOffsetMinutes(at: DateInput, timeZone = DEFAULT_TZ): number {
  const date = toDate(at);
  const parts = Object.fromEntries(
    formatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }, timeZone)
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/**
 * UTC ISO instant of the start (00:00:00.000) or end (23:59:59.999) of a calendar day
 * (`2026-12-17`) in the timezone — for “from/to” filters typed as dates.
 */
export function dayBoundaryIso(day: string, timeZone = DEFAULT_TZ, edge: 'start' | 'end' = 'start'): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wall = edge === 'start' ? Date.UTC(y, m - 1, d, 0, 0, 0, 0) : Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  // Two passes handle days where the offset changes (DST transitions).
  let instant = wall - timezoneOffsetMinutes(wall, timeZone) * 60_000;
  instant = wall - timezoneOffsetMinutes(instant, timeZone) * 60_000;
  return new Date(instant).toISOString();
}
