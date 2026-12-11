import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Core tables (ARCHITECTURE §5). Module tables live in `src/modules/<key>/schema.ts` and may
 * reference these (e.g. `tenants.id`, `users.id`). Columns are snake_case in the database and
 * camelCase in TypeScript. Every tenant table has `tenant_id ... on delete cascade` + index.
 */

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const tenants = pgTable('tenants', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  /** `active` | `suspended` */
  status: text('status').notNull().default('active'),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  /** `ThemeConfig` input (partial allowed — parsed with defaults on read). */
  theme: jsonb('theme').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tenantDomains = pgTable(
  'tenant_domains',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Lowercase hostname without port. */
    domain: text('domain').notNull().unique(),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('tenant_domains_tenant_idx').on(t.tenantId)],
);

export const tenantModules = pgTable(
  'tenant_modules',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    moduleKey: text('module_key').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.moduleKey] }), index('tenant_modules_module_idx').on(t.moduleKey)],
);

export const users = pgTable(
  'users',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** `admin` | `doctor` | `staff` | `patient` */
    role: text('role').notNull(),
    name: text('name').notNull(),
    /** Lowercase; unique per tenant. */
    email: text('email').notNull(),
    /** Null until the invite is accepted. */
    passwordHash: text('password_hash'),
    phone: text('phone'),
    /**
     * `phone` normalized to E.164 (`toE164`, default country 55) — kept in sync by every write of
     * `phone` (`phoneColumns()` in core/users/phone.ts). Used to find patients by phone (WhatsApp).
     */
    phoneE164: text('phone_e164'),
    jobTitle: text('job_title'),
    avatarFileId: uuid('avatar_file_id').references((): AnyPgColumn => files.id, { onDelete: 'set null' }),
    /** Shows up in the agenda as a professional. */
    isProfessional: boolean('is_professional').notNull().default(false),
    color: text('color'),
    /** `invited` | `active` | `disabled` */
    status: text('status').notNull().default('invited'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_tenant_email_uq').on(t.tenantId, t.email),
    index('users_tenant_role_idx').on(t.tenantId, t.role),
    index('users_tenant_phone_e164_idx').on(t.tenantId, t.phoneE164).where(sql`${t.role} = 'patient'`),
  ],
);

export const patientProfiles = pgTable(
  'patient_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    birthDate: date('birth_date', { mode: 'string' }),
    /** Digits only. */
    cpf: text('cpf'),
    notes: text('notes'),
    /**
     * Last consent the patient gave herself (invite acceptance or in-app). Summary only: the
     * evidence (document version, text hash, IP, user agent, revocation) is in `patient_consents`.
     * A staff-issued recovery link never touches it.
     */
    consentAt: timestamp('consent_at', { withTimezone: true, mode: 'date' }),
    /** LGPD anonymization (identifiers erased, clinical records kept — docs/ARCHITECTURE.md §5.1). */
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('patient_profiles_tenant_idx').on(t.tenantId),
    uniqueIndex('patient_profiles_tenant_cpf_uq')
      .on(t.tenantId, t.cpf)
      .where(sql`${t.cpf} is not null`),
  ],
);

export const platformAdmins = pgTable('platform_admins', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true, mode: 'date' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    /** Null for platform admin sessions. */
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    platformAdminId: uuid('platform_admin_id').references(() => platformAdmins.id, { onDelete: 'cascade' }),
    /** SHA-256 (hex) of the current refresh token. */
    refreshHash: text('refresh_hash').notNull(),
    /** Hash of the previous refresh token (grace window for concurrent refreshes + reuse detection). */
    previousRefreshHash: text('previous_refresh_hash'),
    rotatedAt: timestamp('rotated_at', { withTimezone: true, mode: 'date' }),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    uniqueIndex('sessions_refresh_hash_uq').on(t.refreshHash),
    index('sessions_previous_refresh_hash_idx').on(t.previousRefreshHash),
    index('sessions_tenant_idx').on(t.tenantId),
    index('sessions_user_idx').on(t.userId),
    index('sessions_platform_admin_idx').on(t.platformAdminId),
    check('sessions_owner_ck', sql`(${t.userId} is null) <> (${t.platformAdminId} is null)`),
  ],
);

export const userTokens = pgTable(
  'user_tokens',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `invite` | `password_reset` */
    kind: text('kind').notNull(),
    /** SHA-256 (hex) of the opaque token. */
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('user_tokens_token_hash_uq').on(t.tokenHash),
    index('user_tokens_tenant_idx').on(t.tenantId),
    index('user_tokens_user_idx').on(t.userId),
  ],
);

export const files = pgTable(
  'files',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    uploadedBy: uuid('uploaded_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** Patient the file belongs to (nullable). */
    patientId: uuid('patient_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** `<module>.<thing>`, e.g. `journey.exam`. */
    purpose: text('purpose').notNull(),
    storageKey: text('storage_key').notNull(),
    originalName: text('original_name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256'),
    createdAt: createdAt(),
  },
  (t) => [
    index('files_tenant_idx').on(t.tenantId),
    index('files_tenant_patient_idx').on(t.tenantId, t.patientId),
    uniqueIndex('files_storage_key_uq').on(t.storageKey),
  ],
);

export const tenantAssets = pgTable(
  'tenant_assets',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** `logo` | `logo_dark` | `icon_source` | `icon_192` | `icon_512` | `icon_maskable_512` | `apple_touch_180` | `favicon_32` */
    kind: text('kind').notNull(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.kind] })],
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /**
     * Session that registered the subscription. Revoking the session (logout, password change,
     * account disabled) deletes it, so a logged-out device stops receiving pushes. Null only for
     * rows created before this column existed (re-bound when the app opens again).
     */
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    index('push_subscriptions_tenant_idx').on(t.tenantId),
    index('push_subscriptions_user_idx').on(t.userId),
    index('push_subscriptions_session_idx').on(t.sessionId),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    url: text('url'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_tenant_idx').on(t.tenantId),
    index('notifications_user_created_idx').on(t.userId, t.createdAt),
    index('notifications_user_unread_idx')
      .on(t.userId)
      .where(sql`${t.readAt} is null`),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    /** Null for platform-level actions. */
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    /** `user` | `platform_admin` | `system` | `anonymous` */
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('audit_logs_entity_idx').on(t.entity, t.entityId),
  ],
);
/**
 * Versioned clinic documents (terms of use, privacy policy). Rows are never updated: publishing
 * inserts version N+1. Version 1 is materialized from the platform default the first time it is
 * needed, so every consent points to a stored text.
 */
export const tenantDocuments = pgTable(
  'tenant_documents',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** `terms` | `privacy` */
    kind: text('kind').notNull(),
    version: integer('version').notNull(),
    contentMd: text('content_md').notNull(),
    textSha256: text('text_sha256').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    publishedBy: uuid('published_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('tenant_documents_tenant_idx').on(t.tenantId),
    uniqueIndex('tenant_documents_version_uq').on(t.tenantId, t.kind, t.version),
  ],
);

/** LGPD consent evidence: one row per accepted document version; never overwritten. */
export const patientConsents = pgTable(
  'patient_consents',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `terms` | `privacy` */
    documentKind: text('document_kind').notNull(),
    documentVersion: integer('document_version').notNull(),
    textSha256: text('text_sha256').notNull(),
    /** `invite` | `app` */
    channel: text('channel').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [index('patient_consents_tenant_user_idx').on(t.tenantId, t.userId)],
);

/** Data-subject requests (LGPD art. 18) opened by the patient and answered by the clinic admin. */
export const dataRequests = pgTable(
  'data_requests',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `export` | `deletion` */
    kind: text('kind').notNull(),
    /** `open` | `done` | `rejected` */
    status: text('status').notNull().default('open'),
    message: text('message'),
    resolution: text('resolution'),
    resolvedBy: uuid('resolved_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [index('data_requests_tenant_status_idx').on(t.tenantId, t.status, t.createdAt), index('data_requests_patient_idx').on(t.patientId)],
);

export type TenantRow = typeof tenants.$inferSelect;
export type TenantDomainRow = typeof tenantDomains.$inferSelect;
export type TenantModuleRow = typeof tenantModules.$inferSelect;
export type TenantAssetRow = typeof tenantAssets.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type PatientProfileRow = typeof patientProfiles.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type UserTokenRow = typeof userTokens.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type PlatformAdminRow = typeof platformAdmins.$inferSelect;
export type TenantDocumentRow = typeof tenantDocuments.$inferSelect;
export type PatientConsentRow = typeof patientConsents.$inferSelect;
export type DataRequestRow = typeof dataRequests.$inferSelect;
