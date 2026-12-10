import type { FastifyRequest } from 'fastify';
import type { ModuleContext } from '../../core/modules/types.js';
import type { Actor } from './appointments.js';
import { AppointmentService } from './appointments.js';
import { AgendaCatalog } from './catalog.js';
import type { GoogleCalendarGateway } from './google/gateway.js';
import { type GoogleActor, GoogleSync } from './google/sync.js';

/** Everything the agenda routes and jobs share inside one core (app or script). */
export interface AgendaRuntime {
  ctx: ModuleContext;
  appointments: AppointmentService;
  google: GoogleSync;
  catalog: AgendaCatalog;
}

export function createAgendaRuntime(ctx: ModuleContext, gateway: GoogleCalendarGateway): AgendaRuntime {
  const google = new GoogleSync(ctx, gateway);
  const appointments = new AppointmentService(ctx, google);
  google.attach(appointments);
  return { ctx, appointments, google, catalog: new AgendaCatalog(ctx.db, ctx.audit) };
}

export function actorOf(request: FastifyRequest): Actor {
  const u = request.user;
  return { id: u.id, role: u.role, name: u.name };
}

export function googleActorOf(request: FastifyRequest): GoogleActor {
  const u = request.user;
  return { id: u.id, role: u.role, name: u.name, isProfessional: u.isProfessional };
}
