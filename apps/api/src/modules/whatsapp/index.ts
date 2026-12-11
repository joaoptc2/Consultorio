import {
  WHATSAPP_CLINIC_EDITABLE_SETTINGS,
  type WhatsAppSettings,
  WhatsAppInviteExtensionSchema,
  WhatsAppSettingsSchema,
  brPhoneVariants,
} from '@jornada/shared';
import { and, eq } from 'drizzle-orm';
import { type ModuleContext, defineModule } from '../../core/modules/types.js';
import { type TemplatesSyncJob, checkAccount, publicStateOf } from './accounts.js';
import { consentStateOf, consentTextOf, recordConsent } from './consent.js';
import { type WhatsAppWebhookJob, processMarkRead, processWebhookJob } from './inbound.js';
import {
  SEND_RETRY_LIMIT,
  type WhatsAppFakeStatusJob,
  WhatsAppChannelAdapter,
  type WhatsAppSendJob,
  type WhatsAppTemplateSendJob,
  enqueueTemplate,
  processFakeStatusJob,
  processSendJob,
  processTemplateSendJob,
} from './outbound.js';
import { isPatientAvailable, loadContact, loadPatient } from './patients.js';
import { anonymizeWhatsAppPatient, exportWhatsAppPatientData, purgeWhatsAppExpiredData } from './privacy.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerPatientRoutes } from './routes/patient.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerStaffRoutes } from './routes/staff.js';
import {
  CONTENT_JOB_RETENTION_SECONDS,
  WHATSAPP_JOBS,
  type WhatsAppModuleOptions,
  type WhatsAppRuntime,
  isAccountUsable,
  isEnabled,
  loadAccount,
  runtimeCache,
  settingsOf,
} from './runtime.js';
import { whatsappContacts } from './schema.js';
import { seedWhatsAppDemo } from './seed.js';
import { ensureCatalog, syncTemplates } from './templates.js';

export type { WhatsAppModuleOptions } from './runtime.js';

async function forEachTenant(rt: WhatsAppRuntime, tenantId: string | undefined, fn: (tenantId: string) => Promise<void>): Promise<void> {
  const ids = tenantId ? [tenantId] : await rt.ctx.modules.enabledTenants('whatsapp');
  for (const id of ids) {
    if (!(await isEnabled(rt, id))) continue;
    try {
      await fn(id);
    } catch (err) {
      rt.ctx.logger.error({ err, tenantId: id }, 'whatsapp: tenant job failed');
    }
  }
}

function registerListeners(rt: WhatsAppRuntime): void {
  const { ctx } = rt;

  // Appointment reminders (agenda) → `jr_lembrete_compromisso` with confirm/reschedule quick replies.
  ctx.events.on('agenda.reminder.sent', async (e) => {
    if (!(await isEnabled(rt, e.tenantId))) return;
    if (!(await settingsOf(rt, e.tenantId)).appointmentReminders) return;
    if (!isAccountUsable(await loadAccount(rt, e.tenantId))) return;
    await enqueueTemplate(rt, {
      tenantId: e.tenantId,
      patientId: e.patientId,
      key: 'jr_lembrete_compromisso',
      build: { kind: 'appointment', appointmentId: e.appointmentId, startsAt: e.startsAt },
      chatMessageId: e.chatMessageId,
      source: 'agenda',
    });
  });

  // Task reminders (journey) → `jr_orientacoes_pendentes` (no task titles: minimal health data).
  ctx.events.on('journey.task.reminder.sent', async (e) => {
    if (!(await isEnabled(rt, e.tenantId))) return;
    if (!(await settingsOf(rt, e.tenantId)).journeyReminders) return;
    if (!isAccountUsable(await loadAccount(rt, e.tenantId))) return;
    await enqueueTemplate(rt, { tenantId: e.tenantId, patientId: e.patientId, key: 'jr_orientacoes_pendentes', build: { kind: 'journey' }, chatMessageId: null, source: 'journey' });
  });

  // A new phone invalidates the opt-in of the previous one and the WhatsApp identity bound to it.
  ctx.events.on('user.phone.changed', async (e) => {
    if (e.role !== 'patient') return;
    const variants = e.phoneE164 ? brPhoneVariants(e.phoneE164) : [];
    const contact = await loadContact(rt, e.tenantId, e.userId);
    if (contact && !(contact.waId && variants.includes(`+${contact.waId}`))) {
      await ctx.db.delete(whatsappContacts).where(and(eq(whatsappContacts.tenantId, e.tenantId), eq(whatsappContacts.id, contact.id)));
    }
    if (e.previousPhoneE164 && !variants.includes(e.previousPhoneE164)) {
      const previous = await consentStateOf(rt, e.tenantId, e.userId, e.previousPhoneE164);
      if (previous.summary.state === 'opted_in') {
        await recordConsent(rt, { tenantId: e.tenantId, patientId: e.userId, action: 'opt_out', source: 'phone_changed', phoneE164: e.previousPhoneE164, recordedBy: e.changedBy });
      }
    }
  });

  // Invite acceptance with the (unchecked by default) WhatsApp checkbox → opt-in with the text shown.
  ctx.events.on('user.invite.accepted', async (e) => {
    if (e.role !== 'patient' || !(await isEnabled(rt, e.tenantId))) return;
    const parsed = WhatsAppInviteExtensionSchema.safeParse(e.extensions?.whatsapp);
    if (!parsed.success || !parsed.data.optIn) return;
    const text = await consentTextOf(rt, e.tenantId);
    if ((parsed.data.textVersion && parsed.data.textVersion !== text.version) || (parsed.data.textSha256 && parsed.data.textSha256 !== text.sha256)) {
      ctx.logger.warn({ tenantId: e.tenantId }, 'whatsapp: invite opt-in ignored (consent text changed)');
      return;
    }
    const patient = await loadPatient(rt, e.tenantId, e.userId);
    if (!isPatientAvailable(patient) || !patient.phoneE164) return;
    await recordConsent(rt, { tenantId: e.tenantId, patientId: e.userId, action: 'opt_in', source: 'invite', phoneE164: patient.phoneE164, text, ip: e.ip, userAgent: e.userAgent });
  });

  // Blue ticks when the team reads a WhatsApp conversation.
  ctx.events.on('chat.conversation.read', async (e) => {
    if (!(await isEnabled(rt, e.tenantId))) return;
    await ctx.jobs.send(WHATSAPP_JOBS.markRead, { tenantId: e.tenantId, patientId: e.patientId }, { singletonKey: `read:${e.patientId}` });
  });
}

async function registerJobs(rt: WhatsAppRuntime): Promise<void> {
  const { jobs } = rt.ctx;
  await jobs.register<WhatsAppWebhookJob>(WHATSAPP_JOBS.webhook, (data) => processWebhookJob(rt, data), {
    teamSize: 4,
    retryLimit: 5,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 300,
    deleteAfterSeconds: CONTENT_JOB_RETENTION_SECONDS,
  });
  await jobs.register<WhatsAppSendJob>(
    WHATSAPP_JOBS.send,
    async (data, info) => {
      if (!(await isEnabled(rt, data.tenantId))) {
        await rt.ctx.services.get('chat')?.setDeliveryStatus(data.tenantId, { channel: 'whatsapp', messageId: data.chatMessageId, status: 'skipped', reason: 'not_connected' }).catch(() => null);
        return;
      }
      await processSendJob(rt, data, info);
    },
    { teamSize: 2, retryLimit: SEND_RETRY_LIMIT, retryDelay: 20, retryBackoff: true, expireInSeconds: 300, deleteAfterSeconds: CONTENT_JOB_RETENTION_SECONDS },
  );
  await jobs.register<WhatsAppTemplateSendJob>(
    WHATSAPP_JOBS.templateSend,
    async (data, info) => {
      if (!(await isEnabled(rt, data.tenantId))) return;
      await processTemplateSendJob(rt, data, info);
    },
    { teamSize: 2, retryLimit: SEND_RETRY_LIMIT, retryDelay: 20, retryBackoff: true, expireInSeconds: 300, deleteAfterSeconds: CONTENT_JOB_RETENTION_SECONDS },
  );
  await jobs.register<TemplatesSyncJob>(
    WHATSAPP_JOBS.templatesSync,
    async (data) => {
      await forEachTenant(rt, data.tenantId, async (tenantId) => {
        const account = await loadAccount(rt, tenantId);
        if (!isAccountUsable(account)) return;
        if (data.createMissing) await ensureCatalog(rt, account);
        else await syncTemplates(rt, account);
      });
    },
    { retryLimit: 2, retryDelay: 60, expireInSeconds: 900 },
  );
  await jobs.register<{ tenantId?: string }>(
    WHATSAPP_JOBS.accountHealth,
    async (data) => {
      await forEachTenant(rt, data.tenantId, async (tenantId) => {
        const account = await loadAccount(rt, tenantId);
        if (!account || account.mode !== 'manual' || !['active', 'error', 'restricted'].includes(account.status)) return;
        await checkAccount(rt, account);
      });
    },
    { retryLimit: 1, retryDelay: 300, expireInSeconds: 900 },
  );
  await jobs.register<WhatsAppFakeStatusJob>(WHATSAPP_JOBS.fakeStatus, (data) => processFakeStatusJob(rt, data), { retryLimit: 2, retryDelay: 5, expireInSeconds: 60 });
  await jobs.register<{ tenantId: string; patientId: string }>(WHATSAPP_JOBS.markRead, (data) => processMarkRead(rt, data), { retryLimit: 1, retryDelay: 30, expireInSeconds: 60 });
  await jobs.schedule(WHATSAPP_JOBS.templatesSync, '17 4 * * *', {}, { tz: 'America/Sao_Paulo' });
  await jobs.schedule(WHATSAPP_JOBS.accountHealth, '43 5 * * *', {}, { tz: 'America/Sao_Paulo' });
}

/**
 * Module "whatsapp" — official WhatsApp (Meta Cloud API) with the clinic's own number, MANUAL mode:
 * each clinic pastes the credentials of its own Meta app (docs/specs/whatsapp.md, docs/WHATSAPP.md).
 * Adds the `whatsapp` channel to the chat (adapter + inbound webhook), templates for reminders,
 * consent records (LGPD) and the queue of unidentified numbers. Depends on `chat`.
 *
 * `createWhatsAppModule({ realGateway, fakeGateway, fakeStatusDelays })` lets tests inject gateways;
 * demo accounts always use the fake gateway (and every account with WHATSAPP_FAKE_GATEWAY=true).
 */
export function createWhatsAppModule(opts: WhatsAppModuleOptions = {}) {
  const runtimeFor = runtimeCache(opts);
  return defineModule({
    key: 'whatsapp',
    settingsSchema: WhatsAppSettingsSchema,
    // Live state ({ connected, displayPhone }) comes from `publicState` (account row, cached).
    publicSettings: (_s: WhatsAppSettings) => ({ connected: false, displayPhone: null }),
    publicState: (ctx: ModuleContext, tenantId: string) => publicStateOf(runtimeFor(ctx), tenantId),
    clinicEditableSettings: [...WHATSAPP_CLINIC_EDITABLE_SETTINGS],
    routes: async (app, ctx) => {
      const rt = runtimeFor(ctx);
      await registerAdminRoutes(app, rt);
      await registerStaffRoutes(app, rt);
      await registerPatientRoutes(app, rt);
    },
    publicRoutes: async (app, ctx) => {
      await registerPublicRoutes(app, runtimeFor(ctx));
    },
    onReady: async (ctx) => {
      const rt = runtimeFor(ctx);
      const chat = ctx.services.get('chat');
      if (chat) chat.registerChannel(new WhatsAppChannelAdapter(rt));
      else ctx.logger.warn('whatsapp: chat service not available — the WhatsApp channel is not registered');
      await registerJobs(rt);
      registerListeners(rt);
    },
    seedDemo: async (ctx, tenant) => seedWhatsAppDemo(runtimeFor(ctx), ctx, tenant),
    exportPatientData: exportWhatsAppPatientData,
    anonymizePatient: anonymizeWhatsAppPatient,
    purgeExpiredData: purgeWhatsAppExpiredData,
  });
}

export const whatsappModule = createWhatsAppModule();
export default whatsappModule;
