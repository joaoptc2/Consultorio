import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type ModuleKey, type Role, type ThemeConfigInput } from '@jornada/shared';
import { buildApp } from '../app.js';
import { type Env, loadTestEnv } from '../config/env.js';
import { ACCESS_COOKIE, PLATFORM_ACCESS_COOKIE, PLATFORM_REFRESH_COOKIE, REFRESH_COOKIE } from '../core/auth/cookies.js';
import { hashPassword } from '../core/auth/passwords.js';
import type { CoreContext } from '../core/context.js';
import { type Db, createDb } from '../core/db/client.js';
import { truncateAllTables } from '../core/db/maintenance.js';
import {
  type PlatformAdminRow,
  type UserRow,
  patientProfiles,
  platformAdmins,
  tenantDomains,
  tenantModules,
  tenants,
  users,
} from '../core/db/schema.js';
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../core/http/csrf.js';
import { MemoryFileStorage } from '../core/files/storage.js';
import { MemoryJobs } from '../core/jobs/memory.js';
import { FakeMailer } from '../core/mail/index.js';
import type { ApiModuleDefinition } from '../core/modules/types.js';
import { FakePushSender } from '../core/notifications/push.js';
import { RecordingRealtime } from '../core/realtime/recording.js';
import { phoneColumns } from '../core/users/phone.js';

// ------------------------------------------------------------------ shared database

let testDb: Db | null = null;
let testEnv: Env | null = null;
const liveApps = new Set<TestApp>();
let seq = 0;

/** Unique suffix for slugs/e-mails inside one test run. */
export function uniq(prefix = 'x'): string {
  seq += 1;
  return `${prefix}${seq}`;
}

export function getTestEnv(): Env {
  testEnv ??= loadTestEnv();
  return testEnv;
}

/** Shared connection pool to DATABASE_URL_TEST (one per test file). */
export function getTestDb(): Db {
  testDb ??= createDb(getTestEnv().DATABASE_URL, { max: 5, appName: 'jornada-test' });
  return testDb;
}

/** Truncates every table and resets fakes/caches of the live test apps (runs before each test). */
export async function resetTestState(): Promise<void> {
  await truncateAllTables(getTestDb().$client);
  for (const t of liveApps) {
    t.core.tenants.invalidate();
    t.core.modules.invalidate();
    t.jobs.reset();
    t.push.reset();
    t.mail.reset();
    t.realtime.reset();
    t.storage.objects.clear();
  }
}

export async function closeTestResources(): Promise<void> {
  for (const t of [...liveApps]) await t.close();
  if (testDb) {
    await testDb.$client.end({ timeout: 5 });
    testDb = null;
  }
}

// ------------------------------------------------------------------ factory

const passwordHashes = new Map<string, Promise<string>>();
function cachedHash(password: string): Promise<string> {
  let h = passwordHashes.get(password);
  if (!h) {
    h = hashPassword(password);
    passwordHashes.set(password, h);
  }
  return h;
}

export const DEFAULT_TEST_PASSWORD = 'senha-segura-123';

export interface TestTenant {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  /** First domain — use as the `host` header. */
  host: string;
  domains: string[];
}

export interface TestUser extends UserRow {
  /** Plain password (null for invited users). */
  password: string | null;
  /** Host of the user's tenant (for `app.inject({ headers: { host } })`). */
  host: string;
}

export interface CreateTenantOptions {
  slug?: string;
  name?: string;
  domains?: string[];
  status?: 'active' | 'suspended';
  timezone?: string;
  theme?: ThemeConfigInput;
  /** Modules to enable: `['journey']` or `{ chat: { enabled: true, settings: {...} } }`. Default: none. */
  modules?: ModuleKey[] | Partial<Record<ModuleKey, boolean | { enabled: boolean; settings?: Record<string, unknown> }>>;
}

export interface CreateUserOptions {
  role?: Role;
  name?: string;
  email?: string;
  /** `null` creates an invited user without password. Default DEFAULT_TEST_PASSWORD. */
  password?: string | null;
  status?: 'invited' | 'active' | 'disabled';
  phone?: string | null;
  jobTitle?: string | null;
  isProfessional?: boolean;
  color?: string | null;
}

export interface CreatePatientOptions extends Omit<CreateUserOptions, 'role'> {
  birthDate?: string | null;
  cpf?: string | null;
  notes?: string | null;
  consentAt?: Date | null;
}

export class TestFactory {
  private readonly hosts = new Map<string, string>();

  constructor(private readonly db: Db, private readonly core: CoreContext) {}

  async tenant(opts: CreateTenantOptions = {}): Promise<TestTenant> {
    const slug = opts.slug ?? uniq('clinica');
    const domains = opts.domains ?? [`${slug}.test`];
    const [row] = await this.db
      .insert(tenants)
      .values({
        slug,
        name: opts.name ?? `Clínica ${slug}`,
        status: opts.status ?? 'active',
        timezone: opts.timezone ?? 'America/Sao_Paulo',
        theme: (opts.theme ?? {}) as Record<string, unknown>,
      })
      .returning();
    if (domains.length > 0) {
      await this.db.insert(tenantDomains).values(domains.map((domain, i) => ({ tenantId: row!.id, domain, isPrimary: i === 0 })));
    }
    const mods = opts.modules ?? [];
    const entries: [string, { enabled: boolean; settings?: Record<string, unknown> }][] = Array.isArray(mods)
      ? mods.map((k) => [k, { enabled: true }])
      : Object.entries(mods).map(([k, v]) => [k, typeof v === 'boolean' ? { enabled: v } : (v ?? { enabled: false })]);
    if (entries.length > 0) {
      await this.db
        .insert(tenantModules)
        .values(entries.map(([key, v]) => ({ tenantId: row!.id, moduleKey: key, enabled: v.enabled, settings: v.settings ?? {} })));
    }
    this.core.tenants.invalidate();
    this.core.modules.invalidate(row!.id);
    const host = domains[0] ?? `${slug}.test`;
    this.hosts.set(row!.id, host);
    return { id: row!.id, slug, name: row!.name, timezone: row!.timezone, host, domains };
  }

  async user(tenant: TestTenant | string, opts: CreateUserOptions = {}): Promise<TestUser> {
    const tenantId = typeof tenant === 'string' ? tenant : tenant.id;
    const role = opts.role ?? 'staff';
    const password = opts.password === undefined ? DEFAULT_TEST_PASSWORD : opts.password;
    const status = opts.status ?? (password === null ? 'invited' : 'active');
    const [row] = await this.db
      .insert(users)
      .values({
        tenantId,
        role,
        name: opts.name ?? `Usuário ${uniq(role)}`,
        email: (opts.email ?? `${uniq(role)}@exemplo.test`).toLowerCase(),
        passwordHash: password === null ? null : await cachedHash(password),
        status,
        ...phoneColumns(opts.phone),
        jobTitle: opts.jobTitle ?? null,
        isProfessional: opts.isProfessional ?? false,
        color: opts.color ?? null,
      })
      .returning();
    return { ...row!, password, host: await this.hostFor(tenantId) };
  }

  admin(tenant: TestTenant | string, opts: Omit<CreateUserOptions, 'role'> = {}): Promise<TestUser> {
    return this.user(tenant, { jobTitle: 'Gestão', ...opts, role: 'admin' });
  }

  staff(tenant: TestTenant | string, opts: Omit<CreateUserOptions, 'role'> = {}): Promise<TestUser> {
    return this.user(tenant, { jobTitle: 'Atendimento', ...opts, role: 'staff' });
  }

  doctor(tenant: TestTenant | string, opts: Omit<CreateUserOptions, 'role'> = {}): Promise<TestUser> {
    return this.user(tenant, { jobTitle: 'Cirurgião plástico', isProfessional: true, ...opts, role: 'doctor' });
  }

  async patient(tenant: TestTenant | string, opts: CreatePatientOptions = {}): Promise<TestUser> {
    const user = await this.user(tenant, { name: `Paciente ${uniq('p')}`, ...opts, role: 'patient' });
    await this.db.insert(patientProfiles).values({
      userId: user.id,
      tenantId: user.tenantId,
      birthDate: opts.birthDate ?? null,
      cpf: opts.cpf ?? null,
      notes: opts.notes ?? null,
      consentAt: opts.consentAt === undefined ? (user.status === 'active' ? new Date() : null) : opts.consentAt,
    });
    return user;
  }

  async platformAdmin(opts: { email?: string; name?: string; password?: string } = {}): Promise<PlatformAdminRow & { password: string }> {
    const password = opts.password ?? DEFAULT_TEST_PASSWORD;
    const [row] = await this.db
      .insert(platformAdmins)
      .values({ email: opts.email ?? `${uniq('ops')}@plataforma.test`, name: opts.name ?? 'Operador', passwordHash: await cachedHash(password) })
      .returning();
    return { ...row!, password };
  }

  /** Enables a module for a tenant (bypasses dependency checks — use core.modules.setEnabled to test them). */
  async enableModule(tenantId: string, key: ModuleKey, settings: Record<string, unknown> = {}): Promise<void> {
    await this.db
      .insert(tenantModules)
      .values({ tenantId, moduleKey: key, enabled: true, settings })
      .onConflictDoUpdate({ target: [tenantModules.tenantId, tenantModules.moduleKey], set: { enabled: true, settings } });
    this.core.modules.invalidate(tenantId);
  }

  async disableModule(tenantId: string, key: ModuleKey): Promise<void> {
    await this.db
      .insert(tenantModules)
      .values({ tenantId, moduleKey: key, enabled: false })
      .onConflictDoUpdate({ target: [tenantModules.tenantId, tenantModules.moduleKey], set: { enabled: false } });
    this.core.modules.invalidate(tenantId);
  }

  async hostFor(tenantId: string): Promise<string> {
    const cached = this.hosts.get(tenantId);
    if (cached) return cached;
    const [row] = await this.db.select({ domain: tenantDomains.domain }).from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId)).limit(1);
    const host = row?.domain ?? 'unknown.test';
    this.hosts.set(tenantId, host);
    return host;
  }
}

// ------------------------------------------------------------------ app

export interface BuildTestAppOptions {
  /** Installed modules (default: the real list from src/modules/index.ts). */
  modules?: readonly ApiModuleDefinition[];
  /** Env overrides (e.g. `{ PLATFORM_HOST: 'ops.test' }`). */
  env?: Record<string, string | undefined>;
  /** Simulate SMTP configured (FakeMailer.enabled). Default true. */
  mailEnabled?: boolean;
  /** Register the rate limiter (default true). */
  rateLimit?: boolean;
  /** Attach Socket.IO (default true — needed only when a test listens on a port). */
  socket?: boolean;
  /** Interval of the periodic socket session re-check (default 60 s). */
  socketRevalidateMs?: number;
}

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  core: CoreContext;
  env: Env;
  jobs: MemoryJobs;
  push: FakePushSender;
  mail: FakeMailer;
  realtime: RecordingRealtime;
  storage: MemoryFileStorage;
  factory: TestFactory;
  /** Headers for an authenticated tenant user: cookie (jr_at + jr_rt), X-Requested-With and host. */
  login(user: { id: string; tenantId: string; role: Role | string }): Promise<Record<string, string>>;
  /** Headers for an authenticated platform admin: cookie (jr_pat + jr_prt) + X-Requested-With. */
  loginPlatform(admin: { id: string }): Promise<Record<string, string>>;
  /** `{ host, 'x-requested-with': 'jornada' }` for anonymous requests to a tenant. */
  anon(tenant: { host: string }): Record<string, string>;
  close(): Promise<void>;
}

/**
 * Builds the real app wired to the test database with in-memory jobs, fake push/mail, recording
 * realtime and in-memory file storage. Tables are truncated before every test (setup.ts).
 */
export async function buildTestApp(opts: BuildTestAppOptions = {}): Promise<TestApp> {
  const env = opts.env ? loadTestEnv(opts.env) : getTestEnv();
  const db = getTestDb();
  const jobs = new MemoryJobs();
  const push = new FakePushSender();
  const mail = new FakeMailer(opts.mailEnabled ?? true);
  const storage = new MemoryFileStorage();
  const app = await buildApp({
    env,
    db,
    jobs,
    push,
    mail,
    storage,
    modules: opts.modules,
    logger: false,
    socket: opts.socket ?? true,
    recordRealtime: true,
    rateLimit: opts.rateLimit ?? true,
    socketRevalidateMs: opts.socketRevalidateMs,
  });
  await app.ready();
  const core = app.core;
  const factory = new TestFactory(db, core);

  const testApp: TestApp = {
    app,
    db,
    core,
    env,
    jobs,
    push,
    mail,
    realtime: core.realtime as RecordingRealtime,
    storage,
    factory,
    async login(user) {
      const session = await core.auth.createUserSession({ id: user.id, tenantId: user.tenantId, role: user.role as Role });
      return {
        cookie: `${ACCESS_COOKIE}=${session.accessToken}; ${REFRESH_COOKIE}=${session.refreshToken}`,
        [CSRF_HEADER]: CSRF_HEADER_VALUE,
        host: await factory.hostFor(user.tenantId),
      };
    },
    async loginPlatform(admin) {
      const session = await core.auth.createPlatformSession(admin);
      return {
        cookie: `${PLATFORM_ACCESS_COOKIE}=${session.accessToken}; ${PLATFORM_REFRESH_COOKIE}=${session.refreshToken}`,
        [CSRF_HEADER]: CSRF_HEADER_VALUE,
      };
    },
    anon(tenant) {
      return { host: tenant.host, [CSRF_HEADER]: CSRF_HEADER_VALUE };
    },
    async close() {
      liveApps.delete(testApp);
      await app.close();
    },
  };
  liveApps.add(testApp);
  return testApp;
}

/** Extracts `name=value` pairs from Set-Cookie headers of an inject response. */
export function cookiesFrom(res: { headers: Record<string, unknown> }): Record<string, string> {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
  const out: Record<string, string> = {};
  for (const c of list) {
    const [pair] = c.split(';');
    const idx = pair!.indexOf('=');
    out[pair!.slice(0, idx).trim()] = pair!.slice(idx + 1).trim();
  }
  return out;
}

/** Cookie header from a name→value map. */
export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}
