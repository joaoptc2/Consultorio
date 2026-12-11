import { and, asc, eq } from 'drizzle-orm';
import type { ModuleContext, PatientDataInput } from '../../core/modules/types.js';
import type { AgendaRuntime } from './runtime.js';
import { agendaAppointments, agendaRescheduleRequests } from './schema.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** LGPD export: the patient's appointments and reschedule requests (team-only notes excluded). */
export async function exportAgendaPatientData(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<Record<string, unknown>> {
  const appointments = await ctx.db
    .select()
    .from(agendaAppointments)
    .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.patientId, patientId)))
    .orderBy(asc(agendaAppointments.startsAt));
  const requests = await ctx.db
    .select()
    .from(agendaRescheduleRequests)
    .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.patientId, patientId)))
    .orderBy(asc(agendaRescheduleRequests.createdAt));
  return {
    appointments: appointments.map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      startsAt: iso(a.startsAt),
      endsAt: iso(a.endsAt),
      admissionAt: iso(a.admissionAt),
      status: a.status,
      patientNotes: a.patientNotes,
      confirmedAt: iso(a.confirmedAt),
      cancelledAt: iso(a.cancelledAt),
      cancelReason: a.cancelReason,
    })),
    rescheduleRequests: requests.map((r) => ({
      appointmentId: r.appointmentId,
      message: r.message,
      preferredPeriods: r.preferredPeriods,
      status: r.status,
      resolution: r.resolution,
      resolutionNote: r.resolutionNote,
      createdAt: iso(r.createdAt),
      resolvedAt: iso(r.resolvedAt),
    })),
  };
}

/**
 * Anonymization: Google Calendar events of the patient's appointments may carry her name
 * (privacy modes `name_and_type`/`full`): re-push them so Google gets the anonymized name.
 */
export async function anonymizeAgendaPatient(rt: AgendaRuntime, { tenantId, patientId }: PatientDataInput): Promise<void> {
  await rt.google.repushPatient(tenantId, patientId);
}
