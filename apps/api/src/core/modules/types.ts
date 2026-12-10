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
}

/** Identity helper that keeps the settings type inferred: `export default defineModule({ ... })`. */
export function defineModule<S extends z.ZodTypeAny>(def: ApiModuleDefinition<S>): ApiModuleDefinition<S> {
  return def;
}
