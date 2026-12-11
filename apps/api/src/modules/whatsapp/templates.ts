import { and, eq, inArray } from 'drizzle-orm';
import {
  WHATSAPP_STAFF_TEMPLATE_KEYS,
  WHATSAPP_TEMPLATE_KEYS,
  type WhatsAppTemplateButton,
  type WhatsAppTemplateDto,
  type WhatsAppTemplateKey,
  whatsappErrorMessage,
} from '@jornada/shared';
import { tenantBaseUrl } from '../../core/tenancy/theme.js';
import { errorRecord, markAccountError } from './accounts.js';
import {
  type WhatsAppGateway,
  type WhatsAppTemplateDefinition,
  type WhatsAppTemplateDefinitionComponent,
  type WhatsAppTemplateMessage,
  type WhatsAppTemplateSendComponent,
  WhatsAppApiError,
} from './gateway.js';
import { type WhatsAppRuntime, credsFor, gatewayFor } from './runtime.js';
import { type WhatsAppAccountRow, type WhatsAppTemplateRow, whatsappTemplates } from './schema.js';

export const TEMPLATE_LANGUAGE = 'pt_BR';

/** Payload of the “Continuar conversa” quick reply of `jr_nova_mensagem` (no action besides the message). */
export const REOPEN_PAYLOAD = 'whatsapp.reopen';

interface CatalogEntry {
  key: WhatsAppTemplateKey;
  body: string;
  /** Labels of `{{1}}…{{n}}`. */
  params: string[];
  /** Example values sent to Meta for review (never real patient data). */
  example: string[];
  quickReplies: string[];
  /** URL button: text + path after the clinic domain, with `{{1}}` as the dynamic suffix. */
  urlButton: { text: string; path: string; example: string } | null;
}

/**
 * Platform catalog (docs/specs/whatsapp.md §10): UTILITY, pt_BR, minimal health content — never a
 * procedure, exam or result. The brand goes as a parameter (`{{2}}`), so the same text works for
 * every clinic. Created on each clinic WABA on connect and approved by Meta per WABA.
 */
export const TEMPLATE_CATALOG: Record<WhatsAppTemplateKey, CatalogEntry> = {
  jr_lembrete_compromisso: {
    key: 'jr_lembrete_compromisso',
    body: 'Olá, {{1}}! Lembrete da {{2}}: você tem um compromisso em {{3}} às {{4}}.',
    params: ['Primeiro nome', 'Nome da clínica', 'Data', 'Hora'],
    example: ['Maria', 'Clínica Exemplo', '12/03', '14:30'],
    quickReplies: ['Confirmar presença', 'Preciso remarcar'],
    urlButton: null,
  },
  jr_orientacoes_pendentes: {
    key: 'jr_orientacoes_pendentes',
    body: 'Olá, {{1}}. Você tem orientações da {{2}} para concluir até amanhã. Abra o app para ver.',
    params: ['Primeiro nome', 'Nome da clínica'],
    example: ['Maria', 'Clínica Exemplo'],
    quickReplies: [],
    urlButton: { text: 'Abrir o app', path: '/{{1}}', example: 'orientacoes' },
  },
  jr_nova_mensagem: {
    key: 'jr_nova_mensagem',
    body: 'Olá, {{1}}. A equipe da {{2}} respondeu sua mensagem. Responda aqui para continuar a conversa.',
    params: ['Primeiro nome', 'Nome da clínica'],
    example: ['Maria', 'Clínica Exemplo'],
    quickReplies: ['Continuar conversa'],
    urlButton: null,
  },
  jr_convite: {
    key: 'jr_convite',
    body: 'Olá, {{1}}! A {{2}} convidou você para acompanhar seu atendimento pelo app da clínica. Toque no botão para criar seu acesso.',
    params: ['Primeiro nome', 'Nome da clínica'],
    example: ['Maria', 'Clínica Exemplo'],
    quickReplies: [],
    urlButton: { text: 'Criar acesso', path: '/convite/{{1}}', example: 'exemplo123' },
  },
};

/** Template parameters cannot have line breaks, tabs or more than 4 consecutive spaces (Meta rule). */
export function sanitizeParam(value: string, max = 200): string {
  const v = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max);
  return v || '-';
}

/** Definition for `POST /{waba_id}/message_templates` (the URL button uses the clinic's domain). */
export function templateDefinition(key: WhatsAppTemplateKey, baseUrl: string | null): WhatsAppTemplateDefinition {
  const entry = TEMPLATE_CATALOG[key];
  const components: WhatsAppTemplateDefinitionComponent[] = [{ type: 'BODY', text: entry.body, example: { body_text: [entry.example] } }];
  const buttons: Extract<WhatsAppTemplateDefinitionComponent, { type: 'BUTTONS' }>['buttons'] = entry.quickReplies.map((text) => ({ type: 'QUICK_REPLY' as const, text }));
  if (entry.urlButton && baseUrl) {
    buttons.push({
      type: 'URL',
      text: entry.urlButton.text,
      url: `${baseUrl}${entry.urlButton.path}`,
      example: [`${baseUrl}${entry.urlButton.path.replace('{{1}}', entry.urlButton.example)}`],
    });
  }
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons });
  return { name: key, language: TEMPLATE_LANGUAGE, category: 'UTILITY', components };
}

/** Has the stored template a URL button (created with a clinic domain)? */
function hasUrlButton(row: WhatsAppTemplateRow | undefined): boolean {
  return (row?.components ?? []).some(
    (c) =>
      !!c &&
      typeof c === 'object' &&
      String((c as { type?: unknown }).type).toUpperCase() === 'BUTTONS' &&
      Array.isArray((c as { buttons?: unknown }).buttons) &&
      ((c as { buttons: { type?: unknown }[] }).buttons ?? []).some((b) => String(b?.type).toUpperCase() === 'URL'),
  );
}

export interface TemplateSendInput {
  key: WhatsAppTemplateKey;
  /** Body parameters in order (sanitized here). */
  params: string[];
  /** Payloads of the quick replies, in button order. */
  quickReplyPayloads?: string[];
  /** Dynamic suffix of the URL button. */
  urlSuffix?: string | null;
  /** The stored template has a URL button (else the URL component is left out). */
  withUrlButton?: boolean;
}

/** `template` object of `POST /{phone_number_id}/messages`. */
export function templateMessage(input: TemplateSendInput): WhatsAppTemplateMessage {
  const components: WhatsAppTemplateSendComponent[] = [{ type: 'body', parameters: input.params.map((p) => ({ type: 'text' as const, text: sanitizeParam(p) })) }];
  (input.quickReplyPayloads ?? []).forEach((payload, index) => {
    components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] });
  });
  if (input.withUrlButton && input.urlSuffix) {
    const index = TEMPLATE_CATALOG[input.key].quickReplies.length;
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: input.urlSuffix }] });
  }
  return { name: input.key, language: { code: TEMPLATE_LANGUAGE }, components };
}

export async function templateRows(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<WhatsAppTemplateRow[]> {
  return rt.ctx.db
    .select()
    .from(whatsappTemplates)
    .where(and(eq(whatsappTemplates.tenantId, account.tenantId), eq(whatsappTemplates.accountId, account.id)));
}

export async function templateRow(rt: WhatsAppRuntime, account: WhatsAppAccountRow, key: WhatsAppTemplateKey): Promise<WhatsAppTemplateRow | null> {
  const [row] = await rt.ctx.db
    .select()
    .from(whatsappTemplates)
    .where(
      and(
        eq(whatsappTemplates.tenantId, account.tenantId),
        eq(whatsappTemplates.accountId, account.id),
        eq(whatsappTemplates.name, key),
        eq(whatsappTemplates.language, TEMPLATE_LANGUAGE),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function templateHasUrlButton(row: WhatsAppTemplateRow | null): boolean {
  return hasUrlButton(row ?? undefined);
}

function bodyOf(row: WhatsAppTemplateRow): string {
  for (const c of row.components ?? []) {
    if (c && typeof c === 'object' && String((c as { type?: unknown }).type).toUpperCase() === 'BODY') return String((c as { text?: unknown }).text ?? '');
  }
  return '';
}

function buttonsOf(row: WhatsAppTemplateRow | undefined, entry: CatalogEntry | null): WhatsAppTemplateButton[] {
  for (const c of row?.components ?? []) {
    if (c && typeof c === 'object' && String((c as { type?: unknown }).type).toUpperCase() === 'BUTTONS') {
      const list = (c as { buttons?: { type?: unknown; text?: unknown; url?: unknown }[] }).buttons ?? [];
      return list
        .filter((b) => ['QUICK_REPLY', 'URL'].includes(String(b?.type).toUpperCase()))
        .map((b) => ({ type: String(b.type).toUpperCase() as 'QUICK_REPLY' | 'URL', text: String(b.text ?? ''), url: typeof b.url === 'string' ? b.url : null }));
    }
  }
  if (!entry) return [];
  return [
    ...entry.quickReplies.map((text) => ({ type: 'QUICK_REPLY' as const, text, url: null })),
    ...(entry.urlButton ? [{ type: 'URL' as const, text: entry.urlButton.text, url: `https://<domínio>${entry.urlButton.path}` }] : []),
  ];
}

/** Catalog + rows of the account (`NOT_CREATED` when the template is not on the WABA yet) + custom ones. */
export async function listTemplates(rt: WhatsAppRuntime, account: WhatsAppAccountRow | null): Promise<WhatsAppTemplateDto[]> {
  const rows = account ? await templateRows(rt, account) : [];
  const byName = new Map(rows.filter((r) => r.language === TEMPLATE_LANGUAGE).map((r) => [r.name, r]));
  const staff = new Set<string>(WHATSAPP_STAFF_TEMPLATE_KEYS);
  const items: WhatsAppTemplateDto[] = WHATSAPP_TEMPLATE_KEYS.map((key) => {
    const entry = TEMPLATE_CATALOG[key];
    const row = byName.get(key);
    return {
      key,
      name: key,
      language: TEMPLATE_LANGUAGE,
      category: row?.category ?? 'UTILITY',
      status: row?.status ?? 'NOT_CREATED',
      rejectedReason: row?.rejectedReason ?? null,
      metaTemplateId: row?.metaTemplateId ?? null,
      body: entry.body,
      params: entry.params,
      buttons: buttonsOf(row, entry),
      staffSendable: staff.has(key),
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
  for (const row of rows) {
    if (row.key !== 'custom') continue;
    items.push({
      key: 'custom',
      name: row.name,
      language: row.language,
      category: row.category,
      status: row.status,
      rejectedReason: row.rejectedReason,
      metaTemplateId: row.metaTemplateId,
      body: bodyOf(row),
      params: [],
      buttons: buttonsOf(row, null),
      staffSendable: false,
      updatedAt: row.updatedAt.toISOString(),
    });
  }
  return items;
}

export interface TemplateActionResult {
  created: string[];
  failed: { key: string; code: string | null; message: string }[];
}

/** Creates the catalog templates missing on the WABA (`POST /{waba_id}/message_templates`). */
export async function createCatalog(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<TemplateActionResult> {
  const result: TemplateActionResult = { created: [], failed: [] };
  const creds = credsFor(rt, account);
  if (!creds) return { created: [], failed: [{ key: '*', code: null, message: 'Credenciais ausentes.' }] };
  const gateway = gatewayFor(rt, account);
  const rows = await templateRows(rt, account);
  const existing = new Map(rows.filter((r) => r.language === TEMPLATE_LANGUAGE).map((r) => [r.name, r]));
  const baseUrl = await tenantBaseUrl(rt.ctx.db, account.tenantId, rt.ctx.env.PUBLIC_BASE_URL_TEMPLATE);
  for (const key of WHATSAPP_TEMPLATE_KEYS) {
    const row = existing.get(key);
    // Already on the WABA (any status but a deleted one): keep it; REJECTED ones are fixed by Meta's flow.
    if (row && row.status !== 'DELETED') continue;
    const def = templateDefinition(key, baseUrl);
    try {
      const created = await gateway.createTemplate(creds, account.wabaId, def);
      await upsertTemplateRow(rt, account, {
        key,
        name: key,
        language: TEMPLATE_LANGUAGE,
        category: (created.category ?? def.category).toUpperCase(),
        components: def.components,
        metaTemplateId: created.id,
        status: created.status.toUpperCase(),
        rejectedReason: null,
      });
      result.created.push(key);
    } catch (err) {
      if (err instanceof WhatsAppApiError && err.isTokenError) {
        await markAccountError(rt, account, err);
        result.failed.push({ key, code: err.code, message: whatsappErrorMessage(err.code) ?? err.message });
        break;
      }
      const rec = errorRecord(err);
      result.failed.push({ key, code: rec.code, message: err instanceof WhatsAppApiError ? err.message.slice(0, 300) : (rec.message ?? 'Falha') });
    }
  }
  return result;
}

interface TemplateRowInput {
  key: string;
  name: string;
  language: string;
  category: string;
  components: unknown[];
  metaTemplateId: string | null;
  status: string;
  rejectedReason: string | null;
}

async function upsertTemplateRow(rt: WhatsAppRuntime, account: WhatsAppAccountRow, input: TemplateRowInput): Promise<void> {
  await rt.ctx.db
    .insert(whatsappTemplates)
    .values({ tenantId: account.tenantId, accountId: account.id, ...input })
    .onConflictDoUpdate({
      target: [whatsappTemplates.accountId, whatsappTemplates.name, whatsappTemplates.language],
      set: { ...input, updatedAt: new Date() },
    });
}

/**
 * Connect / "Criar modelos": sync with the WABA first — drops local rows the WABA does not have
 * (demo rows, a previous WABA, templates deleted in the WhatsApp Manager) and picks up the ones it
 * already has — then creates the missing catalog templates. Creating first would skip the stale
 * rows and the sync would then delete them, leaving the catalog uncreated.
 */
export async function ensureCatalog(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<TemplateActionResult> {
  const synced = await syncTemplates(rt, account);
  if (synced.failed.length > 0) return synced;
  return createCatalog(rt, account);
}

/** `GET /{waba_id}/message_templates` → local rows (status, category, rejection reason). */
export async function syncTemplates(rt: WhatsAppRuntime, account: WhatsAppAccountRow, gatewayOverride?: WhatsAppGateway): Promise<TemplateActionResult> {
  const creds = credsFor(rt, account);
  if (!creds) return { created: [], failed: [{ key: '*', code: null, message: 'Credenciais ausentes.' }] };
  const gateway = gatewayOverride ?? gatewayFor(rt, account);
  let remote;
  try {
    remote = await gateway.listTemplates(creds, account.wabaId);
  } catch (err) {
    if (err instanceof WhatsAppApiError && err.isTokenError) await markAccountError(rt, account, err);
    const rec = errorRecord(err);
    return { created: [], failed: [{ key: '*', code: rec.code, message: rec.message ?? 'Falha ao sincronizar.' }] };
  }
  const catalog = new Set<string>(WHATSAPP_TEMPLATE_KEYS);
  const rows = await templateRows(rt, account);
  const seen = new Set<string>();
  for (const t of remote) {
    const key = catalog.has(t.name) && t.language === TEMPLATE_LANGUAGE ? t.name : 'custom';
    seen.add(`${t.name}|${t.language}`);
    await upsertTemplateRow(rt, account, {
      key,
      name: t.name.slice(0, 512),
      language: t.language.slice(0, 20),
      category: (t.category ?? 'UTILITY').toUpperCase(),
      components: Array.isArray(t.components) ? t.components.slice(0, 20) : [],
      metaTemplateId: t.id,
      status: t.status.toUpperCase(),
      rejectedReason: t.rejectedReason ? t.rejectedReason.slice(0, 300) : null,
    });
  }
  // Templates deleted on the WABA (real gateway only: the fake keeps no per-clinic state).
  if (gateway.kind === 'real') {
    const gone = rows.filter((r) => !seen.has(`${r.name}|${r.language}`)).map((r) => r.id);
    if (gone.length > 0) {
      await rt.ctx.db.delete(whatsappTemplates).where(and(eq(whatsappTemplates.tenantId, account.tenantId), inArray(whatsappTemplates.id, gone)));
    }
  }
  return { created: [], failed: [] };
}

/** Webhook `message_template_status_update` / `template_category_update` → row of the account. */
export async function applyTemplateUpdate(
  rt: WhatsAppRuntime,
  account: WhatsAppAccountRow,
  update: { name: string | null; language: string | null; metaTemplateId: string | null; status?: string | null; category?: string | null; reason?: string | null },
): Promise<WhatsAppTemplateRow | null> {
  const conditions = [eq(whatsappTemplates.tenantId, account.tenantId), eq(whatsappTemplates.accountId, account.id)];
  if (update.metaTemplateId) conditions.push(eq(whatsappTemplates.metaTemplateId, update.metaTemplateId));
  else if (update.name) {
    conditions.push(eq(whatsappTemplates.name, update.name));
    conditions.push(eq(whatsappTemplates.language, update.language ?? TEMPLATE_LANGUAGE));
  } else return null;
  const patch: Partial<WhatsAppTemplateRow> = {};
  if (update.status) patch.status = update.status.toUpperCase();
  if (update.category) patch.category = update.category.toUpperCase();
  if (update.status) patch.rejectedReason = update.reason && update.reason !== 'NONE' ? update.reason.slice(0, 300) : null;
  if (Object.keys(patch).length === 0) return null;
  let [row] = await rt.ctx.db.update(whatsappTemplates).set(patch).where(and(...conditions)).returning();
  if (!row && update.metaTemplateId && update.name) {
    // Created outside Jornada (or before the id was stored): match by name.
    [row] = await rt.ctx.db
      .update(whatsappTemplates)
      .set({ ...patch, metaTemplateId: update.metaTemplateId })
      .where(
        and(
          eq(whatsappTemplates.tenantId, account.tenantId),
          eq(whatsappTemplates.accountId, account.id),
          eq(whatsappTemplates.name, update.name),
          eq(whatsappTemplates.language, update.language ?? TEMPLATE_LANGUAGE),
        ),
      )
      .returning();
  }
  return row ?? null;
}
