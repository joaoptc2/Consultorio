import { and, asc, count, desc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import {
  CHAT_ATTACHMENT_MIME,
  type ChatSettings,
  type Role,
  WHATSAPP_ERROR_CODES,
  WHATSAPP_SOCKET_EVENTS,
  type WhatsAppUnmatchedDto,
  type WhatsAppUnmatchedEvent,
  type WhatsAppUnmatchedStatus,
  toE164,
} from '@jornada/shared';
import { isUniqueViolation } from '../../core/db/client.js';
import { users } from '../../core/db/schema.js';
import { AppError, Errors } from '../../core/http/errors.js';
import { WhatsAppApiError } from './gateway.js';
import { isPatientAvailable, loadPatient } from './patients.js';
import { type WhatsAppRuntime, clip, credsFor, gatewayFor, loadAccount } from './runtime.js';
import {
  type WhatsAppAccountRow,
  type WhatsAppStoredContent,
  type WhatsAppUnmatchedRow,
  whatsappContacts,
  whatsappMessages,
  whatsappUnmatched,
} from './schema.js';

export const MEDIA_PLACEHOLDER = '[mídia recebida pelo WhatsApp]';
export const MEDIA_FAILED_PLACEHOLDER = '[mídia recebida pelo WhatsApp que não pôde ser salva]';
const PREVIEW_MAX = 140;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function namesOf(rt: WhatsAppRuntime, tenantId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await rt.ctx.db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function unmatchedToDtos(rt: WhatsAppRuntime, tenantId: string, rows: WhatsAppUnmatchedRow[]): Promise<WhatsAppUnmatchedDto[]> {
  const ids = [...new Set(rows.flatMap((r) => [...(r.candidates ?? []), ...(r.linkedPatientId ? [r.linkedPatientId] : [])]))];
  const names = await namesOf(rt, tenantId, ids);
  return rows.map((r) => ({
    id: r.id,
    waId: r.waId,
    phoneE164: r.waId ? toE164(`+${r.waId}`) : null,
    profileName: r.profileName,
    candidates: (r.candidates ?? []).filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })),
    lastMessageAt: r.lastMessageAt.toISOString(),
    preview: r.preview,
    count: r.count,
    status: r.status as WhatsAppUnmatchedStatus,
    linkedPatient: r.linkedPatientId && names.has(r.linkedPatientId) ? { id: r.linkedPatientId, name: names.get(r.linkedPatientId)! } : null,
    resolvedAt: iso(r.resolvedAt),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function openUnmatchedCount(rt: WhatsAppRuntime, tenantId: string): Promise<number> {
  const [row] = await rt.ctx.db
    .select({ n: count() })
    .from(whatsappUnmatched)
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.status, 'open')));
  return Number(row?.n ?? 0);
}

export async function emitUnmatched(rt: WhatsAppRuntime, tenantId: string, change: WhatsAppUnmatchedEvent['change'], row: WhatsAppUnmatchedRow): Promise<void> {
  const [item] = await unmatchedToDtos(rt, tenantId, [row]);
  const payload: WhatsAppUnmatchedEvent = { change, item: item!, openCount: await openUnmatchedCount(rt, tenantId) };
  rt.ctx.realtime.toStaff(tenantId, WHATSAPP_SOCKET_EVENTS.unmatched, payload);
}

export async function listUnmatched(rt: WhatsAppRuntime, tenantId: string, status: WhatsAppUnmatchedStatus, limit: number): Promise<{ items: WhatsAppUnmatchedDto[]; openCount: number }> {
  const rows = await rt.ctx.db
    .select()
    .from(whatsappUnmatched)
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.status, status)))
    .orderBy(desc(whatsappUnmatched.lastMessageAt), desc(whatsappUnmatched.id))
    .limit(limit);
  return { items: await unmatchedToDtos(rt, tenantId, rows), openCount: await openUnmatchedCount(rt, tenantId) };
}

async function teamRoles(rt: WhatsAppRuntime, tenantId: string): Promise<Role[]> {
  try {
    const chat = await rt.ctx.modules.getSettings<ChatSettings>(tenantId, 'chat');
    if (Array.isArray(chat.notifyRoles) && chat.notifyRoles.length > 0) return chat.notifyRoles as Role[];
  } catch {
    // chat settings unavailable: default team roles
  }
  return ['admin', 'staff'];
}

export interface UnmatchedInput {
  tenantId: string;
  accountId: string;
  waId: string | null;
  bsuid: string | null;
  profileName: string | null;
  candidates: string[];
  at: Date;
  preview: string;
}

/** Adds a message to the open entry of the number (created on the first message: team notified). */
export async function upsertUnmatched(rt: WhatsAppRuntime, input: UnmatchedInput): Promise<{ row: WhatsAppUnmatchedRow; created: boolean }> {
  const { db } = rt.ctx;
  const identity = input.waId ? eq(whatsappUnmatched.waId, input.waId) : eq(whatsappUnmatched.bsuid, input.bsuid ?? '');
  for (let attempt = 0; attempt < 2; attempt++) {
    const [existing] = await db
      .select()
      .from(whatsappUnmatched)
      .where(and(eq(whatsappUnmatched.tenantId, input.tenantId), eq(whatsappUnmatched.status, 'open'), identity))
      .limit(1);
    if (existing) {
      const newer = input.at.getTime() >= existing.lastMessageAt.getTime();
      const [row] = await db
        .update(whatsappUnmatched)
        .set({
          count: sql`${whatsappUnmatched.count} + 1`,
          ...(newer ? { lastMessageAt: input.at, preview: clip(input.preview, PREVIEW_MAX) } : {}),
          profileName: input.profileName ?? existing.profileName,
          candidates: input.candidates,
          ...(input.bsuid && !existing.bsuid ? { bsuid: input.bsuid } : {}),
        })
        .where(and(eq(whatsappUnmatched.tenantId, input.tenantId), eq(whatsappUnmatched.id, existing.id)))
        .returning();
      return { row: row!, created: false };
    }
    try {
      const [row] = await db
        .insert(whatsappUnmatched)
        .values({
          tenantId: input.tenantId,
          accountId: input.accountId,
          waId: input.waId,
          bsuid: input.bsuid,
          profileName: input.profileName,
          candidates: input.candidates,
          lastMessageAt: input.at,
          preview: clip(input.preview, PREVIEW_MAX),
          count: 1,
        })
        .returning();
      return { row: row!, created: true };
    } catch (err) {
      if (!isUniqueViolation(err) || attempt > 0) throw err;
    }
  }
  throw new Error('unreachable');
}

/** Bell for the team (chat `notifyRoles`) when a new unknown number writes. */
export async function notifyUnmatched(rt: WhatsAppRuntime, row: WhatsAppUnmatchedRow): Promise<void> {
  const phone = row.waId ? (toE164(`+${row.waId}`) ?? `+${row.waId}`) : 'número oculto';
  const contact = row.profileName ?? phone;
  const ambiguous = (row.candidates ?? []).length > 1;
  await rt.ctx.notify.notify({
    tenantId: row.tenantId,
    roles: await teamRoles(rt, row.tenantId),
    type: 'whatsapp.unmatched',
    title: 'WhatsApp de número não identificado',
    body: ambiguous ? `${contact} escreveu pelo WhatsApp e o número é de mais de uma paciente.` : `${contact} escreveu pelo WhatsApp. Vincule a uma paciente ou ignore.`,
    url: '/painel/whatsapp/nao-identificados',
    tag: `whatsapp-unmatched-${row.id}`,
    data: { unmatchedId: row.id },
    vars: { contact, phone },
  });
}

export interface ReplayDeps {
  /** Downloads a stored media into a `chat.attachment` file of the patient (null = placeholder). */
  saveMedia(account: WhatsAppAccountRow, patientId: string, media: NonNullable<WhatsAppStoredContent['media']>, type: string): Promise<string | null>;
}

/**
 * `POST /unmatched/:id/link`: binds the number to a patient (contact), replays the stored messages
 * into her chat (oldest first) and closes the entry.
 */
export async function linkUnmatched(
  rt: WhatsAppRuntime,
  tenantId: string,
  unmatchedId: string,
  patientId: string,
  actorId: string,
  deps: ReplayDeps,
): Promise<{ row: WhatsAppUnmatchedRow; replayed: number; conversationId: string | null }> {
  const { db } = rt.ctx;
  const [entry] = await db
    .select()
    .from(whatsappUnmatched)
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.id, unmatchedId)))
    .limit(1);
  if (!entry) throw Errors.notFound('Contato não encontrado.');
  if (entry.status !== 'open') throw new AppError(409, WHATSAPP_ERROR_CODES.unmatchedResolved, 'Este contato já foi resolvido.');
  const patient = await loadPatient(rt, tenantId, patientId);
  if (!patient) throw Errors.notFound('Paciente não encontrado.');
  if (!isPatientAvailable(patient)) throw new AppError(409, WHATSAPP_ERROR_CODES.patientUnavailable, 'Este paciente está desativado.');
  const chat = rt.ctx.services.get('chat');
  if (!chat) throw Errors.moduleDisabled();

  const messages = await db
    .select()
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.unmatchedId, entry.id), eq(whatsappMessages.direction, 'in'), isNotNull(whatsappMessages.wamid)))
    .orderBy(asc(whatsappMessages.receivedAt), asc(whatsappMessages.createdAt));
  const lastInboundAt = messages.reduce<Date | null>((acc, m) => (m.receivedAt && (!acc || m.receivedAt > acc) ? m.receivedAt : acc), null) ?? entry.lastMessageAt;

  // Contact: the number now belongs to this patient (a stale contact of another patient is dropped).
  const identity = [
    ...(entry.waId ? [eq(whatsappContacts.waId, entry.waId)] : []),
    ...(entry.bsuid ? [eq(whatsappContacts.bsuid, entry.bsuid)] : []),
  ];
  if (identity.length > 0) {
    await db.delete(whatsappContacts).where(and(eq(whatsappContacts.tenantId, tenantId), ne(whatsappContacts.patientId, patientId), or(...identity)));
  }
  const contactValues = {
    waId: entry.waId,
    bsuid: entry.bsuid,
    phoneE164: entry.waId ? toE164(`+${entry.waId}`) : null,
    profileName: entry.profileName,
    lastInboundAt,
  };
  await db
    .insert(whatsappContacts)
    .values({ tenantId, patientId, ...contactValues })
    .onConflictDoUpdate({
      target: [whatsappContacts.tenantId, whatsappContacts.patientId],
      set: { ...contactValues, lastInboundAt: sql`greatest(coalesce(${whatsappContacts.lastInboundAt}, '-infinity'::timestamptz), ${lastInboundAt.toISOString()}::timestamptz)` },
    });

  const account = await loadAccount(rt, tenantId);
  const chatSettings = await rt.ctx.modules.getSettings<ChatSettings>(tenantId, 'chat').catch(() => null);
  let replayed = 0;
  let conversationId: string | null = null;
  for (const m of messages) {
    if (m.processedAt && m.chatMessageId) continue;
    const content = m.content ?? { body: '' };
    let body = content.body ?? '';
    const fileIds: string[] = [];
    if (content.media) {
      let fileId: string | null = null;
      if (account && chatSettings?.allowAttachments !== false) {
        fileId = await deps.saveMedia(account, patientId, content.media, m.type).catch(() => null);
      }
      if (fileId) fileIds.push(fileId);
      else body = [body, chatSettings?.allowAttachments === false ? MEDIA_PLACEHOLDER : MEDIA_FAILED_PLACEHOLDER].filter(Boolean).join('\n');
    }
    if (!body.trim() && fileIds.length === 0) body = '[mensagem sem texto]';
    try {
      const result = await chat.receiveInbound(tenantId, {
        patientId,
        body,
        fileIds,
        externalId: m.wamid,
        clientId: `wa:${m.wamid}`,
        channel: 'whatsapp',
      });
      conversationId = result.conversationId;
      await db
        .update(whatsappMessages)
        .set({ patientId, chatMessageId: result.messageId, processedAt: new Date(), content: null, unmatchedId: entry.id })
        .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.id, m.id)));
      replayed++;
    } catch (err) {
      rt.ctx.logger.warn({ err, tenantId, unmatchedId: entry.id }, 'whatsapp: replay of an unmatched message failed');
    }
  }
  // Outbound auto replies sent to this number now belong to the patient too.
  await db
    .update(whatsappMessages)
    .set({ patientId })
    .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.unmatchedId, entry.id), eq(whatsappMessages.direction, 'out')));

  const [row] = await db
    .update(whatsappUnmatched)
    .set({ status: 'linked', linkedPatientId: patientId, resolvedBy: actorId, resolvedAt: new Date() })
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.id, entry.id)))
    .returning();
  await emitUnmatched(rt, tenantId, 'linked', row!);
  return { row: row!, replayed, conversationId };
}

/** `POST /unmatched/:id/ignore`: closes the entry (its stored content is purged by retention). */
export async function ignoreUnmatched(rt: WhatsAppRuntime, tenantId: string, unmatchedId: string, actorId: string): Promise<WhatsAppUnmatchedRow> {
  const [entry] = await rt.ctx.db
    .select()
    .from(whatsappUnmatched)
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.id, unmatchedId)))
    .limit(1);
  if (!entry) throw Errors.notFound('Contato não encontrado.');
  if (entry.status !== 'open') throw new AppError(409, WHATSAPP_ERROR_CODES.unmatchedResolved, 'Este contato já foi resolvido.');
  const [row] = await rt.ctx.db
    .update(whatsappUnmatched)
    .set({ status: 'ignored', resolvedBy: actorId, resolvedAt: new Date() })
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.id, entry.id)))
    .returning();
  await emitUnmatched(rt, tenantId, 'ignored', row!);
  return row!;
}

/** Media of a stored message (re-fetched from Meta: the URL of the webhook expires in minutes). */
export async function saveInboundMedia(
  rt: WhatsAppRuntime,
  account: WhatsAppAccountRow,
  patientId: string,
  media: NonNullable<WhatsAppStoredContent['media']>,
  type: string,
): Promise<string | null> {
  const creds = credsFor(rt, account);
  if (!creds) return null;
  const gateway = gatewayFor(rt, account);
  try {
    const info = await gateway.getMedia(creds, media.id);
    const data = await gateway.downloadMedia(creds, info.url, rt.ctx.env.UPLOAD_MAX_MB * 1024 * 1024);
    const mime = (info.mimeType ?? media.mime ?? 'application/octet-stream').split(';')[0]!.trim().toLowerCase();
    const file = await rt.ctx.files.save({
      tenantId: account.tenantId,
      uploadedBy: patientId,
      patientId,
      purpose: 'chat.attachment',
      originalName: media.filename?.slice(0, 200) || defaultMediaName(type, mime),
      mime,
      data,
      allowedMimes: CHAT_ATTACHMENT_MIME,
    });
    return file.id;
  } catch (err) {
    rt.ctx.logger.warn(
      { tenantId: account.tenantId, type, code: err instanceof WhatsAppApiError ? err.code : null, status: err instanceof WhatsAppApiError ? err.status : null, err: err instanceof WhatsAppApiError ? undefined : err },
      'whatsapp: inbound media not saved',
    );
    return null;
  }
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
};

export function defaultMediaName(type: string, mime: string): string {
  const label = { image: 'foto', audio: 'audio', video: 'video', document: 'documento', sticker: 'figurinha' }[type] ?? 'arquivo';
  return `whatsapp-${label}.${EXT_BY_MIME[mime] ?? 'bin'}`;
}
