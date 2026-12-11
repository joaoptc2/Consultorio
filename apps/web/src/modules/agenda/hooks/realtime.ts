/**
 * Keeps agenda screens fresh from Socket.IO (docs/modules/agenda.md → Tempo real):
 * - `agenda:appointment` → staff room + the patient's own room;
 * - `agenda:reschedule-request` and `agenda:sync` → staff room (`agenda:sync` also refreshes the
 *   Google busy blocks of the grid).
 * Several components may mount these hooks at once; invalidations use `cancelRefetch: false`, so
 * concurrent calls never restart a request already in flight.
 */
import {
  AGENDA_SOCKET_EVENTS,
  type AgendaAppointmentSocketPayload,
  type AgendaGoogleStatusDto,
  type AgendaSyncSocketPayload,
} from '@jornada/shared';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useSocketEvent } from '@/core/realtime';
import { agendaKeys } from '../api';
import { invalidateStaffAgenda } from './queries';

export function handleStaffAppointmentEvent(qc: QueryClient, payload: Partial<AgendaAppointmentSocketPayload> | null | undefined): void {
  invalidateStaffAgenda(qc);
  if (payload?.appointmentId) void qc.invalidateQueries({ queryKey: agendaKeys.appointment(payload.appointmentId) }, { cancelRefetch: false });
}

export function handleSyncEvent(qc: QueryClient, payload: Partial<AgendaSyncSocketPayload> | null | undefined): void {
  if (payload?.overall) {
    qc.setQueryData<AgendaGoogleStatusDto>(agendaKeys.googleStatus, (current) => (current ? { ...current, overall: payload.overall! } : current));
  }
  void qc.invalidateQueries({ queryKey: agendaKeys.google }, { cancelRefetch: false });
  // A pull may have imported, moved or removed Google busy blocks ("Ocupado") shown on the grid
  // and used by the availability of the new appointment dialog.
  void qc.invalidateQueries({ queryKey: agendaKeys.externalAll }, { cancelRefetch: false });
  void qc.invalidateQueries({ queryKey: agendaKeys.availabilityAll }, { cancelRefetch: false });
}

/** Team screens (grid, today panel, KPIs, requests, Google chip). */
export function useAgendaStaffRealtime(): void {
  const qc = useQueryClient();
  useSocketEvent<AgendaAppointmentSocketPayload>(AGENDA_SOCKET_EVENTS.appointment, (payload) => handleStaffAppointmentEvent(qc, payload));
  useSocketEvent(AGENDA_SOCKET_EVENTS.rescheduleRequest, () => invalidateStaffAgenda(qc));
  useSocketEvent<AgendaSyncSocketPayload>(AGENDA_SOCKET_EVENTS.sync, (payload) => handleSyncEvent(qc, payload));
}

/** Patient screens (own appointments only). */
export function useAgendaPatientRealtime(): void {
  const qc = useQueryClient();
  useSocketEvent(AGENDA_SOCKET_EVENTS.appointment, () => {
    void qc.invalidateQueries({ queryKey: agendaKeys.patient }, { cancelRefetch: false });
  });
}
