import './core/http/augment.js';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import {
  type ZodTypeProvider,
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { type Env, loadEnv } from './config/env.js';
import { ACCESS_COOKIE } from './core/auth/cookies.js';
import { adminRoutes } from './core/admin/routes.js';
import { authRoutes } from './core/auth/routes.js';
import { publicRoutes } from './core/bootstrap/routes.js';
import { brandingRoutes } from './core/branding/routes.js';
import { type CoreContext, createCoreContext, runModulesOnReady } from './core/context.js';
import { type Db, closeDb, createDb, pgErrorCode } from './core/db/client.js';
import { fileRoutes } from './core/files/routes.js';
import type { FileStorage } from './core/files/storage.js';
import { registerCsrf } from './core/http/csrf.js';
import { AppError, codeForStatus } from './core/http/errors.js';
import { registerAuthDecorators } from './core/http/guards.js';
import { registerSpa } from './core/http/spa.js';
import { internalRoutes } from './core/internal/routes.js';
import type { Jobs } from './core/jobs/types.js';
import { buildLoggerOptions } from './core/logging/index.js';
import type { Mailer } from './core/mail/index.js';
import { mountModules } from './core/modules/mount.js';
import type { ApiModuleDefinition } from './core/modules/types.js';
import type { PushSender } from './core/notifications/push.js';
import { notificationRoutes } from './core/notifications/routes.js';
import { platformAuthRoutes } from './core/platform/auth-routes.js';
import { platformRoutes } from './core/platform/routes.js';
import { privacyRoutes } from './core/privacy/routes.js';
import { registerRetentionJob } from './core/privacy/retention.js';
import { patientRoutes } from './core/patients/routes.js';
import { RecordingRealtime } from './core/realtime/recording.js';
import { SocketRealtime } from './core/realtime/socket.js';
import type { Realtime, RealtimeUser } from './core/realtime/types.js';
import { pathOf, registerTenancy } from './core/tenancy/plugin.js';
import { listenTenancyChanges } from './core/tenancy/sync.js';
import { meRoutes } from './core/users/me-routes.js';
import { staffRoutes } from './core/users/staff-routes.js';
import { apiModules } from './modules/index.js';

// Zod validation messages in pt-BR (VALIDATION_ERROR details).
z.config(z.locales.ptBR());

export interface BuildAppOptions {
  env?: Env;
  /** Shared database handle (tests). When omitted the app creates (and closes) its own pool. */
  db?: Db;
  /** Default: in-memory jobs (the server passes PgBossJobs and starts it after listen). */
  jobs?: Jobs;
  push?: PushSender;
  mail?: Mailer;
  storage?: FileStorage;
  /** Installed modules (default: `src/modules/index.ts`). */
  modules?: readonly ApiModuleDefinition[];
  /** Pino options override, or false to disable logging. */
  logger?: boolean | object;
  /** Attach Socket.IO to the HTTP server (default true). */
  socket?: boolean;
  /** Wrap realtime in a RecordingRealtime (tests inspect `app.core.realtime`). */
  recordRealtime?: boolean;
  /** Register @fastify/rate-limit (default true). */
  rateLimit?: boolean;
  /** LISTEN for tenancy changes announced by other processes (default true). */
  tenancySync?: boolean;
  /** Interval of the periodic session re-check of connected sockets (default 60 s). */
  socketRevalidateMs?: number;
}

/**
 * Peers whose X-Forwarded-For/-Host/-Proto are honoured: loopback and private networks (Caddy in
 * the Docker network). A public peer — port 3000 published by mistake — cannot choose its own IP
 * (rate-limit keys, audit trail) or Host (tenant) with headers (docs/DECISIONS.md SC3).
 */
export const TRUSTED_PROXIES = 'loopback,linklocal,uniquelocal';

/** Content-Security-Policy: self + Google Fonts; inline scripts only with the per-response nonce. */
function cspDirectives() {
  return {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    scriptSrc: ["'self'", (_req: IncomingMessage, res: ServerResponse) => `'nonce-${(res as ServerResponse & { jrNonce?: string }).jrNonce ?? ''}'`],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
    imgSrc: ["'self'", 'data:', 'blob:'],
    connectSrc: ["'self'"],
    mediaSrc: ["'self'", 'blob:'],
    workerSrc: ["'self'"],
    manifestSrc: ["'self'"],
    frameSrc: ["'self'", 'blob:'],
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    formAction: ["'self'"],
    upgradeInsecureRequests: null,
  };
}

/**
 * Builds the Fastify app (used by server.ts, scripts and tests). Registers security plugins,
 * tenancy, auth, core routes and every installed module, then runs module `onReady` hooks.
 * Jobs are NOT started here (server.ts calls `app.core.jobs.start()`).
 */
export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = opts.env ?? loadEnv();
  const app = Fastify({
    logger: buildLoggerOptions(env, opts.logger),
    trustProxy: TRUSTED_PROXIES,
    bodyLimit: 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 300 },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const ownsDb = !opts.db;
  const db = opts.db ?? createDb(env.DATABASE_URL);
  const socketRealtime = opts.socket === false ? null : new SocketRealtime(app.log);
  const baseRealtime: Realtime = socketRealtime ?? new RecordingRealtime(undefined, false);
  const realtime: Realtime = opts.recordRealtime ? new RecordingRealtime(baseRealtime) : baseRealtime;

  const core: CoreContext = createCoreContext({
    env,
    db,
    logger: app.log,
    modules: opts.modules ?? apiModules,
    jobs: opts.jobs,
    push: opts.push,
    mail: opts.mail,
    storage: opts.storage,
    realtime,
  });
  app.decorate('core', core);

  // Host → tenant and module flags are cached in memory: changes made by this process are
  // announced to the others (and changes made by scripts such as the seed reach this one).
  const stopTenancySync =
    opts.tenancySync === false
      ? null
      : await listenTenancyChanges(
          db,
          () => {
            core.tenants.invalidateLocal();
            core.modules.invalidate();
          },
          app.log,
        );

  // ---------------------------------------------------------------- security & parsing
  app.decorateReply('scriptNonce', '');
  app.addHook('onRequest', async (_request, reply) => {
    const nonce = randomBytes(16).toString('base64');
    reply.scriptNonce = nonce;
    (reply.raw as ServerResponse & { jrNonce?: string }).jrNonce = nonce;
  });
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: { useDefaults: false, directives: cspDirectives() },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, {
    limits: { fileSize: Math.round(env.UPLOAD_MAX_MB * 1024 * 1024), files: 10, fields: 20, fieldSize: 64 * 1024 },
  });
  if (opts.rateLimit !== false) {
    await app.register(fastifyRateLimit, {
      global: false,
      errorResponseBuilder: (_req, ctx) =>
        new AppError(429, 'RATE_LIMITED', 'Muitas tentativas. Aguarde um momento e tente novamente.', {
          retryAfterSeconds: Math.ceil(ctx.ttl / 1000),
        }),
    });
  }

  // JSON bodies: an empty body sent with `Content-Type: application/json` (common in fetch
  // wrappers for body-less POSTs) is treated as "no body" instead of Fastify's 400
  // FST_ERR_CTP_EMPTY_JSON_BODY. Routes with a body schema still validate it.
  const defaultJsonParser = app.getDefaultJsonParser('error', 'ignore');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (typeof body === 'string' && body.trim() === '') return done(null, undefined);
    defaultJsonParser(request, typeof body === 'string' ? body : body.toString('utf8'), done);
  });

  // Authenticated API answers carry health data: never let the browser (or a proxy) keep them,
  // so nothing stays in the HTTP cache of a shared device after logout. Routes that set their own
  // policy (files, .ics, bootstrap, unread counters) keep it.
  app.addHook('onSend', async (request, reply, payload) => {
    if (!reply.hasHeader('cache-control') && pathOf(request.url).startsWith('/api/')) {
      reply.header('cache-control', 'no-store');
      reply.header('pragma', 'no-cache');
    }
    return payload;
  });

  registerCsrf(app);
  registerTenancy(app);
  registerAuthDecorators(app);

  // ---------------------------------------------------------------- errors
  app.setErrorHandler((error: FastifyError | AppError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, error.message);
      return reply.status(error.statusCode).send(error.toJSON());
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      const context = (error as FastifyError).validationContext;
      const details = error.validation.map((v) => ({
        path: [context, ...v.instancePath.split('/').filter(Boolean)].filter(Boolean).join('.'),
        message: v.message ?? 'Inválido',
      }));
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Verifique os dados informados.', details } });
    }
    const fe = error as FastifyError;
    if (fe.code === 'FST_ERR_RESPONSE_SERIALIZATION') {
      request.log.error({ err: error, cause: (error as { cause?: unknown }).cause }, 'response serialization failed');
      return reply.status(500).send(new AppError(500, 'INTERNAL_ERROR', 'Erro interno. Tente novamente em instantes.').toJSON());
    }
    const pgCode = pgErrorCode(error);
    if (pgCode === '23505') {
      return reply.status(409).send(new AppError(409, 'CONFLICT', 'Registro duplicado.').toJSON());
    }
    if (pgCode === '22P02' || pgCode === '23503') {
      return reply.status(400).send(new AppError(400, 'BAD_REQUEST', 'Requisição inválida.').toJSON());
    }
    const status = typeof fe.statusCode === 'number' && fe.statusCode >= 400 ? fe.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'unhandled error');
    const generic = codeForStatus(status);
    return reply.status(status).send({ error: { code: generic.code, message: generic.message } });
  });

  // ---------------------------------------------------------------- routes
  await app.register(async (scope) => publicRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => authRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => platformAuthRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => meRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => staffRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => patientRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => fileRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => notificationRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => adminRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => platformRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => brandingRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => internalRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await app.register(async (scope) => privacyRoutes(scope.withTypeProvider<ZodTypeProvider>()));
  await mountModules(app);

  // ---------------------------------------------------------------- web app (SPA) + JSON 404
  // Static build files, index.html with the tenant head for app routes, JSON 404 for the rest.
  await registerSpa(app);

  // ---------------------------------------------------------------- realtime
  if (socketRealtime) {
    socketRealtime.attach(app.server, async (req): Promise<RealtimeUser | null> => {
      const cookies = app.parseCookie(req.headers.cookie ?? '');
      const forwardedHost = req.headers['x-forwarded-host'];
      const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ?? req.headers.host;
      const tenant = await core.tenants.resolve(host);
      if (!tenant || tenant.status !== 'active') return null;
      const user = await core.auth.authenticateAccessToken(cookies[ACCESS_COOKIE], tenant.id);
      if (!user) return null;
      return { id: user.id, tenantId: user.tenantId, role: user.role, name: user.name, sessionId: user.sessionId };
    });
    // Safety net for revocations that bypass AuthService (expired sessions, other processes):
    // sockets whose session is no longer valid are closed on the next pass.
    socketRealtime.startRevalidation(opts.socketRevalidateMs ?? 60_000, (ids) => core.auth.validSessionIds(ids));
  }

  // Sockets are closed BEFORE the HTTP server stops: `server.close()` waits for every open
  // connection, and an upgraded WebSocket never ends by itself (SIGTERM would hang until killed).
  app.addHook('preClose', async () => {
    if (socketRealtime) await socketRealtime.close();
  });
  app.addHook('onClose', async () => {
    if (stopTenancySync) await stopTenancySync();
    if (ownsDb) await closeDb(db);
  });

  await registerRetentionJob(core);
  await runModulesOnReady(core);
  return app;
}
