import type { ChatChannel, ChatMessage } from '@jornada/shared';
import type { Notifier } from '../../core/notifications/notifier.js';

/**
 * Channels carry messages between the clinic and the patient. Every message is stored in
 * `chat_messages` and shown in the app (staff inbox + patient screen) regardless of channel; an
 * adapter only handles the *external* leg:
 *
 * - `send`: deliver a staff/system message to the patient (the `app` adapter = in-app notification
 *   + Web Push; a `whatsapp` adapter would call the provider API and return the provider message id).
 * - `receive`: turn a provider webhook payload into inbound messages, which the chat service stores
 *   with `ChatServiceImpl.receiveInbound()` (the `app` channel receives through `POST /me/messages`).
 *
 * How a future `whatsapp` module plugs in (it must not import this module): extend the
 * `ChatService` contract in `core/services/contracts.ts` with `registerChannel(adapter)` and
 * `receiveInbound(tenantId, input)`, have this module forward them to `ChannelRegistry.register()` /
 * `ChatServiceImpl.receiveInbound()`, and let the whatsapp module call them from its own `onReady`
 * and webhook (`/api/m/whatsapp/public/webhook`). See docs/MODULES.md → Módulo chat.
 */
export interface OutboundChatMessage {
  tenantId: string;
  conversationId: string;
  patient: { id: string; name: string; phone: string | null };
  message: ChatMessage;
  /** Notification title: the sender label (“Ana · Atendimento”) or the team name. */
  title: string;
  /** One-line preview of the message. */
  preview: string;
  /**
   * The patient already read the message in the app when the delivery job ran (e.g. the chat was
   * open). The `app` adapter then skips the bell/push; external channels deliver anyway.
   */
  readByPatient: boolean;
}

export interface InboundChatMessage {
  tenantId: string;
  patientId: string;
  body: string;
  /** Files already stored with `ctx.files.save` (purpose `chat.attachment`, patientId = patient). */
  fileIds?: string[];
  /** Provider message id (dedupe). */
  externalId?: string | null;
}

export interface ChannelAdapter {
  readonly channel: ChatChannel;
  /** Delivers a staff/system message to the patient. Must not throw for delivery failures it can retry later. */
  send(message: OutboundChatMessage): Promise<{ externalId: string | null }>;
  /** Normalizes a provider payload (webhook) into inbound messages. */
  receive?(payload: unknown): Promise<InboundChatMessage[]>;
}

/** The PWA itself: the message is already visible in the app; notify the patient (bell + Web Push). */
export class AppChannelAdapter implements ChannelAdapter {
  readonly channel = 'app' as const;

  constructor(private readonly notifier: Notifier) {}

  async send(m: OutboundChatMessage): Promise<{ externalId: string | null }> {
    if (m.readByPatient) return { externalId: null };
    await this.notifier.notify({
      tenantId: m.tenantId,
      userIds: [m.patient.id],
      type: 'chat.message',
      title: m.title,
      body: m.preview,
      url: '/mensagens',
      tag: `chat-${m.conversationId}`,
      data: { conversationId: m.conversationId, messageId: m.message.id },
    });
    return { externalId: null };
  }
}

/** Installed channel adapters. Unknown channels fall back to `app` (the patient always has the app). */
export class ChannelRegistry {
  private readonly adapters = new Map<ChatChannel, ChannelAdapter>();

  constructor(private readonly fallback: ChannelAdapter) {
    this.adapters.set(fallback.channel, fallback);
  }

  register(adapter: ChannelAdapter): void {
    this.adapters.set(adapter.channel, adapter);
  }

  get(channel: ChatChannel): ChannelAdapter | undefined {
    return this.adapters.get(channel);
  }

  resolve(channel: string): ChannelAdapter {
    return this.adapters.get(channel as ChatChannel) ?? this.fallback;
  }

  channels(): ChatChannel[] {
    return [...this.adapters.keys()];
  }
}
