import type { FastifyBaseLogger, FastifyInstance, RawServerDefault } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { ModuleKey } from '@jornada/shared';
import type { Env } from '../../config/env.js';
import type { Audit } from '../audit/index.js';
import type { Db } from '../db/client.js';
import type { EventBus } from '../events/bus.js';
import type { FilesService } from '../files/service.js';
import type { Jobs } from '../jobs/types.js';
import type { Mailer } from '../mail/index.js';
import type { Notifier } from '../notifications/notifier.js';
import type { Realtime } from '../realtime/types.js';
import type { ServiceRegistry } from '../services/registry.js';

/** Fastify instance with the Zod type provider (route schemas infer request/response types). */
export type ZodFastifyInstance = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

/** Read access to per-tenant module state (cached; invalidated when the platform admin changes it). */
export interface ModuleAccess {
  isEnabled(tenantId: string, key: ModuleKey): Promise<boolean>;
  /** Settings parsed with the module's `settingsSchema` (defaults applied). */
  getSettings<T>(tenantId: string, key: ModuleKey): Promise<T>;
  /** Ids of active tenants with the module enabled (for cron jobs). */
  enabledTenants(key: ModuleKey): Promise<string[]>;
}

/** Everything a module gets from the core (ARCHITECTURE §6.2). */
export interface ModuleContext {
  /** Key of the module this context was built for. */
  key: ModuleKey;
  db: Db;
  env: Env;
  logger: FastifyBaseLogger;
  modules: ModuleAccess;
  /**
   * Merges `patch` into THIS module's settings of the tenant (validated by its `settingsSchema`).
   * For module endpoints that change a setting with extra rules (e.g. an acknowledgement), instead
   * of the generic clinic settings route.
   */
  updateOwnSettings(tenantId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  events: EventBus;
  services: ServiceRegistry;
  jobs: Jobs;
  realtime: Realtime;
  notify: Notifier;
  files: FilesService;
  audit: Audit;
  mail: Mailer;
}

export interface ApiModuleDefinition<S extends z.ZodTypeAny = z.ZodTypeAny> {
  key: ModuleKey;
  /** Extra dependencies on top of MODULE_CATALOG[key].dependsOn. */
  dependsOn?: ModuleKey[];
  /** Per-tenant settings (z.object with defaults: `parse({})` must succeed). */
  settingsSchema: S;
  /** Subset of the settings exposed in the public bootstrap. */
  publicSettings?: (settings: z.infer<S>) => Record<string, unknown>;
  /**
   * Live, non-secret state merged into the module's public settings in the bootstrap (e.g. whether
   * the clinic's WhatsApp number is connected). Called on every bootstrap of a tenant with the
   * module enabled, so it must be cheap (cache it); failures are logged and ignored.
   */
  publicState?: (ctx: ModuleContext, tenantId: string) => Promise<Record<string, unknown>>;
  /** Fields the clinic admin can edit (the platform admin edits everything). */
  clinicEditableSettings?: (keyof z.infer<S> & string)[];
  /** Mounted at `/api/m/<key>` behind the automatic guard (session + module enabled for the tenant). */
  routes?: (app: ZodFastifyInstance, ctx: ModuleContext) => Promise<void>;
  /** Mounted at `/api/m/<key>/public` with no session/tenant/CSRF guard (webhooks, OAuth callbacks). */
  publicRoutes?: (app: ZodFastifyInstance, ctx: ModuleContext) => Promise<void>;
  /** Called once at startup (dependency order): register jobs, event listeners, socket handlers, services. */
  onReady?: (ctx: ModuleContext) => Promise<void>;
  /** Demo data for a tenant where the module is enabled (`pnpm db:seed`). */
  seedDemo?: (ctx: ModuleContext, tenant: { id: string; slug: string }) => Promise<void>;
  /**
   * LGPD data export (portability/access): the module's data about the patient, JSON-serializable.
   * Called for every installed module (enabled or not — data may predate a disable). Always filter
   * by `tenantId`.
   */
  exportPatientData?: (ctx: ModuleContext, input: PatientDataInput) => Promise<Record<string, unknown>>;
  /**
   * LGPD anonymization: erase/refresh what the module keeps outside the clinical record (e.g.
   * copies of the patient's name in external calendars, bodies of deleted messages). Clinical
   * records stay (CFM: 20-year medical record retention) — docs/ARCHITECTURE.md §5.1.
   */
  anonymizePatient?: (ctx: ModuleContext, input: PatientDataInput) => Promise<void>;
  /** Daily retention job (core): purge the module's expired data; returns counts for the log. */
  purgeExpiredData?: (ctx: ModuleContext, now: Date) => Promise<Record<string, number>>;
  /**
   * Upload rules of the module's file purposes on `POST /api/files` (key = full purpose, e.g.
   * `chat.attachment`). Purposes not listed accept images + PDF (`ALLOWED_UPLOAD_MIME`).
   */
  filePurposes?: Record<string, { allowedMimes?: readonly string[] }>;
}

export interface PatientDataInput {
  tenantId: string;
  patientId: string;
}

/** Identity helper that keeps the settings type inferred: `export default defineModule({ ... })`. */
export function defineModule<S extends z.ZodTypeAny>(def: ApiModuleDefinition<S>): ApiModuleDefinition<S> {
  return def;
}
