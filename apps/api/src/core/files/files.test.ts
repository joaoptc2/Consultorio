import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { auditLogs, files } from '../db/schema.js';
import { defineModule } from '../modules/types.js';
import { type TestApp, type TestTenant, type TestUser, buildTestApp } from '../../test/helpers.js';
import { FAKE_PDF, type MultipartPart, multipart } from '../../test/multipart.js';

const journeyT = defineModule({ key: 'journey', settingsSchema: z.object({}).prefault({}) });

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('files API', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyT], rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  async function upload(user: TestUser, parts: MultipartPart[]) {
    const form = await multipart(parts);
    return t.app.inject({ method: 'POST', url: '/api/files', headers: { ...(await t.login(user)), ...form.headers }, payload: form.payload });
  }
  const pdf = (filename = 'exame.pdf'): MultipartPart => ({ name: 'file', filename, content: FAKE_PDF, contentType: 'application/pdf' });

  interface World {
    tenant: TestTenant;
    patientA: TestUser;
    patientB: TestUser;
    staff: TestUser;
    otherStaff: TestUser;
  }
  async function world(): Promise<World> {
    const tenant = await t.factory.tenant({ modules: ['journey'] });
    const other = await t.factory.tenant({ modules: ['journey'] });
    return {
      tenant,
      patientA: await t.factory.patient(tenant, { name: 'Ana Paciente' }),
      patientB: await t.factory.patient(tenant, { name: 'Bia Paciente' }),
      staff: await t.factory.staff(tenant),
      otherStaff: await t.factory.staff(other),
    };
  }

  it('patients upload their own files (patientId forced to themselves); sniffed type wins', async () => {
    const w = await world();
    const res = await upload(w.patientA, [
      { name: 'purpose', value: 'journey.exam' },
      { name: 'patientId', value: w.patientB.id }, // ignored for patients
      { name: 'file', filename: 'Hemograma completo.pdf', content: FAKE_PDF, contentType: 'image/png' },
    ]);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      originalName: 'Hemograma completo.pdf',
      mime: 'application/pdf',
      size: FAKE_PDF.length,
      purpose: 'journey.exam',
      patientId: w.patientA.id,
      uploadedBy: w.patientA.id,
      url: `/api/files/${res.json().id}`,
    });
    // Patient uploads are not audited (only staff actions on patient files).
    expect(await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'file.upload'))).toHaveLength(0);
  });

  it('accepts the file part before the fields', async () => {
    const w = await world();
    const res = await upload(w.staff, [
      { name: 'file', filename: 'foto.png', content: PNG_1PX, contentType: 'image/png' },
      { name: 'purpose', value: 'core.attachment' },
      { name: 'patientId', value: w.patientA.id },
    ]);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ mime: 'image/png', patientId: w.patientA.id, uploadedBy: w.staff.id });
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'file.upload'));
    expect(log).toMatchObject({ actorId: w.staff.id, entityId: res.json().id, tenantId: w.tenant.id });
  });

  it('validates purpose, patient, module state, type and request format', async () => {
    const w = await world();
    const reserved = await upload(w.staff, [{ name: 'purpose', value: 'branding.logo' }, pdf()]);
    expect(reserved.statusCode).toBe(403);
    const unknown = await upload(w.staff, [{ name: 'purpose', value: 'billing.invoice' }, pdf()]);
    expect(unknown.statusCode).toBe(400);
    const missing = await upload(w.staff, [pdf()]);
    expect(missing.statusCode).toBe(400);
    const badPatient = await upload(w.staff, [
      { name: 'purpose', value: 'journey.exam' },
      { name: 'patientId', value: w.otherStaff.id },
      pdf(),
    ]);
    expect(badPatient.statusCode).toBe(404);
    const notAllowed = await upload(w.patientA, [
      { name: 'purpose', value: 'journey.exam' },
      { name: 'file', filename: 'script.html', content: '<script>alert(1)</script>', contentType: 'application/pdf' },
    ]);
    expect(notAllowed.statusCode).toBe(415);
    const two = await upload(w.patientA, [{ name: 'purpose', value: 'core.attachment' }, pdf('a.pdf'), pdf('b.pdf')]);
    expect(two.statusCode).toBe(400);
    const noFile = await upload(w.patientA, [{ name: 'purpose', value: 'core.attachment' }]);
    expect(noFile.statusCode).toBe(400);

    const json = await t.app.inject({ method: 'POST', url: '/api/files', headers: await t.login(w.patientA), payload: { purpose: 'core' } });
    expect(json.statusCode).toBe(415);
    const anon = await t.app.inject({ method: 'POST', url: '/api/files', headers: t.anon(w.tenant), payload: {} });
    expect(anon.statusCode).toBe(401);

    await t.factory.disableModule(w.tenant.id, 'journey');
    const disabled = await upload(w.patientA, [{ name: 'purpose', value: 'journey.exam' }, pdf()]);
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('MODULE_DISABLED');

    // Nothing was stored by the rejected uploads.
    const rows = await t.db.select().from(files).where(eq(files.tenantId, w.tenant.id));
    expect(rows).toHaveLength(0);
    expect([...t.storage.objects.keys()]).toEqual([]);
  });

  it('enforces the read matrix: owner patient, staff of the tenant; never other patients or tenants', async () => {
    const w = await world();
    const up = await upload(w.patientA, [{ name: 'purpose', value: 'journey.exam' }, pdf('Exame Ação.pdf')]);
    const id = up.json().id as string;
    const staffUp = await upload(w.staff, [{ name: 'purpose', value: 'journey.exam' }, { name: 'patientId', value: w.patientA.id }, pdf()]);
    const staffFileId = staffUp.json().id as string;

    const get = async (user: TestUser, url: string, extra: Record<string, string> = {}) =>
      t.app.inject({ method: 'GET', url, headers: { ...(await t.login(user)), ...extra } });

    // Owner
    const own = await get(w.patientA, `/api/files/${id}`);
    expect(own.statusCode).toBe(200);
    expect(own.rawPayload.equals(FAKE_PDF)).toBe(true);
    expect(own.headers['content-type']).toBe('application/pdf');
    expect(own.headers['cache-control']).toBe('private, no-cache');
    expect(own.headers['content-disposition']).toBe(`inline; filename="Exame Acao.pdf"; filename*=UTF-8''Exame%20A%C3%A7%C3%A3o.pdf`);
    expect(own.headers['x-content-type-options']).toBe('nosniff');
    const attachment = await get(w.patientA, `/api/files/${id}?download=1`);
    expect(String(attachment.headers['content-disposition'])).toMatch(/^attachment; /);
    const notModified = await get(w.patientA, `/api/files/${id}`, { 'if-none-match': String(own.headers.etag) });
    expect(notModified.statusCode).toBe(304);
    // Files uploaded by staff for the patient are readable by the patient.
    expect((await get(w.patientA, `/api/files/${staffFileId}`)).statusCode).toBe(200);

    // Another patient of the same clinic
    expect((await get(w.patientB, `/api/files/${id}`)).statusCode).toBe(403);
    expect((await get(w.patientB, `/api/files/${id}/meta`)).statusCode).toBe(403);

    // Staff of the clinic (download audited, meta not)
    const staffRead = await get(w.staff, `/api/files/${id}`);
    expect(staffRead.statusCode).toBe(200);
    const meta = await get(w.staff, `/api/files/${id}/meta`);
    expect(meta.statusCode).toBe(200);
    expect(meta.json()).toMatchObject({ id, patientId: w.patientA.id, originalName: 'Exame Ação.pdf' });
    const downloads = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'file.download'), eq(auditLogs.entityId, id)));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ actorId: w.staff.id, tenantId: w.tenant.id, metadata: { purpose: 'journey.exam', patientId: w.patientA.id } });

    // Staff of another clinic (own host): not found; with the clinic host: session not valid there.
    expect((await get(w.otherStaff, `/api/files/${id}`)).statusCode).toBe(404);
    expect((await get(w.otherStaff, `/api/files/${id}`, { host: w.tenant.host })).statusCode).toBe(401);

    // Anonymous / unknown id
    expect((await t.app.inject({ method: 'GET', url: `/api/files/${id}`, headers: { host: w.tenant.host } })).statusCode).toBe(401);
    expect((await get(w.staff, '/api/files/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await get(w.staff, '/api/files/nao-e-uuid')).statusCode).toBe(400);
  });
  it('the stored and downloaded name always carries the extension of the sniffed type (SEC-10)', async () => {
    const w = await world();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const polyglot = Buffer.concat([png, Buffer.from('<html><script>alert(1)</script></html>')]);
    const res = await upload(w.staff, [
      { name: 'purpose', value: 'journey.exam' },
      { name: 'patientId', value: w.patientA.id },
      { name: 'file', filename: 'poly.html', content: polyglot, contentType: 'text/html' },
    ]);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ mime: 'image/png', originalName: 'poly.png' });
    const dl = await t.app.inject({ method: 'GET', url: `/api/files/${res.json().id}?download=1`, headers: await t.login(w.staff) });
    expect(dl.headers['content-disposition']).toContain('filename="poly.png"');

    // Rows stored before the fix are corrected when downloaded.
    await t.db.update(files).set({ originalName: 'antigo.svg.exe' }).where(eq(files.id, res.json().id));
    const old = await t.app.inject({ method: 'GET', url: `/api/files/${res.json().id}?download=1`, headers: await t.login(w.staff) });
    expect(old.headers['content-disposition']).toContain('filename="antigo.svg.png"');

    // Matching names (and the jpeg spelling) are kept; a name without extension gets one.
    const pdfNoExt = await upload(w.patientA, [{ name: 'purpose', value: 'journey.exam' }, pdf('Hemograma')]);
    expect(pdfNoExt.json().originalName).toBe('Hemograma.pdf');
  });
});
