import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatQuickReply } from '@jornada/shared';
import { auditLogs } from '../../core/db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import { MAX_QUICK_REPLIES } from './quick-replies.js';
import { chatQuickReplies } from './schema.js';
import { BASE, chatWorld } from './test-utils.js';

describe('chat — quick replies', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  async function create(user: Parameters<TestApp['login']>[0], payload: Record<string, unknown>) {
    return t.app.inject({ method: 'POST', url: `${BASE}/quick-replies`, headers: await t.login(user), payload });
  }

  it('admin manages quick replies (create, list in order, update, reorder, delete) with audit', async () => {
    const w = await chatWorld(t);
    const admin = await t.login(w.admin);

    const a = await create(w.admin, { title: 'Lembrete de exames', body: 'Envie os exames pelo app.' });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ title: 'Lembrete de exames', body: 'Envie os exames pelo app.', order: 0 });
    const b = (await create(w.admin, { title: 'Jejum', body: 'Jejum de 8 horas.' })).json() as ChatQuickReply;
    const c = (await create(w.admin, { title: 'Curativo', body: 'Mantenha o curativo seco.' })).json() as ChatQuickReply;
    expect([b.order, c.order]).toEqual([1, 2]);

    // Staff and doctors can read (to use them in the composer).
    for (const user of [w.staff, w.doctor]) {
      const list = await t.app.inject({ method: 'GET', url: `${BASE}/quick-replies`, headers: await t.login(user) });
      expect(list.statusCode).toBe(200);
      expect(list.json().items.map((q: ChatQuickReply) => q.title)).toEqual(['Lembrete de exames', 'Jejum', 'Curativo']);
    }

    const patched = await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/${b.id}`, headers: admin, payload: { body: 'Jejum absoluto de 8 horas.' } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ id: b.id, title: 'Jejum', body: 'Jejum absoluto de 8 horas.' });
    expect(new Date(patched.json().updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(b.updatedAt).getTime());

    const ordered = await t.app.inject({
      method: 'PUT',
      url: `${BASE}/quick-replies/order`,
      headers: admin,
      payload: { ids: [c.id, a.json().id, b.id] },
    });
    expect(ordered.statusCode).toBe(200);
    expect(ordered.json().items.map((q: ChatQuickReply) => [q.title, q.order])).toEqual([
      ['Curativo', 0],
      ['Lembrete de exames', 1],
      ['Jejum', 2],
    ]);

    const deleted = await t.app.inject({ method: 'DELETE', url: `${BASE}/quick-replies/${c.id}`, headers: admin });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });
    const list = await t.app.inject({ method: 'GET', url: `${BASE}/quick-replies`, headers: admin });
    expect(list.json().items.map((q: ChatQuickReply) => q.title)).toEqual(['Lembrete de exames', 'Jejum']);

    const audits = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), like(auditLogs.action, 'chat.quick_reply.%')));
    expect(audits.map((x) => x.action).sort()).toEqual([
      'chat.quick_reply.create',
      'chat.quick_reply.create',
      'chat.quick_reply.create',
      'chat.quick_reply.delete',
      'chat.quick_reply.reorder',
      'chat.quick_reply.update',
    ]);
    expect(audits.every((x) => x.actorId === w.admin.id)).toBe(true);
  });

  it('only admins manage; patients cannot even read', async () => {
    const w = await chatWorld(t);
    const item = (await create(w.admin, { title: 'Boas-vindas', body: 'Seja bem-vinda!' })).json() as ChatQuickReply;
    for (const user of [w.staff, w.doctor]) {
      const headers = await t.login(user);
      expect((await create(user, { title: 'X', body: 'Y' })).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/${item.id}`, headers, payload: { title: 'Z' } })).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/quick-replies/${item.id}`, headers })).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'PUT', url: `${BASE}/quick-replies/order`, headers, payload: { ids: [item.id] } })).statusCode).toBe(403);
    }
    const patient = await t.login(w.patient);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/quick-replies`, headers: patient })).statusCode).toBe(403);
    expect((await create(w.patient, { title: 'X', body: 'Y' })).statusCode).toBe(403);
  });

  it('validates input and the reorder list', async () => {
    const w = await chatWorld(t);
    const admin = await t.login(w.admin);
    for (const payload of [{ title: '', body: 'x' }, { title: 'x', body: '' }, { title: 'x'.repeat(61), body: 'x' }, { title: 'x', body: 'y'.repeat(4001) }, {}]) {
      const res = await create(w.admin, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
    const a = (await create(w.admin, { title: 'A', body: 'a' })).json() as ChatQuickReply;
    const b = (await create(w.admin, { title: 'B', body: 'b' })).json() as ChatQuickReply;
    const emptyPatch = await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/${a.id}`, headers: admin, payload: {} });
    expect(emptyPatch.statusCode).toBe(400);
    for (const ids of [[a.id], [a.id, a.id], [a.id, b.id, crypto.randomUUID()], [a.id, crypto.randomUUID()]]) {
      const res = await t.app.inject({ method: 'PUT', url: `${BASE}/quick-replies/order`, headers: admin, payload: { ids } });
      expect(res.statusCode).toBe(400);
    }
    const bad = await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/not-a-uuid`, headers: admin, payload: { title: 'x' } });
    expect(bad.statusCode).toBe(400);
    const missing = await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/${crypto.randomUUID()}`, headers: admin, payload: { title: 'x' } });
    expect(missing.statusCode).toBe(404);
  });

  it('caps the number of quick replies per clinic', async () => {
    const w = await chatWorld(t);
    await t.db
      .insert(chatQuickReplies)
      .values(Array.from({ length: MAX_QUICK_REPLIES }, (_, i) => ({ tenantId: w.tenant.id, title: `R${i}`, body: 'x', order: i })));
    const res = await create(w.admin, { title: 'Mais uma', body: 'x' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('QUICK_REPLY_LIMIT');
  });

  it('is tenant-isolated and follows the module switch', async () => {
    const w = await chatWorld(t);
    const other = await chatWorld(t);
    const item = (await create(w.admin, { title: 'Só da Fadel', body: 'x' })).json() as ChatQuickReply;
    const otherAdmin = await t.login(other.admin);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/quick-replies`, headers: otherAdmin })).json().items).toEqual([]);
    expect((await t.app.inject({ method: 'PATCH', url: `${BASE}/quick-replies/${item.id}`, headers: otherAdmin, payload: { title: 'Hack' } })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/quick-replies/${item.id}`, headers: otherAdmin })).statusCode).toBe(404);
    // Reordering with another clinic's id is rejected too.
    expect(
      (await t.app.inject({ method: 'PUT', url: `${BASE}/quick-replies/order`, headers: otherAdmin, payload: { ids: [item.id] } })).statusCode,
    ).toBe(400);
    const [row] = await t.db.select().from(chatQuickReplies).where(eq(chatQuickReplies.id, item.id));
    expect(row!.title).toBe('Só da Fadel');

    await t.factory.disableModule(w.tenant.id, 'chat');
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/quick-replies`, headers: await t.login(w.admin) });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('MODULE_DISABLED');
  });
});
