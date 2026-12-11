/** DTO factories for chat tests (valid shapes, deterministic ids). */
import type {
  ChatConversationDetail,
  ChatConversationSummary,
  ChatMessage,
  ChatPatientConversation,
  ChatQuickReply,
} from '@jornada/shared';

export const IDS = {
  tenant: '00000000-0000-4000-8000-000000000001',
  conversation: '00000000-0000-4000-8000-0000000000c1',
  patient: '00000000-0000-4000-8000-0000000000a1',
  ana: '00000000-0000-4000-8000-0000000000b1',
  samir: '00000000-0000-4000-8000-0000000000b2',
};

let seq = 0;
/** Sequential uuid-shaped ids. */
export function uid(): string {
  seq += 1;
  return `00000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`;
}

export const ANA = { id: IDS.ana, name: 'Ana Ribeiro', role: 'staff' as const, jobTitle: 'Atendimento', avatarUrl: null };
export const SAMIR = { id: IDS.samir, name: 'Dr. Samir Fádels', role: 'doctor' as const, jobTitle: 'Cirurgião plástico', avatarUrl: null };
export const MARIANA = { id: IDS.patient, name: 'Mariana Costa', role: 'patient' as const, jobTitle: null, avatarUrl: null };

export function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  const senderType = overrides.senderType ?? 'staff';
  const sender = overrides.sender !== undefined ? overrides.sender : senderType === 'patient' ? MARIANA : senderType === 'staff' ? ANA : null;
  return {
    id: uid(),
    conversationId: IDS.conversation,
    senderType,
    sender,
    senderLabel: senderType === 'patient' ? 'Mariana' : senderType === 'system' ? 'Equipe Fadel' : 'Ana · Atendimento',
    senderShortName: senderType === 'patient' ? 'Mariana' : senderType === 'system' ? 'Equipe Fadel' : 'Ana',
    body: 'Olá',
    kind: 'message',
    channel: 'app',
    attachments: [],
    clientId: null,
    createdAt: '2026-12-10T12:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

export function summary(overrides: Partial<ChatConversationSummary> = {}): ChatConversationSummary {
  return {
    id: uid(),
    patient: { id: uid(), name: 'Mariana Costa', avatarUrl: null, status: 'active' },
    channel: 'app',
    status: 'open',
    assignedTo: null,
    lastMessageAt: '2026-12-10T14:40:00.000Z',
    lastMessagePreview: 'Pode deixar, doutor. Obrigada!',
    lastMessageSenderType: 'patient',
    unreadCount: 0,
    awaitingReply: true,
    subtitle: 'Mastopexia com prótese · Dr. Samir',
    patientLastReadAt: null,
    staffLastReadAt: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    ...overrides,
  };
}

export function detail(overrides: Partial<ChatConversationDetail> = {}): ChatConversationDetail {
  const base = summary({ id: IDS.conversation });
  return {
    ...base,
    patient: { id: IDS.patient, name: 'Mariana Costa', avatarUrl: null, status: 'active', email: 'mariana@fadel.demo', phone: '11999110001' },
    ...overrides,
  };
}

export function patientConversation(overrides: Partial<ChatPatientConversation> = {}): ChatPatientConversation {
  return {
    id: IDS.conversation,
    status: 'open',
    channel: 'app',
    team: { name: 'Equipe Fadel', initials: 'FC', hoursLabel: 'Seg a sex, 8h às 18h', isOpenNow: true },
    whatsappNotice: 'Os avisos também chegam no seu WhatsApp.',
    allowAttachments: true,
    unreadCount: 0,
    patientLastReadAt: null,
    staffLastReadAt: null,
    lastMessageAt: '2026-12-10T14:05:00.000Z',
    createdAt: '2026-12-01T12:00:00.000Z',
    ...overrides,
  };
}

export function quickReply(overrides: Partial<ChatQuickReply> = {}): ChatQuickReply {
  return {
    id: uid(),
    title: 'Lembrete de exames',
    body: 'Olá, {nome}! Envie seus exames por aqui.',
    order: 0,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
    ...overrides,
  };
}
