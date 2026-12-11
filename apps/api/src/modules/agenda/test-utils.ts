/**
 * Test helpers of the agenda module (not a test file: imported by `*.test.ts`).
 */
import { AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION, type AgendaAppointmentDto, type AgendaAppointmentTypeDto, type AgendaLocationDto } from '@jornada/shared';
import { expect } from 'vitest';
import type { ApiModuleDefinition } from '../../core/modules/types.js';
import { type BuildTestAppOptions, type TestApp, type TestTenant, type TestUser, buildTestApp } from '../../test/helpers.js';
import { chatModule } from '../chat/index.js';
import { journeyModule } from '../journey/index.js';
import { FakeGoogleCalendarGateway } from './google/fake-gateway.js';
import { createAgendaModule } from './index.js';
import { addDays, localDateKey, zonedTimeToUtc } from './time.js';
import { initialTheme } from '../../core/platform/tenants.js';

export const BASE = '/api/m/agenda';

/**
 * Settings fragment of a clinic whose admin acknowledged the LGPD notice for `mode` (without the
 * acknowledgement, modes with personal data are applied as `type_only`).
 */
export function privacySettings(mode: 'full' | 'name_and_type'): Record<string, unknown> {
  return {
    googleEventPrivacy: mode,
    googleEventPrivacyAck: { mode, userId: 'test-admin', userName: 'Admin de teste', at: '2026-12-01T12:00:00.000Z', noticeVersion: AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION },
  };
}
export const TZ = 'America/Sao_Paulo';

/** Env that turns the Google integration "on" (the gateway itself is the in-memory fake). */
export const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_OAUTH_REDIRECT_URL: 'https://app.plataforma.test/api/m/agenda/public/google/callback',
};

/** Test app whose agenda module talks to `fake` instead of Google (journey + chat installed too). */
export async function buildGoogleTestApp(
  fake: FakeGoogleCalendarGateway,
  opts: Omit<BuildTestAppOptions, 'modules'> = {},
): Promise<TestApp> {
  const modules: readonly ApiModuleDefinition[] = [journeyModule, chatModule, createAgendaModule({ gateway: () => fake })];
  return buildTestApp({ ...opts, env: { ...GOOGLE_ENV, ...(opts.env ?? {}) }, modules });
}

/** Instant of `HH:MM` on the local day `days` from today (clinic time zone). */
export function at(days: number, time: string, timeZone = TZ, now = new Date()): Date {
  return zonedTimeToUtc(addDays(localDateKey(now, timeZone), days), time, timeZone);
}

export function iso(d: Date): string {
  return d.toISOString();
}

export interface AgendaWorld {
  tenant: TestTenant;
  admin: TestUser;
  staff: TestUser;
  doctor: TestUser;
  doctor2: TestUser;
  patient: TestUser;
  otherPatient: TestUser;
  types: { surgery: AgendaAppointmentTypeDto; consult: AgendaAppointmentTypeDto; ret: AgendaAppointmentTypeDto; exam: AgendaAppointmentTypeDto };
  clinic: AgendaLocationDto;
  hospital: AgendaLocationDto;
}

/**
 * Tenant with agenda (+ optional other modules) and a small catalog: admin, staff, two doctors and two
 * patients; types Cirurgia / Primeira consulta / Retorno de 7 dias / Exame; locations clinic + hospital.
 */
export async function agendaWorld(
  t: TestApp,
  opts: { settings?: Record<string, unknown>; modules?: ('journey' | 'chat')[]; name?: string; slug?: string } = {},
): Promise<AgendaWorld> {
  const modules: Record<string, { enabled: boolean; settings?: Record<string, unknown> }> = {
    agenda: { enabled: true, settings: opts.settings ?? {} },
  };
  for (const m of opts.modules ?? []) modules[m] = { enabled: true };
  const name = opts.name ?? 'Fadel Clinic';
  // Like a clinic created on the platform: the brand (what patients see) starts as the clinic name.
  const tenant = await t.factory.tenant({ name, theme: initialTheme(name), slug: opts.slug, timezone: TZ, modules });
  const admin = await t.factory.admin(tenant, { name: 'Marta Siqueira', jobTitle: 'Gestora' });
  const staff = await t.factory.staff(tenant, { name: 'Ana Ribeiro', jobTitle: 'Atendimento' });
  const doctor = await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels', color: '#45507A' });
  const doctor2 = await t.factory.doctor(tenant, { name: 'Dr. Samuel Fadel' });
  const patient = await t.factory.patient(tenant, { name: 'Mariana Costa', phone: '(11) 99111-0001' });
  const otherPatient = await t.factory.patient(tenant, { name: 'Carla Mendes', phone: '11991110003' });
  const h = await t.login(admin);
  const type = async (body: Record<string, unknown>) => {
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/types`, headers: h, payload: body });
    expect(res.statusCode, res.body).toBe(201);
    return res.json() as AgendaAppointmentTypeDto;
  };
  const location = async (body: Record<string, unknown>) => {
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/locations`, headers: h, payload: body });
    expect(res.statusCode, res.body).toBe(201);
    return res.json() as AgendaLocationDto;
  };
  const types = {
    surgery: await type({ name: 'Cirurgia', kind: 'surgery', defaultDurationMin: 180 }),
    consult: await type({ name: 'Primeira consulta', kind: 'consultation', defaultDurationMin: 60 }),
    ret: await type({ name: 'Retorno de 7 dias', kind: 'return', defaultDurationMin: 30 }),
    exam: await type({ name: 'Exame', kind: 'exam', defaultDurationMin: 30, requiresConfirmation: false }),
  };
  const clinic = await location({ name: 'Fadel Clinic', address: 'Rua Oscar Freire, 1450', kind: 'clinic' });
  const hospital = await location({ name: 'Hospital Vila Serena', address: 'Av. Brigadeiro, 1200', kind: 'hospital' });
  return { tenant, admin, staff, doctor, doctor2, patient, otherPatient, types, clinic, hospital };
}

/** Creates an appointment through the API (as the clinic admin unless `as` is given). */
export async function createAppointment(
  t: TestApp,
  w: AgendaWorld,
  body: Record<string, unknown>,
  as: TestUser = w.staff,
): Promise<AgendaAppointmentDto> {
  const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: await t.login(as), payload: body });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as AgendaAppointmentDto;
}

/** Consultation of `w.patient` with `w.doctor` on day `days` at `time` (60 min). */
export function consultBody(w: AgendaWorld, days: number, time: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientId: w.patient.id,
    professionalId: w.doctor.id,
    typeId: w.types.consult.id,
    startsAt: iso(at(days, time)),
    locationId: w.clinic.id,
    ...extra,
  };
}
