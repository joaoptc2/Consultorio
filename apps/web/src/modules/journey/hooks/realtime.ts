/**
 * Keeps journey data fresh on `journey:case.updated` (sent to the patient and to the staff room on
 * every change). Several screens may mount this hook at once: invalidations use
 * `cancelRefetch: false`, so concurrent calls never restart a request already in flight.
 */
import { JOURNEY_SOCKET_EVENTS, type JourneyCaseSocketPayload } from '@jornada/shared';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useSocketEvent } from '@/core/realtime';
import { journeyKeys } from '../api';
import { isRecentLocalCaseEdit } from './staff';

export function handleCaseUpdated(qc: QueryClient, payload: Partial<JourneyCaseSocketPayload> | null | undefined): void {
  const opts = { cancelRefetch: false } as const;
  // Patient screens (only cached for the patient themself).
  void qc.invalidateQueries({ queryKey: journeyKeys.me }, opts);
  // Team screens.
  void qc.invalidateQueries({ queryKey: journeyKeys.stats }, opts);
  void qc.invalidateQueries({ queryKey: journeyKeys.casesAll }, opts);
  if (payload?.patientId) void qc.invalidateQueries({ queryKey: journeyKeys.patient(payload.patientId) }, opts);
  if (payload?.caseId && !isRecentLocalCaseEdit(payload.caseId)) {
    void qc.invalidateQueries({ queryKey: journeyKeys.case(payload.caseId) }, opts);
  }
}

export function useJourneyRealtime(): void {
  const qc = useQueryClient();
  useSocketEvent<JourneyCaseSocketPayload>(JOURNEY_SOCKET_EVENTS.caseUpdated, (payload) => handleCaseUpdated(qc, payload));
}
