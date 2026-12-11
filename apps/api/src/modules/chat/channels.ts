import type { ChatChannel } from '@jornada/shared';
import type { Notifier } from '../../core/notifications/notifier.js';
import type { ChannelAdapter, ChannelOutboundMessage, ChannelSendResult } from '../../core/services/contracts.js';

/**
 * Channels carry messages between the clinic and the patient. Every message is stored in
 * `chat_messages` and shown in the app (staff inbox + patient screen) regardless of channel.
 *
 * The adapter contract (`ChannelAdapter`) lives in `core/services/contracts.ts` so another module
 * (e.g. `whatsapp`) can implement it without importing this module and register it with
 * `ctx.services.get('chat').registerChannel(adapter)` in its `onReady`. Delivery rule
 * (`ChatServiceImpl.deliverNotifications`): the `app` adapter ALWAYS runs (bell + Web Push, skipped
 * when the patient already read the message) and, when the message channel is not `app`, the
 * external adapter of that channel runs too (once per message). Inbound messages of an external
 * channel enter through `ChatService.receiveInbound(tenantId, input)`; delivery reports through
 * `ChatService.setDeliveryStatus(tenantId, input)`. See docs/MODULES.md → Módulo chat.
 */
export type { ChannelAdapter, ChannelOutboundMessage, ChannelSendResult } from '../../core/services/contracts.js';

/** @deprecated Use `ChannelOutboundMessage` (core contract). */
export type OutboundChatMessage = ChannelOutboundMessage;

/** The PWA itself: the message is already visible in the app; notify the patient (bell + Web Push). */
export class AppChannelAdapter implements ChannelAdapter {
  readonly channel = 'app' as const;

  constructor(private readonly notifier: Notifier) {}

  async send(m: ChannelOutboundMessage): Promise<ChannelSendResult> {
    if (m.readByPatient) return {};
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
    return {};
  }
}

/** Installed channel adapters (process-wide). `app` is always present and cannot be replaced. */
export class ChannelRegistry {
  private readonly adapters = new Map<ChatChannel, ChannelAdapter>();

  constructor(readonly app: ChannelAdapter) {
    this.adapters.set(app.channel, app);
  }

  register(adapter: ChannelAdapter): void {
    if (adapter.channel === this.app.channel) throw new Error('The app channel adapter cannot be replaced.');
    this.adapters.set(adapter.channel, adapter);
  }

  /** Removes an external adapter (tests). */
  unregister(channel: ChatChannel): void {
    if (channel !== this.app.channel) this.adapters.delete(channel);
  }

  /** External adapter of a channel (undefined for `app` and for channels without an adapter). */
  external(channel: string): ChannelAdapter | undefined {
    if (channel === this.app.channel) return undefined;
    return this.adapters.get(channel as ChatChannel);
  }

  get(channel: ChatChannel): ChannelAdapter | undefined {
    return this.adapters.get(channel);
  }

  channels(): ChatChannel[] {
    return [...this.adapters.keys()];
  }
}
