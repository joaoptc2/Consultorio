import { randomUUID } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  AGENDA_ERROR_CODES,
  AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION,
  AGENDA_SOCKET_EVENTS,
  AGENDA_URLS,
  type AgendaGooglePrivacy,
  type AgendaGooglePrivacyAck,
  type AgendaGoogleCalendarDto,
  type AgendaGoogleConnectionStatus,
  type AgendaGoogleLinksBodySchema,
  type AgendaGoogleOverall,
  type AgendaGoogleStatusDto,
  type AgendaGoogleSyncNowResponse,
  type AgendaSettings,
  type AgendaSyncSocketPayload,
  type Role,
  effectiveGooglePrivacy,
  hasPermission,
  isStaffRole,
} from '@jornada/shared';
import type { z } from 'zod';
import type { AuditEntry } from '../../../core/audit/index.js';
import { decrypt, encrypt, randomToken, safeEqual, sha256 } from '../../../core/crypto/index.js';
import { tenantDomains, users } from '../../../core/db/schema.js';
import { AppError, Errors } from '../../../core/http/errors.js';
import type { ModuleContext } from '../../../core/modules/types.js';
import { tenantBaseUrl } from '../../../core/tenancy/theme.js';
import { normalizeHost } from '../../../core/tenancy/resolver.js';
import type { AppointmentService } from '../appointments.js';
import { loadAppointmentView, professionalRef, tenantInfo, tenantUsers } from '../repo.js';
import {
  type AgendaCalendarLinkRow,
  type AgendaGoogleConnectionRow,
  agendaAppointments,
  agendaCalendarLinks,
  agendaExternalEvents,
  agendaGoogleConnections,
  agendaOauthStates,
} from '../schema.js';
import { type GoogleAuth, GoogleApiError, type GoogleCalendarGateway, type GoogleEvent, GOOGLE_SCOPES } from './gateway.js';
import { buildEventInput, eventTimes, ourAppointmentId } from './mapping.js';
import { type GoogleOAuthState, OAUTH_STATE_TTL_SECONDS, signOAuthState, verifyOAuthState } from './state.js';

export const AGENDA_JOBS = {
  push: 'agenda.google.push',
  pull: 'agenda.google.pull',
  watch: 'agenda.google.watch',
  tick: 'agenda.google.tick',
  reminders: 'agenda.reminders',
} as const;

export interface PushJobData {
  tenantId: string;
  appointmentId: string;
}
export interface PullJobData {
  tenantId: string;
  linkId: string;
  full?: boolean;
}
export interface WatchJobData {
  tenantId: string;
  linkId: string;
}

/** Session user acting on the Google settings. */
export interface GoogleActor {
  id: string;
  role: Role;
  name: string;
  isProfessional: boolean;
  /** Session of the request (binds the OAuth flow to the browser that started it). */
  sessionId?: string;
}

type AuditMeta = Pick<AuditEntry, 'tenantId' | 'actorType' | 'actorId' | 'ip'>;
type LinksBody = z.output<typeof AgendaGoogleLinksBodySchema>;

export const WEBHOOK_PATH = '/api/m/agenda/public/google/webhook';
export const CALLBACK_PATH = '/api/m/agenda/public/google/callback';
/** Lifetime requested for watch channels (Google caps it, usually at 7 days). */
const CHANNEL_TTL_SECONDS = 7 * 24 * 3600;
/** Channels expiring sooner than this are renewed by the tick. */
const CHANNEL_RENEW_BEFORE_MS = 24 * 3600_000;
/** Window of a full sync (and of the 410 recovery): events ending from 30 days ago on. */
const FULL_SYNC_DAYS = 30;
const MAX_PUSH_ATTEMPTS = 8;
const PENDING_STALE_MS = 10 * 60_000;
const DAY = 86_400_000;

/** Delay before retry `attempt` (1-based) of a failed push: 1 min doubling, capped at 6 h. */
export function pushBackoffMs(attempt: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

/** User-facing (pt-BR) message for a Google failure, stored in `sync_error` / `last_error`. */
export function googleErrorMessage(err: unknown): string {
  if (err instanceof GoogleApiError) {
    if (err.revoked || err.status === 401) return 'Conexão com o Google expirada ou revogada — conecte a conta novamente.';
    if (err.status === 403) return 'Sem permissão para editar este calendário no Google.';
    if (err.status === 404) return 'Calendário ou evento não encontrado no Google.';
    if (err.status === 429 || err.status >= 500) return 'Google Agenda indisponível no momento — nova tentativa automática.';
    return `Erro do Google Agenda (${err.status}).`;
  }
  if (err instanceof AppError) return err.message;
  return 'Falha inesperada ao sincronizar com o Google Agenda.';
}

class ConnectionUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectionUnavailable';
  }
}

function notConfigured(): AppError {
  return new AppError(503, AGENDA_ERROR_CODES.googleNotConfigured, 'Google Agenda não configurado neste servidor.');
}

function upstream(err: unknown): AppError {
  if (err instanceof ConnectionUnavailable) return new AppError(409, AGENDA_ERROR_CODES.googleNotConnected, err.message);
  if (err instanceof GoogleApiError && (err.revoked || err.status === 401)) {
    return new AppError(409, AGENDA_ERROR_CODES.googleNotConnected, googleErrorMessage(err));
  }
  if (err instanceof AppError) return err;
  return new AppError(502, AGENDA_ERROR_CODES.googleError, googleErrorMessage(err));
}

export type CallbackResult = { kind: 'redirect'; url: string } | { kind: 'invalid'; message: string };

/**
 * Two-way Google Calendar sync: OAuth connections (tokens encrypted with APP_ENCRYPTION_KEY),
 * professional → calendar links, push (app → Google), incremental pull with sync tokens
 * (Google → app), watch channels + webhook, and the 10-minute maintenance tick. With an
 * unconfigured gateway every entry point is a no-op (or 503 for explicit user actions).
 */
export class GoogleSync {
  private appointments: AppointmentService | null = null;

  constructor(
    readonly ctx: ModuleContext,
    readonly gateway: GoogleCalendarGateway,
  ) {}

  attach(appointments: AppointmentService): void {
    this.appointments = appointments;
  }

  private get svc(): AppointmentService {
    if (!this.appointments) throw new Error('GoogleSync used before attach()');
    return this.appointments;
  }

  private get db() {
    return this.ctx.db;
  }

  get configured(): boolean {
    return this.gateway.configured;
  }

  /** Public https address for `events.watch` (same origin as the OAuth redirect); null → polling only. */
  webhookAddress(): string | null {
    const redirect = this.ctx.env.GOOGLE_OAUTH_REDIRECT_URL;
    if (!redirect) return null;
    try {
      const url = new URL(redirect);
      if (url.protocol !== 'https:') return null;
      return `${url.origin}${WEBHOOK_PATH}`;
    } catch {
      return null;
    }
  }

  // ==============================================================================================
  // Hooks used by AppointmentService
  // ==============================================================================================

  /** `pending` when the professional has a calendar linked through an active connection, else `disabled`. */
  async initialSyncState(tenantId: string, professionalId: string | null): Promise<'pending' | 'disabled'> {
    if (!this.configured || !professionalId) return 'disabled';
    const target = await this.targetFor(tenantId, professionalId);
    return target ? 'pending' : 'disabled';
  }

  /** Enqueues the push of an appointment whose `sync_state` is `pending` (never fails the caller). */
  async enqueuePush(tenantId: string, appointmentId: string): Promise<void> {
    if (!this.configured) return;
    try {
      const [row] = await this.db
        .select({ syncState: agendaAppointments.syncState })
        .from(agendaAppointments)
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, appointmentId)))
        .limit(1);
      if (!row || row.syncState !== 'pending') return;
      await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId }, { singletonKey: `${AGENDA_JOBS.push}:${appointmentId}` });
    } catch (err) {
      this.ctx.logger.error({ err, appointmentId }, 'agenda: could not enqueue google push');
    }
  }

  private async enqueuePull(tenantId: string, linkId: string, full = false): Promise<void> {
    await this.ctx.jobs.send<PullJobData>(AGENDA_JOBS.pull, { tenantId, linkId, ...(full ? { full: true } : {}) }, { singletonKey: `${AGENDA_JOBS.pull}:${linkId}` });
  }

  private async enqueueWatch(tenantId: string, linkId: string): Promise<void> {
    if (!this.webhookAddress()) return;
    await this.ctx.jobs.send<WatchJobData>(AGENDA_JOBS.watch, { tenantId, linkId }, { singletonKey: `${AGENDA_JOBS.watch}:${linkId}` });
  }

  // ==============================================================================================
  // Tokens
  // ==============================================================================================

  private key(): Buffer {
    return this.ctx.env.APP_ENCRYPTION_KEY;
  }

  private async loadConnection(tenantId: string, connectionId: string): Promise<AgendaGoogleConnectionRow | null> {
    const [conn] = await this.db
      .select()
      .from(agendaGoogleConnections)
      .where(and(eq(agendaGoogleConnections.tenantId, tenantId), eq(agendaGoogleConnections.id, connectionId)))
      .limit(1);
    return conn ?? null;
  }

  private async markConnection(conn: AgendaGoogleConnectionRow, status: AgendaGoogleConnectionStatus, message: string | null): Promise<void> {
    const now = new Date();
    await this.db
      .update(agendaGoogleConnections)
      .set({ status, lastError: message, lastErrorAt: message ? now : conn.lastErrorAt, ...(status === 'revoked' ? { accessTokenEnc: null, tokenExpiresAt: null } : {}) })
      .where(and(eq(agendaGoogleConnections.tenantId, conn.tenantId), eq(agendaGoogleConnections.id, conn.id)));
    conn.status = status;
    conn.lastError = message;
  }

  /** Valid access token (refreshed and persisted encrypted when it expires within a minute). */
  private async accessFor(conn: AgendaGoogleConnectionRow, forceRefresh = false): Promise<GoogleAuth> {
    if (conn.status === 'revoked') throw new ConnectionUnavailable('Conexão com o Google revogada — conecte a conta novamente.');
    const now = Date.now();
    if (!forceRefresh && conn.accessTokenEnc && conn.tokenExpiresAt && conn.tokenExpiresAt.getTime() > now + 60_000) {
      return { accessToken: decrypt(conn.accessTokenEnc, this.key()) };
    }
    if (!conn.refreshTokenEnc) {
      await this.markConnection(conn, 'revoked', 'Conexão sem autorização offline — conecte a conta novamente.');
      throw new ConnectionUnavailable('Conexão com o Google sem autorização offline — conecte a conta novamente.');
    }
    let tokens;
    try {
      tokens = await this.gateway.refreshAccessToken(decrypt(conn.refreshTokenEnc, this.key()));
    } catch (err) {
      if (err instanceof GoogleApiError && err.revoked) {
        await this.markConnection(conn, 'revoked', googleErrorMessage(err));
        await this.audit(conn.tenantId, 'agenda.google.connection.revoked', 'agenda_google_connection', conn.id, { reason: err.reason });
        throw new ConnectionUnavailable('Conexão com o Google expirada ou revogada — conecte a conta novamente.');
      }
      throw err;
    }
    const accessTokenEnc = encrypt(tokens.accessToken, this.key());
    const refreshTokenEnc = tokens.refreshToken ? encrypt(tokens.refreshToken, this.key()) : conn.refreshTokenEnc;
    const tokenExpiresAt = tokens.expiresAt ?? new Date(now + 3000_000);
    await this.db
      .update(agendaGoogleConnections)
      .set({ accessTokenEnc, refreshTokenEnc, tokenExpiresAt, status: 'active', lastError: null })
      .where(and(eq(agendaGoogleConnections.tenantId, conn.tenantId), eq(agendaGoogleConnections.id, conn.id)));
    Object.assign(conn, { accessTokenEnc, refreshTokenEnc, tokenExpiresAt, status: 'active', lastError: null });
    return { accessToken: tokens.accessToken };
  }

  /** Runs a Calendar call with the connection's token; a 401 refreshes the token and retries once. */
  private async call<T>(conn: AgendaGoogleConnectionRow, fn: (auth: GoogleAuth) => Promise<T>): Promise<T> {
    const auth = await this.accessFor(conn);
    try {
      return await fn(auth);
    } catch (err) {
      if (err instanceof GoogleApiError && err.unauthorized) {
        const fresh = await this.accessFor(conn, true);
        return fn(fresh);
      }
      throw err;
    }
  }

  // ==============================================================================================
  // Links
  // ==============================================================================================

  /** Link + active connection of a professional (null when none or the connection is revoked). */
  private async targetFor(tenantId: string, professionalId: string): Promise<{ link: AgendaCalendarLinkRow; conn: AgendaGoogleConnectionRow } | null> {
    const [row] = await this.db
      .select({ link: agendaCalendarLinks, conn: agendaGoogleConnections })
      .from(agendaCalendarLinks)
      .innerJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
      .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.professionalId, professionalId)))
      .limit(1);
    if (!row || row.conn.status === 'revoked') return null;
    return row;
  }

  private async linkWithConnection(tenantId: string, linkId: string) {
    const [row] = await this.db
      .select({ link: agendaCalendarLinks, conn: agendaGoogleConnections })
      .from(agendaCalendarLinks)
      .innerJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
      .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, linkId)))
      .limit(1);
    return row ?? null;
  }

  /** Connection able to reach a calendar the appointment's event lives in (to delete/patch it after a relink). */
  private async connectionForCalendar(tenantId: string, calendarId: string): Promise<AgendaGoogleConnectionRow | null> {
    const [row] = await this.db
      .select({ conn: agendaGoogleConnections })
      .from(agendaCalendarLinks)
      .innerJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
      .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.googleCalendarId, calendarId), ne(agendaGoogleConnections.status, 'revoked')))
      .limit(1);
    return row?.conn ?? null;
  }

  // ==============================================================================================
  // Push (app → Google)
  // ==============================================================================================

  async runPush(data: PushJobData, now = new Date()): Promise<void> {
    const { tenantId, appointmentId } = data;
    if (!this.configured || !(await this.ctx.modules.isEnabled(tenantId, 'agenda'))) return;
    const view = await loadAppointmentView(this.db, tenantId, appointmentId);
    if (!view) return;
    const row = view.row;
    const a = agendaAppointments;
    const where = and(eq(a.tenantId, tenantId), eq(a.id, row.id));
    const target = row.professionalId ? await this.targetFor(tenantId, row.professionalId) : null;
    const cancelled = row.status === 'cancelled';
    const calendarChanged = !!(row.googleEventId && row.googleCalendarId && target && target.link.googleCalendarId !== row.googleCalendarId);

    try {
      // 1. Remove the mirror event (cancelled, no calendar anymore, or moved to another calendar).
      if (row.googleEventId && row.googleCalendarId && (cancelled || !target || calendarChanged)) {
        const oldCalendarId = row.googleCalendarId;
        const linked =
          target && target.link.googleCalendarId === oldCalendarId ? target.conn : await this.connectionForCalendar(tenantId, oldCalendarId);
        // After a relink the new link's account usually still reaches the old calendar.
        const conn = linked ?? target?.conn ?? null;
        if (!conn) {
          // Calendar unlinked/disconnected: the event stays in Google and the reference is kept, so
          // linking the same calendar again updates it instead of creating a duplicate.
          await this.finishPush(tenantId, row.id, row.revision, 'disabled', now);
          return;
        }
        try {
          await this.call(conn, (auth) => this.gateway.deleteEvent(auth, oldCalendarId, row.googleEventId!));
        } catch (err) {
          const gone = err instanceof GoogleApiError && (err.notFound || err.gone);
          const unreachable = !linked && err instanceof GoogleApiError && err.status === 403;
          if (!gone && !unreachable) throw err;
          if (!linked) this.ctx.logger.warn({ appointmentId, calendarId: oldCalendarId }, 'agenda: old google calendar unreachable, event may be left there');
        }
        await this.db.update(a).set({ googleEventId: null, googleCalendarId: null, googleEtag: null, googleSyncedAt: now }).where(where);
        row.googleEventId = null;
        row.googleCalendarId = null;
      }
      if (cancelled || !target) {
        await this.finishPush(tenantId, row.id, row.revision, cancelled ? 'synced' : 'disabled', now);
        return;
      }

      // 2. Insert or patch the event in the professional's calendar.
      const settings = await this.ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
      const info = await tenantInfo(this.db, tenantId);
      const base = await tenantBaseUrl(this.db, tenantId, this.ctx.env.PUBLIC_BASE_URL_TEMPLATE);
      const input = buildEventInput(view, {
        tenantId,
        clinicName: info.name,
        timeZone: info.timezone,
        privacy: effectiveGooglePrivacy(settings),
        appointmentUrl: base ? `${base}${AGENDA_URLS.staff}?appointment=${row.id}` : null,
      });
      const calendarId = target.link.googleCalendarId;
      let event: GoogleEvent | null = null;
      if (row.googleEventId) {
        try {
          event = await this.call(target.conn, (auth) => this.gateway.patchEvent(auth, calendarId, row.googleEventId!, input));
        } catch (err) {
          if (!(err instanceof GoogleApiError && (err.notFound || err.gone))) throw err;
          event = null; // deleted in Google meanwhile → recreate
        }
      }
      event ??= await this.call(target.conn, (auth) => this.gateway.insertEvent(auth, calendarId, input));
      await this.db
        .update(a)
        .set({ googleEventId: event.id, googleCalendarId: calendarId, googleEtag: event.etag, googleSyncedAt: now })
        .where(where);
      await this.db
        .update(agendaCalendarLinks)
        .set({ lastPushAt: now })
        .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, target.link.id)));
      await this.finishPush(tenantId, row.id, row.revision, 'synced', now);
    } catch (err) {
      const attempts = row.syncAttempts + 1;
      const message = err instanceof ConnectionUnavailable ? err.message : googleErrorMessage(err);
      this.ctx.logger.warn({ err, appointmentId, attempts }, 'agenda: google push failed');
      await this.db
        .update(a)
        .set({
          syncState: 'error',
          syncError: message,
          syncAttempts: attempts,
          syncNextAt: attempts >= MAX_PUSH_ATTEMPTS ? null : new Date(now.getTime() + pushBackoffMs(attempts)),
        })
        .where(where);
      if (row.syncState !== 'error') await this.emitSync(tenantId);
    }
  }

  /** Marks the push done unless the appointment changed meanwhile (its own push job is then queued). */
  private async finishPush(tenantId: string, id: string, revision: number, state: 'synced' | 'disabled', _now: Date): Promise<void> {
    const a = agendaAppointments;
    const [before] = await this.db.select({ syncState: a.syncState }).from(a).where(and(eq(a.tenantId, tenantId), eq(a.id, id))).limit(1);
    await this.db
      .update(a)
      .set({ syncState: state, syncError: null, syncAttempts: 0, syncNextAt: null })
      .where(and(eq(a.tenantId, tenantId), eq(a.id, id), eq(a.revision, revision)));
    if (before?.syncState === 'error') await this.emitSync(tenantId);
  }

  // ==============================================================================================
  // Pull (Google → app)
  // ==============================================================================================

  async runPull(data: PullJobData, now = new Date()): Promise<void> {
    const { tenantId, linkId } = data;
    if (!this.configured || !(await this.ctx.modules.isEnabled(tenantId, 'agenda'))) return;
    const found = await this.linkWithConnection(tenantId, linkId);
    if (!found) return;
    const { link, conn } = found;
    if (conn.status === 'revoked') return;
    const settings = await this.ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
    const { timezone } = await tenantInfo(this.db, tenantId);
    const timeMin = new Date(now.getTime() - FULL_SYNC_DAYS * DAY);
    let full = data.full === true || !link.syncToken;
    const hadError = link.lastError !== null;
    // External ("Ocupado") blocks added/changed/removed: the team grid refreshes them via `agenda:sync`.
    let externalChanged = false;

    try {
      let syncToken: string | null = null;
      let seen = new Set<string>();
      for (let attempt = 0; attempt < 2; attempt++) {
        seen = new Set<string>();
        try {
          syncToken = await this.listAll(conn, link, full ? { timeMin: timeMin.toISOString() } : { syncToken: link.syncToken }, async (event) => {
            if (full) seen.add(event.id);
            const result = await this.applyEvent(tenantId, link, event, { timezone, privacy: effectiveGooglePrivacy(settings), now });
            if (result === 'external' || result === 'external_removed') externalChanged = true;
          });
          break;
        } catch (err) {
          if (!full && err instanceof GoogleApiError && err.gone) {
            this.ctx.logger.info({ linkId }, 'agenda: google sync token expired → full resync');
            full = true;
            continue;
          }
          throw err;
        }
      }
      if (full) {
        // Full sync: external events of this calendar not returned anymore were deleted in Google.
        const e = agendaExternalEvents;
        const stale = and(eq(e.tenantId, tenantId), eq(e.calendarLinkId, link.id), gte(e.endsAt, timeMin));
        const removed = await this.db
          .delete(e)
          .where(seen.size > 0 ? and(stale, notInArray(e.googleEventId, [...seen])) : stale)
          .returning({ id: e.id });
        if (removed.length > 0) externalChanged = true;
      }
      await this.db
        .update(agendaCalendarLinks)
        .set({ syncToken, lastPullAt: now, ...(full ? { lastFullSyncAt: now } : {}), lastError: null })
        .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, link.id)));
      if (hadError || externalChanged) await this.emitSync(tenantId);
    } catch (err) {
      const message = err instanceof ConnectionUnavailable ? err.message : googleErrorMessage(err);
      this.ctx.logger.warn({ err, linkId }, 'agenda: google pull failed');
      await this.db
        .update(agendaCalendarLinks)
        .set({ lastError: message, lastErrorAt: now })
        .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, link.id)));
      if (!hadError) await this.emitSync(tenantId);
    }
  }

  /** Walks every page of `events.list`, returning the final `nextSyncToken`. */
  private async listAll(
    conn: AgendaGoogleConnectionRow,
    link: AgendaCalendarLinkRow,
    query: { syncToken?: string | null; timeMin?: string },
    onEvent: (event: GoogleEvent) => Promise<void>,
  ): Promise<string | null> {
    let pageToken: string | null = null;
    for (let page = 0; page < 200; page++) {
      const result = await this.call(conn, (auth) => this.gateway.listEvents(auth, link.googleCalendarId, { ...query, pageToken }));
      for (const event of result.items) await onEvent(event);
      if (!result.nextPageToken) return result.nextSyncToken;
      pageToken = result.nextPageToken;
    }
    throw new Error('agenda: too many pages in google events.list');
  }

  /**
   * One event from Google. Ours (private `jrTenant` = this tenant + `jrAppointment`): same etag →
   * ignored (our own write coming back); cancelled → appointment cancelled; new times → appointment
   * moved. Anything else is an external event ("Ocupado") when the link imports them.
   */
  async applyEvent(
    tenantId: string,
    link: AgendaCalendarLinkRow,
    event: GoogleEvent,
    opts: { timezone: string; privacy: AgendaSettings['googleEventPrivacy']; now: Date },
  ): Promise<'ignored' | 'moved' | 'cancelled' | 'etag' | 'external' | 'external_removed'> {
    const appointmentId = ourAppointmentId(event, tenantId);
    if (appointmentId) {
      const a = agendaAppointments;
      const [row] = await this.db.select().from(a).where(and(eq(a.tenantId, tenantId), eq(a.id, appointmentId))).limit(1);
      // Unknown/stale copy of one of our events (e.g. before a relink): never imported as external.
      if (!row || row.googleEventId !== event.id) return 'ignored';
      if (event.etag && event.etag === row.googleEtag) return 'ignored';
      if (event.status === 'cancelled') {
        if (row.status === 'cancelled') {
          await this.db.update(a).set({ googleEventId: null, googleCalendarId: null, googleEtag: null }).where(and(eq(a.tenantId, tenantId), eq(a.id, row.id)));
          return 'ignored';
        }
        await this.svc.applyGoogleCancel(tenantId, row, opts.now);
        return 'cancelled';
      }
      if (row.status === 'cancelled') return 'ignored'; // our delete is queued
      const times = eventTimes(event, opts.timezone);
      if (times && (times.start.getTime() !== row.startsAt.getTime() || times.end.getTime() !== row.endsAt.getTime())) {
        await this.svc.applyGoogleMove(tenantId, row, times.start, times.end, event.etag, opts.now);
        return 'moved';
      }
      await this.db.update(a).set({ googleEtag: event.etag, googleSyncedAt: opts.now }).where(and(eq(a.tenantId, tenantId), eq(a.id, row.id)));
      return 'etag';
    }

    const e = agendaExternalEvents;
    const whereEvent = and(eq(e.tenantId, tenantId), eq(e.calendarLinkId, link.id), eq(e.googleEventId, event.id));
    if (!link.importExternal || event.status === 'cancelled' || event.transparency === 'transparent') {
      const removed = await this.db.delete(e).where(whereEvent).returning({ id: e.id });
      return removed.length > 0 ? 'external_removed' : 'ignored';
    }
    const times = eventTimes(event, opts.timezone);
    if (!times) return 'ignored';
    const values = {
      title: opts.privacy === 'full' ? (event.summary?.trim().slice(0, 200) || null) : null,
      startsAt: times.start,
      endsAt: times.end,
      allDay: times.allDay,
      status: event.status === 'tentative' ? 'tentative' : 'confirmed',
      googleEtag: event.etag,
    };
    await this.db
      .insert(e)
      .values({ tenantId, calendarLinkId: link.id, professionalId: link.professionalId, googleEventId: event.id, ...values })
      .onConflictDoUpdate({ target: [e.calendarLinkId, e.googleEventId], set: { ...values, professionalId: link.professionalId } });
    return 'external';
  }

  // ==============================================================================================
  // Watch channels + webhook
  // ==============================================================================================

  async runWatch(data: WatchJobData, now = new Date()): Promise<void> {
    const { tenantId, linkId } = data;
    const address = this.webhookAddress();
    if (!this.configured || !address || !(await this.ctx.modules.isEnabled(tenantId, 'agenda'))) return;
    const found = await this.linkWithConnection(tenantId, linkId);
    if (!found || found.conn.status === 'revoked') return;
    const { link, conn } = found;
    const channelId = randomUUID();
    const token = randomToken(24);
    try {
      const result = await this.call(conn, (auth) =>
        this.gateway.watchEvents(auth, link.googleCalendarId, { channelId, token, address, ttlSeconds: CHANNEL_TTL_SECONDS }),
      );
      await this.db
        .update(agendaCalendarLinks)
        .set({
          channelId,
          channelResourceId: result.resourceId,
          channelToken: sha256(token),
          channelExpiresAt: result.expiration ?? new Date(now.getTime() + CHANNEL_TTL_SECONDS * 1000),
        })
        .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, link.id)));
      if (link.channelId && link.channelResourceId) await this.stopChannelQuietly(conn, link.channelId, link.channelResourceId);
    } catch (err) {
      this.ctx.logger.warn({ err, linkId }, 'agenda: google watch failed (polling continues)');
    }
  }

  private async stopChannelQuietly(conn: AgendaGoogleConnectionRow, channelId: string, resourceId: string): Promise<void> {
    try {
      await this.call(conn, (auth) => this.gateway.stopChannel(auth, channelId, resourceId));
    } catch (err) {
      this.ctx.logger.info({ err, channelId }, 'agenda: could not stop google channel');
    }
  }

  /**
   * `POST /public/google/webhook`. Google identifies the channel in headers; the link is found by
   * its unique channel id (the only lookup without tenant filter — the channel id IS the tenant
   * resolution here) and the token is compared with the stored hash. Answers fast: the pull runs in
   * a job.
   */
  async handleWebhook(headers: { channelId?: string; token?: string; resourceId?: string; resourceState?: string }): Promise<number> {
    if (!headers.channelId || headers.channelId.length > 200) return 400;
    const [link] = await this.db
      .select({
        id: agendaCalendarLinks.id,
        tenantId: agendaCalendarLinks.tenantId,
        channelToken: agendaCalendarLinks.channelToken,
        channelResourceId: agendaCalendarLinks.channelResourceId,
      })
      .from(agendaCalendarLinks)
      .where(eq(agendaCalendarLinks.channelId, headers.channelId))
      .limit(1);
    if (!link) return 404;
    if (!headers.token || !link.channelToken || !safeEqual(sha256(headers.token), link.channelToken)) return 403;
    if (headers.resourceId && link.channelResourceId && headers.resourceId !== link.channelResourceId) return 403;
    if (headers.resourceState === 'sync') return 200;
    if (!this.configured || !(await this.ctx.modules.isEnabled(link.tenantId, 'agenda'))) return 200;
    try {
      await this.enqueuePull(link.tenantId, link.id);
    } catch (err) {
      this.ctx.logger.error({ err, linkId: link.id }, 'agenda: could not enqueue pull from webhook');
    }
    return 200;
  }

  // ==============================================================================================
  // Tick (cron every 10 minutes)
  // ==============================================================================================

  async runTick(now = new Date()): Promise<{ pulls: number; watches: number; pushes: number }> {
    const result = { pulls: 0, watches: 0, pushes: 0 };
    const tenantIds = await this.ctx.modules.enabledTenants('agenda');
    for (const tenantId of tenantIds) {
      try {
        await this.db.delete(agendaOauthStates).where(and(eq(agendaOauthStates.tenantId, tenantId), lt(agendaOauthStates.expiresAt, now)));
        await this.db
          .delete(agendaExternalEvents)
          .where(and(eq(agendaExternalEvents.tenantId, tenantId), lt(agendaExternalEvents.endsAt, new Date(now.getTime() - 60 * DAY))));
        if (!this.configured) continue;
        const links = await this.db
          .select({ link: agendaCalendarLinks })
          .from(agendaCalendarLinks)
          .innerJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
          .where(and(eq(agendaCalendarLinks.tenantId, tenantId), ne(agendaGoogleConnections.status, 'revoked')));
        const webhook = this.webhookAddress();
        for (const { link } of links) {
          await this.enqueuePull(tenantId, link.id);
          result.pulls++;
          if (webhook && (!link.channelId || !link.channelExpiresAt || link.channelExpiresAt.getTime() - now.getTime() < CHANNEL_RENEW_BEFORE_MS)) {
            await this.enqueueWatch(tenantId, link.id);
            result.watches++;
          }
        }
        const a = agendaAppointments;
        const retry = await this.db
          .select({ id: a.id })
          .from(a)
          .where(
            and(
              eq(a.tenantId, tenantId),
              or(
                and(eq(a.syncState, 'error'), isNotNull(a.syncNextAt), lte(a.syncNextAt, now)),
                and(eq(a.syncState, 'pending'), lt(a.updatedAt, new Date(now.getTime() - PENDING_STALE_MS))),
              ),
            ),
          )
          .orderBy(asc(a.startsAt))
          .limit(200);
        for (const { id } of retry) {
          await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId: id }, { singletonKey: `${AGENDA_JOBS.push}:${id}` });
          result.pushes++;
        }
      } catch (err) {
        this.ctx.logger.error({ err, tenantId }, 'agenda: google tick failed for tenant');
      }
    }
    return result;
  }

  // ==============================================================================================
  // OAuth connect
  // ==============================================================================================

  canConnect(actor: GoogleActor): boolean {
    return hasPermission(actor.role, 'agenda.manage') || (isStaffRole(actor.role) && actor.isProfessional);
  }

  async startConnect(tenantId: string, actor: GoogleActor, returnBase: string, audit: AuditMeta, now = new Date()): Promise<string> {
    if (!this.configured) throw notConfigured();
    if (!this.canConnect(actor)) throw Errors.forbidden('Apenas a gestão da clínica ou profissionais podem conectar o Google Agenda.');
    const nonce = randomToken(16);
    await this.db.insert(agendaOauthStates).values({
      tenantId,
      userId: actor.id,
      nonceHash: sha256(nonce),
      expiresAt: new Date(now.getTime() + OAUTH_STATE_TTL_SECONDS * 1000),
    });
    if (!actor.sessionId) throw Errors.unauthenticated();
    const state = await signOAuthState({ tenantId, userId: actor.id, returnBase, nonce, sessionId: actor.sessionId }, this.ctx.env.JWT_SECRET, now);
    await this.ctx.audit.log({ ...audit, action: 'agenda.google.connect_started', entity: 'agenda_google_connection', entityId: null });
    return this.gateway.authUrl(state);
  }

  /** Origin to send the browser back to: the signed one when it is still a domain of the tenant. */
  private async safeReturnBase(tenantId: string, returnBase: string): Promise<string | null> {
    try {
      const url = new URL(returnBase);
      const host = normalizeHost(url.host);
      if (host && (url.protocol === 'https:' || url.protocol === 'http:')) {
        const [match] = await this.db
          .select({ id: tenantDomains.id })
          .from(tenantDomains)
          .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.domain, host)))
          .limit(1);
        if (match) return url.origin;
      }
    } catch {
      // fall through
    }
    return tenantBaseUrl(this.db, tenantId, this.ctx.env.PUBLIC_BASE_URL_TEMPLATE);
  }

  /**
   * OAuth redirect URI (platform host, no session there). It never exchanges the code itself: the
   * browser is sent back to the clinic's settings page with `google=finish&code&state`, and the
   * page posts them to {@link finishConnect} with its session (SEC-9: a consent link forwarded to
   * someone else cannot link that person's Google account to the user who started the flow).
   */
  async handleCallback(query: { code?: string; state?: string; error?: string }, now = new Date()): Promise<CallbackResult> {
    const invalid = (message: string): CallbackResult => ({ kind: 'invalid', message });
    if (!this.configured) return invalid('O Google Agenda não está configurado neste servidor.');
    const state = query.state ? await verifyOAuthState(query.state, this.ctx.env.JWT_SECRET, now) : null;
    if (!state) return invalid('Link de autorização inválido ou expirado. Volte ao app e tente conectar novamente.');
    if (!(await this.findOAuthState(state, now))) {
      return invalid('Este link de autorização já foi usado ou expirou. Volte ao app e tente conectar novamente.');
    }
    const base = await this.safeReturnBase(state.tenantId, state.returnBase);
    if (!base) return invalid('Clínica sem endereço configurado.');
    const settings = `${base}${AGENDA_URLS.settings}`;
    const fail = async (reason: string): Promise<CallbackResult> => {
      await this.consumeOAuthState(state, now);
      return { kind: 'redirect', url: `${settings}?google=error&reason=${encodeURIComponent(reason)}` };
    };
    if (query.error) return fail(query.error === 'access_denied' ? 'access_denied' : 'oauth_error');
    if (!query.code) return fail('oauth_error');
    if (!(await this.ctx.modules.isEnabled(state.tenantId, 'agenda'))) return fail('module_disabled');
    const params = new URLSearchParams({ google: 'finish', code: query.code, state: query.state! });
    return { kind: 'redirect', url: `${settings}?${params.toString()}` };
  }

  private async findOAuthState(state: GoogleOAuthState, now: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: agendaOauthStates.id })
      .from(agendaOauthStates)
      .where(
        and(
          eq(agendaOauthStates.tenantId, state.tenantId),
          eq(agendaOauthStates.userId, state.userId),
          eq(agendaOauthStates.nonceHash, sha256(state.nonce)),
          gte(agendaOauthStates.expiresAt, now),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Single use: true only for the request that deleted the nonce row. */
  private async consumeOAuthState(state: GoogleOAuthState, now: Date): Promise<boolean> {
    const consumed = await this.db
      .delete(agendaOauthStates)
      .where(
        and(
          eq(agendaOauthStates.tenantId, state.tenantId),
          eq(agendaOauthStates.userId, state.userId),
          eq(agendaOauthStates.nonceHash, sha256(state.nonce)),
          gte(agendaOauthStates.expiresAt, now),
        ),
      )
      .returning({ id: agendaOauthStates.id });
    return consumed.length > 0;
  }

  /**
   * Finishes the flow from the clinic app: only the very session that called {@link startConnect}
   * may exchange the code. Anything else (another browser, another user, logged out and back in) is
   * refused, audited, and the flow is closed.
   */
  async finishConnect(
    tenantId: string,
    actor: GoogleActor,
    body: { code: string; state: string },
    audit: AuditMeta,
    now = new Date(),
  ): Promise<{ result: 'connected' | 'error'; reason: string | null }> {
    if (!this.configured) throw notConfigured();
    const fail = (reason: string) => ({ result: 'error' as const, reason });
    const state = await verifyOAuthState(body.state, this.ctx.env.JWT_SECRET, now);
    if (!state || state.tenantId !== tenantId) return fail('expired');
    if (state.userId !== actor.id || state.sessionId !== actor.sessionId) {
      await this.consumeOAuthState(state, now);
      await this.ctx.audit.log({
        ...audit,
        action: 'agenda.google.connect_rejected',
        entity: 'agenda_google_connection',
        entityId: null,
        metadata: { reason: 'session_mismatch', startedBy: state.userId },
      });
      return fail('session_mismatch');
    }
    if (!(await this.consumeOAuthState(state, now))) return fail('expired');
    if (!(await this.ctx.modules.isEnabled(state.tenantId, 'agenda'))) return fail('module_disabled');
    const [user] = await tenantUsers(this.db, state.tenantId, [state.userId]);
    if (!user || user.status !== 'active' || !this.canConnect({ id: user.id, role: user.role as Role, name: user.name, isProfessional: user.isProfessional })) {
      return fail('forbidden');
    }
    const query = { code: body.code };
    let tokens;
    try {
      tokens = await this.gateway.exchangeCode(query.code);
    } catch (err) {
      this.ctx.logger.warn({ err }, 'agenda: google code exchange failed');
      return fail('exchange_failed');
    }
    if (tokens.scopes.length > 0 && !tokens.scopes.includes(GOOGLE_SCOPES[0])) return fail('missing_scopes');

    let calendars;
    try {
      calendars = await this.gateway.listCalendars({ accessToken: tokens.accessToken });
    } catch (err) {
      this.ctx.logger.warn({ err }, 'agenda: google calendar list failed after connect');
      return fail(err instanceof GoogleApiError && err.status === 403 ? 'missing_scopes' : 'exchange_failed');
    }
    const primary = calendars.find((c) => c.primary) ?? null;
    const email = primary?.id ?? null;

    const c = agendaGoogleConnections;
    const [existing] = await this.db
      .select()
      .from(c)
      .where(and(eq(c.tenantId, state.tenantId), eq(c.ownerUserId, user.id), email ? eq(c.googleEmail, email) : isNull(c.googleEmail)))
      .limit(1);
    if (!tokens.refreshToken && !existing?.refreshTokenEnc) return fail('no_refresh_token');
    const values = {
      accessTokenEnc: encrypt(tokens.accessToken, this.key()),
      refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken, this.key()) : existing!.refreshTokenEnc,
      tokenExpiresAt: tokens.expiresAt ?? new Date(now.getTime() + 3000_000),
      scopes: tokens.scopes.join(' ') || null,
      status: 'active' as const,
      lastError: null,
      lastErrorAt: null,
    };
    let connectionId: string;
    if (existing) {
      await this.db.update(c).set(values).where(and(eq(c.tenantId, state.tenantId), eq(c.id, existing.id)));
      connectionId = existing.id;
    } else {
      const [created] = await this.db
        .insert(c)
        .values({ tenantId: state.tenantId, ownerUserId: user.id, googleEmail: email, ...values })
        .returning({ id: c.id });
      connectionId = created!.id;
    }

    // A professional connecting their own account gets the primary calendar linked right away.
    if (user.isProfessional && isStaffRole(user.role) && primary && ['owner', 'writer'].includes(primary.accessRole)) {
      const [hasLink] = await this.db
        .select({ id: agendaCalendarLinks.id })
        .from(agendaCalendarLinks)
        .where(and(eq(agendaCalendarLinks.tenantId, state.tenantId), eq(agendaCalendarLinks.professionalId, user.id)))
        .limit(1);
      if (!hasLink) {
        const [link] = await this.db
          .insert(agendaCalendarLinks)
          .values({ tenantId: state.tenantId, professionalId: user.id, connectionId, googleCalendarId: primary.id, googleCalendarName: primary.summary })
          .returning();
        await this.afterLink(state.tenantId, link!, now);
      }
    }
    await this.ctx.audit.log({
      tenantId: state.tenantId,
      actorType: 'user',
      actorId: user.id,
      action: 'agenda.google.connected',
      entity: 'agenda_google_connection',
      entityId: connectionId,
      metadata: { googleEmail: email, reconnected: !!existing },
    });
    await this.emitSync(state.tenantId);
    return { result: 'connected', reason: null };
  }

  // ==============================================================================================
  // Status, calendars, links, disconnect, sync now
  // ==============================================================================================

  async status(tenantId: string, actor: GoogleActor, now = new Date()): Promise<AgendaGoogleStatusDto> {
    const settings = await this.ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
    const canManage = hasPermission(actor.role, 'agenda.manage');
    const connections = await this.db
      .select({ conn: agendaGoogleConnections, ownerName: users.name })
      .from(agendaGoogleConnections)
      .leftJoin(users, and(eq(users.id, agendaGoogleConnections.ownerUserId), eq(users.tenantId, tenantId)))
      .where(eq(agendaGoogleConnections.tenantId, tenantId))
      .orderBy(asc(agendaGoogleConnections.createdAt));
    const links = await this.db
      .select({ link: agendaCalendarLinks, name: users.name, jobTitle: users.jobTitle, color: users.color })
      .from(agendaCalendarLinks)
      .innerJoin(users, and(eq(users.id, agendaCalendarLinks.professionalId), eq(users.tenantId, tenantId)))
      .where(eq(agendaCalendarLinks.tenantId, tenantId))
      .orderBy(asc(users.name));
    const counts = await this.syncCounts(tenantId);
    const overall = this.overallOf(
      connections.map((x) => x.conn),
      links.map((x) => x.link),
      counts,
    );
    let lastSyncAt: Date | null = null;
    for (const { link } of links) {
      for (const d of [link.lastPullAt, link.lastPushAt]) if (d && (!lastSyncAt || d > lastSyncAt)) lastSyncAt = d;
    }
    return {
      configured: this.configured,
      webhookEnabled: this.configured && this.webhookAddress() !== null,
      canManage,
      canConnect: this.configured && this.canConnect(actor),
      overall,
      lastSyncAt: lastSyncAt?.toISOString() ?? null,
      pendingCount: counts.pending,
      errorCount: counts.error,
      privacy: effectiveGooglePrivacy(settings),
      privacyRequested: settings.googleEventPrivacy,
      privacyAck: settings.googleEventPrivacyAck ?? null,
      connections: connections.map(({ conn, ownerName }) => ({
        id: conn.id,
        googleEmail: conn.googleEmail,
        status: conn.status as AgendaGoogleConnectionStatus,
        lastError: conn.lastError,
        owner: conn.ownerUserId && ownerName ? { id: conn.ownerUserId, name: ownerName } : null,
        canManage: canManage || conn.ownerUserId === actor.id,
        createdAt: conn.createdAt.toISOString(),
      })),
      links: links.map(({ link, name, jobTitle, color }) => ({
        id: link.id,
        professional: professionalRef({ id: link.professionalId, name, jobTitle, color }),
        connectionId: link.connectionId,
        calendarId: link.googleCalendarId,
        calendarName: link.googleCalendarName,
        importExternal: link.importExternal,
        state: link.lastError ? ('error' as const) : link.lastPullAt ? ('ok' as const) : ('pending' as const),
        lastError: link.lastError,
        lastPullAt: link.lastPullAt?.toISOString() ?? null,
        lastPushAt: link.lastPushAt?.toISOString() ?? null,
        channelActive: !!(link.channelId && link.channelExpiresAt && link.channelExpiresAt.getTime() > now.getTime()),
        channelExpiresAt: link.channelExpiresAt?.toISOString() ?? null,
      })),
    };
  }

  private async syncCounts(tenantId: string): Promise<{ pending: number; error: number }> {
    const a = agendaAppointments;
    const rows = await this.db
      .select({ state: a.syncState, n: sql<number>`count(*)::int` })
      .from(a)
      .where(and(eq(a.tenantId, tenantId), inArray(a.syncState, ['pending', 'error'])))
      .groupBy(a.syncState);
    return { pending: rows.find((r) => r.state === 'pending')?.n ?? 0, error: rows.find((r) => r.state === 'error')?.n ?? 0 };
  }

  private overallOf(conns: AgendaGoogleConnectionRow[], links: AgendaCalendarLinkRow[], counts: { pending: number; error: number }): AgendaGoogleOverall {
    if (!this.configured) return 'not_configured';
    if (conns.length === 0 || links.length === 0) return 'not_connected';
    const linkedConnIds = new Set(links.map((l) => l.connectionId));
    if (conns.some((c) => linkedConnIds.has(c.id) && c.status !== 'active') || links.some((l) => l.lastError) || counts.error > 0) return 'error';
    if (counts.pending > 0 || links.some((l) => !l.lastPullAt)) return 'syncing';
    return 'synced';
  }

  /** Realtime `agenda:sync` with the overall state (staff header chip). */
  async emitSync(tenantId: string): Promise<void> {
    try {
      const conns = await this.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.tenantId, tenantId));
      const links = await this.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.tenantId, tenantId));
      const payload: AgendaSyncSocketPayload = { overall: this.overallOf(conns, links, await this.syncCounts(tenantId)) };
      this.ctx.realtime.toStaff(tenantId, AGENDA_SOCKET_EVENTS.sync, payload);
    } catch (err) {
      this.ctx.logger.warn({ err }, 'agenda: could not emit sync state');
    }
  }

  private async manageableConnection(tenantId: string, actor: GoogleActor, connectionId: string): Promise<AgendaGoogleConnectionRow> {
    const conn = await this.loadConnection(tenantId, connectionId);
    if (!conn) throw Errors.notFound('Conexão com o Google não encontrada.');
    if (!hasPermission(actor.role, 'agenda.manage') && conn.ownerUserId !== actor.id) {
      throw Errors.forbidden('Você só pode gerenciar a sua própria conexão com o Google.');
    }
    return conn;
  }

  async calendars(tenantId: string, actor: GoogleActor, connectionId: string): Promise<AgendaGoogleCalendarDto[]> {
    if (!this.configured) throw notConfigured();
    const conn = await this.manageableConnection(tenantId, actor, connectionId);
    let list;
    try {
      list = await this.call(conn, (auth) => this.gateway.listCalendars(auth));
    } catch (err) {
      throw upstream(err);
    }
    const links = await this.db
      .select({ professionalId: agendaCalendarLinks.professionalId, calendarId: agendaCalendarLinks.googleCalendarId })
      .from(agendaCalendarLinks)
      .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.connectionId, conn.id)));
    return list
      .map((cal) => ({
        id: cal.id,
        name: cal.summary,
        primary: cal.primary,
        accessRole: cal.accessRole,
        timeZone: cal.timeZone,
        linkedProfessionalId: links.find((l) => l.calendarId === cal.id)?.professionalId ?? null,
      }))
      .sort((x, y) => Number(y.primary) - Number(x.primary) || x.name.localeCompare(y.name, 'pt-BR'));
  }

  async updateLinks(tenantId: string, actor: GoogleActor, body: LinksBody, audit: AuditMeta, now = new Date()): Promise<void> {
    if (!this.configured) throw notConfigured();
    const canManage = hasPermission(actor.role, 'agenda.manage');
    const changes: Record<string, unknown>[] = [];
    for (const [index, item] of body.links.entries()) {
      const path = `body.links.${index}`;
      if (!canManage && item.professionalId !== actor.id) throw Errors.forbidden('Você só pode ligar o seu próprio calendário.');
      await this.svc.assertProfessional(tenantId, item.professionalId, `${path}.professionalId`);
      const [current] = await this.db
        .select()
        .from(agendaCalendarLinks)
        .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.professionalId, item.professionalId)))
        .limit(1);

      if (item.calendarId === null) {
        if (current) await this.removeLink(tenantId, current);
        changes.push({ professionalId: item.professionalId, calendarId: null });
        continue;
      }

      let connectionId = item.connectionId ?? current?.connectionId ?? null;
      if (!connectionId) {
        const own = await this.db
          .select({ id: agendaGoogleConnections.id })
          .from(agendaGoogleConnections)
          .where(and(eq(agendaGoogleConnections.tenantId, tenantId), eq(agendaGoogleConnections.ownerUserId, actor.id), eq(agendaGoogleConnections.status, 'active')));
        if (own.length !== 1) throw Errors.validation('Verifique os dados informados.', [{ path: `${path}.connectionId`, message: 'Escolha a conta do Google.' }]);
        connectionId = own[0]!.id;
      }
      const conn = await this.manageableConnection(tenantId, actor, connectionId);
      if (conn.status === 'revoked') throw new AppError(409, AGENDA_ERROR_CODES.googleNotConnected, 'Conexão com o Google revogada — conecte a conta novamente.');
      let list;
      try {
        list = await this.call(conn, (auth) => this.gateway.listCalendars(auth));
      } catch (err) {
        throw upstream(err);
      }
      const cal = list.find((c) => c.id === item.calendarId);
      if (!cal || !['owner', 'writer'].includes(cal.accessRole)) {
        throw Errors.validation('Verifique os dados informados.', [
          { path: `${path}.calendarId`, message: cal ? 'Sem permissão de edição neste calendário.' : 'Calendário não encontrado nesta conta.' },
        ]);
      }
      const calendarName = item.calendarName ?? cal.summary;
      const importExternal = item.importExternal ?? current?.importExternal ?? true;
      let link: AgendaCalendarLinkRow;
      if (current) {
        const moved = current.googleCalendarId !== cal.id || current.connectionId !== conn.id;
        if (moved) {
          if (current.channelId && current.channelResourceId) {
            const oldConn = await this.loadConnection(tenantId, current.connectionId);
            if (oldConn && oldConn.status !== 'revoked') await this.stopChannelQuietly(oldConn, current.channelId, current.channelResourceId);
          }
          await this.db.delete(agendaExternalEvents).where(and(eq(agendaExternalEvents.tenantId, tenantId), eq(agendaExternalEvents.calendarLinkId, current.id)));
        } else if (current.importExternal && !importExternal) {
          await this.db.delete(agendaExternalEvents).where(and(eq(agendaExternalEvents.tenantId, tenantId), eq(agendaExternalEvents.calendarLinkId, current.id)));
        }
        const [updated] = await this.db
          .update(agendaCalendarLinks)
          .set({
            connectionId: conn.id,
            googleCalendarId: cal.id,
            googleCalendarName: calendarName,
            importExternal,
            ...(moved
              ? { syncToken: null, channelId: null, channelResourceId: null, channelToken: null, channelExpiresAt: null, lastPullAt: null, lastError: null, lastErrorAt: null }
              : {}),
            ...(!current.importExternal && importExternal ? { syncToken: null } : {}),
          })
          .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, current.id)))
          .returning();
        link = updated!;
        if (!moved && importExternal === current.importExternal && calendarName === current.googleCalendarName) {
          changes.push({ professionalId: item.professionalId, calendarId: cal.id, unchanged: true });
          continue;
        }
      } else {
        const [created] = await this.db
          .insert(agendaCalendarLinks)
          .values({ tenantId, professionalId: item.professionalId, connectionId: conn.id, googleCalendarId: cal.id, googleCalendarName: calendarName, importExternal })
          .returning();
        link = created!;
      }
      changes.push({ professionalId: item.professionalId, calendarId: cal.id, connectionId: conn.id, importExternal });
      await this.afterLink(tenantId, link, now);
    }
    await this.ctx.audit.log({ ...audit, action: 'agenda.google.links_updated', entity: 'agenda_calendar_link', entityId: null, metadata: { changes } });
    await this.emitSync(tenantId);
  }

  /** New/changed link: full pull, watch channel and push of the professional's upcoming appointments. */
  private async afterLink(tenantId: string, link: AgendaCalendarLinkRow, now: Date): Promise<void> {
    await this.enqueuePull(tenantId, link.id, true);
    await this.enqueueWatch(tenantId, link.id);
    const a = agendaAppointments;
    const upcoming = await this.db
      .update(a)
      .set({ syncState: 'pending', syncError: null, syncAttempts: 0, syncNextAt: null })
      .where(and(eq(a.tenantId, tenantId), eq(a.professionalId, link.professionalId), ne(a.status, 'cancelled'), gte(a.endsAt, now)))
      .returning({ id: a.id });
    for (const { id } of upcoming) {
      await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId: id }, { singletonKey: `${AGENDA_JOBS.push}:${id}` });
    }
  }

  /** Unlink: stops the channel; events already in Google stay there (relinking the same calendar reuses them). */
  private async removeLink(tenantId: string, link: AgendaCalendarLinkRow): Promise<void> {
    if (link.channelId && link.channelResourceId) {
      const conn = await this.loadConnection(tenantId, link.connectionId);
      if (conn && conn.status !== 'revoked') await this.stopChannelQuietly(conn, link.channelId, link.channelResourceId);
    }
    await this.db.delete(agendaCalendarLinks).where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.id, link.id)));
    await this.db
      .update(agendaAppointments)
      .set({ syncState: 'disabled', syncError: null, syncAttempts: 0, syncNextAt: null })
      .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.professionalId, link.professionalId), inArray(agendaAppointments.syncState, ['pending', 'error'])));
  }

  async disconnect(tenantId: string, actor: GoogleActor, connectionId: string, audit: AuditMeta): Promise<void> {
    const conn = await this.manageableConnection(tenantId, actor, connectionId);
    const links = await this.db
      .select()
      .from(agendaCalendarLinks)
      .where(and(eq(agendaCalendarLinks.tenantId, tenantId), eq(agendaCalendarLinks.connectionId, conn.id)));
    if (this.configured && conn.status !== 'revoked') {
      for (const link of links) {
        if (link.channelId && link.channelResourceId) await this.stopChannelQuietly(conn, link.channelId, link.channelResourceId);
      }
      if (conn.refreshTokenEnc) {
        try {
          await this.gateway.revokeToken(decrypt(conn.refreshTokenEnc, this.key()));
        } catch (err) {
          this.ctx.logger.info({ err }, 'agenda: google token revoke failed (connection removed anyway)');
        }
      }
    }
    const professionalIds = links.map((l) => l.professionalId);
    await this.db.delete(agendaGoogleConnections).where(and(eq(agendaGoogleConnections.tenantId, tenantId), eq(agendaGoogleConnections.id, conn.id)));
    if (professionalIds.length > 0) {
      await this.db
        .update(agendaAppointments)
        .set({ syncState: 'disabled', syncError: null, syncAttempts: 0, syncNextAt: null })
        .where(and(eq(agendaAppointments.tenantId, tenantId), inArray(agendaAppointments.professionalId, professionalIds), inArray(agendaAppointments.syncState, ['pending', 'error'])));
    }
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.google.disconnected',
      entity: 'agenda_google_connection',
      entityId: conn.id,
      metadata: { googleEmail: conn.googleEmail, links: links.length },
    });
    await this.emitSync(tenantId);
  }

  async syncNow(tenantId: string, actor: GoogleActor, audit: AuditMeta): Promise<AgendaGoogleSyncNowResponse> {
    if (!this.configured) throw notConfigured();
    const canManage = hasPermission(actor.role, 'agenda.manage');
    const linkRows = await this.db
      .select({ link: agendaCalendarLinks })
      .from(agendaCalendarLinks)
      .innerJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
      .where(
        and(
          eq(agendaCalendarLinks.tenantId, tenantId),
          ne(agendaGoogleConnections.status, 'revoked'),
          ...(canManage ? [] : [eq(agendaCalendarLinks.professionalId, actor.id)]),
        ),
      );
    if (!canManage && linkRows.length === 0) throw Errors.forbidden('Ligue o seu calendário antes de sincronizar.');
    for (const { link } of linkRows) {
      await this.enqueuePull(tenantId, link.id);
      if (!link.channelId) await this.enqueueWatch(tenantId, link.id);
    }
    const a = agendaAppointments;
    const professionalIds = linkRows.map((l) => l.link.professionalId);
    let pushes = 0;
    if (professionalIds.length > 0) {
      const rows = await this.db
        .update(a)
        .set({ syncState: 'pending', syncAttempts: 0, syncNextAt: null })
        .where(and(eq(a.tenantId, tenantId), inArray(a.syncState, ['pending', 'error']), inArray(a.professionalId, professionalIds)))
        .returning({ id: a.id });
      for (const { id } of rows) {
        await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId: id }, { singletonKey: `${AGENDA_JOBS.push}:${id}` });
      }
      pushes = rows.length;
    }
    await this.ctx.audit.log({ ...audit, action: 'agenda.google.sync_now', entity: 'agenda_calendar_link', entityId: null, metadata: { pulls: linkRows.length, pushes } });
    return { queuedPulls: linkRows.length, queuedPushes: pushes };
  }

  /**
   * Google event privacy (SEC-6). `type_only` is the default; a mode that sends patient data to
   * Google requires the admin to acknowledge the LGPD notice, stamped here (who, when, notice
   * version) and audited. When the applied mode changes, upcoming events are pushed again.
   */
  async setPrivacy(
    tenantId: string,
    actor: GoogleActor,
    body: { mode: AgendaGooglePrivacy; acknowledged: boolean },
    audit: AuditMeta,
    now = new Date(),
  ): Promise<void> {
    const settings = await this.ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
    const before = effectiveGooglePrivacy(settings);
    let ack: AgendaGooglePrivacyAck | null = null;
    if (body.mode !== 'type_only') {
      if (!body.acknowledged) {
        throw new AppError(400, AGENDA_ERROR_CODES.privacyAckRequired, 'Confirme o aviso de privacidade (LGPD) para enviar dados de pacientes ao Google.', [
          { path: 'body.acknowledged', message: 'Confirme que leu o aviso' },
        ]);
      }
      ack = { mode: body.mode, userId: actor.id, userName: actor.name, at: now.toISOString(), noticeVersion: AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION };
    }
    const next = (await this.ctx.updateOwnSettings(tenantId, { googleEventPrivacy: body.mode, googleEventPrivacyAck: ack })) as AgendaSettings;
    const after = effectiveGooglePrivacy(next);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.google.privacy_update',
      entity: 'module',
      entityId: 'agenda',
      metadata: { from: before, to: after, acknowledged: ack !== null, noticeVersion: ack?.noticeVersion ?? null },
    });
    if (after === before || !this.configured) return;
    const linked = await this.db
      .select({ professionalId: agendaCalendarLinks.professionalId })
      .from(agendaCalendarLinks)
      .where(eq(agendaCalendarLinks.tenantId, tenantId));
    if (linked.length === 0) return;
    const a = agendaAppointments;
    const rows = await this.db
      .update(a)
      .set({ syncState: 'pending', syncError: null, syncAttempts: 0, syncNextAt: null })
      .where(
        and(
          eq(a.tenantId, tenantId),
          inArray(a.professionalId, linked.map((l) => l.professionalId)),
          ne(a.status, 'cancelled'),
          gte(a.endsAt, now),
        ),
      )
      .returning({ id: a.id });
    for (const { id } of rows) {
      await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId: id }, { singletonKey: `${AGENDA_JOBS.push}:${id}` });
    }
    await this.emitSync(tenantId);
  }

  /**
   * LGPD anonymization: re-pushes the patient's linked (non-cancelled) events so Google receives
   * the anonymized name instead of the copy made under `name_and_type`/`full`.
   */
  async repushPatient(tenantId: string, patientId: string): Promise<number> {
    if (!this.configured) return 0;
    const a = agendaAppointments;
    const rows = await this.db
      .update(a)
      .set({ syncState: 'pending', syncError: null, syncAttempts: 0, syncNextAt: null })
      .where(and(eq(a.tenantId, tenantId), eq(a.patientId, patientId), isNotNull(a.googleEventId), ne(a.status, 'cancelled')))
      .returning({ id: a.id });
    for (const { id } of rows) {
      await this.ctx.jobs.send<PushJobData>(AGENDA_JOBS.push, { tenantId, appointmentId: id }, { singletonKey: `${AGENDA_JOBS.push}:${id}` });
    }
    if (rows.length > 0) await this.emitSync(tenantId);
    return rows.length;
  }

  private async audit(tenantId: string, action: string, entity: string, entityId: string, metadata: Record<string, unknown>): Promise<void> {
    await this.ctx.audit.log({ tenantId, actorType: 'system', actorId: null, action, entity, entityId, metadata });
  }
}
