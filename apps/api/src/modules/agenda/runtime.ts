import type { FastifyRequest } from 'fastify';
import type { Env } from '../../config/env.js';
import type { ModuleContext } from '../../core/modules/types.js';
import type { Actor } from './appointments.js';
import { AppointmentService } from './appointments.js';
import { AgendaCatalog } from './catalog.js';
import { type GoogleCalendarGateway, UnconfiguredGoogleGateway } from './google/gateway.js';
import { RealGoogleCalendarGateway } from './google/real-gateway.js';
import { type GoogleActor, GoogleSync } from './google/sync.js';

/** Everything the agenda routes and jobs share inside one core (app or script). */
export interface AgendaRuntime {
  ctx: ModuleContext;
  appointments: AppointmentService;
  google: GoogleSync;
  catalog: AgendaCatalog;
}

/** Builds the gateway of a core. Tests inject the in-memory fake (`createAgendaModule({ gateway })`). */
export type GatewayFactory = (ctx: ModuleContext) => GoogleCalendarGateway;

/**
 * Real Google gateway when GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_OAUTH_REDIRECT_URL are
 * set; otherwise the unconfigured gateway (the agenda works alone and every Google entry point is a
 * no-op, or 503 GOOGLE_NOT_CONFIGURED for explicit user actions).
 */
export function gatewayFromEnv(env: Env): GoogleCalendarGateway {
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_OAUTH_REDIRECT_URL) {
    return new RealGoogleCalendarGateway({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_OAUTH_REDIRECT_URL,
    });
  }
  return new UnconfiguredGoogleGateway();
}

export function createAgendaRuntime(ctx: ModuleContext, gateway: GoogleCalendarGateway): AgendaRuntime {
  const google = new GoogleSync(ctx, gateway);
  const appointments = new AppointmentService(ctx, google);
  google.attach(appointments);
  return { ctx, appointments, google, catalog: new AgendaCatalog(ctx.db, ctx.audit) };
}

/**
 * One runtime per core: `routes`, `publicRoutes`, `onReady` and `seedDemo` receive different
 * ModuleContext objects that share the same core services, so the cache is keyed by the core's
 * ServiceRegistry (unique per core).
 */
export function runtimeCache(factory: GatewayFactory): (ctx: ModuleContext) => AgendaRuntime {
  const runtimes = new WeakMap<object, AgendaRuntime>();
  return (ctx) => {
    let rt = runtimes.get(ctx.services);
    if (!rt) {
      rt = createAgendaRuntime(ctx, factory(ctx));
      runtimes.set(ctx.services, rt);
    }
    return rt;
  };
}

export function actorOf(request: FastifyRequest): Actor {
  const u = request.user;
  return { id: u.id, role: u.role, name: u.name };
}

export function googleActorOf(request: FastifyRequest): GoogleActor {
  const u = request.user;
  return { id: u.id, role: u.role, name: u.name, isProfessional: u.isProfessional, sessionId: u.sessionId };
}
