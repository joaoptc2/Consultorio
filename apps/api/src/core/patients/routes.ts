import { and, eq } from 'drizzle-orm';
import {
  CreatePatientBodySchema,
  IdParamsSchema,
  InviteResponseSchema,
  PatientDtoSchema,
  PatientListQuerySchema,
  PatientListResponseSchema,
  PatientPhoneLookupQuerySchema,
  PatientPhoneLookupResponseSchema,
  UpdatePatientBodySchema,
  toE164,
} from '@jornada/shared';
import { auditActor, auditPatientRead, searchAuditMetadata } from '../audit/index.js';
import { isUniqueViolation, pgErrorConstraint } from '../db/client.js';
import { patientProfiles, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requirePermission } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { emitPhoneChanged, phoneColumns } from '../users/phone.js';
import { assertEmailAvailable, inviteUser, tenantLinkBaseUrl } from '../users/service.js';
import { findPatientsByPhone, getPatient, listPatients, patientToDto, patientToListItemDto } from './service.js';

const read = requirePermission('patients.read');
const write = requirePermission('patients.write');
const invite = requirePermission('patients.invite');
const disable = requirePermission('patients.disable');

function cpfConflict(err: unknown): never {
  if (isUniqueViolation(err) && pgErrorConstraint(err)?.includes('cpf')) {
    throw new AppError(409, 'CONFLICT', 'Já existe um paciente com este CPF.');
  }
  if (isUniqueViolation(err)) throw new AppError(409, 'EMAIL_TAKEN', 'Já existe um usuário com este e-mail nesta clínica.');
  throw err;
}

/** Patients CRUD for the clinic team (`/api/patients`). Every read — record, list and search — is audited (LGPD). */
export async function patientRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  async function load(tenantId: string, id: string) {
    const record = await getPatient(core.db, tenantId, id);
    if (!record) throw Errors.notFound('Paciente não encontrado.');
    return record;
  }

  app.get(
    '/api/patients',
    { onRequest: read, schema: { querystring: PatientListQuerySchema, response: { 200: PatientListResponseSchema } } },
    async (request) => {
      const { page, pageSize, q, status } = request.query;
      const { items, total } = await listPatients(core.db, request.tenant.id, { page, pageSize, q, status });
      // LGPD: list/search reads are audited (ids returned, never the typed text).
      await auditPatientRead(core.audit, request, {
        action: 'patient.list',
        entity: 'user',
        metadata: { page, pageSize, status: status ?? null, total, ...searchAuditMetadata(q, items.map((i) => i.user.id)) },
      });
      return { items: items.map(patientToListItemDto), total, page, pageSize };
    },
  );

  app.get(
    '/api/patients/phone-lookup',
    { onRequest: read, schema: { querystring: PatientPhoneLookupQuerySchema, response: { 200: PatientPhoneLookupResponseSchema } } },
    async (request) => {
      const { phone, excludeId } = request.query;
      const phoneE164 = toE164(phone);
      const matches = phoneE164
        ? await findPatientsByPhone(core.db, request.tenant.id, phoneE164, { excludeId, includeDisabled: true, limit: 10 })
        : [];
      if (matches.length > 0) {
        // LGPD: a lookup that reveals other patients is audited like a search (never the number).
        await auditPatientRead(core.audit, request, {
          action: 'patient.phone_lookup',
          entity: 'user',
          metadata: { resultCount: matches.length, patientIds: matches.map((m) => m.id) },
        });
      }
      return { phoneE164, duplicates: matches.map(({ id, name, status }) => ({ id, name, status })) };
    },
  );

  app.post(
    '/api/patients',
    { onRequest: write, schema: { body: CreatePatientBodySchema, response: { 201: PatientDtoSchema } } },
    async (request, reply) => {
      const tenantId = request.tenant.id;
      const body = request.body;
      await assertEmailAvailable(core, tenantId, body.email);
      let patientId: string;
      try {
        patientId = await core.db.transaction(async (tx) => {
          const [user] = await tx
            .insert(users)
            .values({ tenantId, role: 'patient', name: body.name, email: body.email, ...phoneColumns(body.phone), status: 'invited' })
            .returning({ id: users.id });
          await tx.insert(patientProfiles).values({
            userId: user!.id,
            tenantId,
            birthDate: body.birthDate ?? null,
            cpf: body.cpf ?? null,
            notes: body.notes ?? null,
          });
          return user!.id;
        });
      } catch (err) {
        cpfConflict(err);
      }
      await core.audit.log({ ...auditActor(request), action: 'patient.create', entity: 'user', entityId: patientId });
      await core.events.emit('patient.created', { tenantId, patientId, createdBy: request.user.id });
      return reply.code(201).send(patientToDto(await load(tenantId, patientId)));
    },
  );

  app.get(
    '/api/patients/:id',
    { onRequest: read, schema: { params: IdParamsSchema, response: { 200: PatientDtoSchema } } },
    async (request) => {
      const record = await load(request.tenant.id, request.params.id);
      await core.audit.log({ ...auditActor(request), action: 'patient.view', entity: 'user', entityId: record.user.id });
      return patientToDto(record);
    },
  );

  app.patch(
    '/api/patients/:id',
    { onRequest: write, schema: { params: IdParamsSchema, body: UpdatePatientBodySchema, response: { 200: PatientDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const current = await load(tenantId, request.params.id);
      const body = request.body;
      if (body.email && body.email !== current.user.email) await assertEmailAvailable(core, tenantId, body.email, current.user.id);
      const userPatch: Partial<typeof users.$inferInsert> = {};
      if (body.name !== undefined) userPatch.name = body.name;
      if (body.email !== undefined) userPatch.email = body.email;
      if (body.phone !== undefined) Object.assign(userPatch, phoneColumns(body.phone));
      const profilePatch: Partial<typeof patientProfiles.$inferInsert> = {};
      if (body.birthDate !== undefined) profilePatch.birthDate = body.birthDate;
      if (body.cpf !== undefined) profilePatch.cpf = body.cpf;
      if (body.notes !== undefined) profilePatch.notes = body.notes;
      try {
        await core.db.transaction(async (tx) => {
          if (Object.keys(userPatch).length > 0) {
            await tx.update(users).set(userPatch).where(and(eq(users.tenantId, tenantId), eq(users.id, current.user.id)));
          }
          if (Object.keys(profilePatch).length > 0) {
            await tx
              .insert(patientProfiles)
              .values({ userId: current.user.id, tenantId, ...profilePatch })
              .onConflictDoUpdate({ target: patientProfiles.userId, set: profilePatch });
          }
        });
      } catch (err) {
        cpfConflict(err);
      }
      const fields = [...Object.keys(userPatch), ...Object.keys(profilePatch)].filter((f) => f !== 'phoneE164');
      if (fields.length > 0) {
        await core.audit.log({ ...auditActor(request), action: 'patient.update', entity: 'user', entityId: current.user.id, metadata: { fields } });
        await core.events.emit('patient.updated', { tenantId, patientId: current.user.id, updatedBy: request.user.id });
      }
      if (userPatch.phoneE164 !== undefined) {
        await emitPhoneChanged(core.events, current.user, userPatch.phoneE164 ?? null, request.user.id);
      }
      return patientToDto(await load(tenantId, current.user.id));
    },
  );

  app.post(
    '/api/patients/:id/invite',
    { onRequest: invite, schema: { params: IdParamsSchema, response: { 200: InviteResponseSchema } } },
    async (request) => {
      const record = await load(request.tenant.id, request.params.id);
      const result = await inviteUser(core, { user: record.user, baseUrl: await tenantLinkBaseUrl(core, request), createdBy: request.user.id });
      await core.audit.log({
        ...auditActor(request),
        // An active account gets a recovery link instead of an invite (SEC-4).
        action: result.recovery ? 'patient.recovery_issued' : 'patient.invite',
        entity: 'user',
        entityId: record.user.id,
        metadata: { emailed: result.emailed, whatsapp: result.whatsappUrl !== null, staffVisibleLink: result.inviteUrl !== null },
      });
      return result;
    },
  );

  app.post(
    '/api/patients/:id/disable',
    { onRequest: disable, schema: { params: IdParamsSchema, response: { 200: PatientDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const record = await load(tenantId, request.params.id);
      await core.db.update(users).set({ status: 'disabled' }).where(and(eq(users.tenantId, tenantId), eq(users.id, record.user.id)));
      await core.auth.revokeAllUserSessions(tenantId, record.user.id);
      await core.audit.log({ ...auditActor(request), action: 'patient.disable', entity: 'user', entityId: record.user.id });
      await core.events.emit('patient.disabled', { tenantId, patientId: record.user.id, disabledBy: request.user.id });
      return patientToDto(await load(tenantId, record.user.id));
    },
  );

  app.post(
    '/api/patients/:id/enable',
    { onRequest: disable, schema: { params: IdParamsSchema, response: { 200: PatientDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const record = await load(tenantId, request.params.id);
      if (record.profile?.anonymizedAt) throw new AppError(409, 'ALREADY_ANONYMIZED', 'Um paciente anonimizado não pode ser reativado.');
      await core.db
        .update(users)
        .set({ status: record.user.passwordHash ? 'active' : 'invited' })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, record.user.id)));
      await core.audit.log({ ...auditActor(request), action: 'patient.enable', entity: 'user', entityId: record.user.id });
      await core.events.emit('patient.updated', { tenantId, patientId: record.user.id, updatedBy: request.user.id });
      return patientToDto(await load(tenantId, record.user.id));
    },
  );
}
