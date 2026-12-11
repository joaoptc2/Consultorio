import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  type ConsentChannel,
  type ConsentStateResponse,
  LEGAL_DOCUMENT_KINDS,
  type LegalDocumentDto,
  type LegalDocumentKind,
  type LegalDocumentRef,
  type LegalDocumentVersionDto,
  type PatientConsentDto,
} from '@jornada/shared';
import { sha256 } from '../crypto/index.js';
import type { Db } from '../db/client.js';
import { type PatientConsentRow, type TenantDocumentRow, patientConsents, patientProfiles, tenantDocuments, users } from '../db/schema.js';
import { AppError } from '../http/errors.js';
import { fillTemplate, loadTenantTheme } from '../tenancy/theme.js';
import { DEFAULT_LEGAL_TEXTS } from './defaults.js';

export const LEGAL_ERROR_CODES = { versionChanged: 'LEGAL_VERSION_CHANGED' } as const;

function toDto(row: TenantDocumentRow): LegalDocumentDto {
  return {
    kind: row.kind as LegalDocumentKind,
    version: row.version,
    contentMd: row.contentMd,
    textSha256: row.textSha256,
    publishedAt: row.publishedAt.toISOString(),
    isDefault: row.isDefault,
  };
}

export function consentToDto(row: PatientConsentRow, opts: { withOrigin?: boolean } = {}): PatientConsentDto {
  return {
    id: row.id,
    documentKind: row.documentKind as LegalDocumentKind,
    documentVersion: row.documentVersion,
    textSha256: row.textSha256,
    channel: row.channel as ConsentChannel,
    acceptedAt: row.acceptedAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    ...(opts.withOrigin ? { ip: row.ip, userAgent: row.userAgent } : {}),
  };
}

async function latest(db: Db, tenantId: string, kind: LegalDocumentKind): Promise<TenantDocumentRow | undefined> {
  const [row] = await db
    .select()
    .from(tenantDocuments)
    .where(and(eq(tenantDocuments.tenantId, tenantId), eq(tenantDocuments.kind, kind)))
    .orderBy(desc(tenantDocuments.version))
    .limit(1);
  return row;
}

/**
 * Current version of each document. Version 1 is materialized from the platform default (with the
 * clinic brand) the first time it is needed, so a consent always points to a stored text.
 */
export async function currentLegalDocuments(db: Db, tenantId: string): Promise<LegalDocumentDto[]> {
  const out: LegalDocumentDto[] = [];
  for (const kind of LEGAL_DOCUMENT_KINDS) {
    let row = await latest(db, tenantId, kind);
    if (!row) {
      const theme = await loadTenantTheme(db, tenantId);
      const contentMd = fillTemplate(DEFAULT_LEGAL_TEXTS[kind], { clinic: theme.brand.name });
      await db
        .insert(tenantDocuments)
        .values({ tenantId, kind, version: 1, contentMd, textSha256: sha256(contentMd), isDefault: true })
        .onConflictDoNothing();
      row = await latest(db, tenantId, kind);
    }
    out.push(toDto(row!));
  }
  return out;
}

export async function legalHistory(db: Db, tenantId: string): Promise<LegalDocumentVersionDto[]> {
  await currentLegalDocuments(db, tenantId);
  const rows = await db
    .select({ doc: tenantDocuments, publishedByName: users.name })
    .from(tenantDocuments)
    .leftJoin(users, and(eq(users.id, tenantDocuments.publishedBy), eq(users.tenantId, tenantId)))
    .where(eq(tenantDocuments.tenantId, tenantId))
    .orderBy(tenantDocuments.kind, desc(tenantDocuments.version));
  return rows.map(({ doc, publishedByName }) => {
    const { contentMd: _omit, ...rest } = toDto(doc);
    return { ...rest, publishedByName: publishedByName ?? null };
  });
}

/** Publishes version N+1 of a document (rows are never updated). */
export async function publishLegalDocument(
  db: Db,
  tenantId: string,
  kind: LegalDocumentKind,
  contentMd: string,
  publishedBy: string | null,
): Promise<LegalDocumentDto> {
  await currentLegalDocuments(db, tenantId);
  const prev = await latest(db, tenantId, kind);
  const [row] = await db
    .insert(tenantDocuments)
    .values({ tenantId, kind, version: (prev?.version ?? 0) + 1, contentMd, textSha256: sha256(contentMd), isDefault: false, publishedBy })
    .returning();
  return toDto(row!);
}

/**
 * Throws 409 when the versions the patient was shown are not the current ones (a new version was
 * published while the page was open), so nobody is recorded as accepting a text they did not see.
 */
export function assertShownVersions(current: LegalDocumentDto[], shown: readonly LegalDocumentRef[] | undefined, kinds: readonly LegalDocumentKind[]): void {
  if (!shown) return;
  for (const kind of kinds) {
    const cur = current.find((d) => d.kind === kind);
    const seen = shown.find((d) => d.kind === kind);
    if (!cur || !seen || seen.version !== cur.version) {
      throw new AppError(409, LEGAL_ERROR_CODES.versionChanged, 'Os termos foram atualizados. Leia a nova versão e aceite novamente.');
    }
  }
}

/**
 * Records the patient's own acceptance of the given current documents (one row each, never
 * overwritten) and updates the `consent_at` summary. Kinds that already have a valid consent for
 * the current version are skipped. Returns the inserted rows.
 */
export async function recordConsents(
  db: Db,
  input: {
    tenantId: string;
    userId: string;
    documents: LegalDocumentDto[];
    channel: ConsentChannel;
    ip: string | null;
    userAgent: string | null;
  },
): Promise<PatientConsentRow[]> {
  const valid = await db
    .select()
    .from(patientConsents)
    .where(and(eq(patientConsents.tenantId, input.tenantId), eq(patientConsents.userId, input.userId), isNull(patientConsents.revokedAt)));
  const todo = input.documents.filter((d) => !valid.some((c) => c.documentKind === d.kind && c.documentVersion === d.version));
  if (todo.length === 0) return [];
  const now = new Date();
  const rows = await db
    .insert(patientConsents)
    .values(
      todo.map((d) => ({
        tenantId: input.tenantId,
        userId: input.userId,
        documentKind: d.kind,
        documentVersion: d.version,
        textSha256: d.textSha256,
        channel: input.channel,
        ip: input.ip,
        userAgent: input.userAgent?.slice(0, 500) ?? null,
        acceptedAt: now,
      })),
    )
    .returning();
  await db
    .insert(patientProfiles)
    .values({ userId: input.userId, tenantId: input.tenantId, consentAt: now })
    .onConflictDoUpdate({ target: patientProfiles.userId, set: { consentAt: now } });
  return rows;
}

/** Documents, consent history and what is pending for a patient. */
export async function consentState(db: Db, tenantId: string, userId: string, opts: { withOrigin?: boolean } = {}): Promise<ConsentStateResponse> {
  const documents = await currentLegalDocuments(db, tenantId);
  const rows = await db
    .select()
    .from(patientConsents)
    .where(and(eq(patientConsents.tenantId, tenantId), eq(patientConsents.userId, userId)))
    .orderBy(desc(patientConsents.acceptedAt));
  const pending = documents
    .filter((d) => !rows.some((c) => c.revokedAt === null && c.documentKind === d.kind && c.documentVersion === d.version))
    .map((d) => d.kind);
  return {
    documents: documents.map(({ contentMd: _omit, ...rest }) => rest),
    consents: rows.map((r) => consentToDto(r, opts)),
    pending,
  };
}

/**
 * Revokes a consent of the patient (stamps `revoked_at`; the record stays as evidence). Revoking
 * one document revokes every still-valid consent of that kind. Returns the revoked kinds, or null
 * when the consent does not exist / was already revoked.
 */
export async function revokeConsent(db: Db, tenantId: string, userId: string, consentId: string): Promise<{ kind: LegalDocumentKind; ids: string[] } | null> {
  const [row] = await db
    .select()
    .from(patientConsents)
    .where(and(eq(patientConsents.id, consentId), eq(patientConsents.tenantId, tenantId), eq(patientConsents.userId, userId)))
    .limit(1);
  if (!row || row.revokedAt) return null;
  const valid = await db
    .select({ id: patientConsents.id })
    .from(patientConsents)
    .where(
      and(
        eq(patientConsents.tenantId, tenantId),
        eq(patientConsents.userId, userId),
        eq(patientConsents.documentKind, row.documentKind),
        isNull(patientConsents.revokedAt),
      ),
    );
  const ids = valid.map((v) => v.id);
  if (ids.length > 0) {
    await db
      .update(patientConsents)
      .set({ revokedAt: new Date() })
      .where(and(eq(patientConsents.tenantId, tenantId), inArray(patientConsents.id, ids)));
  }
  return { kind: row.documentKind as LegalDocumentKind, ids };
}
