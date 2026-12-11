import { and, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { ModuleKey } from '@jornada/shared';
import type { Env } from '../config/env.js';
import { type Audit, DbAudit } from './audit/index.js';
import { TokenService } from './auth/jwt.js';
import { AuthService } from './auth/service.js';
import type { Db } from './db/client.js';
import { pushSubscriptions } from './db/schema.js';
import { EventBus } from './events/bus.js';
import { DefaultFilesService, type FilesService } from './files/service.js';
import { type FileStorage, LocalFileStorage } from './files/storage.js';
import { MemoryJobs } from './jobs/memory.js';
import type { Jobs } from './jobs/types.js';
import { type Mailer, createMailer } from './mail/index.js';
import { ModuleRegistry } from './modules/registry.js';
import { TenantModuleService } from './modules/state.js';
import type { ApiModuleDefinition, ModuleContext } from './modules/types.js';
import { DefaultNotifier, type Notifier } from './notifications/notifier.js';
import { NoopPushSender, type PushSender } from './notifications/push.js';
import { WebPushSender, vapidConfigFromEnv } from './notifications/web-push.js';
import { BrandingService } from './branding/service.js';
import { createNoopRealtime } from './realtime/recording.js';
import type { Realtime } from './realtime/types.js';
import { ServiceRegistry } from './services/registry.js';
import { TenantResolver } from './tenancy/resolver.js';
import { broadcastTenancyChange } from './tenancy/sync.js';

/** Core services shared by the HTTP app, CLI scripts and module contexts (`app.core`). */
export interface CoreContext {
  env: Env;
  db: Db;
  logger: FastifyBaseLogger;
  registry: ModuleRegistry;
  modules: TenantModuleService;
  tenants: TenantResolver;
  auth: AuthService;
  events: EventBus;
  services: ServiceRegistry;
  jobs: Jobs;
  realtime: Realtime;
  notify: Notifier;
  push: PushSender;
  files: FilesService;
  storage: FileStorage;
  audit: Audit;
  mail: Mailer;
  /** Tenant logos/icons (uploads, generated PWA icons, default initials icons). */
  branding: BrandingService;
}

export interface CreateCoreOptions {
  env: Env;
  db: Db;
  logger: FastifyBaseLogger;
  modules: readonly ApiModuleDefinition[];
  /** Default: in-memory (scripts). The server passes PgBossJobs. */
  jobs?: Jobs;
  /** Default: WebPushSender when VAPID keys are configured, NoopPushSender otherwise. */
  push?: PushSender;
  /** Default: SMTP when SMTP_URL is set, logging otherwise. */
  mail?: Mailer;
  /** Default: LocalFileStorage(STORAGE_DIR). */
  storage?: FileStorage;
  /** Default: no-op realtime (the HTTP app attaches Socket.IO). */
  realtime?: Realtime;
}

export function createCoreContext(opts: CreateCoreOptions): CoreContext {
  const { env, db, logger } = opts;
  const registry = new ModuleRegistry(opts.modules);
  const storage = opts.storage ?? new LocalFileStorage(env.STORAGE_DIR);
  const realtime = opts.realtime ?? createNoopRealtime();
  const vapid = vapidConfigFromEnv(env);
  const push = opts.push ?? (vapid ? new WebPushSender(db, vapid, logger.child({ component: 'push' })) : new NoopPushSender(null));
  const maxBytes = Math.round(env.UPLOAD_MAX_MB * 1024 * 1024);
  const files = new DefaultFilesService(db, storage, { maxBytes });
  const auth = new AuthService(db, new TokenService(env.JWT_SECRET));
  // A revoked session must stop receiving data at once: close its sockets and delete the push
  // subscriptions it registered (shared devices — a logged-out patient keeps no notifications).
  auth.onSessionsRevoked(async ({ sessions: revoked, allOfUser }) => {
    for (const s of revoked) if (s.tenantId) realtime.disconnectSession(s.tenantId, s.id);
    if (allOfUser && !allOfUser.exceptSessionId) realtime.disconnectUser(allOfUser.tenantId, allOfUser.userId);
    try {
      const ids = revoked.map((s) => s.id);
      if (ids.length > 0) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.sessionId, ids));
      if (allOfUser) {
        const keep = allOfUser.exceptSessionId;
        await db
          .delete(pushSubscriptions)
          .where(
            and(
              eq(pushSubscriptions.tenantId, allOfUser.tenantId),
              eq(pushSubscriptions.userId, allOfUser.userId),
              ...(keep ? [or(isNull(pushSubscriptions.sessionId), ne(pushSubscriptions.sessionId, keep))!] : []),
            ),
          );
      }
    } catch (err) {
      logger.error({ err }, 'failed to delete push subscriptions of revoked sessions');
    }
  });
  const tenantResolver = new TenantResolver(db, { defaultTenantSlug: env.DEFAULT_TENANT_SLUG, noFallbackHosts: env.PLATFORM_HOST ? [env.PLATFORM_HOST] : [] });
  // Local invalidations (platform changes, seed) are announced to every API process (LISTEN in app.ts).
  tenantResolver.setBroadcaster(() => void broadcastTenancyChange(db, logger));
  return {
    env,
    db,
    logger,
    registry,
    modules: new TenantModuleService(db, registry, logger),
    tenants: tenantResolver,
    auth,
    events: new EventBus(logger),
    services: new ServiceRegistry(),
    jobs: opts.jobs ?? new MemoryJobs(),
    realtime,
    notify: new DefaultNotifier(db, realtime, push, logger),
    push,
    files,
    storage,
    audit: new DbAudit(db, logger),
    mail: opts.mail ?? createMailer(env, logger),
    branding: new BrandingService(db, files, { maxBytes }),
  };
}

/** Builds the ModuleContext handed to a module (same core services, logger bound to the module). */
export function createModuleContext(core: CoreContext, key: ModuleKey): ModuleContext {
  return {
    key,
    db: core.db,
    env: core.env,
    logger: core.logger.child({ module: key }),
    modules: core.modules,
    updateOwnSettings: (tenantId, patch) => core.modules.updateSettings(tenantId, key, patch),
    events: core.events,
    services: core.services,
    jobs: core.jobs,
    realtime: core.realtime,
    notify: core.notify,
    files: core.files,
    audit: core.audit,
    mail: core.mail,
  };
}

/** Runs every module's `onReady` in dependency order. */
export async function runModulesOnReady(core: CoreContext): Promise<void> {
  for (const def of core.registry.ordered) {
    if (def.onReady) await def.onReady(createModuleContext(core, def.key));
  }
}
