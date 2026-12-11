import { and, eq, gt, inArray } from 'drizzle-orm';
import type { ModuleContext } from '../../core/modules/types.js';
import type { AgendaAppointmentSummary, AgendaService } from '../../core/services/contracts.js';
import { loadAppointmentViews, toSummary } from './repo.js';
import { agendaAppointments } from './schema.js';

/** Statuses of appointments that will still happen. */
const LIVE_STATUSES = ['pending_confirmation', 'confirmed', 'reschedule_requested'];

/**
 * `ctx.services.get('agenda')` (core/services/contracts.ts). Consumers check
 * `ctx.modules.isEnabled(tenantId, 'agenda')` first; the provider checks again (empty results for a
 * tenant without the module) and every query filters by tenant.
 */
export function createAgendaService(ctx: ModuleContext): AgendaService {
  const { db } = ctx;
  const enabled = (tenantId: string) => ctx.modules.isEnabled(tenantId, 'agenda');
  return {
    async getUpcomingForPatient(tenantId, patientId, limit = 5): Promise<AgendaAppointmentSummary[]> {
      if (!(await enabled(tenantId))) return [];
      const a = agendaAppointments;
      const views = await loadAppointmentViews(
        db,
        tenantId,
        and(eq(a.patientId, patientId), inArray(a.status, LIVE_STATUSES), gt(a.endsAt, new Date())),
        { limit: Math.max(1, Math.min(limit, 50)) },
      );
      return views.map(toSummary);
    },

    async getNextSurgeryForPatient(tenantId, patientId): Promise<AgendaAppointmentSummary | null> {
      if (!(await enabled(tenantId))) return null;
      const a = agendaAppointments;
      const [view] = await loadAppointmentViews(
        db,
        tenantId,
        and(eq(a.patientId, patientId), eq(a.kind, 'surgery'), inArray(a.status, LIVE_STATUSES), gt(a.endsAt, new Date())),
        { limit: 1 },
      );
      return view ? toSummary(view) : null;
    },
  };
}
