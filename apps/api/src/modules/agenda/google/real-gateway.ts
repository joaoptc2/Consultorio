import { calendar, type calendar_v3 } from '@googleapis/calendar';
import { OAuth2Client } from 'google-auth-library';
import {
  type GoogleAuth,
  GoogleApiError,
  type GoogleCalendarGateway,
  type GoogleCalendarInfo,
  type GoogleEvent,
  type GoogleEventInput,
  type GoogleEventPage,
  type GoogleListEventsInput,
  GOOGLE_SCOPES,
  type GoogleTokenSet,
  type GoogleWatchInput,
  type GoogleWatchResult,
} from './gateway.js';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

/** Converts gaxios/google-auth-library errors into GoogleApiError (status + reason). */
export function toGoogleApiError(err: unknown): GoogleApiError {
  if (err instanceof GoogleApiError) return err;
  const e = err as {
    status?: number;
    code?: number | string;
    message?: string;
    response?: { status?: number; data?: unknown };
  };
  const status = e.response?.status ?? e.status ?? (typeof e.code === 'number' ? e.code : 0);
  const data = e.response?.data as
    | { error?: string | { message?: string; errors?: { reason?: string }[]; status?: string }; error_description?: string }
    | undefined;
  let reason: string | null = null;
  let message = e.message ?? 'Falha ao falar com o Google Agenda.';
  if (data && typeof data.error === 'string') {
    reason = data.error;
    message = data.error_description ?? data.error;
  } else if (data && typeof data.error === 'object' && data.error) {
    reason = data.error.errors?.[0]?.reason ?? data.error.status ?? null;
    message = data.error.message ?? message;
  }
  if (!reason && /invalid_grant/.test(message)) reason = 'invalid_grant';
  return new GoogleApiError(typeof status === 'number' && status > 0 ? status : 502, message, reason);
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toGoogleApiError(err);
  }
}

function toTokenSet(tokens: { access_token?: string | null; refresh_token?: string | null; expiry_date?: number | null; scope?: string | null }): GoogleTokenSet {
  if (!tokens.access_token) throw new GoogleApiError(502, 'O Google não devolveu um token de acesso.', 'no_access_token');
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
    scopes: (tokens.scope ?? '').split(/\s+/).filter(Boolean),
  };
}

function toEvent(e: calendar_v3.Schema$Event): GoogleEvent {
  return {
    id: e.id ?? '',
    etag: e.etag ?? '',
    status: e.status ?? 'confirmed',
    summary: e.summary ?? null,
    description: e.description ?? null,
    location: e.location ?? null,
    start: e.start ? { dateTime: e.start.dateTime ?? null, date: e.start.date ?? null, timeZone: e.start.timeZone ?? null } : null,
    end: e.end ? { dateTime: e.end.dateTime ?? null, date: e.end.date ?? null, timeZone: e.end.timeZone ?? null } : null,
    transparency: e.transparency ?? null,
    extendedProperties: e.extendedProperties
      ? {
          private: (e.extendedProperties.private as Record<string, string> | undefined) ?? null,
          shared: (e.extendedProperties.shared as Record<string, string> | undefined) ?? null,
        }
      : null,
    updated: e.updated ?? null,
    recurringEventId: e.recurringEventId ?? null,
  };
}

function toRequestBody(event: GoogleEventInput): calendar_v3.Schema$Event {
  return {
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: event.start,
    end: event.end,
    status: event.status,
    extendedProperties: { private: event.extendedProperties.private },
  };
}

/**
 * Real gateway: `google-auth-library` OAuth2 client (authorization code flow with a single redirect
 * URI for every tenant) + `@googleapis/calendar` v3. Stateless: tokens are persisted (encrypted) by
 * the sync service, which passes a fresh access token on every call.
 */
export class RealGoogleCalendarGateway implements GoogleCalendarGateway {
  readonly configured = true;

  constructor(private readonly config: GoogleOAuthConfig) {}

  private oauth(): OAuth2Client {
    return new OAuth2Client({ clientId: this.config.clientId, clientSecret: this.config.clientSecret, redirectUri: this.config.redirectUri });
  }

  private api(auth: GoogleAuth): calendar_v3.Calendar {
    const client = this.oauth();
    client.setCredentials({ access_token: auth.accessToken });
    return calendar({ version: 'v3', auth: client, timeout: REQUEST_TIMEOUT_MS });
  }

  authUrl(state: string): string {
    return this.oauth().generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: true,
      scope: [...GOOGLE_SCOPES],
      state,
    });
  }

  async exchangeCode(code: string): Promise<GoogleTokenSet> {
    return call(async () => {
      const { tokens } = await this.oauth().getToken(code);
      return toTokenSet(tokens);
    });
  }

  async refreshAccessToken(refreshToken: string): Promise<GoogleTokenSet> {
    return call(async () => {
      const client = this.oauth();
      client.setCredentials({ refresh_token: refreshToken });
      const { credentials } = await client.refreshAccessToken();
      const set = toTokenSet(credentials);
      return { ...set, refreshToken: credentials.refresh_token ?? refreshToken };
    });
  }

  async revokeToken(token: string): Promise<void> {
    await call(async () => {
      await this.oauth().revokeToken(token);
    });
  }

  async listCalendars(auth: GoogleAuth): Promise<GoogleCalendarInfo[]> {
    return call(async () => {
      const api = this.api(auth);
      const out: GoogleCalendarInfo[] = [];
      let pageToken: string | undefined;
      do {
        const res = await api.calendarList.list({ maxResults: 250, pageToken, showHidden: false });
        for (const c of res.data.items ?? []) {
          if (!c.id) continue;
          out.push({
            id: c.id,
            summary: c.summaryOverride ?? c.summary ?? c.id,
            primary: c.primary === true,
            accessRole: c.accessRole ?? 'reader',
            timeZone: c.timeZone ?? null,
          });
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
      return out;
    });
  }

  async insertEvent(auth: GoogleAuth, calendarId: string, event: GoogleEventInput): Promise<GoogleEvent> {
    return call(async () => {
      const res = await this.api(auth).events.insert({ calendarId, requestBody: toRequestBody(event), sendUpdates: 'none' });
      return toEvent(res.data);
    });
  }

  async patchEvent(auth: GoogleAuth, calendarId: string, eventId: string, event: GoogleEventInput): Promise<GoogleEvent> {
    return call(async () => {
      const res = await this.api(auth).events.patch({ calendarId, eventId, requestBody: toRequestBody(event), sendUpdates: 'none' });
      return toEvent(res.data);
    });
  }

  async deleteEvent(auth: GoogleAuth, calendarId: string, eventId: string): Promise<void> {
    await call(async () => {
      await this.api(auth).events.delete({ calendarId, eventId, sendUpdates: 'none' });
    });
  }

  async listEvents(auth: GoogleAuth, calendarId: string, input: GoogleListEventsInput): Promise<GoogleEventPage> {
    return call(async () => {
      const res = await this.api(auth).events.list({
        calendarId,
        singleEvents: true,
        showDeleted: true,
        maxResults: 250,
        ...(input.syncToken ? { syncToken: input.syncToken } : { timeMin: input.timeMin }),
        ...(input.pageToken ? { pageToken: input.pageToken } : {}),
      });
      return {
        items: (res.data.items ?? []).filter((e) => !!e.id).map(toEvent),
        nextPageToken: res.data.nextPageToken ?? null,
        nextSyncToken: res.data.nextSyncToken ?? null,
      };
    });
  }

  async watchEvents(auth: GoogleAuth, calendarId: string, input: GoogleWatchInput): Promise<GoogleWatchResult> {
    return call(async () => {
      const res = await this.api(auth).events.watch({
        calendarId,
        requestBody: {
          id: input.channelId,
          type: 'web_hook',
          address: input.address,
          token: input.token,
          params: { ttl: String(input.ttlSeconds) },
        },
      });
      if (!res.data.resourceId) throw new GoogleApiError(502, 'O Google não devolveu o recurso do canal.', 'no_resource_id');
      return { resourceId: res.data.resourceId, expiration: res.data.expiration ? new Date(Number(res.data.expiration)) : null };
    });
  }

  async stopChannel(auth: GoogleAuth, channelId: string, resourceId: string): Promise<void> {
    await call(async () => {
      await this.api(auth).channels.stop({ requestBody: { id: channelId, resourceId } });
    });
  }
}
