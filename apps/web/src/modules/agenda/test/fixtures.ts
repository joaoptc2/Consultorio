/**
 * Typed sample data for agenda tests (mirrors the demo seed week of 14–19 Dec 2026 in
 * America/Sao_Paulo, UTC−3: Juliana's surgery on Wednesday, Lívia's consultation on Monday…).
 */
import type {
  AgendaAppointmentDetail,
  AgendaAppointmentDto,
  AgendaAppointmentTypeDto,
  AgendaGoogleStatusDto,
  AgendaLocationDto,
  AgendaPatientAppointmentDto,
  AgendaProfessionalDto,
  AgendaStatsDto,
} from '@jornada/shared';

export const TZ = 'America/Sao_Paulo';

export const IDS = {
  tenant: '0bcd7cff-f974-41e9-9b09-9e47c2bd6a19',
  samir: '33333333-3333-4333-8333-333333333331',
  samuel: '33333333-3333-4333-8333-333333333332',
  juliana: '11111111-1111-4111-8111-111111111111',
  livia: '11111111-1111-4111-8111-111111111112',
  mariana: '11111111-1111-4111-8111-111111111113',
  apptSurgery: '22222222-2222-4222-8222-222222222221',
  apptConsult: '22222222-2222-4222-8222-222222222222',
  apptReturn: '22222222-2222-4222-8222-222222222223',
  apptBlock: '22222222-2222-4222-8222-222222222224',
  typeSurgery: '44444444-4444-4444-8444-444444444441',
  typeConsult: '44444444-4444-4444-8444-444444444442',
  typeReturn: '44444444-4444-4444-8444-444444444443',
  hospital: '55555555-5555-4555-8555-555555555551',
  clinic: '55555555-5555-4555-8555-555555555552',
  external: '66666666-6666-4666-8666-666666666661',
};

export const samir: AgendaProfessionalDto = {
  id: IDS.samir,
  name: 'Dr. Samir Fádels',
  shortName: 'Dr. Samir',
  jobTitle: 'Cirurgião plástico',
  color: null,
  avatarUrl: null,
  google: null,
};

export const samuel: AgendaProfessionalDto = {
  id: IDS.samuel,
  name: 'Dr. Samuel Fadel',
  shortName: 'Dr. Samuel',
  jobTitle: 'Cirurgião plástico',
  color: null,
  avatarUrl: null,
  google: null,
};

export const hospital: AgendaLocationDto = { id: IDS.hospital, name: 'Hospital Vila Serena', address: null, kind: 'hospital', active: true, order: 1 };
export const clinic: AgendaLocationDto = { id: IDS.clinic, name: 'Fadel Clinic', address: 'Rua das Flores, 100', kind: 'clinic', active: true, order: 0 };

export const types: AgendaAppointmentTypeDto[] = [
  { id: IDS.typeSurgery, name: 'Cirurgia', kind: 'surgery', defaultDurationMin: 240, requiresConfirmation: false, active: true, order: 0 },
  { id: IDS.typeConsult, name: 'Primeira consulta', kind: 'consultation', defaultDurationMin: 60, requiresConfirmation: true, active: true, order: 1 },
  { id: IDS.typeReturn, name: 'Retorno 14 dias', kind: 'return', defaultDurationMin: 30, requiresConfirmation: true, active: true, order: 2 },
];

const ref = (p: AgendaProfessionalDto) => ({ id: p.id, name: p.name, shortName: p.shortName, jobTitle: p.jobTitle, color: p.color });

export function appointment(overrides: Partial<AgendaAppointmentDto> = {}): AgendaAppointmentDto {
  return {
    id: IDS.apptSurgery,
    kind: 'surgery',
    status: 'confirmed',
    typeId: IDS.typeSurgery,
    typeName: 'Cirurgia',
    title: 'Lipo U-Graft + miniabdômen',
    label: 'Cirurgia · Lipo U-Graft + miniabdômen',
    // Wed 16/12 07:00–11:30 (São Paulo)
    startsAt: '2026-12-16T10:00:00.000Z',
    endsAt: '2026-12-16T14:30:00.000Z',
    durationMin: 270,
    admissionAt: '2026-12-16T09:00:00.000Z',
    patient: { id: IDS.juliana, name: 'Juliana Prado', phone: '+5511988887777' },
    professional: ref(samuel),
    location: hospital,
    notes: 'Exames ok.',
    patientNotes: null,
    caseId: null,
    requiresConfirmation: false,
    confirmedAt: '2026-12-01T12:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
    lastReminderAt: null,
    origin: 'app',
    sync: { state: 'disabled', error: null, syncedAt: null, inGoogle: false },
    rescheduleRequest: null,
    createdAt: '2026-11-20T12:00:00.000Z',
    updatedAt: '2026-11-20T12:00:00.000Z',
    ...overrides,
  };
}

/** Mon 14/12 09:00–10:00, waiting for confirmation. */
export const consultation = appointment({
  id: IDS.apptConsult,
  kind: 'consultation',
  status: 'pending_confirmation',
  typeId: IDS.typeConsult,
  typeName: 'Primeira consulta',
  title: 'Primeira consulta',
  label: 'Primeira consulta',
  startsAt: '2026-12-14T12:00:00.000Z',
  endsAt: '2026-12-14T13:00:00.000Z',
  durationMin: 60,
  admissionAt: null,
  patient: { id: IDS.livia, name: 'Lívia Santos', phone: null },
  professional: ref(samir),
  location: clinic,
  notes: null,
  requiresConfirmation: true,
  confirmedAt: null,
});

/** Fri 18/12 11:00–12:00 return. */
export const returnVisit = appointment({
  id: IDS.apptReturn,
  kind: 'return',
  status: 'confirmed',
  typeId: IDS.typeReturn,
  typeName: 'Retorno 14 dias',
  title: 'Retorno 14 dias',
  label: 'Retorno 14 dias',
  startsAt: '2026-12-18T14:00:00.000Z',
  endsAt: '2026-12-18T15:00:00.000Z',
  durationMin: 60,
  admissionAt: null,
  patient: { id: IDS.mariana, name: 'Mariana Costa', phone: '+5511977776666' },
  professional: ref(samir),
  location: clinic,
  notes: null,
});

export function detail(base: AgendaAppointmentDto, overrides: Partial<AgendaAppointmentDetail> = {}): AgendaAppointmentDetail {
  return {
    ...base,
    journey: null,
    conversationId: null,
    reminder: {
      text: 'Olá! Lembrete do seu compromisso.',
      whatsappUrl: base.patient?.phone ? `https://wa.me/${base.patient.phone.replace(/\D/g, '')}?text=Ol%C3%A1` : null,
      canSendInApp: Boolean(base.patient),
      chatEnabled: false,
    },
    ...overrides,
  };
}

export function patientAppointment(overrides: Partial<AgendaPatientAppointmentDto> = {}): AgendaPatientAppointmentDto {
  return {
    id: IDS.apptConsult,
    kind: 'consultation',
    status: 'pending_confirmation',
    typeName: 'Avaliação anestésica',
    title: 'Avaliação anestésica',
    label: 'Avaliação anestésica',
    // Sat 12/12 10:00–10:30
    startsAt: '2026-12-12T13:00:00.000Z',
    endsAt: '2026-12-12T13:30:00.000Z',
    durationMin: 30,
    admissionAt: null,
    professional: { id: IDS.samir, name: 'Dr. Samir Fádels', jobTitle: 'Cirurgião plástico' },
    location: { name: 'Fadel Clinic', address: 'Rua das Flores, 100', kind: 'clinic' },
    patientNotes: null,
    confirmedAt: null,
    canConfirm: true,
    canReschedule: true,
    rescheduleRequest: null,
    ...overrides,
  };
}

export const patientSurgery = patientAppointment({
  id: IDS.apptSurgery,
  kind: 'surgery',
  status: 'confirmed',
  typeName: 'Cirurgia',
  title: 'Mastopexia com prótese',
  label: 'Cirurgia · Mastopexia com prótese',
  // Thu 17/12 07:00, admission 06:00
  startsAt: '2026-12-17T10:00:00.000Z',
  endsAt: '2026-12-17T14:00:00.000Z',
  durationMin: 240,
  admissionAt: '2026-12-17T09:00:00.000Z',
  location: { name: 'Hospital Vila Serena', address: null, kind: 'hospital' },
  confirmedAt: '2026-12-01T12:00:00.000Z',
  canConfirm: false,
});

export const stats: AgendaStatsDto = {
  surgeriesNextWeek: {
    total: 4,
    from: '2026-12-14T03:00:00.000Z',
    to: '2026-12-21T03:00:00.000Z',
    byProfessional: [
      { professionalId: IDS.samir, name: samir.name, shortName: 'Dr. Samir', count: 2 },
      { professionalId: IDS.samuel, name: samuel.name, shortName: 'Dr. Samuel', count: 2 },
    ],
  },
  consultationsToday: { total: 9, awaitingConfirmation: 3 },
  awaitingConfirmation: 5,
  openRescheduleRequests: 1,
};

export function googleStatus(overrides: Partial<AgendaGoogleStatusDto> = {}): AgendaGoogleStatusDto {
  return {
    configured: false,
    webhookEnabled: false,
    canManage: true,
    canConnect: true,
    overall: 'not_configured',
    lastSyncAt: null,
    pendingCount: 0,
    errorCount: 0,
    privacy: 'type_only',
    privacyRequested: 'type_only',
    privacyAck: null,
    connections: [],
    links: [],
    ...overrides,
  };
}
