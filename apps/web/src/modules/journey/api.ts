/**
 * Endpoints and TanStack Query keys of the journey module. Every key starts with `'journey'`
 * (core rule: module queries are namespaced and purged on logout/user switch).
 */
import type { JourneyCaseListQuery, JourneyTaskPhase } from '@jornada/shared';
import { moduleApi } from '@/core/api';

const enc = encodeURIComponent;
const m = (path: string) => moduleApi('journey', path);

export const journeyPaths = {
  // ---- patient
  meCurrent: m('/me/current'),
  meTasks: m('/me/tasks'),
  meTask: (id: string) => m(`/me/tasks/${enc(id)}`),
  meTaskComplete: (id: string) => m(`/me/tasks/${enc(id)}/complete`),
  meTaskUncomplete: (id: string) => m(`/me/tasks/${enc(id)}/uncomplete`),
  meExams: m('/me/exams'),
  meExamFiles: (id: string) => m(`/me/exams/${enc(id)}/files`),
  // ---- staff
  stats: m('/stats'),
  cases: m('/cases'),
  case: (id: string) => m(`/cases/${enc(id)}`),
  caseTemplate: (id: string) => m(`/cases/${enc(id)}/template`),
  caseStages: (id: string) => m(`/cases/${enc(id)}/stages`),
  caseStage: (id: string, stageId: string) => m(`/cases/${enc(id)}/stages/${enc(stageId)}`),
  caseStagesOrder: (id: string) => m(`/cases/${enc(id)}/stages/order`),
  caseTasks: (id: string) => m(`/cases/${enc(id)}/tasks`),
  caseTask: (id: string, taskId: string) => m(`/cases/${enc(id)}/tasks/${enc(taskId)}`),
  caseTasksOrder: (id: string) => m(`/cases/${enc(id)}/tasks/order`),
  caseExams: (id: string) => m(`/cases/${enc(id)}/exams`),
  caseExam: (id: string, examId: string) => m(`/cases/${enc(id)}/exams/${enc(examId)}`),
  caseExamsOrder: (id: string) => m(`/cases/${enc(id)}/exams/order`),
  caseExamReview: (id: string, examId: string) => m(`/cases/${enc(id)}/exams/${enc(examId)}/review`),
  caseExamFiles: (id: string, examId: string) => m(`/cases/${enc(id)}/exams/${enc(examId)}/files`),
  patientCases: (patientId: string) => m(`/patients/${enc(patientId)}/cases`),
  patientSummary: (patientId: string) => m(`/patients/${enc(patientId)}/summary`),
  // ---- catalog (read: journey.cases.read, write: journey.templates.manage)
  procedures: m('/procedures'),
  procedure: (id: string) => m(`/procedures/${enc(id)}`),
  templates: m('/templates'),
  template: (id: string) => m(`/templates/${enc(id)}`),
  templateDuplicate: (id: string) => m(`/templates/${enc(id)}/duplicate`),
  templateItems: (id: string, kind: TemplateItemKind) => m(`/templates/${enc(id)}/${kind}`),
  templateItem: (id: string, kind: TemplateItemKind, itemId: string) => m(`/templates/${enc(id)}/${kind}/${enc(itemId)}`),
  templateItemsOrder: (id: string, kind: TemplateItemKind) => m(`/templates/${enc(id)}/${kind}/order`),
} as const;

export type TemplateItemKind = 'stages' | 'tasks' | 'exams';

export const journeyKeys = {
  all: ['journey'] as const,
  // ---- patient
  me: ['journey', 'me'] as const,
  meCurrent: ['journey', 'me', 'current'] as const,
  meTasks: (phase: JourneyTaskPhase | 'current') => ['journey', 'me', 'tasks', phase] as const,
  meTasksAll: ['journey', 'me', 'tasks'] as const,
  meTask: (id: string) => ['journey', 'me', 'task', id] as const,
  meExams: ['journey', 'me', 'exams'] as const,
  // ---- staff
  stats: ['journey', 'stats'] as const,
  casesAll: ['journey', 'cases'] as const,
  cases: (query: JourneyCaseListQuery) => ['journey', 'cases', query] as const,
  case: (id: string) => ['journey', 'case', id] as const,
  patient: (patientId: string) => ['journey', 'patient', patientId] as const,
  patientCases: (patientId: string) => ['journey', 'patient', patientId, 'cases'] as const,
  patientSummary: (patientId: string) => ['journey', 'patient', patientId, 'summary'] as const,
  professionals: ['journey', 'professionals'] as const,
  // ---- catalog
  procedures: (includeInactive: boolean) => ['journey', 'procedures', { includeInactive }] as const,
  proceduresAll: ['journey', 'procedures'] as const,
  templates: (includeInactive: boolean) => ['journey', 'templates', { includeInactive }] as const,
  templatesAll: ['journey', 'templates'] as const,
  template: (id: string) => ['journey', 'template', id] as const,
};

/** Patient app routes. */
export const PATIENT_GUIDANCE_PATH = '/orientacoes';
export const PATIENT_EXAMS_PATH = '/orientacoes/exames';

/** Staff routes. */
export const STAFF_CASES_PATH = '/painel/jornada';
export const PATIENT_TAB_ID = 'journey.case';
export const staffPatientJourneyPath = (patientId: string) => `/painel/pacientes/${enc(patientId)}?aba=${PATIENT_TAB_ID}`;
export const SETTINGS_PATH = '/painel/configuracoes/jornada';
