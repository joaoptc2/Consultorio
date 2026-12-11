import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  AcceptConsentsBodySchema,
  AdminLegalResponseSchema,
  AnonymizePatientBodySchema,
  ConsentStateResponseSchema,
  CreateDataRequestBodySchema,
  DataRequestDtoSchema,
  DataRequestListQuerySchema,
  DataRequestListResponseSchema,
  IdParamsSchema,
  LegalDocumentDtoSchema,
  LegalDocumentsResponseSchema,
  LegalKindParamsSchema,
  PatientDtoSchema,
  PublishLegalDocumentBodySchema,
  ResolveDataRequestBodySchema,
} from '@jornada/shared';
import { auditActor, auditPatientRead } from '../audit/index.js';
import { dataRequests } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requireAuth, requirePatient, requirePermission } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { getPatient, patientToDto } from '../patients/service.js';
import { anonymizePatient, buildPatientExport, exportFileName, findDataRequest, listDataRequests } from './data.js';
import { assertShownVersions, consentState, currentLegalDocuments, legalHistory, publishLegalDocument, recordConsents, revokeConsent } from './legal.js';

const settings = requirePermission('clinic.settings.manage');
const privacy = requirePermission('patients.privacy');
const readPatients = requirePermission('patients.read');

const ConsentIdParams = z.object({ id: z.uuid() });

function normalizeName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

/**
 * LGPD: clinic documents (terms/privacy, versioned), patient consents, data export, anonymization
 * and data-subject requests (docs/ARCHITECTURE.md §5.1).
 */
export async function privacyRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  async function loadPatient(tenantId: string, id: string) {
    const record = await getPatient(core.db, tenantId, id);
    if (!record) throw Errors.notFound('Paciente não encontrado.');
    return record;
  }

  // ------------------------------------------------------------------ documents

  app.get('/api/public/legal', { schema: { response: { 200: LegalDocumentsResponseSchema } } }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    return { items: await currentLegalDocuments(core.db, request.tenant.id) };
  });

  app.get('/api/admin/legal', { onRequest: settings, schema: { response: { 200: AdminLegalResponseSchema } } }, async (request) => {
    const tenantId = request.tenant.id;
    return { current: await currentLegalDocuments(core.db, tenantId), history: await legalHistory(core.db, tenantId) };
  });

  app.post(
    '/api/admin/legal/:kind',
    { onRequest: settings, schema: { params: LegalKindParamsSchema, body: PublishLegalDocumentBodySchema, response: { 200: LegalDocumentDtoSchema } } },
    async (request) => {
      const doc = await publishLegalDocument(core.db, request.tenant.id, request.params.kind, request.body.contentMd, request.user.id);
      await core.audit.log({
        ...auditActor(request),
        action: 'legal.document_published',
        entity: 'tenant_document',
        entityId: `${doc.kind}:${doc.version}`,
        metadata: { kind: doc.kind, version: doc.version, textSha256: doc.textSha256 },
      });
      return doc;
    },
  );

  // ------------------------------------------------------------------ consents (patient)

  app.get('/api/me/consents', { onRequest: requireAuth, schema: { response: { 200: ConsentStateResponseSchema } } }, async (request) => {
    const user = request.user;
    const state = await consentState(core.db, user.tenantId, user.id);
    // Consent applies to patients; the team is bound by its own agreements with the clinic.
    return user.role === 'patient' ? state : { ...state, consents: [], pending: [] };
  });

  app.post(
    '/api/me/consents',
    { onRequest: requirePatient, schema: { body: AcceptConsentsBodySchema, response: { 200: ConsentStateResponseSchema } } },
    async (request) => {
      const user = request.user;
      const current = await currentLegalDocuments(core.db, user.tenantId);
      const kinds = request.body.documents.map((d) => d.kind);
      assertShownVersions(current, request.body.documents, kinds);
      const rows = await recordConsents(core.db, {
        tenantId: user.tenantId,
        userId: user.id,
        documents: current.filter((d) => kinds.includes(d.kind)),
        channel: 'app',
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });
      if (rows.length > 0) {
        await core.audit.log({
          ...auditActor(request),
          action: 'consent.accepted',
          entity: 'user',
          entityId: user.id,
          metadata: { channel: 'app', documents: rows.map((r) => ({ kind: r.documentKind, version: r.documentVersion, textSha256: r.textSha256 })) },
        });
      }
      return consentState(core.db, user.tenantId, user.id);
    },
  );

  app.post(
    '/api/me/consents/:id/revoke',
    { onRequest: requirePatient, schema: { params: ConsentIdParams, response: { 200: ConsentStateResponseSchema } } },
    async (request) => {
      const user = request.user;
      const revoked = await revokeConsent(core.db, user.tenantId, user.id, request.params.id);
      if (!revoked) throw Errors.notFound('Consentimento não encontrado ou já revogado.');
      await core.audit.log({
        ...auditActor(request),
        action: 'consent.revoked',
        entity: 'user',
        entityId: user.id,
        metadata: { kind: revoked.kind, consentIds: revoked.ids },
      });
      await core.notify.notify({
        tenantId: user.tenantId,
        roles: ['admin'],
        type: 'privacy.consent.revoked',
        title: 'Consentimento revogado',
        body: `${user.name} revogou o aceite ${revoked.kind === 'terms' ? 'dos termos de uso' : 'da política de privacidade'}.`,
        url: `/painel/pacientes/${user.id}`,
        data: { patientId: user.id, kind: revoked.kind },
        vars: { patient: user.name, document: revoked.kind === 'terms' ? 'dos termos de uso' : 'da política de privacidade' },
      });
      return consentState(core.db, user.tenantId, user.id);
    },
  );

  // ------------------------------------------------------------------ consents (team view)

  app.get(
    '/api/patients/:id/consents',
    { onRequest: readPatients, schema: { params: IdParamsSchema, response: { 200: ConsentStateResponseSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const record = await loadPatient(tenantId, request.params.id);
      await auditPatientRead(core.audit, request, { action: 'patient.consents.view', patientId: record.user.id });
      return consentState(core.db, tenantId, record.user.id, { withOrigin: true });
    },
  );

  // ------------------------------------------------------------------ export (access/portability)

  app.get('/api/me/export', { onRequest: requirePatient }, async (request, reply) => {
    const user = request.user;
    const data = await buildPatientExport(core, user.tenantId, user.id);
    await core.audit.log({ ...auditActor(request), action: 'patient.export', entity: 'user', entityId: user.id, metadata: { by: 'self' } });
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${exportFileName()}"`);
    return reply.send(JSON.stringify(data, null, 2));
  });

  app.get('/api/patients/:id/export', { onRequest: privacy, schema: { params: IdParamsSchema } }, async (request, reply) => {
    const tenantId = request.tenant.id;
    const record = await loadPatient(tenantId, request.params.id);
    const data = await buildPatientExport(core, tenantId, record.user.id);
    await core.audit.log({ ...auditActor(request), action: 'patient.export', entity: 'user', entityId: record.user.id, metadata: { by: 'team' } });
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${exportFileName()}"`);
    return reply.send(JSON.stringify(data, null, 2));
  });

  // ------------------------------------------------------------------ anonymization

  app.post(
    '/api/patients/:id/anonymize',
    { onRequest: privacy, schema: { params: IdParamsSchema, body: AnonymizePatientBodySchema, response: { 200: PatientDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const record = await loadPatient(tenantId, request.params.id);
      if (record.profile?.anonymizedAt) throw new AppError(409, 'ALREADY_ANONYMIZED', 'Este paciente já foi anonimizado.');
      if (normalizeName(request.body.confirmName) !== normalizeName(record.user.name)) {
        throw Errors.validation('Digite o nome completo do paciente exatamente como está cadastrado.', [
          { path: 'confirmName', message: 'O nome não confere' },
        ]);
      }
      const requestRow = request.body.requestId ? await findDataRequest(core, tenantId, request.body.requestId) : null;
      if (request.body.requestId && (!requestRow || requestRow.patientId !== record.user.id)) throw Errors.notFound('Pedido não encontrado.');
      await anonymizePatient(core, tenantId, record.user.id);
      if (requestRow && requestRow.status === 'open') {
        await core.db
          .update(dataRequests)
          .set({ status: 'done', resolution: 'Dados pessoais anonimizados; prontuário mantido pelo prazo legal.', resolvedBy: request.user.id, resolvedAt: new Date() })
          .where(and(eq(dataRequests.tenantId, tenantId), eq(dataRequests.id, requestRow.id)));
      }
      // No names in the audit metadata: the entry must not undo the anonymization.
      await core.audit.log({
        ...auditActor(request),
        action: 'patient.anonymize',
        entity: 'user',
        entityId: record.user.id,
        metadata: { requestId: requestRow?.id ?? null },
      });
      await core.events.emit('patient.disabled', { tenantId, patientId: record.user.id, disabledBy: request.user.id });
      await core.events.emit('patient.updated', { tenantId, patientId: record.user.id, updatedBy: request.user.id });
      return patientToDto(await loadPatient(tenantId, record.user.id));
    },
  );

  // ------------------------------------------------------------------ data-subject requests

  app.get('/api/me/data-requests', { onRequest: requirePatient, schema: { response: { 200: DataRequestListResponseSchema } } }, async (request) => ({
    items: await listDataRequests(core, request.user.tenantId, { patientId: request.user.id }),
  }));

  app.post(
    '/api/me/data-requests',
    { onRequest: requirePatient, schema: { body: CreateDataRequestBodySchema, response: { 201: DataRequestDtoSchema } } },
    async (request, reply) => {
      const user = request.user;
      const open = await listDataRequests(core, user.tenantId, { patientId: user.id, status: 'open' });
      if (open.some((r) => r.kind === request.body.kind)) {
        throw new AppError(409, 'DATA_REQUEST_OPEN', 'Você já tem um pedido deste tipo em andamento. A clínica vai responder pelo app.');
      }
      const [row] = await core.db
        .insert(dataRequests)
        .values({ tenantId: user.tenantId, patientId: user.id, kind: request.body.kind, message: request.body.message || null })
        .returning();
      await core.audit.log({ ...auditActor(request), action: 'data_request.create', entity: 'data_request', entityId: row!.id, metadata: { kind: row!.kind } });
      const kindLabel = row!.kind === 'export' ? 'cópia dos dados' : 'eliminação dos dados';
      await core.notify.notify({
        tenantId: user.tenantId,
        roles: ['admin'],
        type: 'privacy.request.created',
        title: 'Novo pedido LGPD',
        body: `${user.name} pediu ${kindLabel}.`,
        url: '/painel/configuracoes/privacidade',
        data: { requestId: row!.id, patientId: user.id },
        vars: { patient: user.name, request: kindLabel },
      });
      reply.status(201);
      return (await findDataRequest(core, user.tenantId, row!.id))!;
    },
  );

  app.get(
    '/api/admin/data-requests',
    { onRequest: privacy, schema: { querystring: DataRequestListQuerySchema, response: { 200: DataRequestListResponseSchema } } },
    async (request) => ({ items: await listDataRequests(core, request.tenant.id, { status: request.query.status }) }),
  );

  app.post(
    '/api/admin/data-requests/:id/resolve',
    { onRequest: privacy, schema: { params: IdParamsSchema, body: ResolveDataRequestBodySchema, response: { 200: DataRequestDtoSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const found = await findDataRequest(core, tenantId, request.params.id);
      if (!found) throw Errors.notFound('Pedido não encontrado.');
      if (found.status !== 'open') throw new AppError(409, 'DATA_REQUEST_CLOSED', 'Este pedido já foi respondido.');
      await core.db
        .update(dataRequests)
        .set({ status: request.body.status, resolution: request.body.resolution, resolvedBy: request.user.id, resolvedAt: new Date() })
        .where(and(eq(dataRequests.tenantId, tenantId), eq(dataRequests.id, found.id)));
      await core.audit.log({
        ...auditActor(request),
        action: 'data_request.resolve',
        entity: 'data_request',
        entityId: found.id,
        metadata: { kind: found.kind, status: request.body.status, patientId: found.patientId },
      });
      await core.notify.notify({
        tenantId,
        userIds: [found.patientId],
        type: 'privacy.request.resolved',
        title: request.body.status === 'done' ? 'Seu pedido foi atendido' : 'Seu pedido foi respondido',
        body: request.body.resolution,
        url: '/conta/privacidade',
        data: { requestId: found.id },
        vars: { resolution: request.body.resolution },
      });
      return (await findDataRequest(core, tenantId, found.id))!;
    },
  );
}
