import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DomainEvents } from '../events/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

const XRW = { 'x-requested-with': 'jornada' };

describe('invite acceptance: optional module fields (auth.invite.fields)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('shows the registered phone and emits user.invite.accepted with the extensions of enabled modules', async () => {
    const tenant = await t.factory.tenant({ modules: { chat: true, agenda: false } });
    const user = await t.factory.staff(tenant, { password: null, phone: '(11) 98888-7777' });
    const { token } = await t.core.auth.createUserToken({ tenantId: tenant.id, userId: user.id, kind: 'invite' });

    const view = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: tenant.host } });
    expect(view.json()).toMatchObject({ role: 'staff', phoneE164: '+5511988887777' });

    const accepted: DomainEvents['user.invite.accepted'][] = [];
    const off = t.core.events.on('user.invite.accepted', (e) => {
      accepted.push(e);
    });
    const tooBig = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: 'nova-senha-123', extensions: { chat: 'x'.repeat(3000) } },
    });
    expect(tooBig.statusCode).toBe(400);
    const badKey = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: 'nova-senha-123', extensions: { 'Not A Module': true } },
    });
    expect(badKey.statusCode).toBe(400);

    const res = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW, 'user-agent': 'vitest-agent' },
      payload: { password: 'nova-senha-123', extensions: { chat: { optIn: true }, agenda: { optIn: true }, unknown: 1 } },
    });
    expect(res.statusCode).toBe(200);
    expect(accepted).toEqual([
      {
        tenantId: tenant.id,
        userId: user.id,
        role: 'staff',
        // agenda is disabled for the clinic and `unknown` is not installed: dropped.
        extensions: { chat: { optIn: true } },
        ip: expect.any(String),
        userAgent: 'vitest-agent',
        at: expect.any(String),
      },
    ]);
    off();
  });

  it('emits the event with empty extensions when the page sends none', async () => {
    const tenant = await t.factory.tenant();
    const user = await t.factory.staff(tenant, { password: null });
    const { token } = await t.core.auth.createUserToken({ tenantId: tenant.id, userId: user.id, kind: 'invite' });
    const accepted: DomainEvents['user.invite.accepted'][] = [];
    const off = t.core.events.on('user.invite.accepted', (e) => {
      accepted.push(e);
    });
    const view = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: tenant.host } });
    expect(view.json().phoneE164).toBeNull();
    const res = await t.app.inject({ method: 'POST', url: `/api/auth/invite/${token}/accept`, headers: { host: tenant.host, ...XRW }, payload: { password: 'nova-senha-123' } });
    expect(res.statusCode).toBe(200);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.extensions).toEqual({});
    off();
  });
});
