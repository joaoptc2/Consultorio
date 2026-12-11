/**
 * `onReady` wiring of the journey module: background jobs, the agenda event listener and the
 * `journey` cross-module service. Everything that receives a tenant id checks that the module is
 * enabled for that tenant first.
 */
import { and, eq } from 'drizzle-orm';
import type { JourneyService } from '../../core/services/contracts.js';
import type { JourneyDomain } from './domain.js';
import { journeyCases } from './schema.js';

/** Hourly cron: fans out one `journey.tenant-tick` per tenant with the module enabled. */
export const JOURNEY_TICK_JOB = 'journey.tick';
/** Per-tenant work: advance statuses, sync stage statuses, send due-tomorrow reminders. */
export const JOURNEY_TENANT_TICK_JOB = 'journey.tenant-tick';
/** Minute 7 of every hour (reminders go out at the first tick after `reminderHour`, clinic time). */
export const JOURNEY_TICK_CRON = '7 * * * *';

export interface TenantTickData {
  tenantId: string;
}

export async function registerJobs(domain: JourneyDomain): Promise<void> {
  const { ctx } = domain;

  await ctx.jobs.register(JOURNEY_TICK_JOB, async () => {
    const tenantIds = await ctx.modules.enabledTenants('journey');
    for (const tenantId of tenantIds) {
      await ctx.jobs.send<TenantTickData>(JOURNEY_TENANT_TICK_JOB, { tenantId }, { singletonKey: `${JOURNEY_TENANT_TICK_JOB}.${tenantId}` });
    }
  });

  await ctx.jobs.register<TenantTickData>(
    JOURNEY_TENANT_TICK_JOB,
    async (data) => {
      if (!data?.tenantId) return;
      if (!(await ctx.modules.isEnabled(data.tenantId, 'journey'))) return;
      const result = await domain.tick(data.tenantId);
      if (result.advanced > 0 || result.reminders > 0) {
        ctx.logger.info({ tenantId: data.tenantId, ...result }, 'journey tick');
      }
    },
    { retryLimit: 2, retryDelay: 60, expireInSeconds: 600 },
  );

  await ctx.jobs.schedule(JOURNEY_TICK_JOB, JOURNEY_TICK_CRON);
}

export function registerListeners(domain: JourneyDomain): void {
  domain.ctx.events.on('agenda.appointment.changed', async (event) => {
    // applyAgendaAppointment ignores non-surgery appointments and tenants without the module.
    await domain.applyAgendaAppointment(event);
  });
}

/** Implementation of the `journey` contract (core/services/contracts.ts). */
export function createJourneyService(domain: JourneyDomain): JourneyService {
  const enabled = (tenantId: string) => domain.ctx.modules.isEnabled(tenantId, 'journey');
  return {
    async getPatientSummary(tenantId, patientId) {
      if (!(await enabled(tenantId))) return null;
      const map = await domain.summaries(tenantId, [patientId]);
      return map.get(patientId) ?? null;
    },
    async getPatientSummaries(tenantId, patientIds) {
      if (!(await enabled(tenantId))) return new Map();
      return domain.summaries(tenantId, patientIds);
    },
    async caseBelongsToPatient(tenantId, caseId, patientId) {
      const [row] = await domain.db
        .select({ id: journeyCases.id })
        .from(journeyCases)
        .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, caseId), eq(journeyCases.patientId, patientId)))
        .limit(1);
      return Boolean(row);
    },
  };
}
