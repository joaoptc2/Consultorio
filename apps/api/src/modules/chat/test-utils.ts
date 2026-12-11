/**
 * Test helpers of the chat module (not a test file: imported by `*.test.ts`).
 */
import type { ChatMessage } from '@jornada/shared';
import type { TestApp, TestTenant, TestUser } from '../../test/helpers.js';
import { FAKE_PDF, multipart } from '../../test/multipart.js';
import { initialTheme } from '../../core/platform/tenants.js';

export interface ChatWorld {
  tenant: TestTenant;
  admin: TestUser;
  staff: TestUser;
  doctor: TestUser;
  patient: TestUser;
  otherPatient: TestUser;
}

export const BASE = '/api/m/chat';

/** Tenant with chat enabled (optional settings) + admin, staff (“Ana · Atendimento”), doctor and two patients. */
/**
 * Chat settings of the test worlds unless overridden: the automatic out-of-hours reply is off, so a
 * patient message never gets an extra system message (and an extra external send) just because the
 * suite runs after 18h or on a weekend. Tests of the auto-reply pass `outOfHoursAutoReply`.
 */
export const TEST_NO_AUTO_REPLY = { outOfHoursAutoReply: null } as const;

export async function chatWorld(t: TestApp, opts: { settings?: Record<string, unknown>; modules?: ('journey' | 'agenda')[]; name?: string; timezone?: string } = {}): Promise<ChatWorld> {
  const name = opts.name ?? 'Fadel Clinic';
  const tenant = await t.factory.tenant({
    name,
    // Like a clinic created on the platform: the brand (what patients see) starts as the clinic name.
    theme: initialTheme(name),
    timezone: opts.timezone,
    modules: {
      // No out-of-hours auto-reply unless the test asks for one: with the default hours (Mon–Fri,
      // 8h–18h) it would depend on the time the suite runs (TEST_NO_AUTO_REPLY).
      chat: { enabled: true, settings: { ...TEST_NO_AUTO_REPLY, ...opts.settings } },
      ...Object.fromEntries((opts.modules ?? []).map((k) => [k, true])),
    },
  });
  const admin = await t.factory.admin(tenant, { name: 'Marta Siqueira', jobTitle: 'Gestora' });
  const staff = await t.factory.staff(tenant, { name: 'Ana Ribeiro', jobTitle: 'Atendimento' });
  const doctor = await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels', jobTitle: 'Cirurgião plástico' });
  const patient = await t.factory.patient(tenant, { name: 'Mariana Costa', phone: '11991110001' });
  const otherPatient = await t.factory.patient(tenant, { name: 'Carla Mendes' });
  return { tenant, admin, staff, doctor, patient, otherPatient };
}

export async function patientSend(t: TestApp, patient: TestUser, body: Record<string, unknown> | string) {
  return t.app.inject({
    method: 'POST',
    url: `${BASE}/me/messages`,
    headers: await t.login(patient),
    payload: typeof body === 'string' ? { body } : body,
  });
}

export async function staffSend(t: TestApp, user: TestUser, conversationId: string, body: Record<string, unknown> | string) {
  return t.app.inject({
    method: 'POST',
    url: `${BASE}/conversations/${conversationId}/messages`,
    headers: await t.login(user),
    payload: typeof body === 'string' ? { body } : body,
  });
}

/** Patient sends a message and returns the conversation id + message. */
export async function startConversation(t: TestApp, patient: TestUser, body = 'Olá, equipe!'): Promise<{ conversationId: string; message: ChatMessage }> {
  const res = await patientSend(t, patient, body);
  if (res.statusCode !== 201) throw new Error(`send failed: ${res.statusCode} ${res.body}`);
  const message = res.json() as ChatMessage;
  return { conversationId: message.conversationId, message };
}

/** Uploads a PDF through the core files API (purpose chat.attachment by default). */
export async function uploadPdf(t: TestApp, user: TestUser, opts: { purpose?: string; patientId?: string } = {}): Promise<string> {
  const form = await multipart([
    { name: 'purpose', value: opts.purpose ?? 'chat.attachment' },
    ...(opts.patientId ? [{ name: 'patientId', value: opts.patientId }] : []),
    { name: 'file', filename: 'exame.pdf', content: FAKE_PDF, contentType: 'application/pdf' },
  ]);
  const res = await t.app.inject({ method: 'POST', url: '/api/files', headers: { ...(await t.login(user)), ...form.headers }, payload: form.payload });
  if (res.statusCode !== 201) throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  return (res.json() as { id: string }).id;
}
