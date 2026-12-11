import { and, asc, count, eq, ilike, inArray, ne, or, type SQL } from 'drizzle-orm';
import type { PatientDto, PatientListItemDto, UserStatus } from '@jornada/shared';
import { avatarUrl } from '../auth/service.js';
import type { Db } from '../db/client.js';
import { type PatientProfileRow, type UserRow, patientProfiles, users } from '../db/schema.js';
import { phoneLookupKeys } from '../users/phone.js';

export interface PatientRecord {
  user: UserRow;
  profile: PatientProfileRow | null;
}

export function patientToDto({ user, profile }: PatientRecord): PatientDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    phoneE164: user.phoneE164,
    status: user.status as PatientDto['status'],
    birthDate: profile?.birthDate ?? null,
    cpf: profile?.cpf ?? null,
    notes: profile?.notes ?? null,
    consentAt: profile?.consentAt ? profile.consentAt.toISOString() : null,
    anonymizedAt: profile?.anonymizedAt ? profile.anonymizedAt.toISOString() : null,
    avatarUrl: avatarUrl(user.avatarFileId),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

/** List/search item: no CPF, birth date, notes or consent (see `PatientListItemDtoSchema`). */
export function patientToListItemDto({ user }: PatientRecord): PatientListItemDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    status: user.status as PatientListItemDto['status'],
    avatarUrl: avatarUrl(user.avatarFileId),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Patient of the tenant (user with role patient + profile), or null. */
export async function getPatient(db: Db, tenantId: string, patientId: string): Promise<PatientRecord | null> {
  const [row] = await db
    .select({ user: users, profile: patientProfiles })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId), eq(users.role, 'patient')))
    .limit(1);
  return row ?? null;
}

/** Paginated search by name, e-mail, phone or CPF. */
export async function listPatients(
  db: Db,
  tenantId: string,
  query: { page: number; pageSize: number; q?: string; status?: UserStatus },
): Promise<{ items: PatientRecord[]; total: number }> {
  const conditions: SQL[] = [eq(users.tenantId, tenantId), eq(users.role, 'patient')];
  if (query.status) conditions.push(eq(users.status, query.status));
  const q = query.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const digits = q.replace(/\D/g, '');
    const textMatch: SQL[] = [ilike(users.name, like), ilike(users.email, like)];
    if (digits.length >= 3) {
      textMatch.push(ilike(users.phone, `%${digits}%`));
      textMatch.push(ilike(patientProfiles.cpf, `%${digits}%`));
    }
    conditions.push(or(...textMatch)!);
  }
  const where = and(...conditions);
  const [totalRow] = await db
    .select({ value: count() })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(where);
  const items = await db
    .select({ user: users, profile: patientProfiles })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(where)
    .orderBy(asc(users.name), asc(users.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  return { items, total: Number(totalRow?.value ?? 0) };
}

export interface PatientPhoneMatch {
  id: string;
  name: string;
  status: UserStatus;
  phoneE164: string;
}

/**
 * Patients of the tenant whose `phone_e164` is the same line as `phone` (any input `toE164`
 * accepts, including a WhatsApp `wa_id`; Brazilian mobiles match with and without the 9th digit).
 * Disabled patients are left out unless `includeDisabled`; anonymized patients have no phone.
 * Shared by the duplicate warning of the patient form and modules that identify a patient by phone.
 */
export async function findPatientsByPhone(
  db: Db,
  tenantId: string,
  phone: string | null | undefined,
  opts: { excludeId?: string; includeDisabled?: boolean; limit?: number } = {},
): Promise<PatientPhoneMatch[]> {
  const keys = phoneLookupKeys(phone);
  if (keys.length === 0) return [];
  const conditions: SQL[] = [eq(users.tenantId, tenantId), eq(users.role, 'patient'), inArray(users.phoneE164, keys)];
  if (opts.excludeId) conditions.push(ne(users.id, opts.excludeId));
  if (!opts.includeDisabled) conditions.push(ne(users.status, 'disabled'));
  const rows = await db
    .select({ id: users.id, name: users.name, status: users.status, phoneE164: users.phoneE164 })
    .from(users)
    .where(and(...conditions))
    .orderBy(asc(users.name), asc(users.id))
    .limit(opts.limit ?? 10);
  return rows.map((r) => ({ id: r.id, name: r.name, status: r.status as UserStatus, phoneE164: r.phoneE164! }));
}
