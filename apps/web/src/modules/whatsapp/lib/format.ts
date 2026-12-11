/**
 * Pure helpers of the whatsapp web module: labels/tones for Meta values (quality, tier, template
 * and account status), the 24 h window text, template previews and E.164 display.
 */
import {
  WHATSAPP_TEMPLATE_TEXTS,
  type WhatsAppAccountStatus,
  type WhatsAppTemplateKey,
  fillWhatsAppTemplate,
  formatE164,
  toE164,
} from '@jornada/shared';
import type { BadgeTone } from '@/core/ui';
import { dateKey, firstName, formatDayMonth, formatTime } from '@/core/lib/format';

export const ACCOUNT_STATUS_TONE: Record<WhatsAppAccountStatus, BadgeTone> = {
  active: 'success',
  pending: 'warning',
  error: 'danger',
  restricted: 'danger',
  disconnected: 'neutral',
};

/** Meta quality rating → i18n suffix + tone (never a color name in the copy). */
export function qualityInfo(rating: string | null | undefined): { key: 'high' | 'medium' | 'low' | 'unknown'; tone: BadgeTone } {
  switch ((rating ?? '').toUpperCase()) {
    case 'GREEN':
    case 'HIGH':
      return { key: 'high', tone: 'success' };
    case 'YELLOW':
    case 'MEDIUM':
      return { key: 'medium', tone: 'warning' };
    case 'RED':
    case 'LOW':
      return { key: 'low', tone: 'danger' };
    default:
      return { key: 'unknown', tone: 'neutral' };
  }
}

/**
 * `TIER_250` → “250”, `TIER_1K` → “1.000”, `TIER_UNLIMITED` → null (caller shows “Ilimitado”).
 * Unknown formats are returned as they come (Meta adds tiers over time).
 */
export function tierLimit(tier: string | null | undefined): { kind: 'count'; value: string } | { kind: 'unlimited' } | { kind: 'raw'; value: string } | null {
  if (!tier) return null;
  const t = tier.toUpperCase();
  if (t.includes('UNLIMITED')) return { kind: 'unlimited' };
  const m = /^TIER_(\d+)(K|M)?$/.exec(t);
  if (!m) return { kind: 'raw', value: tier };
  const n = Number(m[1]) * (m[2] === 'K' ? 1000 : m[2] === 'M' ? 1_000_000 : 1);
  return { kind: 'count', value: n.toLocaleString('pt-BR') };
}

/** Template status tone (Meta values + `NOT_CREATED`). */
export function templateStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'PENDING':
    case 'IN_APPEAL':
      return 'warning';
    case 'REJECTED':
    case 'DISABLED':
    case 'PAUSED':
    case 'LIMIT_EXCEEDED':
      return 'danger';
    default:
      return 'neutral';
  }
}

/** i18n key of a template status (unknown Meta values fall back to the raw value). */
export const KNOWN_TEMPLATE_STATUSES = [
  'NOT_CREATED',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
  'DELETED',
  'LIMIT_EXCEEDED',
  'ARCHIVED',
] as const;

export function isKnownTemplateStatus(status: string): status is (typeof KNOWN_TEMPLATE_STATUSES)[number] {
  return (KNOWN_TEMPLATE_STATUSES as readonly string[]).includes(status);
}

export const KNOWN_TEMPLATE_CATEGORIES = ['UTILITY', 'MARKETING', 'AUTHENTICATION'] as const;
export function isKnownCategory(category: string): category is (typeof KNOWN_TEMPLATE_CATEGORIES)[number] {
  return (KNOWN_TEMPLATE_CATEGORIES as readonly string[]).includes(category.toUpperCase());
}

/** Display-name review values of Meta that have a label (others are shown as they come). */
export const KNOWN_NAME_STATUSES = ['PENDING_REVIEW', 'DECLINED', 'EXPIRED', 'NONE', 'AVAILABLE_WITHOUT_REVIEW'] as const;

export function isKnownNameStatus(status: string): status is (typeof KNOWN_NAME_STATUSES)[number] {
  return (KNOWN_NAME_STATUSES as readonly string[]).includes(status);
}

export function isCatalogKey(key: string): key is WhatsAppTemplateKey {
  return key in WHATSAPP_TEMPLATE_TEXTS;
}

/** “+55 (11) 99111-0003” for an E.164 number (raw value when it is not E.164). */
export function displayPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  return formatE164(e164) || e164;
}

/**
 * The clinic's WhatsApp number in the same format as patient numbers (“+55 (11) 4000-1234”):
 * Meta sends `display_phone_number` in its own style (“+55 11 4000-1234”). Unparseable values are
 * shown as they come.
 */
export function clinicPhone(display: string | null | undefined): string {
  if (!display) return '';
  const e164 = toE164(display);
  // Brazilian numbers get the patient format; others keep Meta's readable grouping.
  return e164?.startsWith('+55') ? formatE164(e164) : display;
}

/**
 * A phone number for running text that never breaks across lines: no-break spaces and a word
 * joiner after each hyphen (“+55 11 4000-1234” stays on one line in narrow cards).
 */
export function unbreakablePhone(phone: string): string {
  return phone.replace(/ /g, '\u00a0').replace(/-/g, '-\u2060');
}

/**
 * When the 24 h window closes, relative to now in the clinic time zone: `today` → “14:32”,
 * `tomorrow` → “amanhã, 14:32”, `other` → “12/12, 14:32”.
 */
export function windowUntil(expiresAt: string, timeZone: string, now: Date = new Date()): { day: 'today' | 'tomorrow' | 'other'; time: string; date: string } {
  const time = formatTime(expiresAt, timeZone);
  const date = formatDayMonth(expiresAt, timeZone);
  const key = dateKey(expiresAt, timeZone);
  if (key === dateKey(now, timeZone)) return { day: 'today', time, date };
  if (key === dateKey(new Date(now.getTime() + 86_400_000), timeZone)) return { day: 'tomorrow', time, date };
  return { day: 'other', time, date };
}

/** dd/MM and HH:mm in the clinic time zone (same format the API sends in the template). */
export function appointmentParams(startsAt: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(startsAt));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('day')}/${get('month')}`, time: `${get('hour')}:${get('minute')}` };
}

/** What each `{{n}}` of a catalog template holds (labels via `whatsapp.template.param.<id>`). */
export type TemplateParamId = 'firstName' | 'clinicName' | 'date' | 'time';

export const TEMPLATE_PARAM_IDS: Record<WhatsAppTemplateKey, readonly TemplateParamId[]> = {
  jr_lembrete_compromisso: ['firstName', 'clinicName', 'date', 'time'],
  jr_orientacoes_pendentes: ['firstName', 'clinicName'],
  jr_nova_mensagem: ['firstName', 'clinicName'],
  jr_convite: ['firstName', 'clinicName'],
};

/**
 * Labels of a template's parameters in the UI language (`t()`, overridable per clinic). Catalog
 * templates use `TEMPLATE_PARAM_IDS`; other templates keep the labels the API sent.
 */
export function templateParamLabels(key: string, t: (key: `whatsapp.template.param.${TemplateParamId}`) => string, fallback: readonly string[] = []): string[] {
  return isCatalogKey(key) ? TEMPLATE_PARAM_IDS[key].map((id) => t(`whatsapp.template.param.${id}`)) : [...fallback];
}

/**
 * Preview of a catalog template as the patient will get it: parameters filled like the server does
 * (first name, brand, date/time of the chosen appointment); unknown values show their label
 * (`labels`, from `templateParamLabels`).
 */
export function templatePreview(
  key: WhatsAppTemplateKey,
  input: { patientName: string; brand: string; appointmentStartsAt?: string | null; timeZone: string; labels: readonly string[] },
): { text: string; params: { label: string; value: string | null }[]; buttons: string[] } {
  const def = WHATSAPP_TEMPLATE_TEXTS[key];
  const labels = def.params.map((fallback, i) => input.labels[i] ?? fallback);
  const values: (string | null)[] = [firstName(input.patientName) || null, input.brand || null];
  if (key === 'jr_lembrete_compromisso') {
    const p = input.appointmentStartsAt ? appointmentParams(input.appointmentStartsAt, input.timeZone) : null;
    values.push(p?.date ?? null, p?.time ?? null);
  }
  return {
    text: fillWhatsAppTemplate(def.body, values, labels),
    params: labels.map((label, i) => ({ label, value: values[i] ?? null })),
    buttons: [...def.quickReplies, ...(def.urlButton ? [def.urlButton] : [])],
  };
}

/** Parses the opt-out keywords text field (comma, semicolon or line separated). */
export function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const word = raw.trim();
    const norm = word.toLocaleUpperCase('pt-BR');
    if (!word || seen.has(norm)) continue;
    seen.add(norm);
    out.push(word.toLocaleUpperCase('pt-BR'));
  }
  return out;
}
