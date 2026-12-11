/**
 * Pure logic of the chat settings editor (clinic page and platform panel): normalisation with the
 * shared zod schema, diff of changed keys, client validation and server error mapping. Errors are
 * keyed by dotted path (`teamName`, `businessHours.mon.0.end`).
 */
import {
  CHAT_DEFAULT_BUSINESS_HOURS,
  CHAT_WEEKDAYS,
  type ChatBusinessHours,
  type ChatBusinessInterval,
  type ChatSettings,
  ChatSettingsSchema,
  type ChatWeekday,
  STAFF_ROLES,
  type StaffRole,
} from '@jornada/shared';

export type ChatSettingsErrors = Record<string, string>;

export const CHAT_SETTINGS_KEYS = [
  'teamName',
  'teamInitials',
  'businessHoursLabel',
  'businessHours',
  'outOfHoursAutoReply',
  'whatsappNotice',
  'allowAttachments',
  'notifyRoles',
] as const satisfies readonly (keyof ChatSettings)[];

/** Default WhatsApp banner suggested when the admin turns it on. */
export const DEFAULT_WHATSAPP_NOTICE = 'Os avisos também chegam no seu WhatsApp.';

const DEFAULTS: ChatSettings = ChatSettingsSchema.parse({});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Turns stored settings (possibly partial or with invalid values) into a complete `ChatSettings`:
 * valid keys are kept, invalid or missing ones fall back to the defaults (per key, so one bad value
 * never hides the others).
 */
export function normalizeChatSettings(input: unknown): ChatSettings {
  const source = isRecord(input) ? input : {};
  const whole = ChatSettingsSchema.safeParse(source);
  if (whole.success) return whole.data;
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const key of CHAT_SETTINGS_KEYS) {
    if (!(key in source)) continue;
    const single = ChatSettingsSchema.safeParse({ [key]: source[key] });
    if (single.success) out[key] = single.data[key];
  }
  return out as ChatSettings;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Keys whose value differs between the draft and the saved settings → partial PUT body. */
export function diffChatSettings(draft: ChatSettings, saved: ChatSettings): Partial<ChatSettings> {
  const out: Record<string, unknown> = {};
  for (const key of CHAT_SETTINGS_KEYS) {
    if (stable(draft[key]) !== stable(saved[key])) out[key] = draft[key];
  }
  return out as Partial<ChatSettings>;
}

/** Validates a draft with the shared schema (same rules as the API). Empty object = valid. */
export function validateChatSettings(draft: ChatSettings): ChatSettingsErrors {
  const result = ChatSettingsSchema.safeParse(draft);
  if (result.success) return {};
  const errors: ChatSettingsErrors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.map(String).join('.');
    if (path && !errors[path]) errors[path] = issue.message;
  }
  return errors;
}

/**
 * Maps API validation details (`[{ path: 'body.businessHours.mon.0.end', message }]` or
 * `{ fields: [...] }` for forbidden keys) to editor errors.
 */
export function chatSettingsErrorsFromDetails(details: unknown, forbiddenMessage: string): ChatSettingsErrors {
  const errors: ChatSettingsErrors = {};
  const known = new Set<string>(CHAT_SETTINGS_KEYS);
  if (Array.isArray(details)) {
    for (const issue of details as unknown[]) {
      if (!isRecord(issue) || typeof issue.message !== 'string') continue;
      const raw = issue.path;
      const segments = (Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split('.') : []).filter(
        (s) => s !== 'body' && s !== 'settings',
      );
      const start = segments.findIndex((s) => known.has(s));
      if (start === -1) continue;
      const path = segments.slice(start).join('.');
      errors[path] ??= issue.message;
    }
  } else if (isRecord(details) && Array.isArray(details.fields)) {
    for (const field of details.fields) {
      if (typeof field === 'string' && known.has(field)) errors[field] = forbiddenMessage;
    }
  }
  return errors;
}

/** First error under a path prefix (`businessHours` → any day error). */
export function errorUnder(errors: ChatSettingsErrors, prefix: string): string | undefined {
  if (errors[prefix]) return errors[prefix];
  const key = Object.keys(errors).find((k) => k.startsWith(`${prefix}.`));
  return key ? errors[key] : undefined;
}

// ------------------------------------------------------------------------------------ business hours

/** Sorted copy of the intervals of a day. */
export function sortIntervals(intervals: readonly ChatBusinessInterval[]): ChatBusinessInterval[] {
  return [...intervals].sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * Suggests the next interval of a day: 1h after the last one, up to 2h long (never past 23:59), or
 * the default workday for a closed day. Null when the day is full (4 intervals) or too late.
 */
export function nextInterval(intervals: readonly ChatBusinessInterval[]): ChatBusinessInterval | null {
  if (intervals.length >= 4) return null;
  const sorted = sortIntervals(intervals);
  const last = sorted[sorted.length - 1];
  if (!last) return { start: '08:00', end: '18:00' };
  const [h, m] = last.end.split(':').map(Number) as [number, number];
  const startMin = h * 60 + m + 60;
  const endMin = Math.min(startMin + 120, 23 * 60 + 59);
  if (endMin - startMin < 30) return null;
  const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  return { start: fmt(startMin), end: fmt(endMin) };
}

/** Copies the intervals of `from` to every other open weekday (Mon–Fri) — “Aplicar a seg–sex”. */
export function copyToWeekdays(hours: ChatBusinessHours, from: ChatWeekday): ChatBusinessHours {
  const intervals = hours[from];
  const next = { ...hours };
  for (const day of ['mon', 'tue', 'wed', 'thu', 'fri'] as const) next[day] = intervals.map((i) => ({ ...i }));
  return next;
}

export function setDayIntervals(hours: ChatBusinessHours, day: ChatWeekday, intervals: ChatBusinessInterval[]): ChatBusinessHours {
  return { ...hours, [day]: intervals };
}

/** Days in `getDay()` order — re-exported for editors. */
export const WEEKDAY_KEYS: readonly ChatWeekday[] = CHAT_WEEKDAYS;
export const DEFAULT_HOURS: ChatBusinessHours = CHAT_DEFAULT_BUSINESS_HOURS;

// ------------------------------------------------------------------------------------ notify roles

export const NOTIFY_ROLE_OPTIONS: readonly StaffRole[] = STAFF_ROLES;

export function toggleRole(roles: readonly StaffRole[], role: StaffRole, on: boolean): StaffRole[] {
  const set = new Set(roles);
  if (on) set.add(role);
  else set.delete(role);
  return NOTIFY_ROLE_OPTIONS.filter((r) => set.has(r));
}
