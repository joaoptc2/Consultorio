import { CHAT_SOCKET_EVENTS, type ChatTypingEvent, ChatTypingClientPayloadSchema, hasPermission, isStaffRole } from '@jornada/shared';
import type { Socket } from 'socket.io';
import type { ModuleContext } from '../../core/modules/types.js';
import type { RealtimeUser } from '../../core/realtime/types.js';
import { firstName, shortName } from './labels.js';
import type { ChatServiceImpl } from './service.js';

/** Minimum interval between two `typing: true` relays per socket and conversation. */
export const TYPING_THROTTLE_MS = 2_000;

/**
 * Socket handlers of the module. Client → server `chat:typing` `{ conversationId?, typing }`:
 * - patient: relayed to the clinic staff room (the patient's own conversation, never another);
 * - staff (`chat.reply`): relayed to that patient's room (without the staff identity) and to the
 *   staff room (with it, so colleagues see who is answering; clients ignore their own `userId`).
 * Nothing is relayed when the module is disabled for the tenant or the conversation is unknown.
 */
export function registerChatRealtime(ctx: ModuleContext, chat: ChatServiceImpl): void {
  ctx.realtime.onConnection((socket: Socket, user: RealtimeUser) => {
    const lastRelay = new Map<string, number>();
    let patientConversationId: string | null = null;
    const staffConversations = new Map<string, string>(); // conversationId → patientId

    async function resolveTarget(conversationId: string | undefined): Promise<{ conversationId: string; patientId: string } | null> {
      if (user.role === 'patient') {
        if (!patientConversationId) {
          const conversation = await chat.findConversationByPatient(user.tenantId, user.id);
          if (!conversation) return null;
          patientConversationId = conversation.id;
        }
        return { conversationId: patientConversationId, patientId: user.id };
      }
      if (!isStaffRole(user.role) || !hasPermission(user.role, 'chat.reply') || !conversationId) return null;
      let patientId = staffConversations.get(conversationId);
      if (!patientId) {
        const conversation = await chat.findConversation(user.tenantId, conversationId);
        if (!conversation) return null;
        patientId = conversation.patientId;
        if (staffConversations.size > 200) staffConversations.clear();
        staffConversations.set(conversationId, patientId);
      }
      return { conversationId, patientId };
    }

    async function onTyping(raw: unknown): Promise<void> {
      const parsed = ChatTypingClientPayloadSchema.safeParse(raw);
      if (!parsed.success) return;
      if (!(await ctx.modules.isEnabled(user.tenantId, 'chat'))) return;
      const target = await resolveTarget(parsed.data.conversationId);
      if (!target) return;
      const { typing } = parsed.data;
      const now = Date.now();
      if (typing) {
        const last = lastRelay.get(target.conversationId) ?? 0;
        if (now - last < TYPING_THROTTLE_MS) return;
        lastRelay.set(target.conversationId, now);
      } else {
        lastRelay.delete(target.conversationId);
      }
      if (user.role === 'patient') {
        const event: ChatTypingEvent = { conversationId: target.conversationId, from: 'patient', userId: user.id, name: firstName(user.name), typing };
        ctx.realtime.toStaff(user.tenantId, CHAT_SOCKET_EVENTS.typing, event);
        return;
      }
      const toPatient: ChatTypingEvent = { conversationId: target.conversationId, from: 'staff', userId: null, name: null, typing };
      ctx.realtime.toUser(user.tenantId, target.patientId, CHAT_SOCKET_EVENTS.typing, toPatient);
      const toStaff: ChatTypingEvent = { conversationId: target.conversationId, from: 'staff', userId: user.id, name: shortName(user.name), typing };
      ctx.realtime.toStaff(user.tenantId, CHAT_SOCKET_EVENTS.typing, toStaff);
    }

    socket.on(CHAT_SOCKET_EVENTS.typing, (raw: unknown) => {
      onTyping(raw).catch((err: unknown) => ctx.logger.warn({ err }, 'chat typing relay failed'));
    });
  });
}
