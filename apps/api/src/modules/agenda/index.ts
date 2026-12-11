/**
 * Module "agenda" — Agenda cirúrgica com sincronização Google (docs/MODULES.md → Módulo agenda,
 * docs/modules/agenda.md, docs/GOOGLE-CALENDAR.md).
 *
 * Surgeries, consultations, returns and time blocks per professional, with conflict detection,
 * patient confirmation / reschedule requests, automatic reminders (push + chat), ICS export and a
 * two-way Google Calendar sync (OAuth per clinic/professional, push job, incremental pull with
 * sync tokens, watch channels + webhook, 10-minute maintenance tick).
 *
 * Mounted at `/api/m/agenda` (patient `/me/*`, team, admin catalog and Google settings) and
 * `/api/m/agenda/public/google/{callback,webhook}`. Provides the `agenda` service
 * (core/services/contracts.ts), emits `agenda.appointment.changed` / `agenda.reminder.sent` and
 * listens to `whatsapp.button.reply` (`agenda.confirm:<id>` / `agenda.reschedule:<id>`).
 */
import { AGENDA_CLINIC_EDITABLE_SETTINGS, type AgendaPublicSettings, type AgendaSettings, AgendaSettingsSchema } from '@jornada/shared';
import { type ModuleContext, defineModule } from '../../core/modules/types.js';
import { handleAgendaButtonReply } from './buttons.js';
import { AGENDA_JOBS, type PullJobData, type PushJobData, type WatchJobData } from './google/sync.js';
import { anonymizeAgendaPatient, exportAgendaPatientData } from './privacy.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerGoogleRoutes } from './routes/google.js';
import { registerPatientRoutes } from './routes/patient.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerStaffRoutes } from './routes/staff.js';
import { type AgendaRuntime, type GatewayFactory, gatewayFromEnv, runtimeCache } from './runtime.js';
import { seedAgendaDemo } from './seed.js';
import { createAgendaService } from './service.js';

/** Google maintenance (pull fallback, channel renewal, push retries): every 10 minutes. */
export const AGENDA_TICK_CRON = '*/10 * * * *';
/** Automatic reminders (`reminderHoursBefore`): every 5 minutes. */
export const AGENDA_REMINDERS_CRON = '*/5 * * * *';

export interface AgendaModuleOptions {
  /** Google gateway of a core (default: real gateway when GOOGLE_* is configured, else unconfigured). */
  gateway?: GatewayFactory;
}

export function agendaPublicSettings(s: AgendaSettings): AgendaPublicSettings {
  return {
    weekDays: s.weekDays,
    dayStart: s.dayStart,
    dayEnd: s.dayEnd,
    slotMinutes: s.slotMinutes,
    patientCanReschedule: s.patientCanReschedule,
  };
}

async function registerJobs(ctx: ModuleContext, rt: AgendaRuntime): Promise<void> {
  const { jobs } = ctx;
  // Push/pull/watch handlers record failures themselves (sync_state/last_error + backoff) and never
  // throw for Google errors; the queue retry only covers unexpected crashes.
  await jobs.register<PushJobData>(AGENDA_JOBS.push, (data) => rt.google.runPush(data), {
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 300,
  });
  await jobs.register<PullJobData>(AGENDA_JOBS.pull, (data) => rt.google.runPull(data), {
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 900,
  });
  await jobs.register<WatchJobData>(AGENDA_JOBS.watch, (data) => rt.google.runWatch(data), {
    retryLimit: 1,
    retryDelay: 120,
    expireInSeconds: 120,
  });
  await jobs.register(
    AGENDA_JOBS.tick,
    async () => {
      await rt.google.runTick();
    },
    { retryLimit: 0, expireInSeconds: 300 },
  );
  await jobs.register(
    AGENDA_JOBS.reminders,
    async () => {
      await rt.appointments.runRemindersForAllTenants();
    },
    { retryLimit: 0, expireInSeconds: 300 },
  );
  await jobs.schedule(AGENDA_JOBS.tick, AGENDA_TICK_CRON);
  await jobs.schedule(AGENDA_JOBS.reminders, AGENDA_REMINDERS_CRON);
}

/** Module factory (tests pass a fake Google gateway); `agendaModule` is the installed instance. */
export function createAgendaModule(opts: AgendaModuleOptions = {}) {
  const runtimeFor = runtimeCache(opts.gateway ?? ((ctx) => gatewayFromEnv(ctx.env)));
  return defineModule({
    key: 'agenda',
    settingsSchema: AgendaSettingsSchema,
    publicSettings: (settings) => ({ ...agendaPublicSettings(settings) }),
    clinicEditableSettings: [...AGENDA_CLINIC_EDITABLE_SETTINGS],
    routes: async (app, ctx) => {
      const rt = runtimeFor(ctx);
      await registerPatientRoutes(app, rt);
      await registerStaffRoutes(app, rt);
      await registerAdminRoutes(app, rt);
      await registerGoogleRoutes(app, rt);
    },
    publicRoutes: async (app, ctx) => {
      await registerPublicRoutes(app, runtimeFor(ctx));
    },
    onReady: async (ctx) => {
      const rt = runtimeFor(ctx);
      ctx.services.provide('agenda', createAgendaService(ctx));
      // Quick replies of the reminder template sent by an external channel (WhatsApp).
      ctx.events.on('whatsapp.button.reply', async (event) => {
        await handleAgendaButtonReply(ctx, rt.appointments, event);
      });
      await registerJobs(ctx, rt);
    },
    seedDemo: async (ctx, tenant) => {
      await seedAgendaDemo(runtimeFor(ctx), tenant);
    },
    exportPatientData: exportAgendaPatientData,
    anonymizePatient: async (ctx, input) => {
      await anonymizeAgendaPatient(runtimeFor(ctx), input);
    },
  });
}

export const agendaModule = createAgendaModule();

export default agendaModule;
