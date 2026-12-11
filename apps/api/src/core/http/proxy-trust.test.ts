/**
 * X-Forwarded-* are honoured only when the TCP peer is a proxy of the private network (Caddy in
 * the Docker network, or loopback). If port 3000 is ever published directly, a client must not be
 * able to choose its own IP (rate-limit keys, audit trail) or Host (tenant) with headers (SC3).
 */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { auditLogs } from '../db/schema.js';

describe('proxy trust (X-Forwarded-For / -Host / -Proto)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false, mailEnabled: false });
  });
  afterAll(async () => {
    await t.close();
  });

  async function failedLoginIp(tenantId: string): Promise<string | null | undefined> {
    const [row] = await t.db
      .select({ ip: auditLogs.ip })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.action, 'auth.login_failed')))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return row?.ip;
  }

  it('ignores X-Forwarded-For from a public peer (app port exposed directly)', async () => {
    const tenant = await t.factory.tenant();
    await t.factory.staff(tenant, { email: 'equipe@proxy.test' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '198.51.100.20',
      headers: { ...t.anon(tenant), 'x-forwarded-for': '6.6.6.6' },
      payload: { email: 'equipe@proxy.test', password: 'senha-errada-123' },
    });
    expect(res.statusCode).toBe(401);
    expect(await failedLoginIp(tenant.id)).toBe('198.51.100.20');
  });

  it('uses X-Forwarded-For from Caddy in the Docker network (private address) and from loopback', async () => {
    const tenant = await t.factory.tenant();
    await t.factory.staff(tenant, { email: 'equipe@proxy.test' });
    for (const [peer, client] of [
      ['172.20.0.4', '203.0.113.7'],
      ['127.0.0.1', '203.0.113.8'],
      ['::ffff:10.0.3.2', '203.0.113.9'],
    ] as const) {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: peer,
        headers: { ...t.anon(tenant), 'x-forwarded-for': client },
        payload: { email: 'equipe@proxy.test', password: 'senha-errada-123' },
      });
      expect(res.statusCode, peer).toBe(401);
      expect(await failedLoginIp(tenant.id), peer).toBe(client);
    }
  });

  it('resolves the clinic from Host, not from an X-Forwarded-Host sent by a public peer', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const direct = await t.app.inject({
      method: 'GET',
      url: '/api/public/bootstrap',
      remoteAddress: '198.51.100.20',
      headers: { host: tenant.host, 'x-forwarded-host': other.host, 'x-forwarded-proto': 'https' },
    });
    expect(direct.statusCode).toBe(200);
    expect(direct.json().tenant.id).toBe(tenant.id);

    // Through Caddy (private peer) the forwarded host is the original one and wins.
    const viaProxy = await t.app.inject({
      method: 'GET',
      url: '/api/public/bootstrap',
      remoteAddress: '172.20.0.4',
      headers: { host: 'app:3000', 'x-forwarded-host': other.host, 'x-forwarded-proto': 'https' },
    });
    expect(viaProxy.statusCode).toBe(200);
    expect(viaProxy.json().tenant.id).toBe(other.id);
  });
});
