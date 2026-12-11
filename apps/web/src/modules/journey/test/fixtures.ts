/**
 * Typed sample data for journey tests (mirrors the demo seed: Mariana, mastopexia, 8 days to go).
 */
import type {
  JourneyCaseDetailDto,
  JourneyCaseListItem,
  JourneyExamDto,
  JourneyFileDto,
  JourneyPatientCaseDto,
  JourneyPatientSummaryDto,
  JourneyStageDto,
  JourneyTaskDto,
} from '@jornada/shared';

export const IDS = {
  tenant: '0bcd7cff-f974-41e9-9b09-9e47c2bd6a19',
  patient: '11111111-1111-4111-8111-111111111111',
  case: '22222222-2222-4222-8222-222222222222',
  surgeon: '33333333-3333-4333-8333-333333333333',
  taskRead: '44444444-4444-4444-8444-444444444441',
  taskCheck: '44444444-4444-4444-8444-444444444442',
  taskPost: '44444444-4444-4444-8444-444444444443',
  examA: '55555555-5555-4555-8555-555555555551',
  examB: '55555555-5555-4555-8555-555555555552',
  stageA: '66666666-6666-4666-8666-666666666661',
  stageB: '66666666-6666-4666-8666-666666666662',
  file: '77777777-7777-4777-8777-777777777777',
};

export const surgeon = { id: IDS.surgeon, name: 'Dr. Samir Fádels', jobTitle: 'Cirurgião plástico', avatarUrl: null };

export function stage(over: Partial<JourneyStageDto> = {}): JourneyStageDto {
  return {
    id: IDS.stageA,
    order: 0,
    title: 'Consulta de avaliação',
    description: 'Planejamento com o Dr. Samir',
    kind: 'appointment',
    offsetDays: null,
    dueAt: '2026-11-14T13:00:00.000Z',
    manualDate: true,
    status: 'done',
    statusLocked: false,
    completedAt: '2026-11-14T15:00:00.000Z',
    progress: null,
    ...over,
  };
}

export function task(over: Partial<JourneyTaskDto> = {}): JourneyTaskDto {
  return {
    id: IDS.taskCheck,
    caseId: IDS.case,
    phase: 'pre',
    order: 0,
    kind: 'check',
    title: 'Comprar o sutiã cirúrgico',
    description: 'Modelo indicado pela equipe.',
    content: null,
    estimatedMinutes: null,
    dueOffsetDays: -3,
    dueAt: '2026-12-15T10:00:00.000Z',
    manualDate: false,
    required: false,
    uploadCategory: null,
    completedAt: null,
    completedBy: null,
    overdue: false,
    files: [],
    ...over,
  };
}

export function file(over: Partial<JourneyFileDto> = {}): JourneyFileDto {
  return {
    id: IDS.file,
    originalName: 'hemograma.pdf',
    mime: 'application/pdf',
    size: 120_000,
    purpose: 'journey.exam',
    patientId: IDS.patient,
    uploadedBy: IDS.patient,
    createdAt: '2026-12-08T12:00:00.000Z',
    attachedAt: '2026-12-08T12:00:00.000Z',
    url: `/api/files/${IDS.file}`,
    ...over,
  };
}

export function exam(over: Partial<JourneyExamDto> = {}): JourneyExamDto {
  return {
    id: IDS.examA,
    caseId: IDS.case,
    order: 0,
    name: 'Hemograma',
    instructions: null,
    required: true,
    status: 'pending',
    rejectionReason: null,
    submittedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    files: [],
    ...over,
  };
}

export function patientCase(over: Partial<JourneyPatientCaseDto> = {}): JourneyPatientCaseDto {
  return {
    id: IDS.case,
    status: 'pre_op',
    statusLabel: 'Pré-operatório',
    procedureName: 'Mastopexia com prótese',
    surgeon,
    surgeryAt: '2026-12-18T10:00:00.000Z',
    admissionTime: '06:00',
    location: 'Hospital Vila Serena · Av. Brigadeiro, 1200',
    phase: { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null },
    headline: 'pre',
    daysUntilSurgery: 8,
    postOpDay: null,
    todo: [
      {
        id: 'exams',
        type: 'exams',
        action: 'send_exams',
        title: 'Enviar 2 exames',
        description: 'Hemograma e coagulograma',
        taskId: null,
        taskKind: null,
        examIds: [IDS.examA, IDS.examB],
        examNames: ['Hemograma', 'Coagulograma'],
        estimatedMinutes: null,
        dueAt: null,
        overdue: false,
      },
      {
        id: `task:${IDS.taskRead}`,
        type: 'task',
        action: 'read',
        title: 'Jejum de 8 horas',
        description: 'Leva 3 minutos',
        taskId: IDS.taskRead,
        taskKind: 'reading',
        examIds: [],
        examNames: [],
        estimatedMinutes: 3,
        dueAt: '2026-12-17T10:00:00.000Z',
        overdue: false,
      },
    ],
    timeline: [
      stage(),
      stage({
        id: IDS.stageB,
        order: 1,
        title: 'Exames pré-operatórios',
        description: null,
        kind: 'exams',
        offsetDays: -7,
        dueAt: '2026-12-11T10:00:00.000Z',
        manualDate: false,
        status: 'current',
        completedAt: null,
        progress: { done: 2, total: 4, label: '2 de 4 enviados' },
      }),
    ],
    tasks: { pre: { done: 3, total: 6 }, post: { done: 0, total: 4 } },
    exams: { total: 4, required: 4, sent: 2, approved: 0, awaitingReview: 2, rejected: 0, toSend: 2, missingRequired: ['Hemograma', 'Coagulograma'] },
    completedAt: null,
    ...over,
  };
}

export function caseDetail(over: Partial<JourneyCaseDetailDto> = {}): JourneyCaseDetailDto {
  return {
    id: IDS.case,
    patient: { id: IDS.patient, name: 'Mariana Costa', email: 'mariana@fadel.demo', phone: null, avatarUrl: null, status: 'active' },
    procedureId: null,
    procedureName: 'Mastopexia com prótese',
    templateId: null,
    surgeon,
    surgeryAt: '2026-12-18T10:00:00.000Z',
    admissionTime: '06:00',
    location: 'Hospital Vila Serena · Av. Brigadeiro, 1200',
    status: 'pre_op',
    statusLabel: 'Pré-operatório',
    active: true,
    phase: { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null },
    nextStepNote: null,
    nextStep: 'Cobrar hemograma e coagulograma',
    nextStepSource: 'computed',
    pendingLabel: 'Hemograma e coagulograma',
    daysUntilSurgery: 8,
    postOpDay: null,
    surgeryAppointmentId: null,
    startedAt: '2026-11-14T13:00:00.000Z',
    completedAt: null,
    createdAt: '2026-11-14T13:00:00.000Z',
    updatedAt: '2026-12-08T12:00:00.000Z',
    stages: patientCase().timeline,
    tasks: [
      task(),
      task({ id: IDS.taskRead, order: 1, kind: 'reading', title: 'Jejum de 8 horas', content: '**Sem comida** nem água.', estimatedMinutes: 3 }),
      task({ id: IDS.taskPost, phase: 'post', kind: 'upload', title: 'Enviar foto do curativo', uploadCategory: 'curativo' }),
    ],
    exams: [
      exam({ status: 'submitted', submittedAt: '2026-12-08T12:00:00.000Z', files: [file()] }),
      exam({ id: IDS.examB, order: 1, name: 'Coagulograma' }),
    ],
    examsSummary: { total: 2, required: 2, sent: 1, approved: 0, awaitingReview: 1, rejected: 0, toSend: 1, missingRequired: ['Coagulograma'] },
    taskProgress: { pre: { done: 0, total: 2 }, post: { done: 0, total: 1 } },
    ...over,
  };
}

export function listItem(over: Partial<JourneyCaseListItem> = {}): JourneyCaseListItem {
  return {
    id: IDS.case,
    patient: { id: IDS.patient, name: 'Mariana Costa', avatarUrl: null },
    procedureName: 'Mastopexia com prótese',
    surgeon,
    surgeryAt: '2026-12-18T10:00:00.000Z',
    status: 'pre_op',
    phase: { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null },
    nextStep: 'Cobrar hemograma e coagulograma',
    nextStepSource: 'computed',
    exams: { toSend: 2, awaitingReview: 0 },
    updatedAt: '2026-12-08T12:00:00.000Z',
    ...over,
  };
}

export function summary(over: Partial<JourneyPatientSummaryDto> = {}): JourneyPatientSummaryDto {
  return {
    caseId: IDS.case,
    procedureName: 'Mastopexia com prótese',
    surgeonId: IDS.surgeon,
    surgeonName: 'Dr. Samir Fádels',
    surgeryAt: '2026-12-18T10:00:00.000Z',
    admissionTime: '06:00',
    location: 'Hospital Vila Serena',
    status: 'pre_op',
    statusLabel: 'Pré-operatório',
    phase: { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null },
    phaseLabel: 'Pré · exames pendentes',
    phaseTone: 'accent',
    pendingLabel: 'Hemograma e coagulograma',
    nextStep: 'Cobrar hemograma e coagulograma',
    ...over,
  };
}
