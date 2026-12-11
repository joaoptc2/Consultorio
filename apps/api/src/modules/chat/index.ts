import { CHAT_ATTACHMENT_MIME, CHAT_ATTACHMENT_PURPOSE, CHAT_CLINIC_EDITABLE_SETTINGS, type ChatPublicSettings, type ChatSettings, ChatSettingsSchema } from '@jornada/shared';
import { type ModuleContext, defineModule } from '../../core/modules/types.js';
import { businessHoursLabel } from './hours.js';
import { anonymizeChatPatient, exportChatPatientData, purgeChatExpiredData } from './privacy.js';
import { registerChatRealtime } from './realtime.js';
import { chatRoutes } from './routes.js';
import { seedChatDemo } from './seed.js';
import { CHAT_JOBS, type ChatAutoReplyJob, type ChatNotifyJob, ChatServiceImpl } from './service.js';

/**
 * Module "chat" — Mensagens (docs/MODULES.md → Módulo chat): one conversation per patient with the
 * clinic team, realtime (Socket.IO), push, quick replies, out-of-hours auto reply and a channel
 * adapter seam for external channels (WhatsApp: `ChatService.registerChannel` / `receiveInbound` /
 * `setDeliveryStatus`).
 *
 * One service instance per core (app/script): created on first use by `routes` or `onReady`.
 */
const services = new WeakMap<object, ChatServiceImpl>();

function serviceFor(ctx: ModuleContext): ChatServiceImpl {
  let svc = services.get(ctx.services);
  if (!svc) {
    svc = new ChatServiceImpl(ctx);
    services.set(ctx.services, svc);
  }
  return svc;
}

export const chatModule = defineModule({
  key: 'chat',
  settingsSchema: ChatSettingsSchema,
  publicSettings: (s: ChatSettings): ChatPublicSettings => ({
    teamName: s.teamName,
    teamInitials: s.teamInitials,
    businessHoursLabel: s.businessHoursLabel || businessHoursLabel(s.businessHours),
    whatsappNotice: s.whatsappNotice,
    allowAttachments: s.allowAttachments,
  }),
  clinicEditableSettings: [...CHAT_CLINIC_EDITABLE_SETTINGS],
  // Images, PDF, audio (voice notes) and video.
  filePurposes: { [CHAT_ATTACHMENT_PURPOSE]: { allowedMimes: CHAT_ATTACHMENT_MIME } },
  routes: async (app, ctx) => {
    await chatRoutes(app, ctx, serviceFor(ctx));
  },
  onReady: async (ctx) => {
    const chat = serviceFor(ctx);
    ctx.services.provide('chat', chat);
    await ctx.jobs.register<ChatNotifyJob>(CHAT_JOBS.notify, (data) => chat.deliverNotifications(data), {
      retryLimit: 3,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: 120,
    });
    await ctx.jobs.register<ChatAutoReplyJob>(
      CHAT_JOBS.autoReply,
      async (data) => {
        await chat.autoReply(data);
      },
      { retryLimit: 2, retryDelay: 15, expireInSeconds: 60 },
    );
    registerChatRealtime(ctx, chat);
  },
  seedDemo: seedChatDemo,
  exportPatientData: exportChatPatientData,
  anonymizePatient: anonymizeChatPatient,
  purgeExpiredData: purgeChatExpiredData,
});

export default chatModule;
