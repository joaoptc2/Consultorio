import { and, desc, eq, inArray, or } from 'drizzle-orm';
import {
  ANONYMIZED_PATIENT_NAME,
  type DataRequestDto,
  type DataRequestKind,
  type DataRequestStatus,
} from '@jornada/shared';
import { type CoreContext, createModuleContext } from '../context.js';
import { alias } from 'drizzle-orm/pg-core';
import {
  type DataRequestRow,
  auditLogs,
  dataRequests,
  files,
  notifications,
  patientConsents,
  patientProfiles,
  pushSubscriptions,
  sessions,
  userTokens,
  users,
} from '../db/schema.js';
import { loadTenantTheme } from '../tenancy/theme.js';
import { consentToDto } from './legal.js';

/** Version tag of the export file (bump when the shape changes). */
export const PATIENT_EXPORT_FORMAT = 'jornada.patient-export.v1';
/** Most recent audit entries included in an export. */
const EXPORT_AUDIT_LIMIT = 5000;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Everything the platform holds about a patient (LGPD art. 18 II/V — access and portability), as
 * one JSON document: account and profile, consents, sessions, notifications, files (metadata —
 * each file downloads via `GET /api/files/:id`), data requests, the audit trail about her and the
 * data of every installed module (`exportPatientData`).
 */
export async function buildPatientExport(core: CoreContext, tenantId: string, patientId: string, now = new Date()): Promise<Record<string, unknown>> {
  const db = core.db;
  const [row] = await db
    .select({ user: users, profile: patientProfiles })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId), eq(users.role, 'patient')))
    .limit(1);
  if (!row) throw new Error('patient not found');
  const theme = await loadTenantTheme(db, tenantId);

  const consents = await db
    .select()
    .from(patientConsents)
    .where(and(eq(patientConsents.tenantId, tenantId), eq(patientConsents.userId, patientId)))
    .orderBy(desc(patientConsents.acceptedAt));
  const sessionRows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, patientId)))
    .orderBy(desc(sessions.createdAt));
  const notificationRows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, patientId)))
    .orderBy(desc(notifications.createdAt));
  const fileRows = await db
    .select()
    .from(files)
    .where(and(eq(files.tenantId, tenantId), or(eq(files.patientId, patientId), eq(files.uploadedBy, patientId))))
    .orderBy(desc(files.createdAt));
  const requests = await listDataRequests(core, tenantId, { patientId });
  const auditRows = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.tenantId, tenantId), or(eq(auditLogs.entityId, patientId), eq(auditLogs.actorId, patientId))))
    .orderBy(desc(auditLogs.createdAt))
    .limit(EXPORT_AUDIT_LIMIT);

  const modules: Record<string, unknown> = {};
  for (const def of core.registry.ordered) {
    if (!def.exportPatientData) continue;
    modules[def.key] = await def.exportPatientData(createModuleContext(core, def.key), { tenantId, patientId });
  }

  const { user, profile } = row;
  return {
    format: PATIENT_EXPORT_FORMAT,
    generatedAt: now.toISOString(),
    clinic: theme.brand.name,
    patient: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      status: user.status,
      birthDate: profile?.birthDate ?? null,
      cpf: profile?.cpf ?? null,
      consentAt: iso(profile?.consentAt),
      anonymizedAt: iso(profile?.anonymizedAt),
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: iso(user.lastLoginAt),
    },
    consents: consents.map((c) => consentToDto(c, { withOrigin: true })),
    sessions: sessionRows.map((s) => ({
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      revokedAt: iso(s.revokedAt),
      ip: s.ip,
      userAgent: s.userAgent,
    })),
    notifications: notificationRows.map((n) => ({
      type: n.type,
      title: n.title,
      body: n.body,
      createdAt: n.createdAt.toISOString(),
      readAt: iso(n.readAt),
    })),
    files: fileRows.map((f) => ({
      id: f.id,
      name: f.originalName,
      mime: f.mime,
      size: f.size,
      purpose: f.purpose,
      sentByPatient: f.uploadedBy === patientId,
      createdAt: f.createdAt.toISOString(),
      downloadPath: `/api/files/${f.id}`,
    })),
    dataRequests: requests,
    // Who did what with her data (team reads of the record included); staff identities and IPs are
    // not exported — the clinic answers about them on request.
    auditTrail: auditRows.map((a) => ({
      at: a.createdAt.toISOString(),
      action: a.action,
      by: a.actorId === patientId ? 'patient' : a.actorType === 'user' ? 'team' : a.actorType,
    })),
    modules,
  };
}

/** `dados-<yyyy-mm-dd>.json` */
export function exportFileName(now = new Date()): string {
  return `dados-${now.toISOString().slice(0, 10)}.json`;
}

/**
 * LGPD anonymization of a patient: erases identifiers and contact data, ends access (sessions,
 * push, tokens, notifications) and lets each module refresh copies outside the clinical record.
 * Clinical records (journey, exams, appointments, messages) stay, linked to the pseudonymous id,
 * because the medical record must be kept (CFM Res. 1.821/2007 — 20 years).
 */
export async function anonymizePatient(core: CoreContext, tenantId: string, patientId: string, now = new Date()): Promise<void> {
  const db = core.db;
  const [current] = await db
    .select({ avatarFileId: users.avatarFileId })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId)))
    .limit(1);
  await core.auth.revokeAllUserSessions(tenantId, patientId);
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        name: ANONYMIZED_PATIENT_NAME,
        email: `anonimizado-${patientId}@anonimizado.invalid`,
        phone: null,
        phoneE164: null,
        passwordHash: null,
        avatarFileId: null,
        jobTitle: null,
        status: 'disabled',
      })
      .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId)));
    await tx
      .insert(patientProfiles)
      .values({ userId: patientId, tenantId, anonymizedAt: now })
      .onConflictDoUpdate({ target: patientProfiles.userId, set: { cpf: null, birthDate: null, notes: null, anonymizedAt: now } });
    await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.tenantId, tenantId), eq(pushSubscriptions.userId, patientId)));
    await tx.delete(sessions).where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, patientId)));
    await tx.delete(userTokens).where(and(eq(userTokens.tenantId, tenantId), eq(userTokens.userId, patientId)));
    await tx.delete(notifications).where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, patientId)));
    // Consent records stay as evidence of the past lawful basis, without the device/IP trail.
    await tx
      .update(patientConsents)
      .set({ ip: null, userAgent: null })
      .where(and(eq(patientConsents.tenantId, tenantId), eq(patientConsents.userId, patientId)));
  });
  if (current?.avatarFileId) {
    try {
      await core.files.delete(tenantId, current.avatarFileId);
    } catch (err) {
      core.logger.warn({ err, tenantId }, 'failed to delete the avatar of an anonymized patient');
    }
  }
  for (const def of core.registry.ordered) {
    if (!def.anonymizePatient) continue;
    await def.anonymizePatient(createModuleContext(core, def.key), { tenantId, patientId });
  }
}

// ------------------------------------------------------------------ data-subject requests

export async function listDataRequests(
  core: CoreContext,
  tenantId: string,
  filter: { patientId?: string; status?: DataRequestStatus; ids?: string[] } = {},
): Promise<DataRequestDto[]> {
  const patient = alias(users, 'patient');
  const resolver = alias(users, 'resolver');
  const rows = await core.db
    .select({ req: dataRequests, patientName: patient.name, resolvedByName: resolver.name })
    .from(dataRequests)
    .innerJoin(patient, and(eq(patient.id, dataRequests.patientId), eq(patient.tenantId, tenantId)))
    .leftJoin(resolver, and(eq(resolver.id, dataRequests.resolvedBy), eq(resolver.tenantId, tenantId)))
    .where(
      and(
        eq(dataRequests.tenantId, tenantId),
        ...(filter.patientId ? [eq(dataRequests.patientId, filter.patientId)] : []),
        ...(filter.status ? [eq(dataRequests.status, filter.status)] : []),
        ...(filter.ids ? [inArray(dataRequests.id, filter.ids)] : []),
      ),
    )
    .orderBy(desc(dataRequests.createdAt))
    .limit(500);
  return rows.map(({ req, patientName, resolvedByName }) => toRequestDto(req, patientName, resolvedByName));
}

function toRequestDto(req: DataRequestRow, patientName: string, resolvedByName: string | null): DataRequestDto {
  return {
    id: req.id,
    patientId: req.patientId,
    patientName,
    kind: req.kind as DataRequestKind,
    status: req.status as DataRequestStatus,
    message: req.message,
    resolution: req.resolution,
    createdAt: req.createdAt.toISOString(),
    resolvedAt: iso(req.resolvedAt),
    resolvedByName: resolvedByName ?? null,
  };
}

export async function findDataRequest(core: CoreContext, tenantId: string, id: string): Promise<DataRequestDto | null> {
  const [found] = await listDataRequests(core, tenantId, { ids: [id] });
  return found ?? null;
}
