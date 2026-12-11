import { z } from 'zod';
import {
  CHAT_DELETE_WINDOW_HOURS,
  ChatAssignBodySchema,
  ChatConversationDetailSchema,
  ChatConversationListQuerySchema,
  ChatConversationListResponseSchema,
  ChatConversationSummarySchema,
  ChatMessagePageSchema,
  ChatMessageSchema,
  ChatMessagesQuerySchema,
  ChatPatientConversationSchema,
  ChatQuickReplyCreateBodySchema,
  ChatQuickReplyListSchema,
  ChatQuickReplyReorderBodySchema,
  ChatQuickReplySchema,
  ChatQuickReplyUpdateBodySchema,
  ChatReadResponseSchema,
  ChatSendMessageBodySchema,
  ChatStaffUnreadCountSchema,
  ChatStatsSchema,
  ChatUnreadCountSchema,
  OkResponseSchema,
} from '@jornada/shared';
import type { FastifyRequest } from 'fastify';
import { auditActor, auditPatientRead, searchAuditMetadata } from '../../core/audit/index.js';
import { Errors } from '../../core/http/errors.js';
import { requirePermission } from '../../core/http/guards.js';
import type { ModuleContext, ZodFastifyInstance } from '../../core/modules/types.js';
import {
  createQuickReply,
  deleteQuickReply,
  listQuickReplies,
  reorderQuickReplies,
  updateQuickReply,
} from './quick-replies.js';
import type { ChatServiceImpl } from './service.js';

const ConversationParams = z.object({ id: z.uuid() });
const MessageParams = z.object({ id: z.uuid(), messageId: z.uuid() });
const OwnMessageParams = z.object({ messageId: z.uuid() });
const PatientParams = z.object({ patientId: z.uuid() });
const QuickReplyParams = z.object({ id: z.uuid() });

/** Sending messages: 60/min per user (typing bursts and retries fit; scripts do not). */
const sendRateLimit = {
  max: 60,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  keyGenerator: (r: FastifyRequest) => `chat-send|${r.userOrNull?.id ?? r.ip}`,
};

/**
 * HTTP API of the chat module, mounted at `/api/m/chat` behind the core guard (session + module
 * enabled for the tenant). Every query is filtered by the tenant of the session.
 */
export async function chatRoutes(app: ZodFastifyInstance, ctx: ModuleContext, chat: ChatServiceImpl): Promise<void> {
  const self = requirePermission('chat.self');
  const read = requirePermission('chat.read');
  const reply = requirePermission('chat.reply');
  const assign = requirePermission('chat.assign');
  const manage = requirePermission('chat.quick_replies.manage');

  // ------------------------------------------------------------------------------- patient

  app.get('/me/conversation', { onRequest: self, schema: { response: { 200: ChatPatientConversationSchema } } }, async (request) => {
    const { tenantId, id } = request.user;
    const conversation = await chat.ensureConversation(tenantId, id);
    return chat.patientConversationDto(tenantId, conversation);
  });

  app.get(
    '/me/messages',
    { onRequest: self, schema: { querystring: ChatMessagesQuerySchema, response: { 200: ChatMessagePageSchema } } },
    async (request) => {
      const { tenantId, id } = request.user;
      const conversation = await chat.findConversationByPatient(tenantId, id);
      if (!conversation) return { items: [], nextCursor: null };
      return chat.listMessages(tenantId, conversation.id, request.query);
    },
  );

  app.post(
    '/me/messages',
    {
      onRequest: self,
      config: { rateLimit: sendRateLimit },
      schema: { body: ChatSendMessageBodySchema, response: { 200: ChatMessageSchema, 201: ChatMessageSchema } },
    },
    async (request, reply) => {
      const { tenantId, id } = request.user;
      const { message, created } = await chat.receivePatientMessage(tenantId, {
        patientId: id,
        body: request.body.body,
        fileIds: request.body.fileIds,
        clientId: request.body.clientId ?? null,
        channel: 'app',
      });
      return reply.code(created ? 201 : 200).send(message);
    },
  );

  app.delete(
    '/me/messages/:messageId',
    { onRequest: self, schema: { params: OwnMessageParams, response: { 200: ChatMessageSchema } } },
    async (request) => {
      const { tenantId, id } = request.user;
      const conversation = await chat.findConversationByPatient(tenantId, id);
      if (!conversation) throw Errors.notFound('Mensagem não encontrada.');
      const message = await chat.deleteMessage(tenantId, conversation, request.params.messageId, { id, type: 'patient' }, CHAT_DELETE_WINDOW_HOURS);
      await ctx.audit.log({ ...auditActor(request), action: 'chat.message.delete', entity: 'chat_message', entityId: message.id, metadata: { conversationId: conversation.id } });
      return message;
    },
  );

  app.post('/me/read', { onRequest: self, schema: { response: { 200: ChatReadResponseSchema } } }, async (request) => {
    const { tenantId, id } = request.user;
    const conversation = await chat.ensureConversation(tenantId, id);
    const { readAt } = await chat.markRead(tenantId, conversation, { type: 'patient', userId: id });
    return { ok: true as const, readAt: (readAt ?? new Date()).toISOString(), unreadCount: await chat.patientUnread(tenantId, conversation) };
  });

  app.get('/me/unread-count', { onRequest: self, schema: { response: { 200: ChatUnreadCountSchema } } }, async (request) => {
    const { tenantId, id } = request.user;
    return { count: await chat.getUnreadForPatient(tenantId, id) };
  });

  // ------------------------------------------------------------------------------- staff

  app.get(
    '/conversations',
    { onRequest: read, schema: { querystring: ChatConversationListQuerySchema, response: { 200: ChatConversationListResponseSchema } } },
    async (request) => {
      const result = await chat.listConversations(request.user.tenantId, request.user.id, request.query);
      if (request.query.q?.trim()) {
        await auditPatientRead(ctx.audit, request, {
          action: 'chat.conversation.search',
          entity: 'chat_conversation',
          metadata: searchAuditMetadata(request.query.q, result.items.map((c) => c.patient.id)),
        });
      }
      return result;
    },
  );

  app.get(
    '/conversations/:id',
    { onRequest: read, schema: { params: ConversationParams, response: { 200: ChatConversationDetailSchema } } },
    async (request) => {
      const detail = await chat.detailById(request.user.tenantId, request.params.id);
      if (!detail) throw Errors.notFound('Conversa não encontrada.');
      await auditPatientRead(ctx.audit, request, {
        action: 'chat.conversation.detail',
        entity: 'chat_conversation',
        entityId: detail.id,
        patientId: detail.patient.id,
      });
      return detail;
    },
  );

  app.get(
    '/conversations/:id/messages',
    { onRequest: read, schema: { params: ConversationParams, querystring: ChatMessagesQuerySchema, response: { 200: ChatMessagePageSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const conversation = await chat.requireConversation(tenantId, request.params.id);
      const page = await chat.listMessages(tenantId, conversation.id, request.query);
      // LGPD: the team opening a conversation is audited (once per opening, not per older page).
      if (!request.query.before) {
        await ctx.audit.log({
          ...auditActor(request),
          action: 'chat.conversation.view',
          entity: 'chat_conversation',
          entityId: conversation.id,
          metadata: { patientId: conversation.patientId },
        });
      }
      return page;
    },
  );

  app.post(
    '/conversations/:id/messages',
    {
      onRequest: reply,
      config: { rateLimit: sendRateLimit },
      schema: { params: ConversationParams, body: ChatSendMessageBodySchema, response: { 200: ChatMessageSchema, 201: ChatMessageSchema } },
    },
    async (request, res) => {
      const tenantId = request.user.tenantId;
      const conversation = await chat.requireConversation(tenantId, request.params.id);
      const { message, created } = await chat.sendStaffMessage(tenantId, conversation, request.user, {
        body: request.body.body,
        fileIds: request.body.fileIds,
        clientId: request.body.clientId ?? null,
        via: request.body.via,
      });
      return res.code(created ? 201 : 200).send(message);
    },
  );

  app.delete(
    '/conversations/:id/messages/:messageId',
    { onRequest: reply, schema: { params: MessageParams, response: { 200: ChatMessageSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const conversation = await chat.requireConversation(tenantId, request.params.id);
      const message = await chat.deleteMessage(tenantId, conversation, request.params.messageId, { id: request.user.id, type: 'staff' }, CHAT_DELETE_WINDOW_HOURS);
      await ctx.audit.log({ ...auditActor(request), action: 'chat.message.delete', entity: 'chat_message', entityId: message.id, metadata: { conversationId: conversation.id } });
      return message;
    },
  );

  app.post(
    '/conversations/:id/read',
    { onRequest: read, schema: { params: ConversationParams, response: { 200: ChatReadResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const conversation = await chat.requireConversation(tenantId, request.params.id);
      const { readAt } = await chat.markRead(tenantId, conversation, { type: 'staff', userId: request.user.id });
      return { ok: true as const, readAt: (readAt ?? new Date()).toISOString(), unreadCount: 0 };
    },
  );

  app.post(
    '/conversations/:id/assign',
    { onRequest: assign, schema: { params: ConversationParams, body: ChatAssignBodySchema, response: { 200: ChatConversationSummarySchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const conversation = await chat.requireConversation(tenantId, request.params.id);
      const summary = await chat.assign(tenantId, conversation, request.body.userId, request.user.id);
      await ctx.audit.log({
        ...auditActor(request),
        action: 'chat.conversation.assign',
        entity: 'chat_conversation',
        entityId: conversation.id,
        metadata: { patientId: conversation.patientId, from: conversation.assignedTo, to: request.body.userId },
      });
      return summary;
    },
  );

  for (const [path, status] of [
    ['close', 'closed'],
    ['reopen', 'open'],
  ] as const) {
    app.post(
      `/conversations/:id/${path}`,
      { onRequest: reply, schema: { params: ConversationParams, response: { 200: ChatConversationSummarySchema } } },
      async (request) => {
        const tenantId = request.user.tenantId;
        const conversation = await chat.requireConversation(tenantId, request.params.id);
        const summary = await chat.setStatus(tenantId, conversation, status, request.user.id);
        if (conversation.status !== status) {
          await ctx.audit.log({
            ...auditActor(request),
            action: `chat.conversation.${path}`,
            entity: 'chat_conversation',
            entityId: conversation.id,
            metadata: { patientId: conversation.patientId },
          });
        }
        return summary;
      },
    );
  }

  app.get(
    '/patients/:patientId/conversation',
    { onRequest: read, schema: { params: PatientParams, response: { 200: ChatConversationDetailSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const patient = await chat.findPatient(tenantId, request.params.patientId);
      if (!patient) throw Errors.notFound('Paciente não encontrado.');
      const conversation = await chat.ensureConversation(tenantId, patient.id);
      await auditPatientRead(ctx.audit, request, {
        action: 'chat.conversation.detail',
        entity: 'chat_conversation',
        entityId: conversation.id,
        patientId: patient.id,
      });
      return (await chat.detailById(tenantId, conversation.id))!;
    },
  );

  app.get('/unread-count', { onRequest: read, schema: { response: { 200: ChatStaffUnreadCountSchema } } }, async (request) =>
    chat.staffUnread(request.user.tenantId),
  );

  app.get('/stats', { onRequest: read, schema: { response: { 200: ChatStatsSchema } } }, async (request) =>
    chat.stats(request.user.tenantId, request.user.id),
  );

  // ------------------------------------------------------------------------------- quick replies

  app.get('/quick-replies', { onRequest: reply, schema: { response: { 200: ChatQuickReplyListSchema } } }, async (request) => ({
    items: await listQuickReplies(ctx.db, request.user.tenantId),
  }));

  app.post(
    '/quick-replies',
    { onRequest: manage, schema: { body: ChatQuickReplyCreateBodySchema, response: { 201: ChatQuickReplySchema } } },
    async (request, res) => {
      const item = await createQuickReply(ctx.db, request.user.tenantId, request.user.id, request.body);
      await ctx.audit.log({ ...auditActor(request), action: 'chat.quick_reply.create', entity: 'chat_quick_reply', entityId: item.id, metadata: { title: item.title } });
      return res.code(201).send(item);
    },
  );

  app.put(
    '/quick-replies/order',
    { onRequest: manage, schema: { body: ChatQuickReplyReorderBodySchema, response: { 200: ChatQuickReplyListSchema } } },
    async (request) => {
      const items = await reorderQuickReplies(ctx.db, request.user.tenantId, request.body.ids);
      await ctx.audit.log({ ...auditActor(request), action: 'chat.quick_reply.reorder', entity: 'chat_quick_reply', metadata: { count: items.length } });
      return { items };
    },
  );

  app.patch(
    '/quick-replies/:id',
    { onRequest: manage, schema: { params: QuickReplyParams, body: ChatQuickReplyUpdateBodySchema, response: { 200: ChatQuickReplySchema } } },
    async (request) => {
      const item = await updateQuickReply(ctx.db, request.user.tenantId, request.params.id, request.body);
      await ctx.audit.log({
        ...auditActor(request),
        action: 'chat.quick_reply.update',
        entity: 'chat_quick_reply',
        entityId: item.id,
        metadata: { fields: Object.keys(request.body) },
      });
      return item;
    },
  );

  app.delete(
    '/quick-replies/:id',
    { onRequest: manage, schema: { params: QuickReplyParams, response: { 200: OkResponseSchema } } },
    async (request) => {
      const row = await deleteQuickReply(ctx.db, request.user.tenantId, request.params.id);
      await ctx.audit.log({ ...auditActor(request), action: 'chat.quick_reply.delete', entity: 'chat_quick_reply', entityId: row.id, metadata: { title: row.title } });
      return { ok: true as const };
    },
  );
}
