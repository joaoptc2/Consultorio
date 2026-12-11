/**
 * Socket.IO handlers of the whatsapp module (server → client, `WHATSAPP_SOCKET_EVENTS`):
 * - `whatsapp:unmatched` (staff room): queue changed → badge count + list refresh;
 * - `whatsapp:contact` (staff room): a patient wrote → her 24 h window/status refresh;
 * - `whatsapp:account` (admins): account health changed → settings page refresh.
 */
import { WHATSAPP_SOCKET_EVENTS, type WhatsAppAccountEvent, type WhatsAppContactEvent, type WhatsAppUnmatchedEvent } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useSocketEvent } from '@/core/realtime';
import { whatsappKeys } from '../api';

export function useUnmatchedRealtime(): void {
  const qc = useQueryClient();
  useSocketEvent<WhatsAppUnmatchedEvent>(WHATSAPP_SOCKET_EVENTS.unmatched, (event) => {
    if (typeof event?.openCount === 'number') qc.setQueryData<number>(whatsappKeys.unmatchedCount, event.openCount);
    void qc.invalidateQueries({ queryKey: whatsappKeys.unmatchedAll });
  });
}

/** Refreshes the WhatsApp status of `patientId` when she sends a message (window reopens). */
export function useContactRealtime(patientId: string | null | undefined): void {
  const qc = useQueryClient();
  useSocketEvent<WhatsAppContactEvent>(WHATSAPP_SOCKET_EVENTS.contact, (event) => {
    if (!patientId || event?.patientId !== patientId) return;
    void qc.invalidateQueries({ queryKey: whatsappKeys.patient(patientId) });
  });
}

export function useAccountRealtime(): void {
  const qc = useQueryClient();
  useSocketEvent<WhatsAppAccountEvent>(WHATSAPP_SOCKET_EVENTS.account, () => {
    void qc.invalidateQueries({ queryKey: whatsappKeys.account });
    void qc.invalidateQueries({ queryKey: whatsappKeys.templates });
  });
}
