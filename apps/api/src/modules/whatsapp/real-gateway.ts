import {
  type WhatsAppCredentials,
  type WhatsAppGateway,
  type WhatsAppMediaInfo,
  type WhatsAppOutboundPayload,
  type WhatsAppPhoneNumberInfo,
  type WhatsAppRemoteTemplate,
  type WhatsAppSendResult,
  type WhatsAppTemplateDefinition,
  type WhatsAppUploadInput,
  WhatsAppApiError,
} from './gateway.js';

export interface RealGatewayOptions {
  /** `https://graph.facebook.com` (WHATSAPP_GRAPH_BASE_URL). */
  baseUrl: string;
  /** `v25.0` (WHATSAPP_GRAPH_VERSION). */
  version: string;
  /** Per-call timeout for JSON calls (default 15 s). */
  timeoutMs?: number;
  /** Timeout for media upload/download (default 60 s). */
  mediaTimeoutMs?: number;
  /** Injectable for tests (default global fetch). */
  fetch?: typeof fetch;
}

type Json = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : typeof v === 'number' ? String(v) : null);

/**
 * WhatsApp Cloud API over `fetch` (Node 22): Bearer token in the `Authorization` header (never in
 * the URL), fixed Graph version, timeouts, and Meta errors mapped to `WhatsAppApiError` keeping
 * `code`, `error_subcode`, `error_user_title` and `error_data.details`.
 */
export class RealWhatsAppGateway implements WhatsAppGateway {
  readonly kind = 'real' as const;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: RealGatewayOptions) {
    this.base = `${opts.baseUrl.replace(/\/+$/, '')}/${opts.version}`;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  private async call(
    creds: WhatsAppCredentials,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    init: { query?: Record<string, string>; json?: unknown; form?: FormData; timeoutMs?: number } = {},
  ): Promise<Json> {
    const url = new URL(`${this.base}/${path.replace(/^\/+/, '')}`);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { authorization: `Bearer ${creds.accessToken}`, accept: 'application/json' };
    let body: string | FormData | undefined;
    if (init.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(init.json);
    } else if (init.form) {
      body = init.form;
    }
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(init.timeoutMs ?? this.opts.timeoutMs ?? 15_000) });
    } catch (err) {
      const timeout = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
      throw new WhatsAppApiError({ status: 0, message: timeout ? 'Tempo esgotado ao falar com a Meta.' : 'Falha de rede ao falar com a Meta.', title: timeout ? 'timeout' : 'network' });
    }
    const text = await res.text().catch(() => '');
    let data: Json = {};
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object') data = parsed as Json;
      } catch {
        data = {};
      }
    }
    if (!res.ok || (data.error && typeof data.error === 'object')) throw errorFrom(res.status, data);
    return data;
  }

  async getPhoneNumber(creds: WhatsAppCredentials, phoneNumberId: string): Promise<WhatsAppPhoneNumberInfo> {
    const base = 'display_phone_number,verified_name,quality_rating,name_status';
    let data: Json;
    try {
      data = await this.call(creds, 'GET', encodeURIComponent(phoneNumberId), { query: { fields: `${base},messaging_limit_tier` } });
    } catch (err) {
      // `messaging_limit_tier` is not available on every Graph version/account: retry without it.
      if (err instanceof WhatsAppApiError && err.code === '100' && /messaging_limit_tier|field/i.test(`${err.message} ${err.details ?? ''}`)) {
        data = await this.call(creds, 'GET', encodeURIComponent(phoneNumberId), { query: { fields: base } });
      } else {
        throw err;
      }
    }
    return {
      id: str(data.id) ?? phoneNumberId,
      displayPhoneNumber: str(data.display_phone_number),
      verifiedName: str(data.verified_name),
      qualityRating: str(data.quality_rating),
      nameStatus: str(data.name_status),
      messagingLimitTier: str(data.messaging_limit_tier),
    };
  }

  async listPhoneNumbers(creds: WhatsAppCredentials, wabaId: string): Promise<string[]> {
    const data = await this.call(creds, 'GET', `${encodeURIComponent(wabaId)}/phone_numbers`, { query: { fields: 'id,display_phone_number', limit: '100' } });
    const list = Array.isArray(data.data) ? (data.data as Json[]) : [];
    return list.map((p) => str(p.id)).filter((v): v is string => v !== null);
  }

  async subscribeApp(creds: WhatsAppCredentials, wabaId: string): Promise<void> {
    await this.call(creds, 'POST', `${encodeURIComponent(wabaId)}/subscribed_apps`);
  }

  async unsubscribeApp(creds: WhatsAppCredentials, wabaId: string): Promise<void> {
    await this.call(creds, 'DELETE', `${encodeURIComponent(wabaId)}/subscribed_apps`);
  }

  async sendMessage(creds: WhatsAppCredentials, phoneNumberId: string, to: string, payload: WhatsAppOutboundPayload): Promise<WhatsAppSendResult> {
    const data = await this.call(creds, 'POST', `${encodeURIComponent(phoneNumberId)}/messages`, {
      json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload },
    });
    const messages = Array.isArray(data.messages) ? (data.messages as Json[]) : [];
    const contacts = Array.isArray(data.contacts) ? (data.contacts as Json[]) : [];
    const wamid = str(messages[0]?.id);
    if (!wamid) throw new WhatsAppApiError({ status: 200, message: 'A Meta não devolveu o id da mensagem.', title: 'missing_message_id' });
    return { wamid, waId: str(contacts[0]?.wa_id) };
  }

  async markRead(creds: WhatsAppCredentials, phoneNumberId: string, wamid: string): Promise<void> {
    await this.call(creds, 'POST', `${encodeURIComponent(phoneNumberId)}/messages`, {
      json: { messaging_product: 'whatsapp', status: 'read', message_id: wamid },
    });
  }

  async uploadMedia(creds: WhatsAppCredentials, phoneNumberId: string, input: WhatsAppUploadInput): Promise<string> {
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', input.mime);
    form.set('file', new Blob([new Uint8Array(input.data)], { type: input.mime }), input.filename);
    const data = await this.call(creds, 'POST', `${encodeURIComponent(phoneNumberId)}/media`, { form, timeoutMs: this.opts.mediaTimeoutMs ?? 60_000 });
    const id = str(data.id);
    if (!id) throw new WhatsAppApiError({ status: 200, message: 'A Meta não devolveu o id da mídia.', title: 'missing_media_id' });
    return id;
  }

  async getMedia(creds: WhatsAppCredentials, mediaId: string): Promise<WhatsAppMediaInfo> {
    const data = await this.call(creds, 'GET', encodeURIComponent(mediaId));
    const url = str(data.url);
    if (!url) throw new WhatsAppApiError({ status: 200, message: 'A Meta não devolveu o endereço da mídia.', title: 'missing_media_url' });
    const size = typeof data.file_size === 'number' ? data.file_size : typeof data.file_size === 'string' ? Number(data.file_size) : null;
    return { url, mimeType: str(data.mime_type), sha256: str(data.sha256), fileSize: size !== null && Number.isFinite(size) ? size : null };
  }

  async downloadMedia(creds: WhatsAppCredentials, url: string, maxBytes: number): Promise<Buffer> {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      throw new WhatsAppApiError({ status: 0, message: 'Endereço de mídia inválido.', title: 'invalid_media_url' });
    }
    // Media URLs come from Meta (https). Plain http only for the configured Graph base (local mocks).
    const graphOrigin = new URL(this.opts.baseUrl).origin;
    if (target.protocol !== 'https:' && target.origin !== graphOrigin) {
      throw new WhatsAppApiError({ status: 0, message: 'Endereço de mídia recusado.', title: 'invalid_media_url' });
    }
    let res: Response;
    try {
      res = await this.fetchImpl(target, {
        headers: { authorization: `Bearer ${creds.accessToken}` },
        redirect: 'follow',
        signal: AbortSignal.timeout(this.opts.mediaTimeoutMs ?? 60_000),
      });
    } catch {
      throw new WhatsAppApiError({ status: 0, message: 'Falha ao baixar a mídia da Meta.', title: 'network' });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let data: Json = {};
      try {
        data = text ? (JSON.parse(text) as Json) : {};
      } catch {
        data = {};
      }
      throw errorFrom(res.status, data);
    }
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > maxBytes) throw new WhatsAppApiError({ status: 413, message: 'Mídia grande demais.', title: 'too_large' });
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.byteLength;
        if (total > maxBytes) throw new WhatsAppApiError({ status: 413, message: 'Mídia grande demais.', title: 'too_large' });
        chunks.push(Buffer.from(chunk));
      }
    }
    return Buffer.concat(chunks);
  }

  async createTemplate(creds: WhatsAppCredentials, wabaId: string, def: WhatsAppTemplateDefinition): Promise<{ id: string | null; status: string; category: string | null }> {
    const data = await this.call(creds, 'POST', `${encodeURIComponent(wabaId)}/message_templates`, { json: def });
    return { id: str(data.id), status: str(data.status) ?? 'PENDING', category: str(data.category) };
  }

  async listTemplates(creds: WhatsAppCredentials, wabaId: string): Promise<WhatsAppRemoteTemplate[]> {
    const out: WhatsAppRemoteTemplate[] = [];
    let after: string | null = null;
    for (let page = 0; page < 20; page++) {
      const query: Record<string, string> = { fields: 'id,name,language,status,category,rejected_reason,components', limit: '100' };
      if (after) query.after = after;
      const data = await this.call(creds, 'GET', `${encodeURIComponent(wabaId)}/message_templates`, { query });
      const list = Array.isArray(data.data) ? (data.data as Json[]) : [];
      for (const t of list) {
        const name = str(t.name);
        if (!name) continue;
        const reason = str(t.rejected_reason);
        out.push({
          id: str(t.id),
          name,
          language: str(t.language) ?? 'pt_BR',
          status: (str(t.status) ?? 'PENDING').toUpperCase(),
          category: str(t.category),
          rejectedReason: reason && reason !== 'NONE' ? reason : null,
          components: Array.isArray(t.components) ? (t.components as unknown[]) : [],
        });
      }
      const paging = (data.paging ?? {}) as Json;
      const cursors = (paging.cursors ?? {}) as Json;
      after = paging.next ? str(cursors.after) : null;
      if (!after) break;
    }
    return out;
  }
}

/** Maps a Graph API error body to `WhatsAppApiError` (texts clipped; never the token). */
export function errorFrom(status: number, data: Json): WhatsAppApiError {
  const e = (data.error && typeof data.error === 'object' ? data.error : {}) as Json;
  const errorData = (e.error_data && typeof e.error_data === 'object' ? e.error_data : {}) as Json;
  const clip = (v: string | null, max: number) => (v ? v.slice(0, max) : null);
  return new WhatsAppApiError({
    status,
    message: clip(str(e.message), 500) ?? `Erro ${status} na Graph API.`,
    code: str(e.code),
    subcode: str(e.error_subcode),
    type: str(e.type),
    title: clip(str(e.error_user_title) ?? str(e.type), 200),
    details: clip(str(errorData.details) ?? str(e.error_user_msg), 500),
    fbtraceId: str(e.fbtrace_id),
  });
}
