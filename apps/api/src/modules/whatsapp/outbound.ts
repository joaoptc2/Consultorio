import { and, asc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { type WhatsAppTemplateKey, whatsappErrorMessage } from '@jornada/shared';
import type { JobInfo } from '../../core/jobs/types.js';
import type { ChannelAdapter, ChannelOutboundMessage, ChannelSendResult, ChatDeliveryErrorInput, ChatService } from '../../core/services/contracts.js';
import { tenants } from '../../core/db/schema.js';
import { loadTenantTheme } from '../../core/tenancy/theme.js';
import { errorRecord, markAccountError, recordAccountError } from './accounts.js';
import { type WhatsAppCredentials, type WhatsAppGateway, type WhatsAppOutboundPayload, WhatsAppApiError } from './gateway.js';
import { type PatientInfo, deliveryContext, firstName } from './patients.js';
import { WHATSAPP_JOBS, type WhatsAppRuntime, clip, credsFor, gatewayFor, isEnabled, loadAccountById } from './runtime.js';
import { type WhatsAppAccountRow, whatsappContacts, whatsappMessages } from './schema.js';
import { REOPEN_PAYLOAD, TEMPLATE_CATALOG, templateHasUrlButton, templateMessage, templateRow } from './templates.js';

/** Retries of `whatsapp.send` / `whatsapp.template.send` for transient Meta errors (rate limit, 5xx, network). */
export const SEND_RETRY_LIMIT = 5;
const CAPTION_MAX = 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const AV_MAX_BYTES = 16 * 1024 * 1024;
const DOCUMENT_MAX_BYTES = 100 * 1024 * 1024;
const IMAGE_SEND_MIME = new Set(['image/jpeg', 'image/png']);
const IMAGE_CONVERT_MIME = new Set(['image/webp', 'image/gif', 'image/heic', 'image/heif']);
const AUDIO_SEND_MIME = new Set(['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']);
const VIDEO_SEND_MIME = new Set(['video/mp4', 'video/3gpp']);

const STATUS_RANK: Record<string, number> = { queued: 0, skipped: 1, sent: 2, delivered: 3, read: 4, failed: 5 };
/** SQL twin of STATUS_RANK (unknown values rank -1, like `?? -1` above). */
const statusRankSql = sql<number>`(case ${whatsappMessages.status} ${sql.raw(
  Object.entries(STATUS_RANK)
    .map(([k, v]) => `when '${k}' then ${v}`)
    .join(' '),
)} else -1 end)`;

export interface OutboundAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** `whatsapp.send` — free text of one chat message (payload has message content: short retention). */
export interface WhatsAppSendJob {
  tenantId: string;
  chatMessageId: string;
  conversationId: string;
  patientId: string;
  body: string;
  attachments: OutboundAttachment[];
  /** Fallback in-app notification when WhatsApp does not deliver and the app bell was suppressed. */
  appSuppressed: boolean;
  title: string;
  preview: string;
}

/** How the parameters of a template are filled (resolved by the job with fresh data). */
export type TemplateBuild =
  | { kind: 'appointment'; appointmentId: string; startsAt: string }
  | { kind: 'journey' }
  | { kind: 'reopen' }
  | { kind: 'invite'; token: string };

/** `whatsapp.template.send`. */
export interface WhatsAppTemplateSendJob {
  tenantId: string;
  patientId: string;
  key: WhatsAppTemplateKey;
  build: TemplateBuild;
  /** Chat copy to link to the wamid (ticks in the inbox). */
  chatMessageId?: string | null;
  source: 'staff' | 'agenda' | 'journey' | 'invite';
}

export interface WhatsAppFakeStatusJob {
  tenantId: string;
  accountId: string;
  wamid: string;
  step: 0 | 1 | 2;
}

// ---------------------------------------------------------------------------------------------
// Adapter (registered in the chat in onReady)
// ---------------------------------------------------------------------------------------------

/**
 * External leg of the chat for conversations on the `whatsapp` channel. `send` only decides and
 * enqueues (`whatsapp.send`, singleton per chat message): the 24 h window, consent and account are
 * checked again by the job right before calling Meta.
 */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  readonly channel = 'whatsapp' as const;

  constructor(private readonly rt: WhatsAppRuntime) {}

  async send(m: ChannelOutboundMessage): Promise<ChannelSendResult> {
    const d = await deliveryContext(this.rt, m.tenantId, m.patient.id);
    if (d.freeTextBlocked) return { status: 'skipped', reason: d.freeTextBlocked };
    const appSuppressed = !d.settings.alsoPushInApp;
    await this.rt.ctx.jobs.send<WhatsAppSendJob>(
      WHATSAPP_JOBS.send,
      {
        tenantId: m.tenantId,
        chatMessageId: m.message.id,
        conversationId: m.conversationId,
        patientId: m.patient.id,
        body: m.message.body,
        attachments: m.message.attachments.map((a) => ({ id: a.id, name: a.name, mime: a.mime, size: a.size })),
        appSuppressed,
        title: m.title,
        preview: m.preview,
      },
      { singletonKey: m.message.id },
    );
    return { status: 'queued', suppressAppNotification: appSuppressed };
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function deliveryError(err: unknown): ChatDeliveryErrorInput {
  if (err instanceof WhatsAppApiError) {
    return {
      code: err.code,
      title: clip(whatsappErrorMessage(err.code) ?? err.title ?? err.message, 200),
      detail: clip(err.details ?? err.message, 500),
    };
  }
  return { code: null, title: 'Falha ao enviar pelo WhatsApp.', detail: null };
}

async function setChatStatus(
  rt: WhatsAppRuntime,
  tenantId: string,
  input: { messageId: string; status: 'skipped' | 'sent' | 'failed' | 'delivered' | 'read'; externalId?: string | null; reason?: string | null; error?: ChatDeliveryErrorInput | null; at?: Date },
): Promise<void> {
  const chat = rt.ctx.services.get('chat');
  if (!chat) return;
  try {
    await chat.setDeliveryStatus(tenantId, { channel: 'whatsapp', ...input });
  } catch (err) {
    rt.ctx.logger.warn({ err, messageId: input.messageId }, 'whatsapp: could not record the chat delivery status');
  }
}

/** Patient's in-app notification when the bell was suppressed (alsoPushInApp=false) and WhatsApp did not deliver. */
async function fallbackAppNotification(rt: WhatsAppRuntime, job: WhatsAppSendJob): Promise<void> {
  if (!job.appSuppressed) return;
  await rt.ctx.notify.notify({
    tenantId: job.tenantId,
    userIds: [job.patientId],
    type: 'chat.message',
    title: job.title,
    body: job.preview,
    url: '/mensagens',
    tag: `chat-${job.conversationId}`,
    data: { conversationId: job.conversationId, messageId: job.chatMessageId },
  });
}

async function readFile(rt: WhatsAppRuntime, tenantId: string, fileId: string): Promise<{ data: Buffer; mime: string; name: string }> {
  const { file, stream } = await rt.ctx.files.open(tenantId, fileId);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return { data: Buffer.concat(chunks), mime: file.mime, name: file.originalName };
}

function jpegName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '') || 'imagem'}.jpg`;
}

/**
 * Prepares one attachment for the Cloud API: JPEG/PNG as image (≤ 5 MB), WebP/GIF/HEIC converted
 * to JPEG with sharp (or sent as a document when sharp cannot decode it), supported audio/video
 * as such (≤ 16 MB), anything else as a document.
 */
export async function prepareMedia(input: { data: Buffer; mime: string; name: string }): Promise<{ kind: 'image' | 'audio' | 'video' | 'document'; data: Buffer; mime: string; name: string }> {
  const { data, mime, name } = input;
  if (IMAGE_CONVERT_MIME.has(mime)) {
    try {
      const jpeg = await sharp(data, { animated: false }).rotate().jpeg({ quality: 85 }).toBuffer();
      if (jpeg.length <= IMAGE_MAX_BYTES) return { kind: 'image', data: jpeg, mime: 'image/jpeg', name: jpegName(name) };
      return { kind: 'document', data: jpeg, mime: 'image/jpeg', name: jpegName(name) };
    } catch {
      return { kind: 'document', data, mime, name };
    }
  }
  if (IMAGE_SEND_MIME.has(mime)) return { kind: data.length <= IMAGE_MAX_BYTES ? 'image' : 'document', data, mime, name };
  if (AUDIO_SEND_MIME.has(mime) && data.length <= AV_MAX_BYTES) return { kind: 'audio', data, mime, name };
  if (VIDEO_SEND_MIME.has(mime) && data.length <= AV_MAX_BYTES) return { kind: 'video', data, mime, name };
  return { kind: 'document', data, mime, name };
}

type Part = { kind: 'text'; body: string } | { kind: 'media'; attachment: OutboundAttachment; caption: string | null };

/** One message per attachment; the text goes as the caption of a single captionable attachment when it fits. */
export function planParts(body: string, attachments: OutboundAttachment[]): Part[] {
  const text = body.trim();
  if (attachments.length === 0) return text ? [{ kind: 'text', body: text }] : [];
  const single = attachments.length === 1 ? attachments[0]! : null;
  if (single && !single.mime.startsWith('audio/') && text.length <= CAPTION_MAX) {
    return [{ kind: 'media', attachment: single, caption: text || null }];
  }
  return [...(text ? [{ kind: 'text' as const, body: text }] : []), ...attachments.map((attachment) => ({ kind: 'media' as const, attachment, caption: null }))];
}

async function payloadFor(
  rt: WhatsAppRuntime,
  gateway: WhatsAppGateway,
  creds: WhatsAppCredentials,
  account: WhatsAppAccountRow,
  tenantId: string,
  part: Part,
): Promise<WhatsAppOutboundPayload> {
  if (part.kind === 'text') return { type: 'text', text: { body: part.body.slice(0, 4096), preview_url: true } };
  const file = await readFile(rt, tenantId, part.attachment.id);
  const media = await prepareMedia(file);
  if (media.kind === 'document' && media.data.length > DOCUMENT_MAX_BYTES) {
    throw new WhatsAppApiError({ status: 413, message: 'Arquivo grande demais para o WhatsApp.', title: 'too_large', code: '131053' });
  }
  const id = await gateway.uploadMedia(creds, account.phoneNumberId, { data: media.data, mime: media.mime, filename: media.name });
  const caption = part.caption ?? undefined;
  switch (media.kind) {
    case 'image':
      return { type: 'image', image: { id, ...(caption ? { caption } : {}) } };
    case 'video':
      return { type: 'video', video: { id, ...(caption ? { caption } : {}) } };
    case 'audio':
      return { type: 'audio', audio: { id } };
    default:
      return { type: 'document', document: { id, filename: media.name.slice(0, 240), ...(caption ? { caption } : {}) } };
  }
}

async function touchOutbound(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<void> {
  await rt.ctx.db
    .update(whatsappContacts)
    .set({ lastOutboundAt: new Date() })
    .where(and(eq(whatsappContacts.tenantId, tenantId), eq(whatsappContacts.patientId, patientId)));
}

/** Fake gateway: simulated `sent → delivered → read` status webhooks (jobs with small delays). */
export async function scheduleFakeStatuses(rt: WhatsAppRuntime, gateway: WhatsAppGateway, account: WhatsAppAccountRow, wamids: string[]): Promise<void> {
  if (gateway.kind !== 'fake' || !rt.fakeStatusDelays) return;
  for (const wamid of wamids) {
    await rt.ctx.jobs.send<WhatsAppFakeStatusJob>(
      WHATSAPP_JOBS.fakeStatus,
      { tenantId: account.tenantId, accountId: account.id, wamid, step: 0 },
      { startAfter: rt.fakeStatusDelays[0] },
    );
  }
}

interface SendFailureInput {
  tenantId: string;
  account: WhatsAppAccountRow;
  patientId: string;
  chatMessageId: string | null;
  part: number;
  type: string;
  templateKey?: string | null;
  err: unknown;
}

async function recordFailedPart(rt: WhatsAppRuntime, f: SendFailureInput): Promise<void> {
  const rec = errorRecord(f.err);
  await rt.ctx.db.insert(whatsappMessages).values({
    tenantId: f.tenantId,
    accountId: f.account.id,
    patientId: f.patientId,
    chatMessageId: f.chatMessageId,
    part: f.part,
    direction: 'out',
    wamid: null,
    type: f.type,
    templateKey: f.templateKey ?? null,
    status: 'failed',
    errorCode: rec.code,
    errorTitle: clip(f.err instanceof WhatsAppApiError ? (f.err.title ?? rec.message) : rec.message, 200),
    errorDetail: clip(f.err instanceof WhatsAppApiError ? (f.err.details ?? f.err.message) : null, 500),
    failedAt: new Date(),
  });
}

/**
 * Common failure handling of the send jobs. Returns `'retry'` when the job should throw (transient
 * error, attempts left); otherwise records the failure (token errors also flag the account).
 */
async function handleSendError(rt: WhatsAppRuntime, f: SendFailureInput, info: JobInfo): Promise<'retry' | 'failed'> {
  const err = f.err;
  if (err instanceof WhatsAppApiError) {
    if (err.isTokenError) {
      await markAccountError(rt, f.account, err);
    } else if (err.isRetryable && info.retryCount < SEND_RETRY_LIMIT) {
      return 'retry';
    } else if (err.code === '131042' || err.code === '131031') {
      // Payment method missing / account locked: show it on the account card.
      await recordAccountError(rt, f.account, err);
    }
  } else if (info.retryCount < SEND_RETRY_LIMIT) {
    return 'retry';
  }
  await recordFailedPart(rt, f);
  if (f.chatMessageId) await setChatStatus(rt, f.tenantId, { messageId: f.chatMessageId, status: 'failed', reason: 'provider_error', error: deliveryError(err) });
  rt.ctx.logger.warn(
    { tenantId: f.tenantId, chatMessageId: f.chatMessageId, code: err instanceof WhatsAppApiError ? err.code : null, status: err instanceof WhatsAppApiError ? err.status : null },
    'whatsapp: send failed',
  );
  return 'failed';
}

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

/** `whatsapp.send`: free text inside the 24 h window (re-checked here), one Meta message per part. */
export async function processSendJob(rt: WhatsAppRuntime, job: WhatsAppSendJob, info: JobInfo): Promise<void> {
  const { tenantId } = job;
  const d = await deliveryContext(rt, tenantId, job.patientId);
  if (d.freeTextBlocked) {
    await setChatStatus(rt, tenantId, { messageId: job.chatMessageId, status: 'skipped', reason: d.freeTextBlocked });
    await fallbackAppNotification(rt, job);
    return;
  }
  const account = d.account!;
  const creds = credsFor(rt, account);
  if (!creds) {
    await setChatStatus(rt, tenantId, { messageId: job.chatMessageId, status: 'skipped', reason: 'not_connected' });
    await fallbackAppNotification(rt, job);
    return;
  }
  const gateway = gatewayFor(rt, account);
  const parts = planParts(job.body, job.attachments);
  if (parts.length === 0) return;
  const done = await rt.ctx.db
    .select({ part: whatsappMessages.part, wamid: whatsappMessages.wamid })
    .from(whatsappMessages)
    .where(
      and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.chatMessageId, job.chatMessageId), eq(whatsappMessages.direction, 'out'), isNotNull(whatsappMessages.wamid)),
    )
    .orderBy(asc(whatsappMessages.part));
  const sentParts = new Map(done.map((r) => [r.part, r.wamid!]));
  const newWamids: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (sentParts.has(i)) continue;
    const part = parts[i]!;
    let type: string = part.kind === 'text' ? 'text' : 'document';
    try {
      const payload = await payloadFor(rt, gateway, creds, account, tenantId, part);
      type = payload.type;
      const result = await gateway.sendMessage(creds, account.phoneNumberId, d.to!, payload);
      await rt.ctx.db.insert(whatsappMessages).values({
        tenantId,
        accountId: account.id,
        patientId: job.patientId,
        chatMessageId: job.chatMessageId,
        part: i,
        direction: 'out',
        wamid: result.wamid,
        type,
        status: 'sent',
        sentAt: new Date(),
      });
      sentParts.set(i, result.wamid);
      newWamids.push(result.wamid);
    } catch (err) {
      const outcome = await handleSendError(rt, { tenantId, account, patientId: job.patientId, chatMessageId: job.chatMessageId, part: i, type, err }, info);
      if (outcome === 'retry') throw err;
      await fallbackAppNotification(rt, job);
      await scheduleFakeStatuses(rt, gateway, account, newWamids);
      return;
    }
  }
  await touchOutbound(rt, tenantId, job.patientId);
  const firstWamid = sentParts.get(0) ?? [...sentParts.values()][0] ?? null;
  await setChatStatus(rt, tenantId, { messageId: job.chatMessageId, externalId: firstWamid, status: 'sent' });
  await scheduleFakeStatuses(rt, gateway, account, newWamids);
}

async function tenantTimezone(rt: WhatsAppRuntime, tenantId: string): Promise<string> {
  const [row] = await rt.ctx.db.select({ tz: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return row?.tz ?? 'America/Sao_Paulo';
}

export function formatDateTime(iso: string, timeZone: string): { date: string; time: string } {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit' }).format(d);
  const time = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return { date, time };
}

export interface ResolvedTemplate {
  params: string[];
  quickReplyPayloads: string[];
  urlSuffix: string | null;
  /** The text the patient gets (body with the parameters filled). */
  text: string;
}

/** Parameters of a catalog template for one patient (first name, brand, date/time in the clinic time zone). */
export async function resolveTemplate(rt: WhatsAppRuntime, tenantId: string, patient: PatientInfo, key: WhatsAppTemplateKey, build: TemplateBuild): Promise<ResolvedTemplate> {
  const theme = await loadTenantTheme(rt.ctx.db, tenantId);
  const base = [firstName(patient.name), theme.brand.name];
  let params = base;
  let quickReplyPayloads: string[] = [];
  let urlSuffix: string | null = null;
  if (build.kind === 'appointment') {
    const { date, time } = formatDateTime(build.startsAt, await tenantTimezone(rt, tenantId));
    params = [...base, date, time];
    quickReplyPayloads = [`agenda.confirm:${build.appointmentId}`, `agenda.reschedule:${build.appointmentId}`];
  } else if (build.kind === 'reopen') {
    quickReplyPayloads = [REOPEN_PAYLOAD];
  } else if (build.kind === 'journey') {
    urlSuffix = 'orientacoes';
  } else if (build.kind === 'invite') {
    urlSuffix = build.token;
  }
  const text = TEMPLATE_CATALOG[key].body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => params[Number(n) - 1] ?? '');
  return { params, quickReplyPayloads, urlSuffix, text };
}

/** `whatsapp.template.send`: one approved template (consent, account and patient re-checked). */
export async function processTemplateSendJob(rt: WhatsAppRuntime, job: WhatsAppTemplateSendJob, info: JobInfo): Promise<void> {
  const { tenantId } = job;
  const chatMessageId = job.chatMessageId ?? null;
  const d = await deliveryContext(rt, tenantId, job.patientId);
  // Only a copy posted for this send (team) shows "not sent"; an agenda reminder copy stays an app message.
  const skip = async (reason: string) => {
    if (chatMessageId && job.source === 'staff') await setChatStatus(rt, tenantId, { messageId: chatMessageId, status: 'skipped', reason });
  };
  if (d.templateBlocked) return skip(d.templateBlocked);
  const account = d.account!;
  const row = await templateRow(rt, account, job.key);
  if (!row || row.status !== 'APPROVED') return skip('template_not_approved');
  const creds = credsFor(rt, account);
  if (!creds) return skip('not_connected');
  const gateway = gatewayFor(rt, account);
  const resolved = await resolveTemplate(rt, tenantId, d.patient!, job.key, job.build);
  const template = templateMessage({
    key: job.key,
    params: resolved.params,
    quickReplyPayloads: resolved.quickReplyPayloads,
    urlSuffix: resolved.urlSuffix,
    withUrlButton: templateHasUrlButton(row),
  });
  let wamid: string;
  try {
    const result = await gateway.sendMessage(creds, account.phoneNumberId, d.to!, { type: 'template', template });
    wamid = result.wamid;
  } catch (err) {
    const outcome = await handleSendError(rt, { tenantId, account, patientId: job.patientId, chatMessageId, part: 0, type: 'template', templateKey: job.key, err }, info);
    if (outcome === 'retry') throw err;
    return;
  }
  await rt.ctx.db.insert(whatsappMessages).values({
    tenantId,
    accountId: account.id,
    patientId: job.patientId,
    chatMessageId,
    part: 0,
    direction: 'out',
    wamid,
    type: 'template',
    templateKey: job.key,
    status: 'sent',
    sentAt: new Date(),
  });
  await touchOutbound(rt, tenantId, job.patientId);
  if (chatMessageId) await setChatStatus(rt, tenantId, { messageId: chatMessageId, externalId: wamid, status: 'sent' });
  await scheduleFakeStatuses(rt, gateway, account, [wamid]);
}

/** Enqueues a template send (reminders, staff, invite). */
export async function enqueueTemplate(rt: WhatsAppRuntime, job: WhatsAppTemplateSendJob): Promise<void> {
  await rt.ctx.jobs.send<WhatsAppTemplateSendJob>(WHATSAPP_JOBS.templateSend, job);
}

// ---------------------------------------------------------------------------------------------
// Statuses (webhook `statuses[]` and the fake gateway)
// ---------------------------------------------------------------------------------------------

export interface StatusInput {
  wamid: string;
  status: string;
  at: Date;
  pricingCategory?: string | null;
  error?: { code: string | null; title: string | null; detail: string | null } | null;
}

/**
 * Outcome of `applyStatus`: `applied` (the message advanced), `unchanged` (stale, duplicate or
 * ignored status) or `unknown` (no outbound message with this wamid — yet: Meta may deliver the
 * status before the send job stored the wamid it just got back; see `processWebhookJob`).
 */
export type ApplyStatusResult = 'applied' | 'unchanged' | 'unknown';

/**
 * Applies a delivery status to `whatsapp_messages` (only advances; `failed` is terminal) and the
 * aggregate of the chat message's parts (any failed → failed; else the least advanced part) to
 * the chat (`setDeliveryStatus`, which broadcasts `chat:message:updated`).
 */
export async function applyStatus(rt: WhatsAppRuntime, account: WhatsAppAccountRow, s: StatusInput, chat?: ChatService): Promise<ApplyStatusResult> {
  const status = s.status.toLowerCase();
  const rank = STATUS_RANK[status];
  if (rank === undefined || status === 'queued' || status === 'skipped') return 'unchanged';
  const [row] = await rt.ctx.db
    .select()
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.wamid, s.wamid), eq(whatsappMessages.direction, 'out')))
    .limit(1);
  if (!row) return 'unknown';
  const pricing = s.pricingCategory ? { pricingCategory: clip(s.pricingCategory, 40) } : {};
  if ((STATUS_RANK[row.status] ?? -1) >= rank) {
    if (s.pricingCategory && !row.pricingCategory) {
      await rt.ctx.db.update(whatsappMessages).set(pricing).where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.id, row.id)));
    }
    return 'unchanged';
  }
  const stamp =
    status === 'sent' ? { sentAt: s.at } : status === 'delivered' ? { deliveredAt: s.at } : status === 'read' ? { readAt: s.at } : { failedAt: s.at };
  // Forward-only in SQL: status webhooks of one message arrive as separate deliveries and are
  // processed by concurrent workers, so a "delivered" may run alongside (or after) its "read".
  const updated = await rt.ctx.db
    .update(whatsappMessages)
    .set({
      status,
      ...stamp,
      ...pricing,
      ...(status === 'failed' && s.error ? { errorCode: clip(s.error.code, 20), errorTitle: clip(s.error.title, 200), errorDetail: clip(s.error.detail, 500) } : {}),
    })
    .where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.id, row.id), lt(statusRankSql, rank)))
    .returning({ id: whatsappMessages.id });
  if (updated.length === 0) {
    if (s.pricingCategory && !row.pricingCategory) {
      await rt.ctx.db
        .update(whatsappMessages)
        .set(pricing)
        .where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.id, row.id), isNull(whatsappMessages.pricingCategory)));
    }
    return 'unchanged';
  }
  if (!row.chatMessageId) return 'applied';

  const parts = await rt.ctx.db
    .select({ status: whatsappMessages.status, errorCode: whatsappMessages.errorCode, errorTitle: whatsappMessages.errorTitle, errorDetail: whatsappMessages.errorDetail })
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.tenantId, account.tenantId), eq(whatsappMessages.chatMessageId, row.chatMessageId), eq(whatsappMessages.direction, 'out')));
  const failed = parts.find((p) => p.status === 'failed');
  let aggregate: 'sent' | 'delivered' | 'read' | 'failed';
  let error: ChatDeliveryErrorInput | null = null;
  if (failed) {
    aggregate = 'failed';
    error = { code: failed.errorCode, title: whatsappErrorMessage(failed.errorCode) ?? failed.errorTitle, detail: failed.errorDetail };
  } else {
    const min = Math.min(...parts.map((p) => STATUS_RANK[p.status] ?? 2));
    aggregate = min >= 4 ? 'read' : min >= 3 ? 'delivered' : 'sent';
  }
  const service = chat ?? rt.ctx.services.get('chat');
  if (service) {
    try {
      await service.setDeliveryStatus(account.tenantId, {
        channel: 'whatsapp',
        messageId: row.chatMessageId,
        status: aggregate,
        at: s.at,
        ...(aggregate === 'failed' ? { reason: 'provider_error', error } : {}),
      });
    } catch (err) {
      rt.ctx.logger.warn({ err, tenantId: account.tenantId }, 'whatsapp: chat status update failed');
    }
  }
  if (status === 'failed' && (s.error?.code === '131042' || s.error?.code === '131031')) {
    await recordAccountError(rt, account, new WhatsAppApiError({ status: 200, message: s.error.title ?? 'Falha', code: s.error.code, title: s.error.title }));
  }
  return 'applied';
}

/** `whatsapp.fake.status`: next simulated status of a fake send. */
export async function processFakeStatusJob(rt: WhatsAppRuntime, job: WhatsAppFakeStatusJob): Promise<void> {
  if (!(await isEnabled(rt, job.tenantId))) return;
  const account = await loadAccountById(rt, job.tenantId, job.accountId);
  if (!account) return;
  const status = (['sent', 'delivered', 'read'] as const)[job.step];
  await applyStatus(rt, account, { wamid: job.wamid, status, at: new Date(), pricingCategory: job.step === 0 ? 'utility' : null });
  if (job.step < 2 && rt.fakeStatusDelays) {
    const next = (job.step + 1) as 1 | 2;
    const delay = Math.max(1, rt.fakeStatusDelays[next] - rt.fakeStatusDelays[job.step]);
    await rt.ctx.jobs.send<WhatsAppFakeStatusJob>(WHATSAPP_JOBS.fakeStatus, { ...job, step: next }, { startAfter: delay });
  }
}

