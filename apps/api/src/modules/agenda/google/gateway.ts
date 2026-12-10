/**
 * Every call the agenda makes to Google goes through `GoogleCalendarGateway` (real implementation in
 * `real-gateway.ts`, in-memory fake in `fake-gateway.ts` for tests). The shapes below are the subset
 * of the Calendar API v3 the module uses.
 */

/** OAuth scopes requested on connect (docs/MODULES.md → Sincronização Google). */
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
] as const;

export interface GoogleTokenSet {
  accessToken: string;
  /** Only returned on the first consent (`prompt=consent` forces it). */
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export interface GoogleCalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  /** `owner` | `writer` | `reader` | `freeBusyReader` */
  accessRole: string;
  timeZone: string | null;
}

export interface GoogleEventDateTime {
  /** RFC 3339 instant (timed events). */
  dateTime?: string | null;
  /** `YYYY-MM-DD` (all-day events). */
  date?: string | null;
  timeZone?: string | null;
}

export interface GoogleEvent {
  id: string;
  etag: string;
  /** `confirmed` | `tentative` | `cancelled` */
  status: string;
  summary?: string | null;
  description?: string | null;
  location?: string | null;
  start?: GoogleEventDateTime | null;
  end?: GoogleEventDateTime | null;
  /** `opaque` (busy, default) | `transparent` (free). */
  transparency?: string | null;
  extendedProperties?: { private?: Record<string, string> | null; shared?: Record<string, string> | null } | null;
  updated?: string | null;
  recurringEventId?: string | null;
}

export interface GoogleEventInput {
  summary: string;
  description: string | null;
  location: string | null;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  status: 'confirmed' | 'tentative';
  extendedProperties: { private: Record<string, string> };
}

export interface GoogleListEventsInput {
  /** Incremental sync. When set, `timeMin` must not be sent. */
  syncToken?: string | null;
  /** Full sync lower bound. */
  timeMin?: string;
  pageToken?: string | null;
}

export interface GoogleEventPage {
  items: GoogleEvent[];
  nextPageToken: string | null;
  /** Present on the last page. */
  nextSyncToken: string | null;
}

export interface GoogleWatchInput {
  channelId: string;
  token: string;
  /** Public https address of the webhook. */
  address: string;
  ttlSeconds: number;
}

export interface GoogleWatchResult {
  resourceId: string;
  expiration: Date | null;
}

/** Access token for calendar calls (refreshed by the sync service before it expires). */
export interface GoogleAuth {
  accessToken: string;
}

/** Normalized Google API failure. */
export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Google error reason (`invalid_grant`, `notFound`, `fullSyncRequired`…). */
    readonly reason: string | null = null,
  ) {
    super(message);
    this.name = 'GoogleApiError';
  }

  /** The stored sync token is no longer valid (HTTP 410) → full resync. */
  get gone(): boolean {
    return this.status === 410;
  }

  get notFound(): boolean {
    return this.status === 404;
  }

  get unauthorized(): boolean {
    return this.status === 401;
  }

  /** Refresh token revoked/expired: the user has to connect again. */
  get revoked(): boolean {
    return this.reason === 'invalid_grant';
  }
}

export interface GoogleCalendarGateway {
  /** False when GOOGLE_CLIENT_ID/SECRET/REDIRECT are not configured: every call must be avoided. */
  readonly configured: boolean;
  /** Consent screen URL (`access_type=offline`, `prompt=consent`). */
  authUrl(state: string): string;
  exchangeCode(code: string): Promise<GoogleTokenSet>;
  refreshAccessToken(refreshToken: string): Promise<GoogleTokenSet>;
  revokeToken(token: string): Promise<void>;
  listCalendars(auth: GoogleAuth): Promise<GoogleCalendarInfo[]>;
  insertEvent(auth: GoogleAuth, calendarId: string, event: GoogleEventInput): Promise<GoogleEvent>;
  patchEvent(auth: GoogleAuth, calendarId: string, eventId: string, event: GoogleEventInput): Promise<GoogleEvent>;
  deleteEvent(auth: GoogleAuth, calendarId: string, eventId: string): Promise<void>;
  /** One page of events (`singleEvents=true`, `showDeleted=true`). Throws GoogleApiError(410) for an expired sync token. */
  listEvents(auth: GoogleAuth, calendarId: string, input: GoogleListEventsInput): Promise<GoogleEventPage>;
  watchEvents(auth: GoogleAuth, calendarId: string, input: GoogleWatchInput): Promise<GoogleWatchResult>;
  stopChannel(auth: GoogleAuth, channelId: string, resourceId: string): Promise<void>;
}

/** Gateway used when Google is not configured (every call fails loudly; callers check `configured`). */
export class UnconfiguredGoogleGateway implements GoogleCalendarGateway {
  readonly configured = false;
  private fail(): never {
    throw new GoogleApiError(503, 'Google Agenda não configurado neste servidor.', 'not_configured');
  }
  authUrl(): string {
    return this.fail();
  }
  async exchangeCode(): Promise<GoogleTokenSet> {
    return this.fail();
  }
  async refreshAccessToken(): Promise<GoogleTokenSet> {
    return this.fail();
  }
  async revokeToken(): Promise<void> {
    return this.fail();
  }
  async listCalendars(): Promise<GoogleCalendarInfo[]> {
    return this.fail();
  }
  async insertEvent(): Promise<GoogleEvent> {
    return this.fail();
  }
  async patchEvent(): Promise<GoogleEvent> {
    return this.fail();
  }
  async deleteEvent(): Promise<void> {
    return this.fail();
  }
  async listEvents(): Promise<GoogleEventPage> {
    return this.fail();
  }
  async watchEvents(): Promise<GoogleWatchResult> {
    return this.fail();
  }
  async stopChannel(): Promise<void> {
    return this.fail();
  }
}
