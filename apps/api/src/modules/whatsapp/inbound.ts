import { and, desc, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { type ChatSettings, WHATSAPP_SOCKET_EVENTS, type WhatsAppContactEvent, toE164 } from '@jornada/shared';
import { findPatientsByPhone } from '../../core/patients/service.js';
import { loadTenantTheme, themeCopy } from '../../core/tenancy/theme.js';
import { emitAccountEvent } from './accounts.js';
import { isOptOutKeyword, recordConsent } from './consent.js';
import { WhatsAppApiError } from './gateway.js';
import { applyStatus, scheduleFakeStatuses } from './outbound.js';
import { WINDOW_MS, isPatientAvailable, loadContact, loadPatient, patientPhone } from './patients.js';
import { WHATSAPP_JOBS, type WhatsAppRuntime, clip, credsFor, gatewayFor, isAccountUsable, isEnabled, loadAccount, loadAccountById, settingsOf } from './runtime.js';
import { type WhatsAppAccountRow, type WhatsAppStoredContent, whatsappAccounts, whatsappContacts, whatsappMessages, whatsappUnmatched } from './schema.js';
import { applyTemplateUpdate } from './templates.js';
import { MEDIA_FAILED_PLACEHOLDER, MEDIA_PLACEHOLDER, emitUnmatched, notifyUnmatched, saveInboundMedia, upsertUnmatched } from './unmatched.js';

/** `whatsapp.webhook` — one `entry[].changes[]` item of a verified webhook POST (or a simulation). */
export interface WhatsAppWebhookJob {
  tenantId: string;
  accountId: string;
  field: string;
  value: Record<string, unknown>;
  /**
   * Re-delivery of statuses whose wamid was still unknown (1, 2, …): `value` then carries only
   * those `statuses[]`. See STATUS_RETRY_DELAYS_SECONDS.
   */
  statusRetry?: number;
}

/**
 * Meta can deliver the `sent`/`delivered` status of a message before the send job has stored the
 * wamid the Graph API just returned (the status webhook is processed by another worker). Statuses
 * of an unknown wamid are therefore re-queued a bounded number of times, with these delays
 * (seconds), as long as they are recent; after that they are dropped (e.g. messages sent outside
 * the platform on the same number).
 */
export const STATUS_RETRY_DELAYS_SECONDS = [3, 15, 60] as const;
/** Statuses older than this (by their own timestamp) are never retried. */
export const STATUS_RETRY_MAX_AGE_MS = 15 * 60 * 1000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Json[]) : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : typeof v === 'number' ? String(v) : null);

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker']);

/** Inbound message parsed tolerantly (unknown fields ignored, optional ones may be missing). */
export interface ParsedInbound {
  wamid: string;
  /** `wa_id` of the sender (digits); may be missing when Meta only sends the business-scoped id. */
  from: string | null;
  /** Business-scoped user id (usernames), when present. */
  bsuid: string | null;
  profileName: string | null;
  type: string;
  at: Date;
  /** Text that goes to the chat (caption, descriptive text of location/contacts/reaction…). */
  body: string;
  media: { id: string; mime: string | null; filename: string | null } | null;
  buttonPayload: string | null;
  /** The plain text typed by the patient (opt-out keyword check). */
  text: string | null;
  /** Nothing to deliver (reaction removed, welcome request). */
  skip: boolean;
}

function timestampOf(v: unknown): Date {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000);
  return new Date();
}

export function parseInboundMessage(m: Json, contacts: Json[]): ParsedInbound | null {
  const wamid = str(m.id);
  if (!wamid) return null;
  const from = str(m.from)?.replace(/\D/g, '') || null;
  const contact = contacts.find((c) => from && str(c.wa_id)?.replace(/\D/g, '') === from) ?? (contacts.length === 1 ? contacts[0] : undefined);
  const bsuid = str(m.from_user_id) ?? str(contact?.user_id) ?? null;
  const profileName = clip(str(obj(contact?.profile).name), 120);
  const type = str(m.type) ?? 'unknown';
  const base: ParsedInbound = { wamid, from, bsuid, profileName, type, at: timestampOf(m.timestamp), body: '', media: null, buttonPayload: null, text: null, skip: false };

  if (type === 'text') {
    const body = str(obj(m.text).body) ?? '';
    return { ...base, body, text: body };
  }
  if (MEDIA_TYPES.has(type)) {
    const media = obj(m[type]);
    const id = str(media.id);
    return {
      ...base,
      body: str(media.caption) ?? '',
      media: id ? { id, mime: str(media.mime_type), filename: clip(str(media.filename), 200) } : null,
    };
  }
  if (type === 'location') {
    const l = obj(m.location);
    const place = [str(l.name), str(l.address)].filter(Boolean).join(' — ');
    const coords = l.latitude !== undefined && l.longitude !== undefined ? `(${String(l.latitude)}, ${String(l.longitude)})` : '';
    return { ...base, body: ['[Localização]', place, coords].filter(Boolean).join(' ') };
  }
  if (type === 'contacts') {
    const lines = arr(m.contacts).map((c) => {
      const name = str(obj(c.name).formatted_name) ?? str(obj(c.name).first_name) ?? 'Contato';
      const phones = arr(c.phones)
        .map((p) => str(p.phone) ?? str(p.wa_id))
        .filter(Boolean);
      return `${name}${phones.length ? `: ${phones.join(', ')}` : ''}`;
    });
    return { ...base, body: `[Contato compartilhado] ${lines.join('; ') || 'sem dados'}` };
  }
  if (type === 'reaction') {
    const emoji = str(obj(m.reaction).emoji);
    if (!emoji) return { ...base, skip: true };
    return { ...base, body: `[Reação: ${emoji}]` };
  }
  if (type === 'button') {
    const b = obj(m.button);
    const text = str(b.text) ?? str(b.payload) ?? '';
    return { ...base, body: text, buttonPayload: str(b.payload) ?? str(b.text), text };
  }
  if (type === 'interactive') {
    const i = obj(m.interactive);
    const reply = obj(i.button_reply ?? i.list_reply);
    const title = str(reply.title);
    if (title || str(reply.id)) return { ...base, body: title ?? str(reply.id) ?? '', buttonPayload: str(reply.id), text: title };
    return { ...base, body: '[resposta de formulário]' };
  }
  if (type === 'request_welcome') return { ...base, skip: true };
  if (type === 'system') return { ...base, body: '[aviso do WhatsApp: o contato mudou de número]' };
  return { ...base, body: '[mensagem não suportada]' };
}

/** Re-queues statuses of a still-unknown wamid (bounded, delayed); the rest of the change is not repeated. */
async function retryUnknownStatuses(rt: WhatsAppRuntime, job: WhatsAppWebhookJob, statuses: Json[]): Promise<void> {
  if (statuses.length === 0) return;
  const attempt = job.statusRetry ?? 0;
  const delay = STATUS_RETRY_DELAYS_SECONDS[attempt];
  if (delay === undefined) {
    rt.ctx.logger.info({ tenantId: job.tenantId, count: statuses.length }, 'whatsapp: status of an unknown message dropped');
    return;
  }
  const value = obj(job.value);
  await rt.ctx.jobs.send<WhatsAppWebhookJob>(
    WHATSAPP_JOBS.webhook,
    {
      tenantId: job.tenantId,
      accountId: job.accountId,
      field: 'messages',
      value: { messaging_product: value.messaging_product, metadata: value.metadata, statuses },
      statusRetry: attempt + 1,
    },
    { startAfter: delay },
  );
}

/**
 * Processes one webhook change: messages (inbound + statuses), template status/category, number
 * quality and account updates. Idempotent (wamid unique). Statuses of a wamid not stored yet are
 * retried a few times (`retryUnknownStatuses`).
 */
export async function processWebhookJob(rt: WhatsAppRuntime, job: WhatsAppWebhookJob): Promise<void> {
  if (!(await isEnabled(rt, job.tenantId))) return;
  const account = await loadAccountById(rt, job.tenantId, job.accountId);
  if (!account || account.status === 'disconnected') return;
  const value = obj(job.value);
  switch (job.field) {
    case 'messages': {
      const unknown: Json[] = [];
      for (const s of arr(value.statuses)) {
        const wamid = str(s.id);
        const status = str(s.status);
        if (!wamid || !status) continue;
        const e = arr(s.errors)[0];
        const at = timestampOf(s.timestamp);
        const result = await applyStatus(rt, account, {
          wamid,
          status,
          at,
          pricingCategory: str(obj(s.pricing).category),
          error: e ? { code: str(e.code), title: str(e.title) ?? str(e.message), detail: str(obj(e.error_data).details) ?? str(e.message) } : null,
        });
        if (result === 'unknown' && Date.now() - at.getTime() < STATUS_RETRY_MAX_AGE_MS) unknown.push(s);
      }
      await retryUnknownStatuses(rt, job, unknown);
      const contacts = arr(value.contacts);
      for (const m of arr(value.messages)) {
        const parsed = parseInboundMessage(m, contacts);
        if (parsed) await processInbound(rt, account, parsed);
      }
      for (const e of arr(value.errors)) {
        rt.ctx.logger.warn({ tenantId: account.tenantId, code: str(e.code), title: str(e.title) }, 'whatsapp: webhook error notification');
      }
      return;
    }
    case 'message_template_status_update': {
      const event = str(value.event)?.toUpperCase() ?? null;
      const row = await applyTemplateUpdate(rt, account, {
        name: str(value.message_template_name),
        language: str(value.message_template_language),
        metaTemplateId: str(value.message_template_id),
        status: event,
        reason: str(value.reason),
      });
      if (event && ['REJECTED', 'PAUSED', 'DISABLED', 'FLAGGED'].includes(event)) {
        const template = row?.name ?? str(value.message_template_name) ?? 'modelo';
        const reason = str(value.reason) ?? '';
        const rejected = event === 'REJECTED';
        await rt.ctx.notify.notify({
          tenantId: account.tenantId,
          roles: ['admin'],
          type: rejected ? 'whatsapp.template.rejected' : 'whatsapp.template.paused',
          title: rejected ? 'Modelo do WhatsApp rejeitado' : 'Modelo do WhatsApp pausado',
          body: rejected
            ? `A Meta rejeitou o modelo ${template}${reason && reason !== 'NONE' ? ` (${reason})` : ''}.`
            : `A Meta mudou o modelo ${template} para ${event}. Os envios desse modelo estão suspensos.`,
          url: '/painel/configuracoes/whatsapp',
          tag: `whatsapp-template-${template}`,
          vars: rejected ? { template, reason } : { template, status: event },
        });
      }
      return;
    }
    case 'template_category_update': {
      await applyTemplateUpdate(rt, account, {
        name: str(value.message_template_name),
        language: str(value.message_template_language),
        metaTemplateId: str(value.message_template_id),
        category: str(value.new_category) ?? str(value.correct_category),
      });
      return;
    }
    case 'phone_number_quality_update': {
      const event = str(value.event)?.toUpperCase() ?? '';
      const tier = str(value.current_limit) ?? str(value.messaging_limit_tier);
      const quality = str(value.quality_rating) ?? (event === 'FLAGGED' ? 'RED' : event === 'UNFLAGGED' ? 'GREEN' : null);
      const [updated] = await rt.ctx.db
        .update(whatsappAccounts)
        .set({ ...(tier ? { messagingLimitTier: tier } : {}), ...(quality ? { qualityRating: quality } : {}) })
        .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)))
        .returning();
      if (event === 'FLAGGED' || event === 'DOWNGRADE') {
        await rt.ctx.notify.notify({
          tenantId: account.tenantId,
          roles: ['admin'],
          type: 'whatsapp.account.quality',
          title: 'Qualidade do WhatsApp baixa',
          body: `A Meta sinalizou o número da clínica (${event === 'FLAGGED' ? 'qualidade baixa' : 'limite reduzido'}). Reduza mensagens iniciadas pela clínica.`,
          url: '/painel/configuracoes/whatsapp',
          tag: 'whatsapp-account',
          vars: { quality: quality ?? event },
        });
      }
      await emitAccountEvent(rt, account.tenantId, updated ?? account);
      return;
    }
    case 'account_update': {
      const event = str(value.event)?.toUpperCase() ?? '';
      const banState = str(obj(value.ban_info).waba_ban_state)?.toUpperCase() ?? '';
      let status: string | null = null;
      if (event === 'ACCOUNT_RESTRICTION') status = 'restricted';
      else if (event === 'DISABLED_UPDATE' && banState === 'DISABLE') status = 'error';
      else if (event === 'DISABLED_UPDATE' && banState === 'REINSTATE') status = 'active';
      if (['ACCOUNT_RESTRICTION', 'ACCOUNT_VIOLATION', 'DISABLED_UPDATE'].includes(event) && status !== 'active') {
        const [updated] = status
          ? await rt.ctx.db
              .update(whatsappAccounts)
              .set({ status, lastError: { code: null, subcode: null, title: event, message: `Aviso da Meta: ${event}${banState ? ` (${banState})` : ''}`, at: new Date().toISOString() } })
              .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)))
              .returning()
          : [account];
        await rt.ctx.notify.notify({
          tenantId: account.tenantId,
          roles: ['admin'],
          type: 'whatsapp.account.restricted',
          title: 'Conta do WhatsApp com restrição',
          body: `A Meta enviou um aviso sobre a conta do WhatsApp da clínica (${event}). Verifique o Gerenciador do WhatsApp.`,
          url: '/painel/configuracoes/whatsapp',
          tag: 'whatsapp-account',
          vars: { event },
        });
        await emitAccountEvent(rt, account.tenantId, updated ?? account);
      } else if (status === 'active' && account.status === 'error') {
        const [updated] = await rt.ctx.db
          .update(whatsappAccounts)
          .set({ status: 'active', lastError: null })
          .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)))
          .returning();
        await emitAccountEvent(rt, account.tenantId, updated ?? account);
      } else {
        rt.ctx.logger.info({ tenantId: account.tenantId, event }, 'whatsapp: account update');
      }
      return;
    }
    default:
      rt.ctx.logger.info({ tenantId: account.tenantId, field: job.field }, 'whatsapp: webhook field ignored');
  }
}

const greatestInbound = (at: Date) => sql`greatest(coalesce(${whatsappContacts.lastInboundAt}, '-infinity'::timestamptz), ${at.toISOString()}::timestamptz)`;

/** Finds (or creates, on exactly one phone match) the patient of an inbound message. */
async function matchPatient(rt: WhatsAppRuntime, tenantId: string, p: ParsedInbound): Promise<{ patientId: string | null; candidates: string[] }> {
  const { db } = rt.ctx;
  const identity = [...(p.from ? [eq(whatsappContacts.waId, p.from)] : []), ...(p.bsuid ? [eq(whatsappContacts.bsuid, p.bsuid)] : [])];
  if (identity.length > 0) {
    const [contact] = await db
      .select()
      .from(whatsappContacts)
      .where(and(eq(whatsappContacts.tenantId, tenantId), or(...identity)))
      .limit(1);
    if (contact) {
      const patient = await loadPatient(rt, tenantId, contact.patientId);
      if (isPatientAvailable(patient)) {
        await db
          .update(whatsappContacts)
          .set({
            lastInboundAt: greatestInbound(p.at),
            ...(p.profileName ? { profileName: p.profileName } : {}),
            ...(p.from && !contact.waId ? { waId: p.from, phoneE164: toE164(`+${p.from}`) } : {}),
            ...(p.bsuid && !contact.bsuid ? { bsuid: p.bsuid } : {}),
          })
          .where(and(eq(whatsappContacts.tenantId, tenantId), eq(whatsappContacts.id, contact.id)));
        return { patientId: contact.patientId, candidates: [] };
      }
    }
  }
  if (!p.from) return { patientId: null, candidates: [] };
  // Same line with and without the 9th digit (old accounts report 12-digit wa_ids); active/invited patients only.
  const matches = (await findPatientsByPhone(db, tenantId, `+${p.from}`, { limit: 5 })).filter((m) => m.status !== 'disabled');
  if (matches.length !== 1) return { patientId: null, candidates: matches.map((m) => m.id) };
  const patientId = matches[0]!.id;
  const patient = await loadPatient(rt, tenantId, patientId);
  if (!isPatientAvailable(patient)) return { patientId: null, candidates: [] };
  // The number now identifies this patient: drop a stale contact of someone else with the same ids.
  await db.delete(whatsappContacts).where(and(eq(whatsappContacts.tenantId, tenantId), ne(whatsappContacts.patientId, patientId), or(...identity)));
  const values = { waId: p.from, bsuid: p.bsuid, phoneE164: toE164(`+${p.from}`), profileName: p.profileName };
  await db
    .insert(whatsappContacts)
    .values({ tenantId, patientId, ...values, lastInboundAt: p.at })
    .onConflictDoUpdate({
      target: [whatsappContacts.tenantId, whatsappContacts.patientId],
      set: { ...values, lastInboundAt: greatestInbound(p.at) },
    });
  return { patientId, candidates: [] };
}

/** Stores the inbound row (dedupe by wamid). Returns null when it was already processed. */
async function claimInbound(rt: WhatsAppRuntime, account: WhatsAppAccountRow, p: ParsedInbound): Promise<{ id: string } | null> {
  const { db } = rt.ctx;
  const [inserted] = await db
    .insert(whatsappMessages)
    .values({ tenantId: account.tenantId, accountId: account.id, direction: 'in', wamid: p.wamid, type: clip(p.type, 40)!, status: 'received', receivedAt: p.at })
    .onConflictDoNothing()
    .returning({ id: whatsappMessages.id });
  if (inserted) return inserted;
  const [existing] = await db
    .select({ id: whatsappMessages.id, processedAt: whatsappMessages.processedAt })
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.wamid, p.wamid)))
    .limit(1);
  if (!existing || existing.processedAt) return null;
  return { id: existing.id };
}

/** Inbound message (patient → clinic). */
export async function processInbound(rt: WhatsAppRuntime, account: WhatsAppAccountRow, p: ParsedInbound): Promise<void> {
  const tenantId = account.tenantId;
  const { db } = rt.ctx;
  const claimed = await claimInbound(rt, account, p);
  if (!claimed) return;
  const markProcessed = (patch: Partial<typeof whatsappMessages.$inferInsert> = {}) =>
    db
      .update(whatsappMessages)
      .set({ processedAt: new Date(), ...patch })
      .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.id, claimed.id)));
  if (p.skip) {
    await markProcessed();
    return;
  }
  const settings = await settingsOf(rt, tenantId);
  const { patientId, candidates } = await matchPatient(rt, tenantId, p);

  if (!patientId) {
    if (settings.unknownContactPolicy === 'ignore') {
      await markProcessed();
      return;
    }
    const preview = p.body || (p.media ? MEDIA_PLACEHOLDER : '');
    const { row, created } = await upsertUnmatched(rt, {
      tenantId,
      accountId: account.id,
      waId: p.from,
      bsuid: p.bsuid,
      profileName: p.profileName,
      candidates,
      at: p.at,
      preview,
    });
    const content: WhatsAppStoredContent = { body: p.body, media: p.media, buttonPayload: p.buttonPayload };
    await markProcessed({ unmatchedId: row.id, content });
    if (created) await notifyUnmatched(rt, row);
    await emitUnmatched(rt, tenantId, created ? 'created' : 'updated', row);
    if (settings.unknownContactAutoReply && !row.autoRepliedAt && p.from) await autoReplyUnknown(rt, account, row.id, p.from, settings.unknownContactAutoReply);
    return;
  }

  const chat = rt.ctx.services.get('chat');
  if (!chat) {
    await markProcessed({ patientId });
    return;
  }
  // Media → chat attachment of the patient (or a placeholder when attachments/media are off or fail).
  let body = p.body;
  const fileIds: string[] = [];
  if (p.media) {
    const chatSettings = await rt.ctx.modules.getSettings<ChatSettings>(tenantId, 'chat').catch(() => null);
    if (!settings.inboundMedia || chatSettings?.allowAttachments === false) {
      body = [body, MEDIA_PLACEHOLDER].filter(Boolean).join('\n');
    } else {
      const fileId = await saveInboundMedia(rt, account, patientId, p.media, p.type);
      if (fileId) fileIds.push(fileId);
      else body = [body, MEDIA_FAILED_PLACEHOLDER].filter(Boolean).join('\n');
    }
  }
  if (!body.trim() && fileIds.length === 0) body = '[mensagem sem texto]';
  let chatMessageId: string | null = null;
  try {
    const result = await chat.receiveInbound(tenantId, {
      patientId,
      body,
      fileIds,
      externalId: p.wamid,
      clientId: `wa:${p.wamid}`,
      channel: 'whatsapp',
    });
    chatMessageId = result.messageId;
  } catch (err) {
    // Patient disabled meanwhile / chat off: keep the row (no content) and stop.
    rt.ctx.logger.warn({ err, tenantId }, 'whatsapp: inbound message not delivered to the chat');
    await markProcessed({ patientId });
    return;
  }
  await markProcessed({ patientId, chatMessageId });

  const contact = await loadContact(rt, tenantId, patientId);
  const lastInboundAt = contact?.lastInboundAt ?? p.at;
  const event: WhatsAppContactEvent = {
    patientId,
    lastInboundAt: lastInboundAt.toISOString(),
    windowExpiresAt: new Date(lastInboundAt.getTime() + WINDOW_MS).toISOString(),
  };
  rt.ctx.realtime.toStaff(tenantId, WHATSAPP_SOCKET_EVENTS.contact, event);

  if (p.buttonPayload) {
    await rt.ctx.events.emit('whatsapp.button.reply', { tenantId, patientId, payload: p.buttonPayload, at: p.at.toISOString() });
  }
  if (p.text && isOptOutKeyword(p.text, settings.optOutKeywords)) {
    await handleOptOut(rt, account, patientId, p);
  }
}

/** Opt-out keyword: records the opt-out and confirms it on WhatsApp (allowed: the window is open). */
async function handleOptOut(rt: WhatsAppRuntime, account: WhatsAppAccountRow, patientId: string, p: ParsedInbound): Promise<void> {
  const tenantId = account.tenantId;
  const patient = await loadPatient(rt, tenantId, patientId);
  if (!patient) return;
  const contact = await loadContact(rt, tenantId, patientId);
  const optOut = await recordConsent(rt, { tenantId, patientId, action: 'opt_out', source: 'whatsapp_keyword', phoneE164: patientPhone(patient, contact) });
  await rt.ctx.audit.log({
    tenantId,
    actorType: 'system',
    actorId: null,
    action: 'whatsapp.consent.revoke',
    entity: 'user',
    entityId: patientId,
    metadata: { patientId, consentId: optOut.id, source: 'whatsapp_keyword' },
  });
  const theme = await loadTenantTheme(rt.ctx.db, tenantId);
  const reply = themeCopy(
    theme,
    'whatsapp.optout.reply',
    'Pronto: você não vai mais receber avisos da {clinic} pelo WhatsApp. Se quiser voltar a receber, ative a opção em Conta, no app.',
    { clinic: theme.brand.name },
  );
  const chat = rt.ctx.services.get('chat');
  let chatMessageId: string | null = null;
  if (chat) {
    try {
      // App copy only (no bell): the confirmation itself goes out below, ignoring the new opt-out.
      const posted = await chat.postMessage(tenantId, { patientId, body: reply, senderType: 'system', notify: false, external: false, readByPatient: true });
      chatMessageId = posted.messageId;
    } catch (err) {
      rt.ctx.logger.warn({ err, tenantId }, 'whatsapp: opt-out confirmation not posted to the chat');
    }
  }
  const to = contact?.waId ?? p.from;
  const creds = credsFor(rt, account);
  if (!to || !creds) return;
  const gateway = gatewayFor(rt, account);
  try {
    const result = await gateway.sendMessage(creds, account.phoneNumberId, to, { type: 'text', text: { body: reply } });
    await rt.ctx.db.insert(whatsappMessages).values({
      tenantId,
      accountId: account.id,
      patientId,
      chatMessageId,
      direction: 'out',
      wamid: result.wamid,
      type: 'text',
      status: 'sent',
      sentAt: new Date(),
    });
    if (chat && chatMessageId) await chat.setDeliveryStatus(tenantId, { channel: 'whatsapp', messageId: chatMessageId, externalId: result.wamid, status: 'sent' });
    await scheduleFakeStatuses(rt, gateway, account, [result.wamid]);
  } catch (err) {
    rt.ctx.logger.warn({ tenantId, code: err instanceof WhatsAppApiError ? err.code : null }, 'whatsapp: opt-out confirmation failed');
    if (chat && chatMessageId) {
      await chat
        .setDeliveryStatus(tenantId, {
          channel: 'whatsapp',
          messageId: chatMessageId,
          status: 'failed',
          reason: 'provider_error',
          error: err instanceof WhatsAppApiError ? { code: err.code, title: err.title, detail: err.details } : null,
        })
        .catch(() => undefined);
    }
  }
}

/** Automatic answer to an unknown number (once per queue entry). */
async function autoReplyUnknown(rt: WhatsAppRuntime, account: WhatsAppAccountRow, unmatchedId: string, to: string, text: string): Promise<void> {
  const [claimed] = await rt.ctx.db
    .update(whatsappUnmatched)
    .set({ autoRepliedAt: new Date() })
    .where(and(eq(whatsappUnmatched.tenantId, account.tenantId), eq(whatsappUnmatched.id, unmatchedId), sql`${whatsappUnmatched.autoRepliedAt} is null`))
    .returning({ id: whatsappUnmatched.id });
  if (!claimed) return;
  const creds = credsFor(rt, account);
  if (!creds) return;
  const gateway = gatewayFor(rt, account);
  try {
    const result = await gateway.sendMessage(creds, account.phoneNumberId, to, { type: 'text', text: { body: text } });
    await rt.ctx.db.insert(whatsappMessages).values({
      tenantId: account.tenantId,
      accountId: account.id,
      unmatchedId,
      direction: 'out',
      wamid: result.wamid,
      type: 'text',
      status: 'sent',
      sentAt: new Date(),
    });
    await scheduleFakeStatuses(rt, gateway, account, [result.wamid]);
  } catch (err) {
    rt.ctx.logger.warn({ tenantId: account.tenantId, code: err instanceof WhatsAppApiError ? err.code : null }, 'whatsapp: unknown-contact auto reply failed');
  }
}

/** Blue ticks on the patient's phone when the team reads the conversation (latest inbound message). */
export async function processMarkRead(rt: WhatsAppRuntime, job: { tenantId: string; patientId: string }): Promise<void> {
  if (!(await isEnabled(rt, job.tenantId))) return;
  const account = await loadAccount(rt, job.tenantId);
  if (!isAccountUsable(account)) return;
  const [last] = await rt.ctx.db
    .select({ id: whatsappMessages.id, wamid: whatsappMessages.wamid, receivedAt: whatsappMessages.receivedAt })
    .from(whatsappMessages)
    .where(
      and(
        eq(whatsappMessages.tenantId, job.tenantId),
        eq(whatsappMessages.patientId, job.patientId),
        eq(whatsappMessages.direction, 'in'),
        isNotNull(whatsappMessages.wamid),
        isNull(whatsappMessages.readAt),
      ),
    )
    // Webhook timestamps have 1 s resolution: the insertion order breaks ties.
    .orderBy(desc(whatsappMessages.receivedAt), desc(whatsappMessages.createdAt))
    .limit(1);
  if (!last?.wamid) return;
  // Meta accepts read receipts for recent messages only (≈ 30 days).
  if (last.receivedAt && Date.now() - last.receivedAt.getTime() > 29 * 86_400_000) return;
  const creds = credsFor(rt, account);
  if (!creds) return;
  try {
    await gatewayFor(rt, account).markRead(creds, account.phoneNumberId, last.wamid);
  } catch (err) {
    rt.ctx.logger.info({ tenantId: job.tenantId, code: err instanceof WhatsAppApiError ? err.code : null }, 'whatsapp: mark read failed');
    return;
  }
  await rt.ctx.db
    .update(whatsappMessages)
    .set({ readAt: new Date() })
    .where(
      and(eq(whatsappMessages.tenantId, job.tenantId), eq(whatsappMessages.patientId, job.patientId), eq(whatsappMessages.direction, 'in'), isNull(whatsappMessages.readAt)),
    );
}
