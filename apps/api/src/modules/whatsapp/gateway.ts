/**
 * Every call the module makes to Meta goes through `WhatsAppGateway` (real implementation over
 * `fetch` in `real-gateway.ts`, in-memory fake in `fake-gateway.ts` — used by demo accounts, by
 * every account when WHATSAPP_FAKE_GATEWAY=true, and by the tests). The shapes below are the subset
 * of the WhatsApp Cloud API (Graph API) the module uses. Parsing is tolerant: unknown fields are
 * ignored and optional ones may be missing.
 */

/** Credentials of one clinic account (decrypted only inside the worker/request that needs them). */
export interface WhatsAppCredentials {
  accessToken: string;
}

/** `GET /{phone_number_id}?fields=…` */
export interface WhatsAppPhoneNumberInfo {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  nameStatus: string | null;
  /** Older field (`TIER_1K`…); null when Meta does not return it. */
  messagingLimitTier: string | null;
}

export interface WhatsAppMediaInfo {
  url: string;
  mimeType: string | null;
  sha256: string | null;
  fileSize: number | null;
}

/** Message objects of `POST /{phone_number_id}/messages` (without `messaging_product`/`to`). */
export type WhatsAppOutboundPayload =
  | { type: 'text'; text: { body: string; preview_url?: boolean } }
  | { type: 'image'; image: { id: string; caption?: string } }
  | { type: 'document'; document: { id: string; caption?: string; filename?: string } }
  | { type: 'audio'; audio: { id: string } }
  | { type: 'video'; video: { id: string; caption?: string } }
  | { type: 'template'; template: WhatsAppTemplateMessage };

export interface WhatsAppTemplateMessage {
  name: string;
  language: { code: string };
  components?: WhatsAppTemplateSendComponent[];
}

export type WhatsAppTemplateSendComponent =
  | { type: 'body'; parameters: { type: 'text'; text: string }[] }
  | { type: 'button'; sub_type: 'quick_reply'; index: string; parameters: { type: 'payload'; payload: string }[] }
  | { type: 'button'; sub_type: 'url'; index: string; parameters: { type: 'text'; text: string }[] };

export interface WhatsAppSendResult {
  wamid: string;
  /** `contacts[0].wa_id` as resolved by Meta (may differ from the `to` we sent: 9th digit). */
  waId: string | null;
}

/** Template definition for `POST /{waba_id}/message_templates`. */
export interface WhatsAppTemplateDefinition {
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  components: WhatsAppTemplateDefinitionComponent[];
}

export type WhatsAppTemplateDefinitionComponent =
  | { type: 'BODY'; text: string; example?: { body_text: string[][] } }
  | { type: 'FOOTER'; text: string }
  | {
      type: 'BUTTONS';
      buttons: ({ type: 'QUICK_REPLY'; text: string } | { type: 'URL'; text: string; url: string; example?: string[] })[];
    };

export interface WhatsAppRemoteTemplate {
  id: string | null;
  name: string;
  language: string;
  status: string;
  category: string | null;
  rejectedReason: string | null;
  components: unknown[];
}

export interface WhatsAppUploadInput {
  data: Buffer;
  mime: string;
  filename: string;
}

export interface WhatsAppGateway {
  /** `real` talks to the Graph API; `fake` simulates Meta (statuses are scheduled by the module). */
  readonly kind: 'real' | 'fake';
  getPhoneNumber(creds: WhatsAppCredentials, phoneNumberId: string): Promise<WhatsAppPhoneNumberInfo>;
  /** Ids of the numbers of the WABA (`GET /{waba_id}/phone_numbers`). */
  listPhoneNumbers(creds: WhatsAppCredentials, wabaId: string): Promise<string[]>;
  /** `POST /{waba_id}/subscribed_apps` — the app receives the WABA webhooks. */
  subscribeApp(creds: WhatsAppCredentials, wabaId: string): Promise<void>;
  /** `DELETE /{waba_id}/subscribed_apps`. */
  unsubscribeApp(creds: WhatsAppCredentials, wabaId: string): Promise<void>;
  sendMessage(creds: WhatsAppCredentials, phoneNumberId: string, to: string, payload: WhatsAppOutboundPayload): Promise<WhatsAppSendResult>;
  /** Blue ticks on the patient's phone (`status: read`). */
  markRead(creds: WhatsAppCredentials, phoneNumberId: string, wamid: string): Promise<void>;
  /** `POST /{phone_number_id}/media` (multipart) → media id. */
  uploadMedia(creds: WhatsAppCredentials, phoneNumberId: string, input: WhatsAppUploadInput): Promise<string>;
  /** `GET /{media_id}` → short-lived URL (~5 min). */
  getMedia(creds: WhatsAppCredentials, mediaId: string): Promise<WhatsAppMediaInfo>;
  /** Downloads the media URL with the Bearer token (fails above `maxBytes`). */
  downloadMedia(creds: WhatsAppCredentials, url: string, maxBytes: number): Promise<Buffer>;
  createTemplate(creds: WhatsAppCredentials, wabaId: string, def: WhatsAppTemplateDefinition): Promise<{ id: string | null; status: string; category: string | null }>;
  listTemplates(creds: WhatsAppCredentials, wabaId: string): Promise<WhatsAppRemoteTemplate[]>;
}

/** Codes that mean the token cannot be used (invalid/expired/revoked or missing permission). */
const TOKEN_ERROR_CODES = new Set(['0', '102', '190', '10', '200', '3']);
/** Transient errors worth a retry (rate limits, Meta outages). */
const RETRYABLE_CODES = new Set(['1', '2', '4', '17', '32', '613', '80007', '130429', '131000', '131016', '133004']);

/**
 * Error answered by the Graph API (`{ error: { message, type, code, error_subcode, error_user_title,
 * error_user_msg, error_data: { details }, fbtrace_id } }`) or a transport failure (`status` 0).
 */
export class WhatsAppApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly subcode: string | null;
  readonly type: string | null;
  readonly title: string | null;
  readonly details: string | null;
  readonly fbtraceId: string | null;

  constructor(input: {
    status: number;
    message: string;
    code?: string | number | null;
    subcode?: string | number | null;
    type?: string | null;
    title?: string | null;
    details?: string | null;
    fbtraceId?: string | null;
  }) {
    super(input.message);
    this.name = 'WhatsAppApiError';
    this.status = input.status;
    this.code = input.code === null || input.code === undefined ? null : String(input.code);
    this.subcode = input.subcode === null || input.subcode === undefined ? null : String(input.subcode);
    this.type = input.type ?? null;
    this.title = input.title ?? null;
    this.details = input.details ?? null;
    this.fbtraceId = input.fbtraceId ?? null;
  }

  /** The token is invalid/expired or lacks permissions: the account needs new credentials. */
  get isTokenError(): boolean {
    if (this.code && TOKEN_ERROR_CODES.has(this.code)) return true;
    return this.status === 401;
  }

  /** Network failure, timeout, 5xx or a rate limit: retry later. */
  get isRetryable(): boolean {
    if (this.status === 0 || this.status >= 500 || this.status === 429) return true;
    return this.code !== null && RETRYABLE_CODES.has(this.code);
  }
}

export function isWhatsAppApiError(err: unknown): err is WhatsAppApiError {
  return err instanceof WhatsAppApiError;
}
