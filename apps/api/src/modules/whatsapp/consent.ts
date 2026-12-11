import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  type WhatsAppConsentAction,
  type WhatsAppConsentMethod,
  type WhatsAppConsentRecord,
  type WhatsAppConsentSource,
  type WhatsAppConsentSummary,
  type WhatsAppConsentText,
  brPhoneVariants,
} from '@jornada/shared';
import { sha256 } from '../../core/crypto/index.js';
import { users } from '../../core/db/schema.js';
import { loadTenantTheme, themeCopy } from '../../core/tenancy/theme.js';
import { type WhatsAppRuntime, clip, settingsOf } from './runtime.js';
import { type WhatsAppOptInRow, whatsappOptIns } from './schema.js';

/**
 * Default consent text (pt-BR). Clinics may override it with `theme.copy['whatsapp.consent.text']`
 * (placeholders `{clinic}` and `{keyword}`) — bump the `optInTextVersion` setting when they do.
 * It names the clinic, the purpose, Meta as sub-processor (international transfer) and how to stop.
 */
export const DEFAULT_CONSENT_TEXT =
  'Autorizo a {clinic} a me enviar mensagens pelo WhatsApp no meu número cadastrado: lembretes de ' +
  'compromissos, avisos de orientações pendentes e respostas da equipe às mensagens que eu enviar. ' +
  'O WhatsApp é um serviço da Meta, que trata os dados dessas mensagens como operadora, com ' +
  'transferência internacional. As mensagens não trazem detalhes do meu tratamento: exames, fotos e ' +
  'orientações ficam no app. Posso parar quando quiser respondendo {keyword} no WhatsApp ou ' +
  'desligando esta opção em Conta, no app.';

/** Current consent text of the tenant (version = setting `optInTextVersion`, hash of the rendered text). */
export async function consentTextOf(rt: WhatsAppRuntime, tenantId: string): Promise<WhatsAppConsentText> {
  const [theme, settings] = await Promise.all([loadTenantTheme(rt.ctx.db, tenantId), settingsOf(rt, tenantId)]);
  const text = themeCopy(theme, 'whatsapp.consent.text', DEFAULT_CONSENT_TEXT, {
    clinic: theme.brand.name,
    keyword: settings.optOutKeywords[0] ?? 'PARAR',
  });
  return { version: settings.optInTextVersion, text, sha256: sha256(text) };
}

export interface ConsentState {
  summary: WhatsAppConsentSummary;
  /** Last record for the current phone (null = never decided). */
  last: WhatsAppOptInRow | null;
}

/**
 * Consent of a patient for `phoneE164` (her current number): the last record whose phone is the
 * same line (9th-digit variants). A record of a previous number does not count — changing the
 * phone invalidates the opt-in.
 */
export async function consentStateOf(rt: WhatsAppRuntime, tenantId: string, patientId: string, phoneE164: string | null): Promise<ConsentState> {
  if (!phoneE164) return { summary: { state: 'none', phoneE164: null, source: null, updatedAt: null }, last: null };
  const variants = brPhoneVariants(phoneE164);
  const [last] = await rt.ctx.db
    .select()
    .from(whatsappOptIns)
    .where(and(eq(whatsappOptIns.tenantId, tenantId), eq(whatsappOptIns.patientId, patientId), inArray(whatsappOptIns.phoneE164, variants.length ? variants : [phoneE164])))
    .orderBy(desc(whatsappOptIns.createdAt), desc(whatsappOptIns.id))
    .limit(1);
  if (!last) return { summary: { state: 'none', phoneE164, source: null, updatedAt: null }, last: null };
  return {
    summary: {
      state: last.action === 'opt_in' ? 'opted_in' : 'opted_out',
      phoneE164,
      source: last.source as WhatsAppConsentSource,
      updatedAt: last.createdAt.toISOString(),
    },
    last,
  };
}

export interface RecordConsentInput {
  tenantId: string;
  patientId: string;
  action: WhatsAppConsentAction;
  source: WhatsAppConsentSource;
  phoneE164: string | null;
  text?: WhatsAppConsentText | null;
  ip?: string | null;
  userAgent?: string | null;
  recordedBy?: string | null;
  method?: WhatsAppConsentMethod | null;
  note?: string | null;
  at?: Date;
}

/** Appends a consent record (proof: version + hash of the text, IP, user agent, channel). */
export async function recordConsent(rt: WhatsAppRuntime, input: RecordConsentInput): Promise<WhatsAppOptInRow> {
  const [row] = await rt.ctx.db
    .insert(whatsappOptIns)
    .values({
      tenantId: input.tenantId,
      patientId: input.patientId,
      phoneE164: input.phoneE164,
      action: input.action,
      source: input.source,
      textVersion: input.text?.version ?? null,
      textSha256: input.text?.sha256 ?? null,
      ip: clip(input.ip, 64),
      userAgent: clip(input.userAgent, 400),
      recordedBy: input.recordedBy ?? null,
      method: input.method ?? null,
      note: clip(input.note, 500),
      ...(input.at ? { createdAt: input.at } : {}),
    })
    .returning();
  return row!;
}

/** Full history (staff, audited by the route). */
export async function consentHistory(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<WhatsAppConsentRecord[]> {
  const rows = await rt.ctx.db
    .select({ r: whatsappOptIns, byName: users.name })
    .from(whatsappOptIns)
    .leftJoin(users, and(eq(users.id, whatsappOptIns.recordedBy), eq(users.tenantId, tenantId)))
    .where(and(eq(whatsappOptIns.tenantId, tenantId), eq(whatsappOptIns.patientId, patientId)))
    .orderBy(desc(whatsappOptIns.createdAt), desc(whatsappOptIns.id))
    .limit(200);
  return rows.map(({ r, byName }) => ({
    id: r.id,
    action: r.action as WhatsAppConsentAction,
    source: r.source as WhatsAppConsentSource,
    phoneE164: r.phoneE164,
    textVersion: r.textVersion,
    method: (r.method as WhatsAppConsentMethod | null) ?? null,
    note: r.note,
    recordedBy: r.recordedBy && byName ? { id: r.recordedBy, name: byName } : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Normalizes a message for the opt-out keyword check (case, accents, punctuation, spaces). */
export function normalizeKeyword(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when the whole message is one of the opt-out keywords (“parar”, “Sair!”, “STOP”). */
export function isOptOutKeyword(text: string, keywords: readonly string[]): boolean {
  const value = normalizeKeyword(text);
  if (!value) return false;
  return keywords.some((k) => normalizeKeyword(k) === value);
}
