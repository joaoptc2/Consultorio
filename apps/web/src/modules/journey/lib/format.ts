/**
 * Pure display helpers of the journey module (no React). Dates use the clinic time zone.
 */
import type { JourneyPatientCaseDto, JourneyStageDto, JourneyTodoItem } from '@jornada/shared';
import { formatDayMonth, formatTime } from '@/core/lib/format';

const TITLES = /^(dr|dra|prof|profa)\.?$/i;

/**
 * Short professional name used in tables and summaries (prototype “Dr. Samir”):
 * "Dr. Samir Fádels" → "Dr. Samir"; names without a title are kept whole.
 */
export function shortDoctorName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (TITLES.test(parts[0]!) && parts.length >= 2) return `${parts[0]} ${parts[1]}`;
  return parts.join(' ');
}

/** "6º" */
export function ordinal(n: number): string {
  return `${n}º`;
}

/** "17 dez, 07:00" */
export function formatSurgeryDateTime(iso: string, timeZone: string): string {
  return `${formatDayMonth(iso, timeZone)}, ${formatTime(iso, timeZone)}`;
}

/**
 * Splits a location such as "Hospital Vila Serena · Av. Brigadeiro, 1200" into the place name and
 * the rest (shown smaller). Without a separator everything is the main part.
 */
export function splitLocation(location: string | null | undefined): { main: string; detail: string | null } | null {
  const value = (location ?? '').trim();
  if (!value) return null;
  const index = value.indexOf(' · ');
  if (index <= 0) return { main: value, detail: null };
  const detail = value.slice(index + 3).trim();
  return { main: value.slice(0, index).trim(), detail: detail || null };
}

/** What the hero card shows in its top-right box. */
export type Countdown =
  | { kind: 'days'; value: number }
  | { kind: 'today' }
  | { kind: 'post'; day: number }
  | { kind: 'completed' }
  | null;

/** Countdown box of the patient hero card (“8 DIAS”, “HOJE”, “6º DIA” after the surgery). */
export function countdownOf(c: Pick<JourneyPatientCaseDto, 'status' | 'surgeryAt' | 'daysUntilSurgery' | 'postOpDay' | 'headline'>): Countdown {
  if (c.status === 'completed') return { kind: 'completed' };
  if (c.status === 'cancelled' || !c.surgeryAt) return null;
  if (c.headline === 'surgery_day' || c.daysUntilSurgery === 0) return { kind: 'today' };
  if (c.daysUntilSurgery !== null && c.daysUntilSurgery > 0) return { kind: 'days', value: c.daysUntilSurgery };
  if (c.postOpDay !== null && c.postOpDay > 0) return { kind: 'post', day: c.postOpDay };
  return null;
}

/** Right-aligned date of a timeline stage: `exams` stages read “até 12 dez”, others “14 nov”. */
export function stageDate(stage: Pick<JourneyStageDto, 'kind' | 'dueAt'>, timeZone: string): { until: boolean; date: string } | null {
  if (!stage.dueAt) return null;
  return { until: stage.kind === 'exams', date: formatDayMonth(stage.dueAt, timeZone) };
}

/** Icon family of a “Para fazer agora” item. */
export function todoVisual(item: Pick<JourneyTodoItem, 'action'>): 'upload' | 'reading' | 'check' {
  if (item.action === 'send_exams' || item.action === 'upload') return 'upload';
  if (item.action === 'read') return 'reading';
  return 'check';
}

/** Moves `ids[index]` by `delta` (−1 up / +1 down). Returns null when the move is out of bounds. */
export function moveId(ids: readonly string[], index: number, delta: -1 | 1): string[] | null {
  const target = index + delta;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return null;
  const next = [...ids];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

/** Same reorder applied to objects (optimistic UI). */
export function reorderBy<T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: T[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (item) out.push(item);
  }
  for (const item of items) if (!ids.includes(item.id)) out.push(item);
  return out;
}

/** Trimmed text or null (form fields → API nullable strings). */
export function textOrNull(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v === '' ? null : v;
}

/** Integer from a form field, null when empty, NaN when invalid. */
export function intOrNull(value: string): number | null {
  const v = value.trim();
  if (v === '') return null;
  return /^-?\d+$/.test(v) ? Number(v) : Number.NaN;
}
