import { and, eq, gt, inArray } from 'drizzle-orm';
import type { AgendaAppointmentSummary, AgendaService } from '../../core/services/contracts.js';
import type { Db } from '../../core/db/client.js';
import { loadAppointmentViews, toSummary } from './repo.js';
import { agendaAppointments } from './schema.js';

const LIVE_STATUSES = ['pending_confirmation', 'confirmed', 'reschedule_requested'];

/**
 * `ctx.services.get('agenda')` (core/services/contracts.ts). Callers check
 * `ctx.modules.isEnabled(tenantId, 'agenda')` first; every query filters by tenant.
 */
export function createAgendaService(db: Db): AgendaService {
  return {
    async getUpcomingForPatient(tenantId, patientId, limit = 5): Promise<AgendaAppointmentSummary[]> {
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
