/**
 * DTOs of the "whatsapp" module shared by API and web (owned by the whatsapp module).
 *
 * WhatsApp Cloud API (official) in MANUAL mode: each clinic pastes the credentials of its own Meta
 * app (WABA ID, Phone Number ID, permanent system-user token, App Secret). Demo accounts (seed only)
 * always use the fake gateway. Routes live under `/api/m/whatsapp` (see docs/modules/whatsapp.md).
 * Every name is prefixed with `WhatsApp`/`WHATSAPP_` because module DTOs are re-exported from the
 * package root. Dates are ISO-8601 strings (UTC).
 */
import { z } from 'zod';
import { IsoDateTime } from './common.js';

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

/** `manual` = clinic's own Meta app; `demo` = seed-only account that always uses the fake gateway (future: `embedded`). */
export const WHATSAPP_ACCOUNT_MODES = ['manual', 'demo'] as const;
export const WhatsAppAccountModeSchema = z.enum(WHATSAPP_ACCOUNT_MODES);
export type WhatsAppAccountMode = z.infer<typeof WhatsAppAccountModeSchema>;

/**
 * `active` = credentials validated, sending; `error` = token rejected by Meta (re-paste the token);
 * `restricted` = Meta restricted/disabled the account or number; `disconnected` = secrets erased.
 */
export const WHATSAPP_ACCOUNT_STATUSES = ['pending', 'active', 'disconnected', 'error', 'restricted'] as const;
export const WhatsAppAccountStatusSchema = z.enum(WHATSAPP_ACCOUNT_STATUSES);
export type WhatsAppAccountStatus = z.infer<typeof WhatsAppAccountStatusSchema>;

/** Platform template catalog, created on each clinic WABA (pt_BR, UTILITY, no clinical data). */
export const WHATSAPP_TEMPLATE_KEYS = ['jr_lembrete_compromisso', 'jr_orientacoes_pendentes', 'jr_nova_mensagem', 'jr_convite'] as const;
export const WhatsAppTemplateKeySchema = z.enum(WHATSAPP_TEMPLATE_KEYS);
export type WhatsAppTemplateKey = z.infer<typeof WhatsAppTemplateKeySchema>;

/** Templates the team may send by hand with `POST /patients/:id/templates/send` (`jr_convite` has its own route). */
export const WHATSAPP_STAFF_TEMPLATE_KEYS = ['jr_nova_mensagem', 'jr_orientacoes_pendentes', 'jr_lembrete_compromisso'] as const;
export const WhatsAppStaffTemplateKeySchema = z.enum(WHATSAPP_STAFF_TEMPLATE_KEYS);
export type WhatsAppStaffTemplateKey = z.infer<typeof WhatsAppStaffTemplateKeySchema>;

/**
 * Template status: Meta's values (`APPROVED`, `PENDING`, `REJECTED`, `PAUSED`, `DISABLED`,
 * `IN_APPEAL`, `PENDING_DELETION`, `DELETED`, `LIMIT_EXCEEDED`, `ARCHIVED`…) plus `NOT_CREATED`
 * (catalog entry not created on the WABA yet). Unknown values from Meta are kept as they come.
 */
export const WHATSAPP_TEMPLATE_STATUSES = [
  'NOT_CREATED',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
  'DELETED',
  'LIMIT_EXCEEDED',
  'ARCHIVED',
] as const;
export type WhatsAppTemplateStatus = (typeof WHATSAPP_TEMPLATE_STATUSES)[number];

export const WHATSAPP_CONSENT_ACTIONS = ['opt_in', 'opt_out'] as const;
export const WhatsAppConsentActionSchema = z.enum(WHATSAPP_CONSENT_ACTIONS);
export type WhatsAppConsentAction = z.infer<typeof WhatsAppConsentActionSchema>;

/** Where a consent record came from (append-only proof in `whatsapp_opt_ins`). */
export const WHATSAPP_CONSENT_SOURCES = ['app', 'invite', 'staff', 'whatsapp_keyword', 'whatsapp_inbound', 'phone_changed'] as const;
export const WhatsAppConsentSourceSchema = z.enum(WHATSAPP_CONSENT_SOURCES);
export type WhatsAppConsentSource = z.infer<typeof WhatsAppConsentSourceSchema>;

/** How the team collected a consent it records (`source: 'staff'`). */
export const WHATSAPP_CONSENT_METHODS = ['verbal', 'paper', 'other'] as const;
export const WhatsAppConsentMethodSchema = z.enum(WHATSAPP_CONSENT_METHODS);
export type WhatsAppConsentMethod = z.infer<typeof WhatsAppConsentMethodSchema>;

/** Current consent of the patient for her current phone (last record of patient + phone). */
export const WHATSAPP_CONSENT_STATES = ['opted_in', 'opted_out', 'none'] as const;
export const WhatsAppConsentStateSchema = z.enum(WHATSAPP_CONSENT_STATES);
export type WhatsAppConsentState = z.infer<typeof WhatsAppConsentStateSchema>;

export const WHATSAPP_UNMATCHED_STATUSES = ['open', 'linked', 'ignored'] as const;
export const WhatsAppUnmatchedStatusSchema = z.enum(WHATSAPP_UNMATCHED_STATUSES);
export type WhatsAppUnmatchedStatus = z.infer<typeof WhatsAppUnmatchedStatusSchema>;

/**
 * `reason` of a chat message the WhatsApp channel did not send (`ChatMessage.delivery.reason` with
 * status `skipped`); the message is still delivered in the app.
 */
export const WHATSAPP_SKIP_REASONS = [
  /** Module off for the clinic, or the account is not active (disconnected, token error). */
  'not_connected',
  /** More than 24 h since the patient's last WhatsApp message: only approved templates may go out. */
  'window_closed',
  /** The patient has no usable phone / WhatsApp contact. */
  'no_phone',
  /** The patient asked to stop WhatsApp messages (opt-out more recent than her last message). */
  'opted_out',
  /** Patient disabled or anonymized. */
  'patient_unavailable',
  /** The clinic turned off `staffRepliesViaWhatsapp`. */
  'staff_replies_off',
] as const;
export type WhatsAppSkipReason = (typeof WHATSAPP_SKIP_REASONS)[number];

/** Socket.IO events of the module (server → client). */
export const WHATSAPP_SOCKET_EVENTS = {
  /** Staff room: the unmatched queue changed. Payload `WhatsAppUnmatchedEvent`. */
  unmatched: 'whatsapp:unmatched',
  /** Each admin: the account status/health changed. Payload `WhatsAppAccountEvent`. */
  account: 'whatsapp:account',
  /** Staff room: the 24 h window of a patient changed (new inbound message). Payload `WhatsAppContactEvent`. */
  contact: 'whatsapp:contact',
} as const;

/** Error codes of the module's routes (`error.code`). */
export const WHATSAPP_ERROR_CODES = {
  notConnected: 'WHATSAPP_NOT_CONNECTED',
  invalidToken: 'WHATSAPP_INVALID_TOKEN',
  invalidPhoneNumberId: 'WHATSAPP_INVALID_PHONE_NUMBER_ID',
  phoneNotInWaba: 'WHATSAPP_PHONE_NOT_IN_WABA',
  phoneInUse: 'WHATSAPP_PHONE_IN_USE',
  subscribeFailed: 'WHATSAPP_SUBSCRIBE_FAILED',
  graphError: 'WHATSAPP_GRAPH_ERROR',
  unreachable: 'WHATSAPP_UNREACHABLE',
  secretsRequired: 'WHATSAPP_SECRETS_REQUIRED',
  confirmRequired: 'WHATSAPP_CONFIRM_REQUIRED',
  consentRequired: 'WHATSAPP_CONSENT_REQUIRED',
  templateNotApproved: 'WHATSAPP_TEMPLATE_NOT_APPROVED',
  templateParams: 'WHATSAPP_TEMPLATE_PARAMS',
  noPhone: 'WHATSAPP_NO_PHONE',
  patientUnavailable: 'WHATSAPP_PATIENT_UNAVAILABLE',
  demoOnly: 'WHATSAPP_DEMO_ONLY',
  inviteDisabled: 'WHATSAPP_INVITE_DISABLED',
  patientActive: 'WHATSAPP_PATIENT_ALREADY_ACTIVE',
  consentVersionChanged: 'WHATSAPP_CONSENT_VERSION_CHANGED',
  unmatchedResolved: 'WHATSAPP_UNMATCHED_RESOLVED',
} as const;

/**
 * Friendly pt-BR text for common Cloud API error codes (delivery failures shown in the chat ticks
 * and in the account card). Codes per Meta's docs; confirm the full list on Meta's error page.
 */
export const WHATSAPP_ERROR_MESSAGES: Record<string, string> = {
  '0': 'Falha de autenticação na Meta. Gere um novo token.',
  '3': 'O app da Meta não tem permissão para esta ação.',
  '4': 'Limite de chamadas do app atingido. Tente de novo em instantes.',
  '10': 'Permissão negada: confira as permissões do token (whatsapp_business_messaging e whatsapp_business_management).',
  '100': 'Parâmetro inválido enviado à Meta.',
  '190': 'Token de acesso inválido ou expirado. Cole um novo token permanente.',
  '200': 'Permissão negada: confira as permissões do token.',
  '368': 'A conta foi temporariamente bloqueada pela Meta por violação de política.',
  '130429': 'Limite de envio por segundo atingido. A mensagem será reenviada.',
  '131000': 'Erro desconhecido na Meta. Tente novamente.',
  '131005': 'Acesso negado pela Meta.',
  '131008': 'Parâmetro obrigatório ausente.',
  '131009': 'Valor de parâmetro inválido.',
  '131016': 'Serviço da Meta indisponível no momento.',
  '131021': 'O destinatário não pode ser o próprio número da clínica.',
  '131026': 'Não entregue: o número pode não ter WhatsApp, não ter aceitado os termos ou usar versão antiga do app.',
  '131031': 'A conta do WhatsApp Business da clínica está bloqueada.',
  '131042': 'Problema de pagamento na conta da Meta: cadastre ou regularize a forma de pagamento.',
  '131045': 'Número da clínica sem certificado de registro.',
  '131047': 'Fora da janela de 24 horas: use um modelo aprovado.',
  '131049': 'A Meta não entregou para preservar o engajamento (limite de mensagens de marketing).',
  '131051': 'Tipo de mensagem não suportado.',
  '131052': 'Não foi possível baixar a mídia enviada pela paciente.',
  '131053': 'Não foi possível enviar a mídia para a Meta.',
  '131056': 'Muitas mensagens para o mesmo número em pouco tempo. Aguarde e tente de novo.',
  '131057': 'Conta da clínica em manutenção na Meta.',
  '132000': 'Número de parâmetros do modelo não confere.',
  '132001': 'Modelo inexistente ou ainda não aprovado neste idioma.',
  '132005': 'Texto do modelo grande demais depois de preenchido.',
  '132007': 'Conteúdo do modelo viola a política da Meta.',
  '132012': 'Formato de parâmetro do modelo inválido.',
  '132015': 'Modelo pausado pela Meta por baixa qualidade.',
  '132016': 'Modelo desativado pela Meta.',
  '133010': 'Número da clínica não registrado na Cloud API.',
};

export function whatsappErrorMessage(code: string | number | null | undefined): string | null {
  if (code === null || code === undefined || code === '') return null;
  return WHATSAPP_ERROR_MESSAGES[String(code)] ?? null;
}

/** Default opt-out keywords (compared without accents/case/punctuation). */
export const WHATSAPP_DEFAULT_OPT_OUT_KEYWORDS = ['PARAR', 'SAIR', 'STOP', 'CANCELAR'] as const;

/** Confirmation typed to disconnect (`DELETE /account?confirm=DESCONECTAR`). */
export const WHATSAPP_DISCONNECT_CONFIRM = 'DESCONECTAR';

// ---------------------------------------------------------------------------------------------
// Settings (`settingsSchema`; the clinic edits every key with PUT /api/admin/modules/whatsapp/settings)
// i18n labels: `whatsapp.settings.<key>` (+ `.hint`).
// ---------------------------------------------------------------------------------------------

const nullableText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable());

export const WhatsAppSettingsSchema = z.object({
  /** Team replies in a WhatsApp conversation go out through WhatsApp (inside the 24 h window). */
  staffRepliesViaWhatsapp: z.boolean().default(true),
  /** Also ring the app bell / push for messages sent through WhatsApp. */
  alsoPushInApp: z.boolean().default(true),
  /** Appointment reminders (agenda) also go as the `jr_lembrete_compromisso` template (consent required). */
  appointmentReminders: z.boolean().default(true),
  /** Task reminders (journey) also go as the `jr_orientacoes_pendentes` template (consent required). */
  journeyReminders: z.boolean().default(false),
  /** Allows sending the app invite as the `jr_convite` template (`POST /patients/:id/invite`). */
  inviteViaWhatsapp: z.boolean().default(false),
  /** Messages equal to one of these words record an opt-out and get a confirmation reply. */
  optOutKeywords: z
    .array(z.string().trim().min(2).max(30))
    .min(1)
    .max(10)
    .default([...WHATSAPP_DEFAULT_OPT_OUT_KEYWORDS]),
  /** Version label of the consent text (recorded with its SHA-256 in every opt-in). */
  optInTextVersion: z.string().trim().min(1).max(20).default('1'),
  /** Messages from numbers that match no patient (or several): queue them for the team, or drop them. */
  unknownContactPolicy: z.enum(['queue', 'ignore']).default('queue'),
  /** Automatic answer to unknown numbers (once per number while it is in the queue). Null = none. */
  unknownContactAutoReply: nullableText(500).default(null),
  /** Download photos, audio, video and documents the patient sends (off = a placeholder text). */
  inboundMedia: z.boolean().default(true),
});
export type WhatsAppSettings = z.infer<typeof WhatsAppSettingsSchema>;
export type WhatsAppSettingsInput = z.input<typeof WhatsAppSettingsSchema>;

/** Keys the clinic admin may edit (all of them). */
export const WHATSAPP_CLINIC_EDITABLE_SETTINGS = [
  'staffRepliesViaWhatsapp',
  'alsoPushInApp',
  'appointmentReminders',
  'journeyReminders',
  'inviteViaWhatsapp',
  'optOutKeywords',
  'optInTextVersion',
  'unknownContactPolicy',
  'unknownContactAutoReply',
  'inboundMedia',
] as const satisfies readonly (keyof WhatsAppSettings)[];

/** Public settings (bootstrap `modules[].settings` for `whatsapp`): live account state, no secrets. */
export const WhatsAppPublicSettingsSchema = z.object({
  /** The clinic has an active WhatsApp number (manual or demo). */
  connected: z.boolean(),
  /** Display number (“+55 11 4000-0000”) when connected. */
  displayPhone: z.string().nullable(),
});
export type WhatsAppPublicSettings = z.infer<typeof WhatsAppPublicSettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Account (admin, `whatsapp.manage`)
// ---------------------------------------------------------------------------------------------

export const WhatsAppAccountErrorSchema = z.object({
  code: z.string().nullable(),
  subcode: z.string().nullable(),
  title: z.string().nullable(),
  message: z.string().nullable(),
  at: IsoDateTime,
});
export type WhatsAppAccountError = z.infer<typeof WhatsAppAccountErrorSchema>;

export const WhatsAppAccountDtoSchema = z.object({
  /** Random id used in the webhook URL. */
  id: z.uuid(),
  mode: WhatsAppAccountModeSchema,
  status: WhatsAppAccountStatusSchema,
  wabaId: z.string(),
  phoneNumberId: z.string(),
  displayPhoneNumber: z.string().nullable(),
  verifiedName: z.string().nullable(),
  /** Display name review (`APPROVED`, `PENDING_REVIEW`, `DECLINED`, …). */
  nameStatus: z.string().nullable(),
  /** `GREEN` | `YELLOW` | `RED` | `UNKNOWN`. */
  qualityRating: z.string().nullable(),
  /** e.g. `TIER_250`, `TIER_1K` (when Meta returns it). */
  messagingLimitTier: z.string().nullable(),
  /** Last 4 characters of the stored token (never the token). */
  tokenLast4: z.string().nullable(),
  hasAppSecret: z.boolean(),
  hasVerifyToken: z.boolean(),
  /** Callback URL to paste in the Meta app (Webhooks → WhatsApp Business Account). */
  webhookUrl: z.string(),
  /** Webhook fields to subscribe in the Meta app. */
  webhookFields: z.array(z.string()),
  /** Last successful `hub.challenge` handshake. */
  webhookVerifiedAt: IsoDateTime.nullable(),
  /** Last signed webhook POST received. */
  lastWebhookAt: IsoDateTime.nullable(),
  webhookSubscribedAt: IsoDateTime.nullable(),
  lastError: WhatsAppAccountErrorSchema.nullable(),
  connectedAt: IsoDateTime.nullable(),
  connectedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  healthCheckedAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
});
export type WhatsAppAccountDto = z.infer<typeof WhatsAppAccountDtoSchema>;

/** `GET /account`. */
export const WhatsAppAccountResponseSchema = z.object({
  account: WhatsAppAccountDtoSchema.nullable(),
  /** Graph API version used by the platform (e.g. `v25.0`). */
  graphVersion: z.string(),
  /** Every account uses the fake gateway (WHATSAPP_FAKE_GATEWAY, development only). */
  fakeGateway: z.boolean(),
});
export type WhatsAppAccountResponse = z.infer<typeof WhatsAppAccountResponseSchema>;

const graphId = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, `${label} inválido (somente números)`);

/**
 * `PUT /account` — manual credentials. `accessToken` / `appSecret` may be omitted when the account
 * already has them stored and the Phone Number ID did not change (re-validate / change only one).
 */
export const WhatsAppManualCredentialsBodySchema = z.object({
  wabaId: graphId('WABA ID'),
  phoneNumberId: graphId('Phone Number ID'),
  accessToken: z
    .string()
    .trim()
    .min(20, 'Token muito curto')
    .max(2048)
    .regex(/^[A-Za-z0-9._-]+$/, 'Token inválido')
    .optional(),
  appSecret: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{16,128}$/, 'App Secret inválido')
    .optional(),
});
export type WhatsAppManualCredentialsBody = z.infer<typeof WhatsAppManualCredentialsBodySchema>;

export const WhatsAppConnectResponseSchema = z.object({
  account: WhatsAppAccountDtoSchema,
  /** Plain verify token — shown ONLY when it was (re)generated by this call; null otherwise. */
  verifyToken: z.string().nullable(),
});
export type WhatsAppConnectResponse = z.infer<typeof WhatsAppConnectResponseSchema>;

/** `POST /account/verify-token` — shown once. */
export const WhatsAppVerifyTokenResponseSchema = z.object({ verifyToken: z.string(), webhookUrl: z.string() });
export type WhatsAppVerifyTokenResponse = z.infer<typeof WhatsAppVerifyTokenResponseSchema>;

/** `POST /account/test`. */
export const WhatsAppTestResponseSchema = z.object({
  ok: z.boolean(),
  account: WhatsAppAccountDtoSchema,
  error: WhatsAppAccountErrorSchema.nullable(),
});
export type WhatsAppTestResponse = z.infer<typeof WhatsAppTestResponseSchema>;

export const WhatsAppDisconnectQuerySchema = z.object({ confirm: z.string().max(40).optional() });

// ---------------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------------

export const WhatsAppTemplateButtonSchema = z.object({
  type: z.enum(['QUICK_REPLY', 'URL']),
  text: z.string(),
  /** URL buttons: base URL with the `{{1}}` suffix. */
  url: z.string().nullable(),
});
export type WhatsAppTemplateButton = z.infer<typeof WhatsAppTemplateButtonSchema>;

export const WhatsAppTemplateDtoSchema = z.object({
  /** Catalog key, or `custom` for templates found on the WABA that are not in the catalog. */
  key: z.string(),
  name: z.string(),
  language: z.string(),
  category: z.string(),
  status: z.string(),
  rejectedReason: z.string().nullable(),
  metaTemplateId: z.string().nullable(),
  /** Body with `{{n}}` placeholders. */
  body: z.string(),
  /** Labels of the body placeholders, in order (“Primeiro nome”, “Nome da clínica”, …). */
  params: z.array(z.string()),
  buttons: z.array(WhatsAppTemplateButtonSchema),
  /** Can be sent by the team from the conversation (`POST /patients/:id/templates/send`). */
  staffSendable: z.boolean(),
  updatedAt: IsoDateTime.nullable(),
});
export type WhatsAppTemplateDto = z.infer<typeof WhatsAppTemplateDtoSchema>;

/**
 * Texts of the platform catalog (pt_BR) for previews in the web app (template picker, settings).
 * Must equal the API catalog (`modules/whatsapp/templates.ts`, parity test): Meta approves exactly
 * these texts. `params` label `{{1}}…{{n}}`; buttons are shown under the bubble.
 */
export const WHATSAPP_TEMPLATE_TEXTS: Record<WhatsAppTemplateKey, { body: string; params: readonly string[]; quickReplies: readonly string[]; urlButton: string | null }> = {
  jr_lembrete_compromisso: {
    body: 'Olá, {{1}}! Lembrete da {{2}}: você tem um compromisso em {{3}} às {{4}}.',
    params: ['Primeiro nome', 'Nome da clínica', 'Data', 'Hora'],
    quickReplies: ['Confirmar presença', 'Preciso remarcar'],
    urlButton: null,
  },
  jr_orientacoes_pendentes: {
    body: 'Olá, {{1}}. Você tem orientações da {{2}} para concluir até amanhã. Abra o app para ver.',
    params: ['Primeiro nome', 'Nome da clínica'],
    quickReplies: [],
    urlButton: 'Abrir o app',
  },
  jr_nova_mensagem: {
    body: 'Olá, {{1}}. A equipe da {{2}} respondeu sua mensagem. Responda aqui para continuar a conversa.',
    params: ['Primeiro nome', 'Nome da clínica'],
    quickReplies: ['Continuar conversa'],
    urlButton: null,
  },
  jr_convite: {
    body: 'Olá, {{1}}! A {{2}} convidou você para acompanhar seu atendimento pelo app da clínica. Toque no botão para criar seu acesso.',
    params: ['Primeiro nome', 'Nome da clínica'],
    quickReplies: [],
    urlButton: 'Criar acesso',
  },
};

/** Fills `{{n}}` with `values[n-1]` (missing values keep the label in brackets, e.g. “[Data]”). */
export function fillWhatsAppTemplate(body: string, values: readonly (string | null | undefined)[], labels: readonly string[] = []): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => {
    const i = Number(n) - 1;
    const v = values[i];
    return v ? v : `[${labels[i] ?? n}]`;
  });
}

export const WhatsAppTemplateListResponseSchema = z.object({ items: z.array(WhatsAppTemplateDtoSchema) });
export type WhatsAppTemplateListResponse = z.infer<typeof WhatsAppTemplateListResponseSchema>;

/** `POST /templates/create` and `POST /templates/sync`. */
export const WhatsAppTemplateActionResponseSchema = z.object({
  items: z.array(WhatsAppTemplateDtoSchema),
  created: z.array(z.string()),
  failed: z.array(z.object({ key: z.string(), code: z.string().nullable(), message: z.string() })),
});
export type WhatsAppTemplateActionResponse = z.infer<typeof WhatsAppTemplateActionResponseSchema>;

/**
 * `POST /patients/:id/templates/send`. Parameters are filled by the server (first name, brand,
 * date/time in the clinic time zone); `jr_lembrete_compromisso` needs `appointmentId` (an upcoming
 * appointment of the patient — its quick replies confirm/reschedule it).
 */
export const WhatsAppTemplateSendBodySchema = z.object({
  key: WhatsAppStaffTemplateKeySchema,
  params: z.object({ appointmentId: z.uuid().optional() }).default({}),
});
export type WhatsAppTemplateSendBody = z.input<typeof WhatsAppTemplateSendBodySchema>;

export const WhatsAppTemplateSendResponseSchema = z.object({
  /** Chat copy (system message) that shows the ticks in the inbox. */
  chatMessageId: z.uuid().nullable(),
  status: z.literal('queued'),
});
export type WhatsAppTemplateSendResponse = z.infer<typeof WhatsAppTemplateSendResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Consent (LGPD art. 11 + Meta opt-in policy)
// ---------------------------------------------------------------------------------------------

/** The consent text shown to the patient (brand, purpose, Meta as sub-processor, how to stop). */
export const WhatsAppConsentTextSchema = z.object({
  version: z.string(),
  text: z.string(),
  sha256: z.string(),
});
export type WhatsAppConsentText = z.infer<typeof WhatsAppConsentTextSchema>;

export const WhatsAppConsentRecordSchema = z.object({
  id: z.uuid(),
  action: WhatsAppConsentActionSchema,
  source: WhatsAppConsentSourceSchema,
  phoneE164: z.string().nullable(),
  textVersion: z.string().nullable(),
  method: WhatsAppConsentMethodSchema.nullable(),
  note: z.string().nullable(),
  recordedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: IsoDateTime,
});
export type WhatsAppConsentRecord = z.infer<typeof WhatsAppConsentRecordSchema>;

export const WhatsAppConsentSummarySchema = z.object({
  state: WhatsAppConsentStateSchema,
  /** Phone the state refers to (patient's current phone). */
  phoneE164: z.string().nullable(),
  source: WhatsAppConsentSourceSchema.nullable(),
  updatedAt: IsoDateTime.nullable(),
});
export type WhatsAppConsentSummary = z.infer<typeof WhatsAppConsentSummarySchema>;

/** `GET /me/consent` (patient). */
export const WhatsAppMyConsentResponseSchema = z.object({
  /** Module on and number connected: show the option. */
  available: z.boolean(),
  displayPhone: z.string().nullable(),
  /** The patient has a usable phone (opt-in needs one). */
  hasPhone: z.boolean(),
  consent: WhatsAppConsentSummarySchema,
  text: WhatsAppConsentTextSchema,
});
export type WhatsAppMyConsentResponse = z.infer<typeof WhatsAppMyConsentResponseSchema>;

/** `PUT /me/consent`. Send the `textVersion`/`textSha256` that was shown (409 when the text changed meanwhile). */
export const WhatsAppMyConsentBodySchema = z.object({
  optIn: z.boolean(),
  textVersion: z.string().max(20).optional(),
  textSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type WhatsAppMyConsentBody = z.infer<typeof WhatsAppMyConsentBodySchema>;

/** `POST /patients/:id/consent` (team: verbal/paper consent, or revocation). */
export const WhatsAppStaffConsentBodySchema = z
  .object({
    action: WhatsAppConsentActionSchema,
    method: WhatsAppConsentMethodSchema.default('verbal'),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.action === 'opt_in' && !v.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Descreva como o consentimento foi obtido' });
    }
  });
export type WhatsAppStaffConsentBody = z.input<typeof WhatsAppStaffConsentBodySchema>;

/** Public `GET /api/m/whatsapp/public/consent-text` (invite page, tenant from Host). */
export const WhatsAppPublicConsentTextResponseSchema = z.object({
  available: z.boolean(),
  text: WhatsAppConsentTextSchema.nullable(),
});
export type WhatsAppPublicConsentTextResponse = z.infer<typeof WhatsAppPublicConsentTextResponseSchema>;

/**
 * Value of `extensions.whatsapp` on invite acceptance (slot `auth.invite.fields`, checkbox
 * UNCHECKED by default): `{ optIn: true, textVersion, textSha256 }` records an opt-in (source `invite`).
 */
export const WhatsAppInviteExtensionSchema = z.object({
  optIn: z.boolean(),
  textVersion: z.string().max(20).optional(),
  textSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type WhatsAppInviteExtension = z.infer<typeof WhatsAppInviteExtensionSchema>;

// ---------------------------------------------------------------------------------------------
// Patient status for the team (banner, badges)
// ---------------------------------------------------------------------------------------------

export const WhatsAppContactDtoSchema = z.object({
  waId: z.string().nullable(),
  phoneE164: z.string().nullable(),
  profileName: z.string().nullable(),
  lastInboundAt: IsoDateTime.nullable(),
  lastOutboundAt: IsoDateTime.nullable(),
});
export type WhatsAppContactDto = z.infer<typeof WhatsAppContactDtoSchema>;

export const WhatsAppSendableTemplateSchema = z.object({
  key: WhatsAppStaffTemplateKeySchema,
  status: z.string(),
  /** Approved on the WABA (can be sent now, given consent). */
  approved: z.boolean(),
  /** Extra input the team must give (`appointmentId` for the appointment reminder). */
  needs: z.array(z.enum(['appointmentId'])),
});
export type WhatsAppSendableTemplate = z.infer<typeof WhatsAppSendableTemplateSchema>;

/** `GET /patients/:id` — WhatsApp state of one patient (24 h window, consent, templates). */
export const WhatsAppPatientStatusSchema = z.object({
  patientId: z.uuid(),
  /** Module on and account active. */
  connected: z.boolean(),
  /** Destination number in E.164 (contact `wa_id`, else the patient phone). */
  phoneE164: z.string().nullable(),
  contact: WhatsAppContactDtoSchema.nullable(),
  window: z.object({ open: z.boolean(), expiresAt: IsoDateTime.nullable() }),
  consent: WhatsAppConsentSummarySchema,
  /** Why free text cannot go out now (null = it can). */
  freeTextBlockedReason: z.enum(WHATSAPP_SKIP_REASONS).nullable(),
  /** Why templates cannot go out now (null = they can, if approved). */
  templateBlockedReason: z.enum(['not_connected', 'no_phone', 'patient_unavailable', 'consent_required']).nullable(),
  templates: z.array(WhatsAppSendableTemplateSchema),
  /**
   * Upcoming appointments of the patient (agenda module on), soonest first, for the
   * `jr_lembrete_compromisso` picker (`needs: ['appointmentId']`). Empty without the agenda.
   */
  appointments: z
    .array(z.object({ id: z.uuid(), title: z.string(), startsAt: IsoDateTime, professionalName: z.string().nullable() }))
    .default([]),
  /**
   * The app invite can go out as the `jr_convite` template now (`POST /patients/:id/invite`):
   * setting `inviteViaWhatsapp` on, the patient has no app access yet (never accepted an invite,
   * no password), `jr_convite` approved, opt-in on record, account active (module on) and the
   * viewer may send invites (`patients.invite` + `whatsapp.templates.send`). Optional: older
   * servers omit it (treat as false).
   */
  inviteAvailable: z.boolean().optional(),
});
export type WhatsAppPatientStatus = z.infer<typeof WhatsAppPatientStatusSchema>;

/** `GET /patients/:id/consents` — full consent history (audited). */
export const WhatsAppConsentHistoryResponseSchema = z.object({
  consent: WhatsAppConsentSummarySchema,
  items: z.array(WhatsAppConsentRecordSchema),
});
export type WhatsAppConsentHistoryResponse = z.infer<typeof WhatsAppConsentHistoryResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Unmatched queue (numbers that match no patient, or several)
// ---------------------------------------------------------------------------------------------

export const WhatsAppUnmatchedDtoSchema = z.object({
  id: z.uuid(),
  waId: z.string().nullable(),
  phoneE164: z.string().nullable(),
  profileName: z.string().nullable(),
  /** Patients sharing the number (ambiguous match). Empty = unknown number. */
  candidates: z.array(z.object({ id: z.uuid(), name: z.string() })),
  lastMessageAt: IsoDateTime,
  /** Preview of the last message (cleared by retention after linking/ignoring). */
  preview: z.string().nullable(),
  count: z.number().int(),
  status: WhatsAppUnmatchedStatusSchema,
  linkedPatient: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  resolvedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type WhatsAppUnmatchedDto = z.infer<typeof WhatsAppUnmatchedDtoSchema>;

export const WhatsAppUnmatchedListQuerySchema = z.object({
  status: WhatsAppUnmatchedStatusSchema.default('open'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const WhatsAppUnmatchedListResponseSchema = z.object({
  items: z.array(WhatsAppUnmatchedDtoSchema),
  /** Open entries (badge). */
  openCount: z.number().int(),
});
export type WhatsAppUnmatchedListResponse = z.infer<typeof WhatsAppUnmatchedListResponseSchema>;

export const WhatsAppUnmatchedCountSchema = z.object({ count: z.number().int() });

/** `POST /unmatched/:id/link`: binds the number to a patient and replays the stored messages into her chat. */
export const WhatsAppUnmatchedLinkBodySchema = z.object({ patientId: z.uuid() });

export const WhatsAppUnmatchedLinkResponseSchema = z.object({
  item: WhatsAppUnmatchedDtoSchema,
  /** Messages delivered to the chat. */
  replayed: z.number().int(),
  conversationId: z.uuid().nullable(),
});
export type WhatsAppUnmatchedLinkResponse = z.infer<typeof WhatsAppUnmatchedLinkResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Invite (jr_convite) and demo
// ---------------------------------------------------------------------------------------------

export const WhatsAppInviteResponseSchema = z.object({
  status: z.literal('queued'),
  expiresAt: IsoDateTime,
});
export type WhatsAppInviteResponse = z.infer<typeof WhatsAppInviteResponseSchema>;

/**
 * `POST /demo/inbound` (team, demo accounts only): simulates a WhatsApp message received from a
 * patient (`patientId`) or from any number (`phone`, e.g. an unknown one → unmatched queue).
 */
export const WhatsAppDemoInboundBodySchema = z
  .object({
    patientId: z.uuid().optional(),
    phone: z.string().trim().max(30).optional(),
    profileName: z.string().trim().max(80).optional(),
    text: z.string().trim().max(1000).optional(),
    /** Simulates a tap on a template quick reply (`agenda.confirm:<id>`…). */
    buttonPayload: z.string().trim().max(200).optional(),
    buttonText: z.string().trim().max(60).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.patientId && !v.phone) ctx.addIssue({ code: 'custom', path: ['patientId'], message: 'Informe a paciente ou um número' });
    if (!v.text && !v.buttonPayload) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Escreva a mensagem' });
  });
export type WhatsAppDemoInboundBody = z.input<typeof WhatsAppDemoInboundBodySchema>;

export const WhatsAppDemoInboundResponseSchema = z.object({ wamid: z.string(), queued: z.literal(true) });

// ---------------------------------------------------------------------------------------------
// Socket payloads
// ---------------------------------------------------------------------------------------------

export interface WhatsAppUnmatchedEvent {
  change: 'created' | 'updated' | 'linked' | 'ignored';
  item: WhatsAppUnmatchedDto;
  openCount: number;
}

export interface WhatsAppAccountEvent {
  status: WhatsAppAccountStatus | null;
  qualityRating: string | null;
}

export interface WhatsAppContactEvent {
  patientId: string;
  lastInboundAt: string | null;
  windowExpiresAt: string | null;
}
