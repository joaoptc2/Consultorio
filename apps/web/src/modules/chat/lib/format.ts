/**
 * Pure formatting helpers of the chat module (no React). Dates use the tenant time zone.
 */
import { CHAT_WEEKDAYS, type ChatBusinessHours, type ChatBusinessInterval, type ChatChannel, type ChatWeekday } from '@jornada/shared';
import { type DateInput, calendarDaysBetween, formatDate, formatDayMonth, formatTime, toDate } from '@/core/lib/format';

const DEFAULT_TZ = 'America/Sao_Paulo';

// ------------------------------------------------------------------------------------ names

/** Honorifics kept in front of the first name (“Dr. Samir”). */
const HONORIFIC_RE = /^(dr|dra|prof|profa)\.?$/i;

function words(name: string | null | undefined): string[] {
  return (name ?? '').trim().split(/\s+/).filter(Boolean);
}

/** Short name for staff UIs: honorific + first name (“Dr. Samir”), otherwise the first name (“Ana”). */
export function shortName(name: string | null | undefined): string {
  const parts = words(name);
  if (parts.length === 0) return '';
  if (HONORIFIC_RE.test(parts[0]!) && parts[1]) return `${parts[0]} ${parts[1]}`;
  return parts[0]!;
}

/** First given name, skipping honorifics (“Dr. Samir Fádels” → “Samir”). */
export function givenName(name: string | null | undefined): string {
  const parts = words(name);
  return parts.find((p) => !HONORIFIC_RE.test(p)) ?? parts[0] ?? '';
}

/** Up to two initials ignoring honorifics and connectors (“Equipe Fadel” → “EF”, “Fadel Clinic” → “FC”). */
export function teamInitials(name: string | null | undefined): string {
  const parts = words(name).filter((p) => !HONORIFIC_RE.test(p) && !/^(d[aeo]s?|e|of|the)$/i.test(p));
  if (parts.length === 0) return '';
  const letters = parts.length === 1 ? parts[0]!.slice(0, 2) : `${parts[0]![0]}${parts[parts.length - 1]![0]}`;
  return letters.toLocaleUpperCase('pt-BR');
}

// ------------------------------------------------------------------------------------ dates

export type DayLabel = { kind: 'today' } | { kind: 'yesterday' } | { kind: 'weekday'; text: string } | { kind: 'date'; text: string };

/**
 * Day separator of the message list: today / yesterday / weekday (last 6 days) / “7 de dezembro”
 * (+ year when it is not the current one). Translated by the caller for the first two.
 */
export function dayLabel(input: DateInput, timeZone = DEFAULT_TZ, now: Date = new Date()): DayLabel {
  const days = calendarDaysBetween(input, now, timeZone);
  if (days <= 0) return { kind: 'today' };
  if (days === 1) return { kind: 'yesterday' };
  const d = toDate(input);
  if (days < 7) {
    const weekday = formatDate(d, timeZone, { weekday: 'long' }).replace('-feira', '');
    return { kind: 'weekday', text: weekday };
  }
  const sameYear = formatDate(d, timeZone, { year: 'numeric' }) === formatDate(now, timeZone, { year: 'numeric' });
  const text = formatDate(d, timeZone, sameYear ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
  return { kind: 'date', text };
}

/**
 * Time column of the inbox: “11:40” today, “ontem”, weekday abbreviation in the last 6 days
 * (“seg”), otherwise “12 dez” (+ year when different).
 */
export function listTimeLabel(input: DateInput, timeZone = DEFAULT_TZ, now: Date = new Date(), yesterday = 'ontem'): string {
  const days = calendarDaysBetween(input, now, timeZone);
  if (days <= 0) return formatTime(input, timeZone);
  if (days === 1) return yesterday;
  if (days < 7) return formatDate(input, timeZone, { weekday: 'short' }).replace('.', '').toLowerCase();
  const sameYear = formatDate(input, timeZone, { year: 'numeric' }) === formatDate(now, timeZone, { year: 'numeric' });
  return sameYear ? formatDayMonth(input, timeZone) : `${formatDayMonth(input, timeZone)} ${formatDate(input, timeZone, { year: 'numeric' })}`;
}

/** Calendar day key (`2026-12-10`) used to group messages. */
export function dayKeyOf(input: DateInput, timeZone = DEFAULT_TZ): string {
  return formatDate(input, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

// ------------------------------------------------------------------------------------ business hours

/** Display order (Monday first) and pt-BR abbreviations. */
export const WEEKDAY_DISPLAY_ORDER: readonly ChatWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_ABBR: Record<ChatWeekday, string> = { mon: 'seg', tue: 'ter', wed: 'qua', thu: 'qui', fri: 'sex', sat: 'sáb', sun: 'dom' };

/** “08:00” → “8h”, “08:30” → “8h30”. */
function hourLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':');
  return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1);
}

/**
 * Same label the API generates when `businessHoursLabel` is empty: consecutive days with the same
 * intervals are grouped — “Seg a sex, 8h às 18h”, “Seg a sex, 8h às 12h e 14h às 18h · Sáb, 8h às 12h”.
 * Empty when closed every day.
 */
export function businessHoursLabel(hours: Partial<ChatBusinessHours> | null | undefined): string {
  if (!hours) return '';
  const groups: { days: ChatWeekday[]; key: string; intervals: ChatBusinessInterval[] }[] = [];
  WEEKDAY_DISPLAY_ORDER.forEach((day, index) => {
    const intervals = [...(hours[day] ?? [])].sort((a, b) => a.start.localeCompare(b.start));
    if (intervals.length === 0) return;
    const key = JSON.stringify(intervals);
    const last = groups[groups.length - 1];
    const prevDay = index > 0 ? WEEKDAY_DISPLAY_ORDER[index - 1] : undefined;
    if (last && last.key === key && prevDay && last.days[last.days.length - 1] === prevDay) last.days.push(day);
    else groups.push({ days: [day], key, intervals });
  });
  return groups
    .map((g) => {
      const first = DAY_ABBR[g.days[0]!];
      const lastDay = DAY_ABBR[g.days[g.days.length - 1]!];
      const days = g.days.length === 1 ? first : g.days.length === 2 ? `${first} e ${lastDay}` : `${first} a ${lastDay}`;
      const intervals = g.intervals.map((i) => `${hourLabel(i.start)} às ${hourLabel(i.end)}`).join(' e ');
      return `${capitalize(days)}, ${intervals}`;
    })
    .join(' · ');
}

/** Week days in `getDay()` order — re-exported for editors. */
export const WEEKDAYS = CHAT_WEEKDAYS;

/** Replaces `{horario}` / `{equipe}` in the out-of-hours auto reply (preview in settings). */
export function renderAutoReply(template: string, vars: { hours: string; team: string }): string {
  return template.replace(/\{horario\}/g, vars.hours).replace(/\{equipe\}/g, vars.team);
}

/** Replaces `{nome}` / `{paciente}` in a quick reply with the patient's first name. */
export function fillQuickReply(body: string, patientName: string | null | undefined): string {
  const first = givenName(patientName);
  if (!first) return body;
  return body.replace(/\{(nome|paciente)\}/gi, first);
}

// ------------------------------------------------------------------------------------ channels & stats

export function channelKey(channel: ChatChannel | string): 'app' | 'whatsapp' {
  return channel === 'whatsapp' ? 'whatsapp' : 'app';
}

/**
 * KPI hint “3 pelo app · 2 pelo WhatsApp” (channels with zero are omitted). `labels` maps a
 * channel to its translated phrase with `{count}` already applied.
 */
export function byChannelHint(byChannel: Partial<Record<string, number>>, label: (channel: 'app' | 'whatsapp', count: number) => string): string {
  const parts: string[] = [];
  for (const channel of ['app', 'whatsapp'] as const) {
    const count = byChannel[channel] ?? 0;
    if (count > 0) parts.push(label(channel, count));
  }
  return parts.join(' · ');
}

// ------------------------------------------------------------------------------------ text

export type TextPart = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}'"»”’]+$/;

/**
 * Splits plain text into text/link parts (http/https and `www.` URLs). Trailing punctuation is left
 * out of the link (“veja https://x.com.” → link “https://x.com”). Never produces other schemes.
 */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    let raw = match[0];
    const trailing = TRAILING_PUNCT_RE.exec(raw)?.[0] ?? '';
    // Keep a closing parenthesis that belongs to the URL (“https://x.com/a_(b)”).
    if (trailing && !(trailing.startsWith(')') && raw.includes('('))) raw = raw.slice(0, raw.length - trailing.length);
    if (!raw || /^(https?:\/\/|www\.)$/i.test(raw)) continue;
    if (start > last) parts.push({ type: 'text', text: text.slice(last, start) });
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    parts.push({ type: 'link', text: raw, href });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  return parts.length > 0 ? parts : [{ type: 'text', text }];
}

// ------------------------------------------------------------------------------------ files

export function isImageMime(mime: string | null | undefined): boolean {
  return Boolean(mime && /^image\/(png|jpe?g|gif|webp|avif|heic|heif|bmp)$/i.test(mime));
}

export function isPdfMime(mime: string | null | undefined): boolean {
  return mime === 'application/pdf';
}

export function isAudioMime(mime: string | null | undefined): boolean {
  return Boolean(mime && /^audio\//i.test(mime));
}

export function isVideoMime(mime: string | null | undefined): boolean {
  return Boolean(mime && /^video\//i.test(mime));
}

/**
 * File types accepted by the composer. The API sniffs the real type: images, PDF, audio
 * (OGG/Opus, MP3, M4A/AAC, AMR) and video (MP4, 3GP) — `CHAT_ATTACHMENT_MIME`.
 */
export const ATTACHMENT_ACCEPT =
  'image/*,application/pdf,audio/ogg,audio/opus,audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/aac,audio/amr,video/mp4,video/3gpp,.ogg,.opus,.mp3,.m4a,.aac,.amr,.mp4,.3gp';

const ACCEPTED_MEDIA_TYPES = new Set(['audio/ogg', 'audio/opus', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/amr', 'video/mp4', 'video/3gpp']);

/** True for files the API will accept (images, PDF, audio, video), by declared type or extension. */
export function isAcceptedAttachment(file: { type: string; name: string }): boolean {
  const type = file.type.toLowerCase().split(';')[0]!.trim();
  if (type.startsWith('image/') || type === 'application/pdf' || ACCEPTED_MEDIA_TYPES.has(type)) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|pdf|ogg|opus|mp3|m4a|aac|amr|mp4|3gp)$/i.test(file.name);
}

// ------------------------------------------------------------------------------------ ids

/** Client id for idempotent sends (`/^[A-Za-z0-9_-]{1,64}$/`). */
export function newClientId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
