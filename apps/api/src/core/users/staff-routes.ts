import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import {
  CreateStaffBodySchema,
  IdParamsSchema,
  InviteResponseSchema,
  STAFF_ROLES,
  StaffDtoSchema,
  StaffListQuerySchema,
  StaffListResponseSchema,
  UpdateStaffBodySchema,
} from '@jornada/shared';
import { auditActor } from '../audit/index.js';
import { type UserRow, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requirePermission, requireStaff } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { emitPhoneChanged, phoneColumns } from './phone.js';
import { assertEmailAvailable, inviteUser, staffToDto, tenantLinkBaseUrl } from './service.js';

const staffWrite = requirePermission('staff.write');

/** Clinic team CRUD (`/api/staff`): reads for any staff member, writes for admins. */
export async function staffRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  async function loadStaff(tenantId: string, id: string): Promise<UserRow> {
    const [row] = await core.db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, id), inArray(users.role, [...STAFF_ROLES])))
      .limit(1);
    if (!row) throw Errors.notFound('Membro da equipe não encontrado.');
    return row;
  }

  async function countOtherActiveAdmins(tenantId: string, exceptId: string): Promise<number> {
    const rows = await core.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, exceptId)));
    return rows.length;
  }

  app.get(
    '/api/staff',
    { onRequest: requireStaff, schema: { querystring: StaffListQuerySchema, response: { 200: StaffListResponseSchema } } },
    async (request) => {
      const { professional, includeDisabled } = request.query;
      const rows = await core.db
        .select()
        .from(users)
        .where(
          and(
            eq(users.tenantId, request.tenant.id),
            inArray(users.role, [...STAFF_ROLES]),
            ...(professional ? [eq(users.isProfessional, true)] : []),
            ...(includeDisabled ? [] : [ne(users.status, 'disabled')]),
          ),
        )
        .orderBy(asc(users.name));
      return { items: rows.map(staffToDto) };
    },
  );

  app.get(
    '/api/staff/:id',
    { onRequest: requireStaff, schema: { params: IdParamsSchema, response: { 200: StaffDtoSchema } } },
    async (request) => staffToDto(await loadStaff(request.tenant.id, request.params.id)),
  );

  app.post(
    '/api/staff',
    { onRequest: staffWrite, schema: { body: CreateStaffBodySchema, response: { 201: StaffDtoSchema } } },
    async (request, reply) => {
      const tenantId = request.tenant.id;
      const body = request.body;
      await assertEmailAvailable(core, tenantId, body.email);
      const [row] = await core.db
        .insert(users)
        .values({
          tenantId,
          role: body.role,
          name: body.name,
          email: body.email,
          ...phoneColumns(body.phone),
          jobTitle: body.jobTitle ?? null,
          isProfessional: body.isProfessional,
          color: body.color ?? null,
          status: 'invited',
        })
        .returning();
      await core.audit.log({ ...auditActor(request), action: 'staff.create', entity: 'user', entityId: row!.id, metadata: { role: body.role } });
      await core.events.emit('staff.created', { tenantId, userId: row!.id, createdBy: request.user.id });
      return reply.code(201).send(staffToDto(row!));
    },
  );

  app.patch(
    '/api/staff/:id',
    { onRequest: staffWrite, schema: { params: IdParamsSchema, body: UpdateStaffBodySchema, response: { 200: StaffDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const current = await loadStaff(tenantId, request.params.id);
      const body = request.body;
      if (body.email && body.email !== current.email) await assertEmailAvailable(core, tenantId, body.email, current.id);
      if (body.role && body.role !== 'admin' && current.role === 'admin' && current.status === 'active') {
        if ((await countOtherActiveAdmins(tenantId, current.id)) === 0) {
          throw new AppError(409, 'LAST_ADMIN', 'A clínica precisa de pelo menos um administrador ativo.');
        }
      }
      const patch: Partial<typeof users.$inferInsert> = {};
      if (body.name !== undefined) patch.name = body.name;
      if (body.email !== undefined) patch.email = body.email;
      if (body.role !== undefined) patch.role = body.role;
      if (body.jobTitle !== undefined) patch.jobTitle = body.jobTitle;
      if (body.phone !== undefined) Object.assign(patch, phoneColumns(body.phone));
      if (body.isProfessional !== undefined) patch.isProfessional = body.isProfessional;
      if (body.color !== undefined) patch.color = body.color;
      if (Object.keys(patch).length === 0) return staffToDto(current);
      const [row] = await core.db
        .update(users)
        .set(patch)
        .where(and(eq(users.tenantId, tenantId), eq(users.id, current.id)))
        .returning();
      if (body.role && body.role !== current.role) {
        // Role changes take effect immediately: force a new login.
        await core.auth.revokeAllUserSessions(tenantId, current.id);
      }
      await core.audit.log({
        ...auditActor(request),
        action: 'staff.update',
        entity: 'user',
        entityId: current.id,
        metadata: { fields: Object.keys(patch).filter((f) => f !== 'phoneE164') },
      });
      await core.events.emit('staff.updated', { tenantId, userId: current.id, updatedBy: request.user.id });
      if (patch.phoneE164 !== undefined) await emitPhoneChanged(core.events, current, patch.phoneE164 ?? null, request.user.id);
      return staffToDto(row!);
    },
  );

  app.post(
    '/api/staff/:id/invite',
    { onRequest: staffWrite, schema: { params: IdParamsSchema, response: { 200: InviteResponseSchema } } },
    async (request) => {
      const row = await loadStaff(request.tenant.id, request.params.id);
      const result = await inviteUser(core, { user: row, baseUrl: await tenantLinkBaseUrl(core, request), createdBy: request.user.id });
      await core.audit.log({ ...auditActor(request), action: result.recovery ? 'staff.recovery_issued' : 'staff.invite', entity: 'user', entityId: row.id, metadata: { emailed: result.emailed, staffVisibleLink: result.inviteUrl !== null } });
      return result;
    },
  );

  app.post(
    '/api/staff/:id/disable',
    { onRequest: staffWrite, schema: { params: IdParamsSchema, response: { 200: StaffDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const current = await loadStaff(tenantId, request.params.id);
      if (current.id === request.user.id) throw Errors.conflict('Você não pode desativar o seu próprio acesso.');
      if (current.role === 'admin' && current.status === 'active' && (await countOtherActiveAdmins(tenantId, current.id)) === 0) {
        throw new AppError(409, 'LAST_ADMIN', 'A clínica precisa de pelo menos um administrador ativo.');
      }
      const [row] = await core.db
        .update(users)
        .set({ status: 'disabled' })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, current.id)))
        .returning();
      await core.auth.revokeAllUserSessions(tenantId, current.id);
      await core.audit.log({ ...auditActor(request), action: 'staff.disable', entity: 'user', entityId: current.id });
      await core.events.emit('staff.updated', { tenantId, userId: current.id, updatedBy: request.user.id });
      return staffToDto(row!);
    },
  );

  app.post(
    '/api/staff/:id/enable',
    { onRequest: staffWrite, schema: { params: IdParamsSchema, response: { 200: StaffDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const current = await loadStaff(tenantId, request.params.id);
      const [row] = await core.db
        .update(users)
        .set({ status: current.passwordHash ? 'active' : 'invited' })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, current.id)))
        .returning();
      await core.audit.log({ ...auditActor(request), action: 'staff.enable', entity: 'user', entityId: current.id });
      await core.events.emit('staff.updated', { tenantId, userId: current.id, updatedBy: request.user.id });
      return staffToDto(row!);
    },
  );
}
