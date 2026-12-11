/**
 * Contracts the web app relies on: template texts shown in previews equal the catalog Meta
 * approves, and the patient status lists the upcoming appointments for the reminder template.
 */
import { WHATSAPP_TEMPLATE_KEYS, WHATSAPP_TEMPLATE_TEXTS, fillWhatsAppTemplate } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEMPLATE_CATALOG } from './templates.js';
import { BASE, type WaTestApp, buildWaApp, waWorld } from './test-utils.js';

describe('whatsapp — contracts used by the web app', () => {
  let t: WaTestApp;

  beforeAll(async () => {
    t = await buildWaApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('shared template texts (previews) equal the API catalog', () => {
    for (const key of WHATSAPP_TEMPLATE_KEYS) {
      const api = TEMPLATE_CATALOG[key];
      const web = WHATSAPP_TEMPLATE_TEXTS[key];
      expect(web.body, key).toBe(api.body);
      expect([...web.params], key).toEqual(api.params);
      expect([...web.quickReplies], key).toEqual(api.quickReplies);
      expect(web.urlButton, key).toBe(api.urlButton?.text ?? null);
    }
    expect(fillWhatsAppTemplate(WHATSAPP_TEMPLATE_TEXTS.jr_lembrete_compromisso.body, ['Carla', 'Fadel Clinic'], ['Primeiro nome', 'Nome da clínica', 'Data', 'Hora'])).toBe(
      'Olá, Carla! Lembrete da Fadel Clinic: você tem um compromisso em [Data] às [Hora].',
    );
  });

  it('patient status lists upcoming appointments (agenda on) for the reminder template picker', async () => {
    const w = await waWorld(t);
    const doctor = await t.factory.doctor(w.tenant, { name: 'Dr. Samir Fádels' });
    const admin = await t.login(w.admin);
    const type = await t.app.inject({ method: 'POST', url: '/api/m/agenda/types', headers: admin, payload: { name: 'Retorno', kind: 'return', defaultDurationMin: 30 } });
    expect(type.statusCode, type.body).toBe(201);
    const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const appt = await t.app.inject({
      method: 'POST',
      url: '/api/m/agenda/appointments',
      headers: admin,
      payload: { patientId: w.patient.id, professionalId: doctor.id, typeId: type.json().id, startsAt },
    });
    expect(appt.statusCode, appt.body).toBe(201);

    const headers = await t.login(w.staff);
    const status = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers })).json();
    expect(status.appointments).toEqual([{ id: appt.json().id, title: expect.any(String), startsAt: expect.any(String), professionalName: 'Dr. Samir Fádels' }]);
    expect(new Date(status.appointments[0].startsAt).toISOString()).toBe(startsAt);

    // Agenda off → no options (the picker explains why).
    await t.core.modules.setEnabled(w.tenant.id, 'agenda', false);
    const offStatus = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers })).json();
    expect(offStatus.appointments).toEqual([]);
  });

  it('platform module list carries the live WhatsApp state (connected + number, no secrets)', async () => {
    const w = await waWorld(t);
    const operator = await t.factory.platformAdmin();
    const res = await t.app.inject({ method: 'GET', url: `/api/platform/tenants/${w.tenant.id}/modules`, headers: await t.loginPlatform(operator) });
    expect(res.statusCode, res.body).toBe(200);
    const items = res.json().items as { key: string; state: Record<string, unknown> | null }[];
    expect(items.find((m) => m.key === 'whatsapp')?.state).toEqual({ connected: true, displayPhone: '+55 11 4000-0000' });
    expect(items.find((m) => m.key === 'chat')?.state).toBeNull();
    expect(res.body).not.toMatch(/accessToken|appSecret|verifyToken/);
  });
});
