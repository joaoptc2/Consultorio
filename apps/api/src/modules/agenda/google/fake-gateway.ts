import { randomUUID } from 'node:crypto';
import {
  type GoogleAuth,
  GoogleApiError,
  type GoogleCalendarGateway,
  type GoogleCalendarInfo,
  type GoogleEvent,
  type GoogleEventInput,
  type GoogleEventPage,
  type GoogleListEventsInput,
  type GoogleTokenSet,
  type GoogleWatchInput,
  type GoogleWatchResult,
} from './gateway.js';

interface StoredEvent extends GoogleEvent {
  /** Change sequence of the calendar when the event last changed (drives sync tokens). */
  seq: number;
}

interface FakeCalendar {
  info: GoogleCalendarInfo;
  seq: number;
  events: Map<string, StoredEvent>;
}

export interface FakeCall {
  method: string;
  calendarId?: string;
  eventId?: string;
  input?: unknown;
  accessToken?: string;
}

/**
 * In-memory Google Calendar for tests: calendars, events with etags, incremental sync tokens
 * (`410` on demand), watch channels and OAuth tokens. Helpers simulate changes made directly in
 * Google (`externalUpsert`, `externalMove`, `externalCancel`) and failures (`failNext`).
 */
export class FakeGoogleCalendarGateway implements GoogleCalendarGateway {
  readonly configured = true;
  readonly calls: FakeCall[] = [];
  readonly calendars = new Map<string, FakeCalendar>();
  readonly channels = new Map<string, { calendarId: string; token: string; address: string; resourceId: string; expiration: Date; stopped: boolean }>();
  /** Page size of `listEvents` (small values exercise pagination). */
  pageSize = 100;
  private etagCounter = 0;
  private tokenCounter = 0;
  private readonly validAccessTokens = new Set<string>();
  private readonly revokedRefreshTokens = new Set<string>();
  private readonly expiredSyncTokens = new Set<string>();
  private readonly failures = new Map<string, GoogleApiError[]>();
  /** Codes accepted by `exchangeCode` (any code starting with `ok-` is accepted too). */
  readonly codes = new Map<string, Partial<GoogleTokenSet>>();
  /** Calendars returned by `listCalendars` per access token prefix are shared by every account. */

  constructor(opts: { calendars?: GoogleCalendarInfo[] } = {}) {
    for (const c of opts.calendars ?? [{ id: 'clinica@exemplo.test', summary: 'Agenda da clínica', primary: true, accessRole: 'owner', timeZone: 'America/Sao_Paulo' }]) {
      this.addCalendar(c);
    }
  }

  // --------------------------------------------------------------------------------- test helpers

  addCalendar(info: GoogleCalendarInfo): void {
    this.calendars.set(info.id, { info, seq: 0, events: new Map() });
  }

  /** Next call of `method` throws `error` (queue). */
  failNext(method: keyof GoogleCalendarGateway, error: GoogleApiError): void {
    const list = this.failures.get(method) ?? [];
    list.push(error);
    this.failures.set(method, list);
  }

  /** Every issued access token becomes invalid (next calendar call → 401). */
  expireAccessTokens(): void {
    this.validAccessTokens.clear();
  }

  revokeRefreshToken(token: string): void {
    this.revokedRefreshTokens.add(token);
  }

  /** Sync tokens issued so far for the calendar stop working (next incremental list → 410). */
  expireSyncTokens(calendarId: string): void {
    const cal = this.calendar(calendarId);
    for (let i = 0; i <= cal.seq; i++) this.expiredSyncTokens.add(this.syncTokenFor(calendarId, i));
  }

  event(calendarId: string, eventId: string): StoredEvent | undefined {
    return this.calendars.get(calendarId)?.events.get(eventId);
  }

  /** Events of a calendar that are not cancelled. */
  liveEvents(calendarId: string): StoredEvent[] {
    return [...(this.calendars.get(calendarId)?.events.values() ?? [])].filter((e) => e.status !== 'cancelled');
  }

  /** Creates/updates an event as if done in the Google UI (new etag, new change sequence). */
  externalUpsert(calendarId: string, event: Partial<GoogleEvent> & { id?: string }): StoredEvent {
    const cal = this.calendar(calendarId);
    const id = event.id ?? `ext-${randomUUID().slice(0, 8)}`;
    const existing = cal.events.get(id);
    const next: StoredEvent = {
      ...(existing ?? { id, status: 'confirmed', etag: '', seq: 0 }),
      ...event,
      id,
      etag: this.nextEtag(),
      seq: ++cal.seq,
      updated: new Date().toISOString(),
    };
    cal.events.set(id, next);
    return next;
  }

  externalMove(calendarId: string, eventId: string, start: Date, end: Date): StoredEvent {
    const e = this.event(calendarId, eventId);
    if (!e) throw new Error(`fake: event ${eventId} not found`);
    const tz = e.start?.timeZone ?? 'America/Sao_Paulo';
    return this.externalUpsert(calendarId, { id: eventId, start: { dateTime: start.toISOString(), timeZone: tz }, end: { dateTime: end.toISOString(), timeZone: tz } });
  }

  externalCancel(calendarId: string, eventId: string): StoredEvent {
    return this.externalUpsert(calendarId, { id: eventId, status: 'cancelled' });
  }

  /** Calls of one method (e.g. `insertEvent`). */
  callsOf(method: string): FakeCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  reset(): void {
    this.calls.length = 0;
    this.channels.clear();
    this.failures.clear();
    this.expiredSyncTokens.clear();
    this.revokedRefreshTokens.clear();
    for (const cal of this.calendars.values()) {
      cal.events.clear();
      cal.seq = 0;
    }
  }

  // --------------------------------------------------------------------------------- internals

  private calendar(id: string): FakeCalendar {
    const cal = this.calendars.get(id);
    if (!cal) throw new GoogleApiError(404, 'Not Found', 'notFound');
    return cal;
  }

  private nextEtag(): string {
    this.etagCounter += 1;
    return `"etag-${this.etagCounter}"`;
  }

  private syncTokenFor(calendarId: string, seq: number): string {
    return `sync:${calendarId}:${seq}`;
  }

  private record(call: FakeCall): void {
    this.calls.push(call);
    const queue = this.failures.get(call.method);
    const error = queue?.shift();
    if (error) throw error;
  }

  private checkAuth(auth: GoogleAuth): void {
    if (!this.validAccessTokens.has(auth.accessToken)) throw new GoogleApiError(401, 'Invalid Credentials', 'authError');
  }

  private issue(refreshToken: string | null): GoogleTokenSet {
    this.tokenCounter += 1;
    const accessToken = `at-${this.tokenCounter}`;
    this.validAccessTokens.add(accessToken);
    return { accessToken, refreshToken, expiresAt: new Date(Date.now() + 3600_000), scopes: ['https://www.googleapis.com/auth/calendar.events'] };
  }

  private toStored(cal: FakeCalendar, input: GoogleEventInput, id: string): StoredEvent {
    return {
      id,
      etag: this.nextEtag(),
      status: input.status,
      summary: input.summary,
      description: input.description,
      location: input.location,
      start: input.start,
      end: input.end,
      transparency: 'opaque',
      extendedProperties: { private: { ...input.extendedProperties.private } },
      updated: new Date().toISOString(),
      seq: ++cal.seq,
    };
  }

  private publicEvent(e: StoredEvent): GoogleEvent {
    const { seq: _seq, ...rest } = e;
    return structuredClone(rest);
  }

  // --------------------------------------------------------------------------------- gateway

  authUrl(state: string): string {
    this.calls.push({ method: 'authUrl', input: { state } });
    return `https://accounts.google.test/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`;
  }

  async exchangeCode(code: string): Promise<GoogleTokenSet> {
    this.record({ method: 'exchangeCode', input: { code } });
    const preset = this.codes.get(code);
    if (!preset && !code.startsWith('ok-')) throw new GoogleApiError(400, 'Bad Request', 'invalid_grant');
    const issued = this.issue(preset?.refreshToken === undefined ? `rt-${code}` : preset.refreshToken);
    return { ...issued, ...preset, accessToken: preset?.accessToken ?? issued.accessToken };
  }

  async refreshAccessToken(refreshToken: string): Promise<GoogleTokenSet> {
    this.record({ method: 'refreshAccessToken', input: { refreshToken } });
    if (this.revokedRefreshTokens.has(refreshToken)) throw new GoogleApiError(400, 'Token has been expired or revoked.', 'invalid_grant');
    return this.issue(refreshToken);
  }

  async revokeToken(token: string): Promise<void> {
    this.record({ method: 'revokeToken', input: { token } });
    this.revokedRefreshTokens.add(token);
  }

  async listCalendars(auth: GoogleAuth): Promise<GoogleCalendarInfo[]> {
    this.record({ method: 'listCalendars', accessToken: auth.accessToken });
    this.checkAuth(auth);
    return [...this.calendars.values()].map((c) => ({ ...c.info }));
  }

  async insertEvent(auth: GoogleAuth, calendarId: string, event: GoogleEventInput): Promise<GoogleEvent> {
    this.record({ method: 'insertEvent', calendarId, input: structuredClone(event), accessToken: auth.accessToken });
    this.checkAuth(auth);
    const cal = this.calendar(calendarId);
    const stored = this.toStored(cal, event, `evt-${randomUUID().slice(0, 12)}`);
    cal.events.set(stored.id, stored);
    return this.publicEvent(stored);
  }

  async patchEvent(auth: GoogleAuth, calendarId: string, eventId: string, event: GoogleEventInput): Promise<GoogleEvent> {
    this.record({ method: 'patchEvent', calendarId, eventId, input: structuredClone(event), accessToken: auth.accessToken });
    this.checkAuth(auth);
    const cal = this.calendar(calendarId);
    const existing = cal.events.get(eventId);
    if (!existing) throw new GoogleApiError(404, 'Not Found', 'notFound');
    if (existing.status === 'cancelled') throw new GoogleApiError(410, 'Resource has been deleted', 'deleted');
    const stored = this.toStored(cal, event, eventId);
    cal.events.set(eventId, stored);
    return this.publicEvent(stored);
  }

  async deleteEvent(auth: GoogleAuth, calendarId: string, eventId: string): Promise<void> {
    this.record({ method: 'deleteEvent', calendarId, eventId, accessToken: auth.accessToken });
    this.checkAuth(auth);
    const cal = this.calendar(calendarId);
    const existing = cal.events.get(eventId);
    if (!existing) throw new GoogleApiError(404, 'Not Found', 'notFound');
    if (existing.status === 'cancelled') throw new GoogleApiError(410, 'Resource has been deleted', 'deleted');
    cal.events.set(eventId, { ...existing, status: 'cancelled', etag: this.nextEtag(), seq: ++cal.seq });
  }

  async listEvents(auth: GoogleAuth, calendarId: string, input: GoogleListEventsInput): Promise<GoogleEventPage> {
    this.record({ method: 'listEvents', calendarId, input: { ...input }, accessToken: auth.accessToken });
    this.checkAuth(auth);
    const cal = this.calendar(calendarId);
    if (input.syncToken && this.expiredSyncTokens.has(input.syncToken)) {
      throw new GoogleApiError(410, 'Sync token is no longer valid, a full sync is required.', 'fullSyncRequired');
    }
    let items = [...cal.events.values()].sort((a, b) => a.seq - b.seq);
    if (input.syncToken) {
      const m = /^sync:(.+):(\d+)$/.exec(input.syncToken);
      if (!m || m[1] !== calendarId) throw new GoogleApiError(400, 'Invalid sync token', 'invalid');
      const since = Number(m[2]);
      items = items.filter((e) => e.seq > since);
    } else if (input.timeMin) {
      const min = new Date(input.timeMin).getTime();
      items = items.filter((e) => {
        const end = e.end?.dateTime ? new Date(e.end.dateTime).getTime() : e.end?.date ? new Date(`${e.end.date}T00:00:00Z`).getTime() : Infinity;
        return end >= min;
      });
    }
    const offset = input.pageToken ? Number(input.pageToken) : 0;
    const page = items.slice(offset, offset + this.pageSize);
    const more = offset + this.pageSize < items.length;
    return {
      items: page.map((e) => this.publicEvent(e)),
      nextPageToken: more ? String(offset + this.pageSize) : null,
      nextSyncToken: more ? null : this.syncTokenFor(calendarId, cal.seq),
    };
  }

  async watchEvents(auth: GoogleAuth, calendarId: string, input: GoogleWatchInput): Promise<GoogleWatchResult> {
    this.record({ method: 'watchEvents', calendarId, input: { ...input }, accessToken: auth.accessToken });
    this.checkAuth(auth);
    this.calendar(calendarId);
    const resourceId = `res-${calendarId}`;
    const expiration = new Date(Date.now() + input.ttlSeconds * 1000);
    this.channels.set(input.channelId, { calendarId, token: input.token, address: input.address, resourceId, expiration, stopped: false });
    return { resourceId, expiration };
  }

  async stopChannel(auth: GoogleAuth, channelId: string, resourceId: string): Promise<void> {
    this.record({ method: 'stopChannel', input: { channelId, resourceId }, accessToken: auth.accessToken });
    this.checkAuth(auth);
    const ch = this.channels.get(channelId);
    if (!ch) throw new GoogleApiError(404, 'Channel not found', 'notFound');
    ch.stopped = true;
  }
}
