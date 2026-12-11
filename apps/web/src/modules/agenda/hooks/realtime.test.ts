import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { agendaKeys } from '../api';
import { handleStaffAppointmentEvent, handleSyncEvent } from './realtime';

function seeded(): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const range = { from: '2026-12-14T03:00:00.000Z', to: '2026-12-20T03:00:00.000Z' };
  qc.setQueryData(agendaKeys.external(range), { items: [] });
  qc.setQueryData(agendaKeys.googleStatus, { overall: 'synced' });
  qc.setQueryData(agendaKeys.stats, { surgeriesNextWeek: { total: 0 } });
  return qc;
}

const invalidated = (qc: QueryClient, key: readonly unknown[]) => qc.getQueryCache().findAll({ queryKey: key }).every((q) => q.state.isInvalidated);

describe('agenda realtime handlers', () => {
  it('agenda:sync refreshes the Google busy blocks of the grid and the status chip', () => {
    const qc = seeded();
    handleSyncEvent(qc, { overall: 'syncing' });
    expect(invalidated(qc, agendaKeys.externalAll)).toBe(true);
    expect(invalidated(qc, agendaKeys.google)).toBe(true);
    expect(qc.getQueryData<{ overall: string }>(agendaKeys.googleStatus)?.overall).toBe('syncing');
    // Appointment KPIs are not touched by a sync-only event.
    expect(invalidated(qc, agendaKeys.stats)).toBe(false);
  });

  it('agenda:appointment refreshes appointment views (stats included)', () => {
    const qc = seeded();
    handleStaffAppointmentEvent(qc, { appointmentId: 'a1' });
    expect(invalidated(qc, agendaKeys.stats)).toBe(true);
  });
});
