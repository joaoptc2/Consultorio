import { count } from 'drizzle-orm';
import { type ModuleKey, type ThemeConfigInput, ThemeConfigSchema } from '@jornada/shared';
import { hashPassword } from '../../core/auth/passwords.js';
import { randomToken } from '../../core/crypto/index.js';
import { type CoreContext, createModuleContext, runModulesOnReady } from '../../core/context.js';
import { truncateAllTables } from '../../core/db/maintenance.js';
import { patientProfiles, tenantDomains, tenantModules, tenants, users } from '../../core/db/schema.js';
import { upsertPlatformAdmin } from '../../core/platform/service.js';
import { currentLegalDocuments, recordConsents } from '../../core/privacy/legal.js';
import { phoneColumns } from '../../core/users/phone.js';
import { auroraTheme, fadelTheme } from './demo-themes.js';

export const DEMO_PASSWORD = 'demo1234';

interface DemoUser {
  email: string;
  name: string;
  role: 'admin' | 'doctor' | 'staff';
  jobTitle: string;
  phone?: string;
  isProfessional?: boolean;
  color?: string;
}

interface DemoPatient {
  email: string;
  name: string;
  phone: string;
  birthDate: string;
}

interface DemoTenant {
  slug: string;
  name: string;
  theme: ThemeConfigInput;
  domains: string[];
  modules: Partial<Record<ModuleKey, { enabled: boolean; settings?: Record<string, unknown> }>>;
  staff: DemoUser[];
  patients: DemoPatient[];
}

const DEMO_TENANTS: DemoTenant[] = [
  {
    slug: 'fadel',
    name: 'Fadel Clinic',
    theme: fadelTheme,
    domains: ['localhost', 'fadel.localhost'],
    modules: {
      journey: { enabled: true },
      chat: {
        enabled: true,
        settings: {
          teamName: 'Equipe Fadel',
          teamInitials: 'FC',
          businessHoursLabel: 'Seg a sex, 8h às 18h',
          whatsappNotice: 'Os avisos também chegam no seu WhatsApp.',
        },
      },
      agenda: { enabled: true },
      whatsapp: { enabled: true },
    },
    staff: [
      { email: 'admin@fadel.demo', name: 'Marta Siqueira', role: 'admin', jobTitle: 'Gestora da clínica', phone: '11990001000' },
      { email: 'ana@fadel.demo', name: 'Ana Ribeiro', role: 'staff', jobTitle: 'Atendimento', phone: '11990001001' },
      {
        email: 'samir@fadel.demo',
        name: 'Dr. Samir Fádels',
        role: 'doctor',
        jobTitle: 'Cirurgião plástico',
        phone: '11990001002',
        isProfessional: true,
        color: '#45507A',
      },
      {
        email: 'samuel@fadel.demo',
        name: 'Dr. Samuel Fadel',
        role: 'doctor',
        jobTitle: 'Cirurgião plástico',
        phone: '11990001003',
        isProfessional: true,
        color: '#C0592E',
      },
      {
        email: 'helena@fadel.demo',
        name: 'Dra. Helena Duarte',
        role: 'doctor',
        jobTitle: 'Anestesista',
        phone: '11990001004',
        isProfessional: true,
        color: '#2F6B48',
      },
    ],
    patients: [
      { email: 'mariana@fadel.demo', name: 'Mariana Costa', phone: '11991110001', birthDate: '1990-03-14' },
      { email: 'juliana@fadel.demo', name: 'Juliana Prado', phone: '11991110002', birthDate: '1987-07-22' },
      { email: 'carla@fadel.demo', name: 'Carla Mendes', phone: '11991110003', birthDate: '1985-11-02' },
      { email: 'beatriz@fadel.demo', name: 'Beatriz Lima', phone: '11991110004', birthDate: '1993-01-30' },
      { email: 'fernanda@fadel.demo', name: 'Fernanda Rocha', phone: '11991110005', birthDate: '1991-09-09' },
      { email: 'paula@fadel.demo', name: 'Paula Antunes', phone: '11991110006', birthDate: '1988-05-17' },
      { email: 'livia@fadel.demo', name: 'Lívia Santos', phone: '11991110007', birthDate: '1995-12-05' },
      { email: 'gabriela@fadel.demo', name: 'Gabriela Torres', phone: '11991110008', birthDate: '1984-04-11' },
      { email: 'tatiane@fadel.demo', name: 'Tatiane Reis', phone: '11991110009', birthDate: '1992-08-25' },
      { email: 'renata@fadel.demo', name: 'Renata Alves', phone: '11991110010', birthDate: '1989-02-19' },
      { email: 'sofia@fadel.demo', name: 'Sofia Nunes', phone: '11991110011', birthDate: '1996-06-28' },
    ],
  },
  {
    slug: 'aurora',
    name: 'Clínica Aurora',
    theme: auroraTheme,
    domains: ['aurora.localhost'],
    modules: {
      journey: { enabled: true },
      chat: { enabled: false },
      agenda: { enabled: true },
      whatsapp: { enabled: false },
    },
    staff: [
      { email: 'admin@aurora.demo', name: 'Luciana Freitas', role: 'admin', jobTitle: 'Gestora', phone: '21990002000' },
      { email: 'clara@aurora.demo', name: 'Clara Nogueira', role: 'staff', jobTitle: 'Recepção', phone: '21990002001' },
      {
        email: 'rafael@aurora.demo',
        name: 'Dr. Rafael Moura',
        role: 'doctor',
        jobTitle: 'Cirurgião plástico',
        phone: '21990002002',
        isProfessional: true,
        color: '#1B2A4A',
      },
    ],
    patients: [
      { email: 'luisa@aurora.demo', name: 'Luísa Martins', phone: '21992220001', birthDate: '1990-10-10' },
      { email: 'camila@aurora.demo', name: 'Camila Duarte', phone: '21992220002', birthDate: '1986-03-03' },
      { email: 'isabela@aurora.demo', name: 'Isabela Gomes', phone: '21992220003', birthDate: '1994-07-07' },
    ],
  },
];

export interface SeedResult {
  skipped: boolean;
  tenants: { slug: string; id: string; domains: string[]; modules: ModuleKey[] }[];
  /** Password of every demo account (the public `demo1234` outside production). */
  password: string;
}

export interface SeedOptions {
  reset?: boolean;
  /** Password of every demo account (default `demo1234`). */
  password?: string;
  /** Register the `*.localhost` demo domains (default true; false in production). */
  localDomains?: boolean;
}

export interface SeedPolicy {
  allowed: boolean;
  /** Why the seed refuses to run (pt-BR, printed by the CLI). */
  reason?: string;
  password: string;
  localDomains: boolean;
}

/**
 * What the demo seed may do in this environment. Outside production: everything, with the public
 * password `demo1234`. In production the seed refuses unless `ALLOW_PRODUCTION_SEED=true` (it creates
 * a platform operator with access to every clinic), `--reset` additionally needs
 * `ALLOW_PRODUCTION_RESET=true`, every demo account gets a random password (printed once) and the
 * `*.localhost` domains are not registered.
 */
export function demoSeedPolicy(
  env: { isProduction: boolean },
  opts: { reset: boolean; vars?: Record<string, string | undefined>; randomPassword?: () => string },
): SeedPolicy {
  if (!env.isProduction) return { allowed: true, password: DEMO_PASSWORD, localDomains: true };
  const vars = opts.vars ?? process.env;
  if (vars.ALLOW_PRODUCTION_SEED !== 'true') {
    return {
      allowed: false,
      password: DEMO_PASSWORD,
      localDomains: false,
      reason:
        'Recusado: o seed cria clínicas e um operador da plataforma de demonstração. Em produção, defina ALLOW_PRODUCTION_SEED=true se for intencional (as senhas serão aleatórias).',
    };
  }
  if (opts.reset && vars.ALLOW_PRODUCTION_RESET !== 'true') {
    return {
      allowed: false,
      password: DEMO_PASSWORD,
      localDomains: false,
      reason: 'Recusado: --reset em produção apaga todos os dados. Defina ALLOW_PRODUCTION_RESET=true se for intencional.',
    };
  }
  const random = opts.randomPassword ?? (() => randomToken(12));
  return { allowed: true, password: random(), localDomains: false };
}

/**
 * Demo data (ARCHITECTURE §12): tenants fadel + aurora (themes, domains, modules), users
 * (password `demo1234`), platform admin `admin@plataforma.demo`, then each enabled module's
 * `seedDemo`. Refuses to run on a non-empty database unless `reset` is true (truncates everything).
 */
export async function seedDemoData(core: CoreContext, opts: SeedOptions = {}): Promise<SeedResult> {
  const { db, logger } = core;
  if (opts.reset) {
    logger.info('truncating all tables (--reset)');
    await truncateAllTables(db.$client);
    core.tenants.invalidate();
    core.modules.invalidate();
  } else {
    const [row] = await db.select({ value: count() }).from(tenants);
    if (Number(row?.value ?? 0) > 0) {
      logger.warn('database already has tenants — nothing done (use --reset to recreate the demo data)');
      return { skipped: true, tenants: [], password: '' };
    }
  }

  const password = opts.password ?? DEMO_PASSWORD;
  const localDomains = opts.localDomains ?? true;
  const passwordHash = await hashPassword(password);
  const now = new Date();
  const result: SeedResult = { skipped: false, tenants: [], password };

  for (const t of DEMO_TENANTS) {
    ThemeConfigSchema.parse(t.theme); // validate before storing
    const [tenant] = await db
      .insert(tenants)
      .values({ slug: t.slug, name: t.name, status: 'active', timezone: 'America/Sao_Paulo', theme: t.theme as Record<string, unknown> })
      .returning();
    const domains = localDomains ? t.domains : [];
    if (domains.length > 0) {
      await db.insert(tenantDomains).values(domains.map((domain, i) => ({ tenantId: tenant!.id, domain, isPrimary: i === domains.length - 1 })));
    }
    const moduleRows = Object.entries(t.modules).map(([key, m]) => ({
      tenantId: tenant!.id,
      moduleKey: key,
      enabled: m.enabled,
      settings: m.settings ?? {},
    }));
    if (moduleRows.length > 0) await db.insert(tenantModules).values(moduleRows);

    for (const s of t.staff) {
      await db.insert(users).values({
        tenantId: tenant!.id,
        role: s.role,
        name: s.name,
        email: s.email,
        passwordHash,
        ...phoneColumns(s.phone),
        jobTitle: s.jobTitle,
        isProfessional: s.isProfessional ?? false,
        color: s.color ?? null,
        status: 'active',
      });
    }
    for (const p of t.patients) {
      const [user] = await db
        .insert(users)
        .values({ tenantId: tenant!.id, role: 'patient', name: p.name, email: p.email, passwordHash, ...phoneColumns(p.phone), status: 'active' })
        .returning({ id: users.id });
      await db.insert(patientProfiles).values({ userId: user!.id, tenantId: tenant!.id, birthDate: p.birthDate, consentAt: now });
      // Demo patients are "already activated": they accepted the current terms/privacy (version 1).
      await recordConsents(db, {
        tenantId: tenant!.id,
        userId: user!.id,
        documents: await currentLegalDocuments(db, tenant!.id),
        channel: 'invite',
        ip: null,
        userAgent: 'demo-seed',
      });
    }
    const enabled = Object.entries(t.modules)
      .filter(([, m]) => m.enabled)
      .map(([k]) => k as ModuleKey);
    result.tenants.push({ slug: t.slug, id: tenant!.id, domains, modules: enabled });
  }

  await upsertPlatformAdmin(db, { email: 'admin@plataforma.demo', name: 'Operador da Plataforma', password });
  core.tenants.invalidate();
  core.modules.invalidate();

  // Module demo data (dependency order, only modules enabled for the tenant).
  await runModulesOnReady(core);
  for (const t of result.tenants) {
    for (const def of core.registry.ordered) {
      if (!def.seedDemo || !t.modules.includes(def.key)) continue;
      logger.info(`seeding module ${def.key} for ${t.slug}`);
      await def.seedDemo(createModuleContext(core, def.key), { id: t.id, slug: t.slug });
    }
  }
  return result;
}
