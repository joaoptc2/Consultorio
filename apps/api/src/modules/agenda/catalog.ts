import { and, asc, count, eq, max, ne, sql } from 'drizzle-orm';
import type {
  AgendaAppointmentTypeDto,
  AgendaDeleteResponse,
  AgendaLocationCreateBodySchema,
  AgendaLocationDto,
  AgendaLocationUpdateBodySchema,
  AgendaTypeCreateBodySchema,
  AgendaTypeUpdateBodySchema,
} from '@jornada/shared';
import type { z } from 'zod';
import type { AuditEntry } from '../../core/audit/index.js';
import type { Db } from '../../core/db/client.js';
import { AppError, Errors } from '../../core/http/errors.js';
import type { Audit } from '../../core/audit/index.js';
import { locationDto, typeDto } from './repo.js';
import { agendaAppointmentTypes, agendaAppointments, agendaLocations } from './schema.js';

type AuditMeta = Pick<AuditEntry, 'tenantId' | 'actorType' | 'actorId' | 'ip'>;

function nameTaken(what: 'type' | 'location'): AppError {
  return Errors.validation('Verifique os dados informados.', [
    { path: 'body.name', message: what === 'type' ? 'Já existe um tipo com este nome.' : 'Já existe um local com este nome.' },
  ]);
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/** Appointment types and locations of the clinic (admin CRUD; in-use items are deactivated, never deleted). */
export class AgendaCatalog {
  constructor(
    private readonly db: Db,
    private readonly audit: Audit,
  ) {}

  async listTypes(tenantId: string, includeInactive: boolean): Promise<AgendaAppointmentTypeDto[]> {
    const t = agendaAppointmentTypes;
    const rows = await this.db
      .select()
      .from(t)
      .where(includeInactive ? eq(t.tenantId, tenantId) : and(eq(t.tenantId, tenantId), eq(t.active, true)))
      .orderBy(asc(t.sortOrder), asc(t.name));
    return rows.map(typeDto);
  }

  async createType(tenantId: string, body: z.output<typeof AgendaTypeCreateBodySchema>, audit: AuditMeta): Promise<AgendaAppointmentTypeDto> {
    const t = agendaAppointmentTypes;
    await this.assertNameFree(tenantId, 'type', body.name);
    const order = body.order ?? (await this.nextOrder(tenantId, 'type'));
    try {
      const [row] = await this.db
        .insert(t)
        .values({
          tenantId,
          name: body.name,
          kind: body.kind,
          defaultDurationMin: body.defaultDurationMin,
          requiresConfirmation: body.requiresConfirmation,
          active: body.active,
          sortOrder: order,
        })
        .returning();
      await this.audit.log({ ...audit, action: 'agenda.type.create', entity: 'agenda_appointment_type', entityId: row!.id, metadata: { name: body.name, kind: body.kind } });
      return typeDto(row!);
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken('type');
      throw err;
    }
  }

  async updateType(tenantId: string, id: string, body: z.output<typeof AgendaTypeUpdateBodySchema>, audit: AuditMeta): Promise<AgendaAppointmentTypeDto> {
    const t = agendaAppointmentTypes;
    const set: Partial<typeof t.$inferInsert> = {};
    if (body.name !== undefined) set.name = body.name;
    if (body.kind !== undefined) set.kind = body.kind;
    if (body.defaultDurationMin !== undefined) set.defaultDurationMin = body.defaultDurationMin;
    if (body.requiresConfirmation !== undefined) set.requiresConfirmation = body.requiresConfirmation;
    if (body.active !== undefined) set.active = body.active;
    if (body.order !== undefined) set.sortOrder = body.order;
    if (body.name !== undefined) await this.assertNameFree(tenantId, 'type', body.name, id);
    try {
      const [row] =
        Object.keys(set).length > 0
          ? await this.db.update(t).set(set).where(and(eq(t.tenantId, tenantId), eq(t.id, id))).returning()
          : await this.db.select().from(t).where(and(eq(t.tenantId, tenantId), eq(t.id, id))).limit(1);
      if (!row) throw Errors.notFound('Tipo de agendamento não encontrado.');
      if (Object.keys(set).length > 0) {
        await this.audit.log({ ...audit, action: 'agenda.type.update', entity: 'agenda_appointment_type', entityId: id, metadata: { changed: Object.keys(body) } });
      }
      return typeDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken('type');
      throw err;
    }
  }

  async deleteType(tenantId: string, id: string, audit: AuditMeta): Promise<AgendaDeleteResponse> {
    const t = agendaAppointmentTypes;
    const [row] = await this.db.select({ id: t.id }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.id, id))).limit(1);
    if (!row) throw Errors.notFound('Tipo de agendamento não encontrado.');
    const [used] = await this.db
      .select({ n: count() })
      .from(agendaAppointments)
      .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.typeId, id)));
    if (Number(used?.n ?? 0) > 0) {
      await this.db.update(t).set({ active: false }).where(and(eq(t.tenantId, tenantId), eq(t.id, id)));
      await this.audit.log({ ...audit, action: 'agenda.type.deactivate', entity: 'agenda_appointment_type', entityId: id });
      return { deleted: false, deactivated: true };
    }
    await this.db.delete(t).where(and(eq(t.tenantId, tenantId), eq(t.id, id)));
    await this.audit.log({ ...audit, action: 'agenda.type.delete', entity: 'agenda_appointment_type', entityId: id });
    return { deleted: true, deactivated: false };
  }

  async listLocations(tenantId: string, includeInactive: boolean): Promise<AgendaLocationDto[]> {
    const l = agendaLocations;
    const rows = await this.db
      .select()
      .from(l)
      .where(includeInactive ? eq(l.tenantId, tenantId) : and(eq(l.tenantId, tenantId), eq(l.active, true)))
      .orderBy(asc(l.sortOrder), asc(l.name));
    return rows.map(locationDto);
  }

  async createLocation(tenantId: string, body: z.output<typeof AgendaLocationCreateBodySchema>, audit: AuditMeta): Promise<AgendaLocationDto> {
    const l = agendaLocations;
    await this.assertNameFree(tenantId, 'location', body.name);
    const order = body.order ?? (await this.nextOrder(tenantId, 'location'));
    try {
      const [row] = await this.db
        .insert(l)
        .values({ tenantId, name: body.name, address: body.address ?? null, kind: body.kind, active: body.active, sortOrder: order })
        .returning();
      await this.audit.log({ ...audit, action: 'agenda.location.create', entity: 'agenda_location', entityId: row!.id, metadata: { name: body.name } });
      return locationDto(row!);
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken('location');
      throw err;
    }
  }

  async updateLocation(tenantId: string, id: string, body: z.output<typeof AgendaLocationUpdateBodySchema>, audit: AuditMeta): Promise<AgendaLocationDto> {
    const l = agendaLocations;
    const set: Partial<typeof l.$inferInsert> = {};
    if (body.name !== undefined) set.name = body.name;
    if (body.address !== undefined) set.address = body.address;
    if (body.kind !== undefined) set.kind = body.kind;
    if (body.active !== undefined) set.active = body.active;
    if (body.order !== undefined) set.sortOrder = body.order;
    if (body.name !== undefined) await this.assertNameFree(tenantId, 'location', body.name, id);
    try {
      const [row] =
        Object.keys(set).length > 0
          ? await this.db.update(l).set(set).where(and(eq(l.tenantId, tenantId), eq(l.id, id))).returning()
          : await this.db.select().from(l).where(and(eq(l.tenantId, tenantId), eq(l.id, id))).limit(1);
      if (!row) throw Errors.notFound('Local não encontrado.');
      if (Object.keys(set).length > 0) {
        await this.audit.log({ ...audit, action: 'agenda.location.update', entity: 'agenda_location', entityId: id, metadata: { changed: Object.keys(body) } });
      }
      return locationDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken('location');
      throw err;
    }
  }

  async deleteLocation(tenantId: string, id: string, audit: AuditMeta): Promise<AgendaDeleteResponse> {
    const l = agendaLocations;
    const [row] = await this.db.select({ id: l.id }).from(l).where(and(eq(l.tenantId, tenantId), eq(l.id, id))).limit(1);
    if (!row) throw Errors.notFound('Local não encontrado.');
    const [used] = await this.db
      .select({ n: count() })
      .from(agendaAppointments)
      .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.locationId, id)));
    if (Number(used?.n ?? 0) > 0) {
      await this.db.update(l).set({ active: false }).where(and(eq(l.tenantId, tenantId), eq(l.id, id)));
      await this.audit.log({ ...audit, action: 'agenda.location.deactivate', entity: 'agenda_location', entityId: id });
      return { deleted: false, deactivated: true };
    }
    await this.db.delete(l).where(and(eq(l.tenantId, tenantId), eq(l.id, id)));
    await this.audit.log({ ...audit, action: 'agenda.location.delete', entity: 'agenda_location', entityId: id });
    return { deleted: true, deactivated: false };
  }

  /**
   * Names are unique per clinic ignoring case ("Cirurgia" = "cirurgia");
   * the unique index (tenant, name) still guards exact duplicates under concurrency.
   */
  private async assertNameFree(tenantId: string, what: 'type' | 'location', name: string, exceptId?: string): Promise<void> {
    const table = what === 'type' ? agendaAppointmentTypes : agendaLocations;
    const conds = [eq(table.tenantId, tenantId), sql`lower(${table.name}) = lower(${name})`];
    if (exceptId) conds.push(ne(table.id, exceptId));
    const [taken] = await this.db.select({ id: table.id }).from(table).where(and(...conds)).limit(1);
    if (taken) throw nameTaken(what);
  }

  private async nextOrder(tenantId: string, what: 'type' | 'location'): Promise<number> {
    const table = what === 'type' ? agendaAppointmentTypes : agendaLocations;
    const [row] = await this.db.select({ m: max(table.sortOrder) }).from(table).where(eq(table.tenantId, tenantId));
    return (row?.m ?? -1) + 1;
  }
}
