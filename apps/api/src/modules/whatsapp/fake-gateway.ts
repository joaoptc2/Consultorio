import { randomBytes } from 'node:crypto';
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

export interface FakeSentMessage {
  phoneNumberId: string;
  to: string;
  payload: WhatsAppOutboundPayload;
  wamid: string;
  at: Date;
}

export type FakeGatewayMethod = Exclude<keyof WhatsAppGateway, 'kind'>;

/**
 * In-memory simulation of the Cloud API. Used by demo accounts (always), by every account when
 * WHATSAPP_FAKE_GATEWAY=true, and by the tests. It never talks to Meta: `sendMessage` returns a
 * `wamid.FAKE…` id and the module schedules sent → delivered → read status webhooks through jobs
 * (`whatsapp.fake.status`). Tests can queue failures per method with `failNext`.
 */
export class FakeWhatsAppGateway implements WhatsAppGateway {
  readonly kind = 'fake' as const;
  readonly sent: FakeSentMessage[] = [];
  readonly uploads: (WhatsAppUploadInput & { id: string; phoneNumberId: string })[] = [];
  readonly markedRead: string[] = [];
  readonly calls: { method: FakeGatewayMethod; args: unknown[] }[] = [];
  /** Media the simulated patient "sent" (id → bytes), returned by `getMedia`/`downloadMedia`. */
  readonly media = new Map<string, { data: Buffer; mime: string }>();
  /** Templates "on the WABA" (name → remote state); `createTemplate` adds them as APPROVED. */
  readonly templates = new Map<string, WhatsAppRemoteTemplate>();
  /** Phone numbers of the simulated WABA (empty = any id is accepted). */
  wabaPhoneNumbers: string[] = [];
  /** Status given to newly created templates. */
  templateStatusOnCreate = 'APPROVED';
  private readonly failures = new Map<FakeGatewayMethod, WhatsAppApiError[]>();
  private seq = 0;

  /** The next call of `method` throws `error` (queue: one failure per call). */
  failNext(method: FakeGatewayMethod, error: WhatsAppApiError | { status?: number; code?: string | number; message?: string; title?: string; subcode?: string | number }): void {
    const err = error instanceof WhatsAppApiError ? error : new WhatsAppApiError({ status: error.status ?? 400, message: error.message ?? 'Fake error', code: error.code ?? null, title: error.title ?? null, subcode: error.subcode ?? null });
    const list = this.failures.get(method) ?? [];
    list.push(err);
    this.failures.set(method, list);
  }

  reset(): void {
    this.sent.length = 0;
    this.uploads.length = 0;
    this.markedRead.length = 0;
    this.calls.length = 0;
    this.media.clear();
    this.templates.clear();
    this.failures.clear();
    this.wabaPhoneNumbers = [];
    this.templateStatusOnCreate = 'APPROVED';
  }

  newWamid(): string {
    this.seq += 1;
    return `wamid.FAKE${Date.now().toString(36).toUpperCase()}${this.seq.toString(36).toUpperCase()}${randomBytes(6).toString('hex').toUpperCase()}`;
  }

  private enter(method: FakeGatewayMethod, args: unknown[]): void {
    this.calls.push({ method, args });
    const queued = this.failures.get(method);
    const err = queued?.shift();
    if (err) throw err;
  }

  async getPhoneNumber(_creds: WhatsAppCredentials, phoneNumberId: string): Promise<WhatsAppPhoneNumberInfo> {
    this.enter('getPhoneNumber', [phoneNumberId]);
    return {
      id: phoneNumberId,
      displayPhoneNumber: '+55 11 4000-0000',
      verifiedName: 'Clínica (simulação)',
      qualityRating: 'GREEN',
      nameStatus: 'APPROVED',
      messagingLimitTier: 'TIER_1K',
    };
  }

  async listPhoneNumbers(_creds: WhatsAppCredentials, wabaId: string): Promise<string[]> {
    this.enter('listPhoneNumbers', [wabaId]);
    return [...this.wabaPhoneNumbers];
  }

  async subscribeApp(_creds: WhatsAppCredentials, wabaId: string): Promise<void> {
    this.enter('subscribeApp', [wabaId]);
  }

  async unsubscribeApp(_creds: WhatsAppCredentials, wabaId: string): Promise<void> {
    this.enter('unsubscribeApp', [wabaId]);
  }

  async sendMessage(_creds: WhatsAppCredentials, phoneNumberId: string, to: string, payload: WhatsAppOutboundPayload): Promise<WhatsAppSendResult> {
    this.enter('sendMessage', [phoneNumberId, to, payload]);
    const wamid = this.newWamid();
    this.sent.push({ phoneNumberId, to, payload, wamid, at: new Date() });
    return { wamid, waId: to.replace(/\D/g, '') };
  }

  async markRead(_creds: WhatsAppCredentials, _phoneNumberId: string, wamid: string): Promise<void> {
    this.enter('markRead', [wamid]);
    this.markedRead.push(wamid);
  }

  async uploadMedia(_creds: WhatsAppCredentials, phoneNumberId: string, input: WhatsAppUploadInput): Promise<string> {
    this.enter('uploadMedia', [phoneNumberId, input.mime, input.filename]);
    const id = `fake-media-${randomBytes(6).toString('hex')}`;
    this.uploads.push({ ...input, id, phoneNumberId });
    return id;
  }

  async getMedia(_creds: WhatsAppCredentials, mediaId: string): Promise<WhatsAppMediaInfo> {
    this.enter('getMedia', [mediaId]);
    const item = this.media.get(mediaId);
    if (!item) throw new WhatsAppApiError({ status: 404, message: 'Mídia não encontrada (simulação).', code: 100, subcode: 33 });
    return { url: `fake://media/${encodeURIComponent(mediaId)}`, mimeType: item.mime, sha256: null, fileSize: item.data.length };
  }

  async downloadMedia(_creds: WhatsAppCredentials, url: string, maxBytes: number): Promise<Buffer> {
    this.enter('downloadMedia', [url]);
    const id = decodeURIComponent(url.replace(/^fake:\/\/media\//, ''));
    const item = this.media.get(id);
    if (!item) throw new WhatsAppApiError({ status: 404, message: 'Mídia não encontrada (simulação).' });
    if (item.data.length > maxBytes) throw new WhatsAppApiError({ status: 413, message: 'Mídia grande demais.', title: 'too_large' });
    return item.data;
  }

  async createTemplate(_creds: WhatsAppCredentials, wabaId: string, def: WhatsAppTemplateDefinition): Promise<{ id: string | null; status: string; category: string | null }> {
    this.enter('createTemplate', [wabaId, def]);
    const id = `fake-tpl-${randomBytes(4).toString('hex')}`;
    this.templates.set(def.name, {
      id,
      name: def.name,
      language: def.language,
      status: this.templateStatusOnCreate,
      category: def.category,
      rejectedReason: null,
      components: def.components,
    });
    return { id, status: this.templateStatusOnCreate, category: def.category };
  }

  async listTemplates(_creds: WhatsAppCredentials, wabaId: string): Promise<WhatsAppRemoteTemplate[]> {
    this.enter('listTemplates', [wabaId]);
    return [...this.templates.values()];
  }
}
