import type { Role } from '@jornada/shared';

/** Honorifics kept in front of the first name in short labels (“Dr. Samir”). */
const HONORIFIC_RE = /^(dr|dra|dr\.|dra\.|prof|prof\.|profa|profa\.)$/i;

function words(name: string): string[] {
  return name.trim().split(/\s+/).filter(Boolean);
}

/** First given name, skipping honorifics: “Dr. Samir Fádels” → “Samir”, “Mariana Costa” → “Mariana”. */
export function firstName(name: string): string {
  const parts = words(name);
  const first = parts.find((p) => !HONORIFIC_RE.test(p));
  return first ?? parts[0] ?? '';
}

/** Short name for staff UIs: honorific + first name (“Dr. Samir”), otherwise the first name. */
export function shortName(name: string): string {
  const parts = words(name);
  if (parts.length === 0) return '';
  if (HONORIFIC_RE.test(parts[0]!) && parts[1]) return `${parts[0]} ${parts[1]}`;
  return parts[0]!;
}

/**
 * Label above staff bubbles in the patient app: doctors by their full name (“Dr. Samir Fádels”),
 * everyone else as “{first name} · {job title}” (“Ana · Atendimento”).
 */
export function staffLabelForPatient(user: { name: string; role: Role | string; jobTitle: string | null }): string {
  if (user.role === 'doctor') return user.name.trim();
  const first = firstName(user.name);
  const title = user.jobTitle?.trim();
  return title ? `${first} · ${title}` : first;
}

/** Up to two initials, ignoring honorifics and short connectors: “Fadel Clinic” → “FC”. */
export function initials(name: string): string {
  const parts = words(name).filter((p) => !HONORIFIC_RE.test(p) && !/^(d[aeo]s?|e|of|the)$/i.test(p));
  if (parts.length === 0) return '';
  const letters = parts.length === 1 ? parts[0]!.slice(0, 2) : `${parts[0]![0]}${parts[parts.length - 1]![0]}`;
  return letters.toLocaleUpperCase('pt-BR');
}

/** “Mastopexia com prótese · Dr. Samir” (journey summary → inbox subtitle). */
export function journeySubtitle(summary: { procedureName: string; surgeonName: string | null }): string {
  const procedure = summary.procedureName.trim();
  const surgeon = summary.surgeonName ? shortName(summary.surgeonName) : '';
  return surgeon ? `${procedure} · ${surgeon}` : procedure;
}

/** Strips control characters (keeps tab/newline), normalizes newlines and trims. */
export function sanitizeBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\u2028\u2029\uFEFF]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

/** One-line preview for the inbox / notifications. */
export function previewOf(body: string, attachments: number, max: number): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text) return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  if (attachments > 1) return `${attachments} anexos`;
  if (attachments === 1) return 'Anexo';
  return '';
}
