import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ModuleKey } from '@jornada/shared';
import { tenantModules, tenants } from '../db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { ModuleRegistry } from './registry.js';
import { type ApiModuleDefinition, type ModuleContext, defineModule } from './types.js';

declare module '../services/types.js' {
  interface ModuleServices {
    'journey.test': { ping(): string };
  }
}

const noSettings = z.object({}).prefault({});

function stub(key: ModuleKey, extra: Partial<ApiModuleDefinition> = {}): ApiModuleDefinition {
  return { key, settingsSchema: noSettings, ...extra };
}

describe('ModuleRegistry', () => {
  it('orders modules by dependencies (catalog + definition dependsOn)', () => {
    const registry = new ModuleRegistry([
      stub('agenda', { dependsOn: ['chat'] }),
      stub('chat', { dependsOn: ['journey'] }),
      stub('journey'),
    ]);
    expect(registry.keys).toEqual(['journey', 'chat', 'agenda']);
    expect(registry.depsOf('agenda')).toEqual(['chat']);
    expect(registry.dependentsOf('journey')).toEqual(['chat']);
    expect(registry.has('chat')).toBe(true);
    expect(registry.has('billing')).toBe(false);
  });

  it('keeps registration order when there are no dependencies', () => {
    const registry = new ModuleRegistry([stub('chat'), stub('agenda'), stub('journey')]);
    expect(registry.keys).toEqual(['chat', 'agenda', 'journey']);
  });

  it('rejects unknown keys, duplicates, missing deps, cycles and settings without defaults', () => {
    expect(() => new ModuleRegistry([stub('billing' as ModuleKey)])).toThrow(/MODULE_CATALOG/);
    expect(() => new ModuleRegistry([stub('chat'), stub('chat')])).toThrow(/twice/);
    expect(() => new ModuleRegistry([stub('chat', { dependsOn: ['journey'] })])).toThrow(/not installed/);
    expect(() => new ModuleRegistry([stub('chat', { dependsOn: ['agenda'] }), stub('agenda', { dependsOn: ['chat'] })])).toThrow(/cycle/);
    expect(() => new ModuleRegistry([stub('chat', { settingsSchema: z.object({ teamName: z.string() }) })])).toThrow(/parse\(\{\}\)/);
  });

  it('the real module list is valid', async () => {
    const { apiModules } = await import('../../modules/index.js');
    const registry = new ModuleRegistry(apiModules);
    expect([...registry.keys].sort()).toEqual(['agenda', 'chat', 'journey', 'whatsapp']);
  });
});

// ----------------------------------------------------------------------------- integration

const journeySettings = z
  .object({
    welcomeTitle: z.string().max(80).default('Sua jornada'),
    showTimeline: z.boolean().default(true),
    internalCode: z.string().default('J-1'),
    reminders: z.object({ hoursBefore: z.number().int().min(1).max(72).default(24) }).prefault({}),
  })
  .prefault({});

const readyOrder: string[] = [];
const seenContexts: ModuleContext[] = [];

const journeyTest = defineModule({
  key: 'journey',
  settingsSchema: journeySettings,
  clinicEditableSettings: ['welcomeTitle', 'showTimeline', 'reminders'],
  publicSettings: (s) => ({ welcomeTitle: s.welcomeTitle, showTimeline: s.showTimeline }),
  async routes(app, ctx) {
    app.get('/hello', async (request) => {
      const settings = await ctx.modules.getSettings<z.infer<typeof journeySettings>>(request.tenant.id, 'journey');
      return { module: ctx.key, user: request.user.id, role: request.user.role, welcomeTitle: settings.welcomeTitle };
    });
    app.post('/echo', { schema: { body: z.object({ text: z.string().min(1) }) } }, async (request) => ({ text: request.body.text }));
  },
  async publicRoutes(app, ctx) {
    app.post('/hook', async (request) => ({ module: ctx.key, tenant: request.tenantOrNull?.id ?? null, body: request.body }));
  },
  async onReady(ctx) {
    readyOrder.push(ctx.key);
    seenContexts.push(ctx);
    ctx.services.provide('journey.test', { ping: () => 'pong' });
  },
});

const chatTest = defineModule({
  key: 'chat',
  dependsOn: ['journey'],
  settingsSchema: z.object({ teamName: z.string().default('Equipe') }).prefault({}),
  publicSettings: (s) => ({ teamName: s.teamName }),
  async routes(app, ctx) {
    app.get('/hello', async () => ({ module: ctx.key }));
  },
  async onReady(ctx) {
    readyOrder.push(ctx.key);
    // Dependencies are ready first: the journey service already exists.
    expect(ctx.services.has('journey.test')).toBe(true);
  },
});

describe('module mounting, guard and per-tenant state', () => {
  let t: TestApp;
  beforeAll(async () => {
    readyOrder.length = 0;
    // Registered out of order on purpose: onReady must follow dependency order.
    t = await buildTestApp({ modules: [chatTest, journeyTest] });
  });
  afterAll(async () => {
    await t.close();
  });

  it('runs onReady in dependency order with a per-module context', () => {
    expect(readyOrder).toEqual(['journey', 'chat']);
    const ctx = seenContexts[0]!;
    expect(ctx.key).toBe('journey');
    for (const k of ['db', 'env', 'logger', 'modules', 'events', 'services', 'jobs', 'realtime', 'notify', 'files', 'audit', 'mail'] as const) {
      expect(ctx[k], k).toBeDefined();
    }
  });

  it('guards module routes: 401 without session, 403 MODULE_DISABLED when disabled, 200 when enabled', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const headers = await t.login(patient);

    const anon = await t.app.inject({ method: 'GET', url: '/api/m/journey/hello', headers: { host: tenant.host } });
    expect(anon.statusCode).toBe(401);

    const disabled = await t.app.inject({ method: 'GET', url: '/api/m/journey/hello', headers });
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('MODULE_DISABLED');

    await t.core.modules.setEnabled(tenant.id, 'journey', true);
    const enabled = await t.app.inject({ method: 'GET', url: '/api/m/journey/hello', headers });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toEqual({ module: 'journey', user: patient.id, role: 'patient', welcomeTitle: 'Sua jornada' });

    // Disabling takes effect immediately (cache invalidated by the service).
    await t.core.modules.setEnabled(tenant.id, 'journey', false);
    expect((await t.app.inject({ method: 'GET', url: '/api/m/journey/hello', headers })).statusCode).toBe(403);
  });

  it('module routes keep CSRF, validation and tenant isolation', async () => {
    const a = await t.factory.tenant({ modules: ['journey'] });
    const b = await t.factory.tenant({ modules: ['journey'] });
    const headers = await t.login(await t.factory.staff(a));
    const { 'x-requested-with': _xrw, ...noCsrf } = headers;
    const csrf = await t.app.inject({ method: 'POST', url: '/api/m/journey/echo', headers: noCsrf, payload: { text: 'oi' } });
    expect(csrf.statusCode).toBe(403);
    expect(csrf.json().error.code).toBe('CSRF_REJECTED');
    const invalid = await t.app.inject({ method: 'POST', url: '/api/m/journey/echo', headers, payload: { text: '' } });
    expect(invalid.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'POST', url: '/api/m/journey/echo', headers, payload: { text: 'oi' } });
    expect(ok.json()).toEqual({ text: 'oi' });
    const cross = await t.app.inject({ method: 'GET', url: '/api/m/journey/hello', headers: { ...headers, host: b.host } });
    expect(cross.statusCode).toBe(401);
  });

  it('public module routes need no session, tenant or CSRF header', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/m/journey/public/hook', headers: { host: 'desconhecido.test' }, payload: { a: 1 } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ module: 'journey', tenant: null, body: { a: 1 } });
  });

  it('uninstalled modules are never enabled nor mounted, even with a stored row', async () => {
    const tenant = await t.factory.tenant({ modules: ['journey', 'agenda'] });
    expect(await t.core.modules.isEnabled(tenant.id, 'agenda')).toBe(false);
    expect(await t.core.modules.enabledKeys(tenant.id)).toEqual(['journey']);
    const headers = await t.login(await t.factory.staff(tenant));
    expect((await t.app.inject({ method: 'GET', url: '/api/m/agenda/ping', headers })).statusCode).toBe(404);
  });

  it('enforces dependencies when enabling/disabling (409 MODULE_DEPENDENCY)', async () => {
    const tenant = await t.factory.tenant();
    await expect(t.core.modules.setEnabled(tenant.id, 'chat', true)).rejects.toMatchObject({
      statusCode: 409,
      code: 'MODULE_DEPENDENCY',
      details: { missing: ['journey'] },
    });
    await t.core.modules.setEnabled(tenant.id, 'journey', true);
    await t.core.modules.setEnabled(tenant.id, 'chat', true);
    expect(await t.core.modules.enabledKeys(tenant.id)).toEqual(['journey', 'chat']);
    await expect(t.core.modules.setEnabled(tenant.id, 'journey', false)).rejects.toMatchObject({
      statusCode: 409,
      details: { dependents: ['chat'] },
    });
    await t.core.modules.setEnabled(tenant.id, 'chat', false);
    await t.core.modules.setEnabled(tenant.id, 'journey', false);
    expect(await t.core.modules.enabledKeys(tenant.id)).toEqual([]);
    await expect(t.core.modules.setEnabled(tenant.id, 'agenda', true)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('settings: defaults, deep merge, validation and clinic-editable fields', async () => {
    const tenant = await t.factory.tenant({ modules: ['journey'] });
    const m = t.core.modules;
    expect(await m.getSettings(tenant.id, 'journey')).toEqual({
      welcomeTitle: 'Sua jornada',
      showTimeline: true,
      internalCode: 'J-1',
      reminders: { hoursBefore: 24 },
    });

    const updated = await m.updateSettings(tenant.id, 'journey', { reminders: { hoursBefore: 48 } }, { clinicOnly: true });
    expect(updated).toMatchObject({ welcomeTitle: 'Sua jornada', reminders: { hoursBefore: 48 } });
    await m.updateSettings(tenant.id, 'journey', { welcomeTitle: 'Bem-vinda!' });
    expect(await m.getSettings(tenant.id, 'journey')).toMatchObject({ welcomeTitle: 'Bem-vinda!', reminders: { hoursBefore: 48 } });

    await expect(m.updateSettings(tenant.id, 'journey', { reminders: { hoursBefore: 500 } })).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
    await expect(m.updateSettings(tenant.id, 'journey', { internalCode: 'X' }, { clinicOnly: true })).rejects.toMatchObject({
      statusCode: 403,
      details: { fields: ['internalCode'] },
    });
    // Platform admin (no clinicOnly) may change it.
    await m.updateSettings(tenant.id, 'journey', { internalCode: 'J-9' });
    expect((await m.getSettings<{ internalCode: string }>(tenant.id, 'journey')).internalCode).toBe('J-9');

    // `replace` drops previous values (defaults come back).
    await m.updateSettings(tenant.id, 'journey', { showTimeline: false }, { replace: true });
    expect(await m.getSettings(tenant.id, 'journey')).toMatchObject({ welcomeTitle: 'Sua jornada', showTimeline: false, internalCode: 'J-1' });
  });

  it('invalid stored settings fall back to defaults', async () => {
    const tenant = await t.factory.tenant({ modules: { journey: { enabled: true, settings: { reminders: { hoursBefore: 'muito' } } } } });
    expect(await t.core.modules.getSettings(tenant.id, 'journey')).toMatchObject({ reminders: { hoursBefore: 24 } });
  });

  it('bootstrap lists only enabled installed modules with their public settings, in dependency order', async () => {
    const tenant = await t.factory.tenant({
      modules: { chat: { enabled: true, settings: { teamName: 'Equipe Teste' } }, journey: { enabled: true, settings: { internalCode: 'segredo' } }, agenda: true },
    });
    const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } });
    expect(res.statusCode).toBe(200);
    expect(res.json().modules).toEqual([
      { key: 'journey', settings: { welcomeTitle: 'Sua jornada', showTimeline: true } },
      { key: 'chat', settings: { teamName: 'Equipe Teste' } },
    ]);
    expect(JSON.stringify(res.json())).not.toContain('segredo');
    // The browser checks uploads against the same limit the API enforces (UPLOAD_MAX_MB).
    expect(res.json().uploads).toEqual({ maxMb: t.core.env.UPLOAD_MAX_MB });

    await t.core.modules.setEnabled(tenant.id, 'chat', false);
    const after = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } });
    expect(after.json().modules.map((m: { key: string }) => m.key)).toEqual(['journey']);
  });

  it('enabledTenants skips suspended tenants; list() reports every installed module', async () => {
    const active = await t.factory.tenant({ modules: ['journey'] });
    const suspended = await t.factory.tenant({ modules: ['journey'] });
    await t.factory.tenant();
    await t.db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, suspended.id));
    expect(await t.core.modules.enabledTenants('journey')).toEqual([active.id]);
    expect(await t.core.modules.enabledTenants('agenda')).toEqual([]);
    const list = await t.core.modules.list(active.id);
    expect(list.map((m) => [m.key, m.enabled])).toEqual([
      ['journey', true],
      ['chat', false],
    ]);
    const byTenant = await t.core.modules.enabledByTenant([active.id, suspended.id]);
    expect(byTenant.get(active.id)).toEqual(['journey']);
  });

  it('setEnabled keeps stored settings', async () => {
    const tenant = await t.factory.tenant();
    await t.core.modules.updateSettings(tenant.id, 'journey', { welcomeTitle: 'Olá' });
    await t.core.modules.setEnabled(tenant.id, 'journey', true);
    const [row] = await t.db
      .select()
      .from(tenantModules)
      .where(and(eq(tenantModules.tenantId, tenant.id), eq(tenantModules.moduleKey, 'journey')));
    expect(row!.enabled).toBe(true);
    expect(row!.settings).toMatchObject({ welcomeTitle: 'Olá' });
  });
});
