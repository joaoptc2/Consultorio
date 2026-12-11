/**
 * Test helpers of the journey module (not a test file: imported by `*.test.ts`).
 */
import type { FileDto, JourneyCaseDetailDto, JourneyTemplateBody } from '@jornada/shared';
import type { TestApp, TestTenant, TestUser } from '../../test/helpers.js';
import { FAKE_PDF, multipart } from '../../test/multipart.js';
import { localDateAt } from './time.js';
import { initialTheme } from '../../core/platform/tenants.js';

export const BASE = '/api/m/journey';
export const TZ = 'America/Sao_Paulo';

export interface JourneyWorld {
  tenant: TestTenant;
  admin: TestUser;
  staff: TestUser;
  doctor: TestUser;
  doctor2: TestUser;
  patient: TestUser;
  otherPatient: TestUser;
}

/** Tenant with journey enabled (optional settings) + admin, staff, two doctors and two patients. */
export async function journeyWorld(
  t: TestApp,
  opts: { settings?: Record<string, unknown>; timezone?: string; name?: string } = {},
): Promise<JourneyWorld> {
  const name = opts.name ?? 'Fadel Clinic';
  const tenant = await t.factory.tenant({
    name,
    theme: initialTheme(name),
    timezone: opts.timezone ?? TZ,
    modules: { journey: { enabled: true, settings: opts.settings ?? {} } },
  });
  const admin = await t.factory.admin(tenant, { name: 'Marta Siqueira', jobTitle: 'Gestora' });
  const staff = await t.factory.staff(tenant, { name: 'Ana Ribeiro', jobTitle: 'Atendimento' });
  const doctor = await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels' });
  const doctor2 = await t.factory.doctor(tenant, { name: 'Dr. Samuel Fadel' });
  const patient = await t.factory.patient(tenant, { name: 'Mariana Costa' });
  const otherPatient = await t.factory.patient(tenant, { name: 'Carla Mendes' });
  return { tenant, admin, staff, doctor, doctor2, patient, otherPatient };
}

/** Prototype-like template: 8 stages, 6 pre tasks, 2 post tasks (one upload), 4 exams. */
export function sampleTemplate(name = 'Cirurgia de mama'): JourneyTemplateBody {
  return {
    name,
    description: 'Modelo de teste',
    stages: [
      { title: 'Consulta de avaliação', kind: 'appointment', offsetDays: null },
      { title: 'Exames pré-operatórios', kind: 'exams', offsetDays: -6 },
      { title: 'Avaliação anestésica', kind: 'appointment', offsetDays: -5 },
      { title: 'Cirurgia', kind: 'surgery', offsetDays: 0 },
      { title: 'Recuperação inicial', kind: 'post_op', offsetDays: 1 },
      { title: 'Retorno de 7 dias', kind: 'appointment', offsetDays: 7 },
      { title: 'Retorno de 30 dias', kind: 'appointment', offsetDays: 30 },
      { title: 'Alta', kind: 'milestone', offsetDays: 90 },
    ],
    tasks: [
      { phase: 'pre', kind: 'check', title: 'Enviar todos os exames', dueOffsetDays: -6, required: true },
      { phase: 'pre', kind: 'check', title: 'Suspender anti-inflamatórios', dueOffsetDays: -7, required: true },
      { phase: 'pre', kind: 'check', title: 'Parar de fumar', dueOffsetDays: -30, required: true },
      { phase: 'pre', kind: 'check', title: 'Comprar o sutiã cirúrgico', dueOffsetDays: -3, required: true },
      {
        phase: 'pre',
        kind: 'reading',
        title: 'Jejum de 8 horas',
        content: 'Sem comida nem água a partir das 22:00.',
        estimatedMinutes: 3,
        dueOffsetDays: -1,
        required: true,
      },
      { phase: 'pre', kind: 'check', title: 'Combinar um acompanhante', dueOffsetDays: -2, required: true },
      { phase: 'post', kind: 'check', title: 'Usar o sutiã cirúrgico', dueOffsetDays: 1, required: true },
      { phase: 'post', kind: 'upload', title: 'Enviar foto do curativo', dueOffsetDays: 3, required: true, uploadCategory: 'curativo' },
    ],
    exams: [
      { name: 'Hemograma', required: true },
      { name: 'Coagulograma', required: true },
      { name: 'Glicemia', required: true },
      { name: 'ECG', required: true },
    ],
  };
}

export async function createTemplate(t: TestApp, admin: TestUser, body: JourneyTemplateBody = sampleTemplate()): Promise<string> {
  const res = await t.app.inject({ method: 'POST', url: `${BASE}/templates`, headers: await t.login(admin), payload: body });
  if (res.statusCode !== 201) throw new Error(`template failed: ${res.statusCode} ${res.body}`);
  return (res.json() as { id: string }).id;
}

/** Instant `days` from today (clinic time zone) at `hour:minute`. */
export function dayAt(days: number, hour = 7, minute = 0, tz = TZ): Date {
  return localDateAt(new Date(), days, hour, minute, tz);
}

export async function createCase(
  t: TestApp,
  user: TestUser,
  body: Record<string, unknown>,
): Promise<JourneyCaseDetailDto> {
  const res = await t.app.inject({ method: 'POST', url: `${BASE}/cases`, headers: await t.login(user), payload: body });
  if (res.statusCode !== 201) throw new Error(`case failed: ${res.statusCode} ${res.body}`);
  return res.json() as JourneyCaseDetailDto;
}

/** Case with the sample template for `world.patient` (surgery in `surgeryDays` days at 07:00). */
export async function sampleCase(
  t: TestApp,
  w: JourneyWorld,
  opts: { surgeryDays?: number | null; patient?: TestUser; templateId?: string; extra?: Record<string, unknown> } = {},
): Promise<JourneyCaseDetailDto> {
  const templateId = opts.templateId ?? (await createTemplate(t, w.admin));
  const surgeryAt = opts.surgeryDays === null ? null : dayAt(opts.surgeryDays ?? 8).toISOString();
  return createCase(t, w.staff, {
    patientId: (opts.patient ?? w.patient).id,
    procedureName: 'Mastopexia com prótese',
    templateId,
    surgeonId: w.doctor.id,
    surgeryAt,
    admissionTime: '06:00',
    location: 'Hospital Vila Serena',
    ...opts.extra,
  });
}

/** Uploads a file through the core endpoint (`purpose` journey.exam by default). */
export async function uploadFile(
  t: TestApp,
  user: TestUser,
  opts: { purpose?: string; patientId?: string; name?: string } = {},
): Promise<FileDto> {
  const parts = [
    { name: 'purpose', value: opts.purpose ?? 'journey.exam' },
    ...(opts.patientId ? [{ name: 'patientId', value: opts.patientId }] : []),
    { name: 'file', filename: opts.name ?? 'exame.pdf', content: FAKE_PDF, contentType: 'application/pdf' },
  ];
  const { payload, headers } = await multipart(parts);
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/files',
    headers: { ...(await t.login(user)), ...headers },
    payload,
  });
  if (res.statusCode !== 201) throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  return res.json() as FileDto;
}
