/**
 * Tables of the "whatsapp" module (prefix `whatsapp_`). Import core tables for foreign keys from
 * '../../core/db/schema.js' but export ONLY this module's tables. Generate migrations with:
 *   DRIZZLE_SCOPE=whatsapp pnpm --filter @jornada/api db:generate
 *
 * Every table has `tenant_id` (cascade) + index and every query filters by it. Chat messages are
 * referenced logically (`chat_message_id`, no FK between modules).
 */
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { tenants, users } from '../../core/db/schema.js';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** Error reported by Meta (never message content). */
export interface WhatsAppErrorRecord {
  code: string | null;
  subcode: string | null;
  title: string | null;
  message: string | null;
  at: string;
}

/**
 * The clinic's WhatsApp number (one per tenant in v1). The `id` is random and goes in the webhook
 * URL (`/api/m/whatsapp/public/webhook/:id`); `phone_number_id` is globally unique. Secrets are
 * AES-256-GCM (`core/crypto`) and never leave the server; the verify token is stored as a hash.
 */
export const whatsappAccounts = pgTable(
  'whatsapp_accounts',
  {
    id: id(),
    tenantId: tenantId(),
    /** `manual` | `demo` (future `embedded`). */
    mode: text('mode').notNull(),
    businessId: text('business_id'),
    wabaId: text('waba_id').notNull(),
    phoneNumberId: text('phone_number_id').notNull(),
    displayPhoneNumber: text('display_phone_number'),
    verifiedName: text('verified_name'),
    nameStatus: text('name_status'),
    qualityRating: text('quality_rating'),
    messagingLimitTier: text('messaging_limit_tier'),
    accessTokenEnc: text('access_token_enc'),
    /** Last 4 characters of the token (shown to the admin). */
    tokenLast4: text('token_last4'),
    /** Null for permanent system-user tokens. */
    tokenExpiresAt: ts('token_expires_at'),
    appSecretEnc: text('app_secret_enc'),
    /** SHA-256 (hex) of the verify token of the webhook handshake. */
    verifyTokenHash: text('verify_token_hash'),
    /** 2FA PIN of the number (future: registration by the platform). */
    pinEnc: text('pin_enc'),
    /** `pending` | `active` | `disconnected` | `error` | `restricted` */
    status: text('status').notNull().default('pending'),
    lastError: jsonb('last_error').$type<WhatsAppErrorRecord | null>(),
    webhookSubscribedAt: ts('webhook_subscribed_at'),
    webhookVerifiedAt: ts('webhook_verified_at'),
    lastWebhookAt: ts('last_webhook_at'),
    healthCheckedAt: ts('health_checked_at'),
    connectedBy: uuid('connected_by').references(() => users.id, { onDelete: 'set null' }),
    connectedAt: ts('connected_at'),
    disconnectedAt: ts('disconnected_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('whatsapp_accounts_tenant_uq').on(t.tenantId),
    uniqueIndex('whatsapp_accounts_phone_number_id_uq').on(t.phoneNumberId),
    check('whatsapp_accounts_mode_ck', sql`${t.mode} in ('manual', 'demo', 'embedded')`),
    check('whatsapp_accounts_status_ck', sql`${t.status} in ('pending', 'active', 'disconnected', 'error', 'restricted')`),
  ],
);

/**
 * A WhatsApp identity bound to a patient. `wa_id` (phone digits as WhatsApp reports them, possibly
 * without the 9th digit) and, when Meta sends it, the business-scoped user id (`bsuid`, usernames).
 * The 24 h customer-service window is `last_inbound_at + 24h`.
 */
export const whatsappContacts = pgTable(
  'whatsapp_contacts',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    waId: text('wa_id'),
    bsuid: text('bsuid'),
    phoneE164: text('phone_e164'),
    profileName: text('profile_name'),
    lastInboundAt: ts('last_inbound_at'),
    lastOutboundAt: ts('last_outbound_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('whatsapp_contacts_tenant_idx').on(t.tenantId),
    uniqueIndex('whatsapp_contacts_tenant_patient_uq').on(t.tenantId, t.patientId),
    uniqueIndex('whatsapp_contacts_tenant_wa_id_uq').on(t.tenantId, t.waId).where(sql`${t.waId} is not null`),
    uniqueIndex('whatsapp_contacts_tenant_bsuid_uq').on(t.tenantId, t.bsuid).where(sql`${t.bsuid} is not null`),
  ],
);

/**
 * Consent proof (append-only, like `patient_consents`): one row per opt-in / opt-out. Current
 * state = last row of the patient for her current phone. Anonymization only erases `phone_e164`,
 * `ip` and `user_agent` (dates, versions and hashes stay as proof).
 */
export const whatsappOptIns = pgTable(
  'whatsapp_opt_ins',
  {
    id: id(),
    tenantId: tenantId(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    phoneE164: text('phone_e164'),
    /** `opt_in` | `opt_out` */
    action: text('action').notNull(),
    /** `app` | `invite` | `staff` | `whatsapp_keyword` | `whatsapp_inbound` */
    source: text('source').notNull(),
    textVersion: text('text_version'),
    textSha256: text('text_sha256'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    /** Team member who recorded a verbal/paper consent (`source = staff`). */
    recordedBy: uuid('recorded_by').references(() => users.id, { onDelete: 'set null' }),
    /** `verbal` | `paper` | `other` (team records). */
    method: text('method'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('whatsapp_opt_ins_tenant_idx').on(t.tenantId),
    index('whatsapp_opt_ins_patient_idx').on(t.tenantId, t.patientId, t.createdAt),
    check('whatsapp_opt_ins_action_ck', sql`${t.action} in ('opt_in', 'opt_out')`),
  ],
);

/**
 * Unknown or ambiguous numbers waiting for the team. The messages stay in `whatsapp_messages`
 * (`unmatched_id`, `chat_message_id` null) and are replayed into the chat when linked.
 */
export const whatsappUnmatched = pgTable(
  'whatsapp_unmatched',
  {
    id: id(),
    tenantId: tenantId(),
    accountId: uuid('account_id').references(() => whatsappAccounts.id, { onDelete: 'set null' }),
    waId: text('wa_id'),
    bsuid: text('bsuid'),
    profileName: text('profile_name'),
    /** Patient ids sharing the number (ambiguous match). */
    candidates: jsonb('candidates').$type<string[]>().notNull().default([]),
    lastMessageAt: ts('last_message_at').notNull(),
    preview: text('preview'),
    count: integer('count').notNull().default(0),
    /** `open` | `linked` | `ignored` */
    status: text('status').notNull().default('open'),
    linkedPatientId: uuid('linked_patient_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: ts('resolved_at'),
    /** The unknown-contact auto reply was sent for this entry. */
    autoRepliedAt: ts('auto_replied_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('whatsapp_unmatched_tenant_idx').on(t.tenantId, t.status, t.lastMessageAt),
    uniqueIndex('whatsapp_unmatched_open_wa_id_uq').on(t.tenantId, t.waId).where(sql`${t.status} = 'open' and ${t.waId} is not null`),
    check('whatsapp_unmatched_status_ck', sql`${t.status} in ('open', 'linked', 'ignored')`),
  ],
);

/** Content of an inbound message kept for replay (unmatched numbers only; purged by retention). */
export interface WhatsAppStoredContent {
  body: string;
  /** Media to download again on replay. */
  media?: { id: string; mime: string | null; filename: string | null } | null;
  buttonPayload?: string | null;
}

/**
 * Provider side of every WhatsApp message (both directions): wamid, type, status and pricing. A
 * chat message with several attachments becomes several parts (`part`). Errors keep Meta's code
 * and title only.
 */
export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: id(),
    tenantId: tenantId(),
    accountId: uuid('account_id').references(() => whatsappAccounts.id, { onDelete: 'set null' }),
    patientId: uuid('patient_id').references(() => users.id, { onDelete: 'set null' }),
    /** Logical reference to `chat_messages.id` (no FK between modules). */
    chatMessageId: uuid('chat_message_id'),
    unmatchedId: uuid('unmatched_id').references(() => whatsappUnmatched.id, { onDelete: 'set null' }),
    part: integer('part').notNull().default(0),
    /** `in` | `out` */
    direction: text('direction').notNull(),
    /** Null for an outbound part that failed before Meta accepted it. */
    wamid: text('wamid'),
    /** `text` | `image` | `audio` | `video` | `document` | `sticker` | `template` | `interactive` | `button` | … */
    type: text('type').notNull(),
    templateKey: text('template_key'),
    /** `received` (in) | `queued` | `sent` | `delivered` | `read` | `failed` | `skipped` */
    status: text('status').notNull(),
    errorCode: text('error_code'),
    errorTitle: text('error_title'),
    errorDetail: text('error_detail'),
    pricingCategory: text('pricing_category'),
    /** Inbound content for unmatched numbers (replay); null otherwise. */
    content: jsonb('content').$type<WhatsAppStoredContent | null>(),
    /** Inbound: delivered to the chat / handled. */
    processedAt: ts('processed_at'),
    /** Provider timestamp of an inbound message. */
    receivedAt: ts('received_at'),
    sentAt: ts('sent_at'),
    deliveredAt: ts('delivered_at'),
    readAt: ts('read_at'),
    failedAt: ts('failed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('whatsapp_messages_tenant_idx').on(t.tenantId, t.createdAt),
    uniqueIndex('whatsapp_messages_wamid_uq').on(t.wamid).where(sql`${t.wamid} is not null`),
    index('whatsapp_messages_chat_idx').on(t.tenantId, t.chatMessageId),
    index('whatsapp_messages_patient_idx').on(t.tenantId, t.patientId),
    index('whatsapp_messages_unmatched_idx').on(t.tenantId, t.unmatchedId),
    check('whatsapp_messages_direction_ck', sql`${t.direction} in ('in', 'out')`),
  ],
);

/** Templates of the clinic WABA: the platform catalog (`key`) and any other found on sync (`custom`). */
export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: id(),
    tenantId: tenantId(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => whatsappAccounts.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    language: text('language').notNull().default('pt_BR'),
    category: text('category').notNull().default('UTILITY'),
    components: jsonb('components').$type<unknown[]>().notNull().default([]),
    metaTemplateId: text('meta_template_id'),
    status: text('status').notNull().default('PENDING'),
    rejectedReason: text('rejected_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('whatsapp_templates_tenant_idx').on(t.tenantId),
    uniqueIndex('whatsapp_templates_account_name_uq').on(t.accountId, t.name, t.language),
  ],
);

export type WhatsAppAccountRow = typeof whatsappAccounts.$inferSelect;
export type WhatsAppContactRow = typeof whatsappContacts.$inferSelect;
export type WhatsAppOptInRow = typeof whatsappOptIns.$inferSelect;
export type WhatsAppUnmatchedRow = typeof whatsappUnmatched.$inferSelect;
export type WhatsAppMessageRow = typeof whatsappMessages.$inferSelect;
export type WhatsAppTemplateRow = typeof whatsappTemplates.$inferSelect;
