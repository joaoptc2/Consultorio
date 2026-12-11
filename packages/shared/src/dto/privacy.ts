import { z } from 'zod';
import { IsoDateTime } from './common.js';

// ------------------------------------------------------------------ legal documents (LGPD)

/** Documents the patient accepts when activating the account: terms of use and privacy policy. */
export const LEGAL_DOCUMENT_KINDS = ['terms', 'privacy'] as const;
export const LegalDocumentKindSchema = z.enum(LEGAL_DOCUMENT_KINDS);
export type LegalDocumentKind = z.infer<typeof LegalDocumentKindSchema>;

/**
 * A published version of a clinic document. Versions are immutable: publishing creates version
 * N+1 and patients are asked to accept it again. Version 1 is the platform default text (with the
 * clinic brand) until the clinic publishes its own.
 */
export const LegalDocumentDtoSchema = z.object({
  kind: LegalDocumentKindSchema,
  version: z.number().int().positive(),
  contentMd: z.string(),
  /** SHA-256 (hex) of `contentMd`: what a consent record points to. */
  textSha256: z.string(),
  publishedAt: IsoDateTime,
  /** True for the platform default text (never edited by the clinic). */
  isDefault: z.boolean(),
});
export type LegalDocumentDto = z.infer<typeof LegalDocumentDtoSchema>;

export const LegalDocumentRefSchema = z.object({ kind: LegalDocumentKindSchema, version: z.number().int().positive() });
export type LegalDocumentRef = z.infer<typeof LegalDocumentRefSchema>;

/** `GET /api/public/legal` — current version of each document (no session; shown on the invite page). */
export const LegalDocumentsResponseSchema = z.object({ items: z.array(LegalDocumentDtoSchema) });
export type LegalDocumentsResponse = z.infer<typeof LegalDocumentsResponseSchema>;

/** Version history item (admin). */
export const LegalDocumentVersionDtoSchema = LegalDocumentDtoSchema.omit({ contentMd: true }).extend({
  publishedByName: z.string().nullable(),
});
export type LegalDocumentVersionDto = z.infer<typeof LegalDocumentVersionDtoSchema>;

/** `GET /api/admin/legal` */
export const AdminLegalResponseSchema = z.object({
  current: z.array(LegalDocumentDtoSchema),
  history: z.array(LegalDocumentVersionDtoSchema),
});
export type AdminLegalResponse = z.infer<typeof AdminLegalResponseSchema>;

/** `POST /api/admin/legal/:kind` — publishes a new version (patients accept it on their next visit). */
export const PublishLegalDocumentBodySchema = z.object({
  contentMd: z.string().trim().min(50, 'O texto precisa ter pelo menos 50 caracteres').max(100_000),
});
export type PublishLegalDocumentBody = z.infer<typeof PublishLegalDocumentBodySchema>;
export const LegalKindParamsSchema = z.object({ kind: LegalDocumentKindSchema });

// ------------------------------------------------------------------ consents

/**
 * How the consent was given: `invite` = when the patient created the password; `app` = accepted in
 * the app (a new document version, or after revoking). A staff-issued recovery link never records
 * consent.
 */
export const CONSENT_CHANNELS = ['invite', 'app'] as const;
export const ConsentChannelSchema = z.enum(CONSENT_CHANNELS);
export type ConsentChannel = z.infer<typeof ConsentChannelSchema>;

export const PatientConsentDtoSchema = z.object({
  id: z.uuid(),
  documentKind: LegalDocumentKindSchema,
  documentVersion: z.number().int(),
  textSha256: z.string(),
  channel: ConsentChannelSchema,
  acceptedAt: IsoDateTime,
  revokedAt: IsoDateTime.nullable(),
  /** Only in the team view (`GET /api/patients/:id/consents`). */
  ip: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
});
export type PatientConsentDto = z.infer<typeof PatientConsentDtoSchema>;

/** `GET /api/me/consents` and `GET /api/patients/:id/consents` */
export const ConsentStateResponseSchema = z.object({
  /** Current documents (without the text — `GET /api/public/legal` has it). */
  documents: z.array(LegalDocumentDtoSchema.omit({ contentMd: true })),
  /** Every consent record, newest first (never overwritten; revocation only stamps `revokedAt`). */
  consents: z.array(PatientConsentDtoSchema),
  /** Current documents without a valid (non-revoked) consent: the app asks for them. */
  pending: z.array(LegalDocumentKindSchema),
});
export type ConsentStateResponse = z.infer<typeof ConsentStateResponseSchema>;

/** `POST /api/me/consents` — the patient accepts the versions she was shown. */
export const AcceptConsentsBodySchema = z.object({ documents: z.array(LegalDocumentRefSchema).min(1).max(LEGAL_DOCUMENT_KINDS.length) });
export type AcceptConsentsBody = z.infer<typeof AcceptConsentsBodySchema>;

// ------------------------------------------------------------------ data-subject requests (LGPD art. 18)

export const DATA_REQUEST_KINDS = ['export', 'deletion'] as const;
export const DataRequestKindSchema = z.enum(DATA_REQUEST_KINDS);
export type DataRequestKind = z.infer<typeof DataRequestKindSchema>;

export const DATA_REQUEST_STATUSES = ['open', 'done', 'rejected'] as const;
export const DataRequestStatusSchema = z.enum(DATA_REQUEST_STATUSES);
export type DataRequestStatus = z.infer<typeof DataRequestStatusSchema>;

export const DataRequestDtoSchema = z.object({
  id: z.uuid(),
  patientId: z.uuid(),
  patientName: z.string(),
  kind: DataRequestKindSchema,
  status: DataRequestStatusSchema,
  message: z.string().nullable(),
  resolution: z.string().nullable(),
  createdAt: IsoDateTime,
  resolvedAt: IsoDateTime.nullable(),
  resolvedByName: z.string().nullable(),
});
export type DataRequestDto = z.infer<typeof DataRequestDtoSchema>;

/** `POST /api/me/data-requests` */
export const CreateDataRequestBodySchema = z.object({
  kind: DataRequestKindSchema,
  message: z.string().trim().max(1000).optional(),
});
export type CreateDataRequestBody = z.infer<typeof CreateDataRequestBodySchema>;

/** `GET /api/me/data-requests`, `GET /api/admin/data-requests` */
export const DataRequestListResponseSchema = z.object({ items: z.array(DataRequestDtoSchema) });
export type DataRequestListResponse = z.infer<typeof DataRequestListResponseSchema>;

export const DataRequestListQuerySchema = z.object({ status: DataRequestStatusSchema.optional() });

/** `POST /api/admin/data-requests/:id/resolve` */
export const ResolveDataRequestBodySchema = z.object({
  status: z.enum(['done', 'rejected']),
  resolution: z.string().trim().min(3, 'Descreva o que foi feito').max(2000),
});
export type ResolveDataRequestBody = z.infer<typeof ResolveDataRequestBodySchema>;

/** Word the admin types (with the patient's full name) to confirm an anonymization. */
export const ANONYMIZE_CONFIRMATION_WORD = 'ANONIMIZAR';

/** `POST /api/patients/:id/anonymize` — double confirmation: the exact name + the confirmation word. */
export const AnonymizePatientBodySchema = z.object({
  confirmName: z.string().trim().min(1).max(200),
  confirmation: z.literal(ANONYMIZE_CONFIRMATION_WORD),
  /** Optional open request this anonymization answers (marked `done`). */
  requestId: z.uuid().optional(),
});
export type AnonymizePatientBody = z.infer<typeof AnonymizePatientBodySchema>;

/** Placeholder name of an anonymized patient. */
export const ANONYMIZED_PATIENT_NAME = 'Paciente anonimizado';
