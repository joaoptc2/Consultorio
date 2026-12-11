/** DTO factories for whatsapp tests (valid shapes, deterministic ids). */
import type {
  ChatConversationDetail,
  WhatsAppAccountDto,
  WhatsAppMyConsentResponse,
  WhatsAppPatientStatus,
  WhatsAppTemplateDto,
  WhatsAppUnmatchedDto,
} from '@jornada/shared';

export const IDS = {
  tenant: '00000000-0000-4000-8000-000000000001',
  patient: '00000000-0000-4000-8000-0000000000a1',
  other: '00000000-0000-4000-8000-0000000000a2',
  ana: '00000000-0000-4000-8000-0000000000b1',
  conversation: '00000000-0000-4000-8000-0000000000c1',
  appointment: '00000000-0000-4000-8000-0000000000d1',
  account: '00000000-0000-4000-8000-0000000000e1',
  unmatched: '00000000-0000-4000-8000-0000000000f1',
  record: '00000000-0000-4000-8000-0000000000f2',
};

export const SHA = 'a'.repeat(64);

export function patientStatus(overrides: Partial<WhatsAppPatientStatus> = {}): WhatsAppPatientStatus {
  return {
    patientId: IDS.patient,
    connected: true,
    phoneE164: '+5511991110003',
    contact: { waId: '5511991110003', phoneE164: '+5511991110003', profileName: 'Carla M.', lastInboundAt: null, lastOutboundAt: null },
    window: { open: false, expiresAt: null },
    consent: { state: 'opted_in', phoneE164: '+5511991110003', source: 'app', updatedAt: '2026-12-01T13:00:00.000Z' },
    freeTextBlockedReason: 'window_closed',
    templateBlockedReason: null,
    templates: [
      { key: 'jr_nova_mensagem', status: 'APPROVED', approved: true, needs: [] },
      { key: 'jr_orientacoes_pendentes', status: 'APPROVED', approved: true, needs: [] },
      { key: 'jr_lembrete_compromisso', status: 'APPROVED', approved: true, needs: ['appointmentId'] },
    ],
    appointments: [{ id: IDS.appointment, title: 'Retorno pós-operatório', startsAt: '2026-12-17T17:30:00.000Z', professionalName: 'Dr. Samir' }],
    ...overrides,
  };
}

export function conversation(overrides: Partial<ChatConversationDetail> = {}): ChatConversationDetail {
  return {
    id: IDS.conversation,
    patient: { id: IDS.patient, name: 'Carla Mendes', avatarUrl: null, status: 'active', email: 'carla@fadel.demo', phone: '11991110003' },
    channel: 'whatsapp',
    status: 'open',
    assignedTo: null,
    lastMessageAt: '2026-12-11T12:00:00.000Z',
    lastMessagePreview: 'Oi',
    lastMessageSenderType: 'patient',
    unreadCount: 0,
    awaitingReply: true,
    subtitle: null,
    patientLastReadAt: null,
    ...overrides,
  } as ChatConversationDetail;
}

export function account(overrides: Partial<WhatsAppAccountDto> = {}): WhatsAppAccountDto {
  return {
    id: IDS.account,
    mode: 'manual',
    status: 'active',
    wabaId: '102030405060',
    phoneNumberId: '998877665544',
    displayPhoneNumber: '+55 11 4000-1234',
    verifiedName: 'Fadel Clinic',
    nameStatus: 'APPROVED',
    qualityRating: 'GREEN',
    messagingLimitTier: 'TIER_1K',
    tokenLast4: '9xQz',
    hasAppSecret: true,
    hasVerifyToken: true,
    webhookUrl: `https://fadel.jornada.app/api/m/whatsapp/webhook/${IDS.account}`,
    webhookFields: ['messages', 'message_template_status_update'],
    webhookVerifiedAt: '2026-12-10T12:00:00.000Z',
    lastWebhookAt: '2026-12-11T11:00:00.000Z',
    webhookSubscribedAt: '2026-12-10T11:59:00.000Z',
    lastError: null,
    connectedAt: '2026-12-10T11:59:00.000Z',
    connectedBy: { id: IDS.ana, name: 'Ana Ribeiro' },
    healthCheckedAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    ...overrides,
  };
}

export function template(overrides: Partial<WhatsAppTemplateDto> = {}): WhatsAppTemplateDto {
  return {
    key: 'jr_nova_mensagem',
    name: 'jr_nova_mensagem',
    language: 'pt_BR',
    category: 'UTILITY',
    status: 'APPROVED',
    rejectedReason: null,
    metaTemplateId: '123',
    body: 'Olá, {{1}}! A equipe da {{2}} respondeu sua mensagem.',
    params: ['Primeiro nome', 'Nome da clínica'],
    buttons: [{ type: 'QUICK_REPLY', text: 'Continuar conversa', url: null }],
    staffSendable: true,
    updatedAt: '2026-12-10T12:00:00.000Z',
    ...overrides,
  };
}

export function unmatched(overrides: Partial<WhatsAppUnmatchedDto> = {}): WhatsAppUnmatchedDto {
  return {
    id: IDS.unmatched,
    waId: '5511988887777',
    phoneE164: '+5511988887777',
    profileName: 'Paula Souza',
    candidates: [],
    lastMessageAt: '2026-12-11T11:30:00.000Z',
    preview: 'Oi, gostaria de marcar uma avaliação',
    count: 2,
    status: 'open',
    linkedPatient: null,
    resolvedAt: null,
    createdAt: '2026-12-11T11:00:00.000Z',
    ...overrides,
  };
}

export function myConsent(overrides: Partial<WhatsAppMyConsentResponse> = {}): WhatsAppMyConsentResponse {
  return {
    available: true,
    displayPhone: '+55 11 4000-1234',
    hasPhone: true,
    consent: { state: 'none', phoneE164: '+5511991110003', source: null, updatedAt: null },
    text: { version: '1', text: 'Autorizo a Fadel Clinic a me enviar mensagens pelo WhatsApp. Para parar, responda PARAR.', sha256: SHA },
    ...overrides,
  };
}
