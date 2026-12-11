import { and, eq } from 'drizzle-orm';
import {
  type Role,
  WHATSAPP_STAFF_TEMPLATE_KEYS,
  type WhatsAppPatientStatus,
  type WhatsAppSettings,
  type WhatsAppSkipReason,
  hasPermission,
  toE164,
} from '@jornada/shared';
import { patientProfiles, users } from '../../core/db/schema.js';
import { type ConsentState, consentStateOf } from './consent.js';
import { type WhatsAppRuntime, digits, isAccountUsable, isEnabled, loadAccount, settingsOf } from './runtime.js';
import { type WhatsAppAccountRow, type WhatsAppContactRow, whatsappContacts, whatsappTemplates } from './schema.js';

/** The customer-service window: 24 h after the patient's last WhatsApp message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface PatientInfo {
  id: string;
  name: string;
  status: string;
  phoneE164: string | null;
  anonymized: boolean;
}

export async function loadPatient(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<PatientInfo | null> {
  const [row] = await rt.ctx.db
    .select({ id: users.id, name: users.name, status: users.status, phoneE164: users.phoneE164, anonymizedAt: patientProfiles.anonymizedAt })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId), eq(users.role, 'patient')))
    .limit(1);
  if (!row) return null;
  return { id: row.id, name: row.name, status: row.status, phoneE164: row.phoneE164, anonymized: !!row.anonymizedAt };
}

export function isPatientAvailable(p: PatientInfo | null): p is PatientInfo {
  return !!p && p.status !== 'disabled' && !p.anonymized;
}

export async function loadContact(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<WhatsAppContactRow | null> {
  const [row] = await rt.ctx.db
    .select()
    .from(whatsappContacts)
    .where(and(eq(whatsappContacts.tenantId, tenantId), eq(whatsappContacts.patientId, patientId)))
    .limit(1);
  return row ?? null;
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Number the consent and the sends refer to: the patient's phone, else the contact's number. */
export function patientPhone(patient: PatientInfo, contact: WhatsAppContactRow | null): string | null {
  return patient.phoneE164 ?? contact?.phoneE164 ?? (contact?.waId ? toE164(`+${contact.waId}`) : null);
}

/** `to` of the Cloud API: the contact's `wa_id` (as WhatsApp knows it), else the phone digits. */
export function destinationOf(patient: PatientInfo, contact: WhatsAppContactRow | null): string | null {
  const to = contact?.waId ?? digits(patient.phoneE164 ?? contact?.phoneE164);
  return to ? to : null;
}

export function windowOf(contact: WhatsAppContactRow | null, now = new Date()): { open: boolean; expiresAt: Date | null } {
  if (!contact?.lastInboundAt) return { open: false, expiresAt: null };
  const expiresAt = new Date(contact.lastInboundAt.getTime() + WINDOW_MS);
  return { open: now.getTime() < expiresAt.getTime(), expiresAt };
}

/** Opt-out more recent than the patient's last message (a new message from her reopens free text). */
export function isOptedOutForFreeText(consent: ConsentState, contact: WhatsAppContactRow | null): boolean {
  if (consent.last?.action !== 'opt_out') return false;
  const lastInbound = contact?.lastInboundAt?.getTime() ?? 0;
  return lastInbound <= consent.last.createdAt.getTime();
}

export interface DeliveryContext {
  account: WhatsAppAccountRow | null;
  settings: WhatsAppSettings;
  patient: PatientInfo | null;
  contact: WhatsAppContactRow | null;
  consent: ConsentState;
  phoneE164: string | null;
  to: string | null;
  window: { open: boolean; expiresAt: Date | null };
  connected: boolean;
  /** Why free text cannot go out now (null = it can). */
  freeTextBlocked: WhatsAppSkipReason | null;
  /** Why templates cannot go out now (null = they can, if approved). */
  templateBlocked: WhatsAppPatientStatus['templateBlockedReason'];
}

/** Everything the adapter, the jobs and the status endpoint need to decide about one patient. */
export async function deliveryContext(rt: WhatsAppRuntime, tenantId: string, patientId: string, now = new Date()): Promise<DeliveryContext> {
  const [enabled, account, settings, patient, contact] = await Promise.all([
    isEnabled(rt, tenantId),
    loadAccount(rt, tenantId),
    settingsOf(rt, tenantId),
    loadPatient(rt, tenantId, patientId),
    loadContact(rt, tenantId, patientId),
  ]);
  const connected = enabled && isAccountUsable(account);
  const available = isPatientAvailable(patient);
  const phoneE164 = available ? patientPhone(patient, contact) : null;
  const to = available ? destinationOf(patient, contact) : null;
  const consent = await consentStateOf(rt, tenantId, patientId, phoneE164);
  const window = windowOf(contact, now);

  let freeTextBlocked: WhatsAppSkipReason | null = null;
  if (!connected) freeTextBlocked = 'not_connected';
  else if (!settings.staffRepliesViaWhatsapp) freeTextBlocked = 'staff_replies_off';
  else if (!available) freeTextBlocked = 'patient_unavailable';
  else if (!to) freeTextBlocked = 'no_phone';
  else if (isOptedOutForFreeText(consent, contact)) freeTextBlocked = 'opted_out';
  else if (!window.open) freeTextBlocked = 'window_closed';

  let templateBlocked: DeliveryContext['templateBlocked'] = null;
  if (!connected) templateBlocked = 'not_connected';
  else if (!available) templateBlocked = 'patient_unavailable';
  else if (!to) templateBlocked = 'no_phone';
  else if (consent.summary.state !== 'opted_in') templateBlocked = 'consent_required';

  return { account, settings, patient, contact, consent, phoneE164, to, window, connected, freeTextBlocked, templateBlocked };
}

/** The patient already created her app access (accepted an invite / has a password, or is active). */
export async function hasAppAccess(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<boolean> {
  const [user] = await rt.ctx.db
    .select({ passwordHash: users.passwordHash, status: users.status })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId)))
    .limit(1);
  return !!user?.passwordHash || user?.status === 'active';
}

/** The viewer may send the app invite through WhatsApp (`POST /patients/:id/invite`). */
export function canSendInvite(role: Role | null | undefined): boolean {
  return hasPermission(role, 'patients.invite') && hasPermission(role, 'whatsapp.templates.send');
}

/**
 * `GET /patients/:id`: banner of the conversation (window, consent, templates the team can send).
 * `viewer` (the staff member asking) narrows `inviteAvailable` to what this person can do.
 */
export async function patientStatus(
  rt: WhatsAppRuntime,
  tenantId: string,
  patientId: string,
  viewer?: { role: Role },
): Promise<WhatsAppPatientStatus> {
  const d = await deliveryContext(rt, tenantId, patientId);
  const rows = d.account
    ? await rt.ctx.db
        .select({ key: whatsappTemplates.key, status: whatsappTemplates.status })
        .from(whatsappTemplates)
        .where(and(eq(whatsappTemplates.tenantId, tenantId), eq(whatsappTemplates.accountId, d.account.id)))
    : [];
  const statusByKey = new Map(rows.map((r) => [r.key, r.status]));
  // Same conditions as `POST /patients/:id/invite` (the button shows only when the send will work).
  const inviteAvailable =
    d.settings.inviteViaWhatsapp &&
    d.templateBlocked === null &&
    statusByKey.get('jr_convite') === 'APPROVED' &&
    (!viewer || canSendInvite(viewer.role)) &&
    !(await hasAppAccess(rt, tenantId, patientId));
  // Options for the appointment reminder template (agenda service; the module may be off).
  const agenda = rt.ctx.services.get('agenda');
  const upcoming =
    agenda && d.connected && (await rt.ctx.modules.isEnabled(tenantId, 'agenda'))
      ? await agenda.getUpcomingForPatient(tenantId, patientId, 10).catch(() => [])
      : [];
  return {
    patientId,
    connected: d.connected,
    phoneE164: d.phoneE164,
    contact: d.contact
      ? {
          waId: d.contact.waId,
          phoneE164: d.contact.phoneE164,
          profileName: d.contact.profileName,
          lastInboundAt: d.contact.lastInboundAt?.toISOString() ?? null,
          lastOutboundAt: d.contact.lastOutboundAt?.toISOString() ?? null,
        }
      : null,
    window: { open: d.window.open, expiresAt: d.window.expiresAt?.toISOString() ?? null },
    consent: d.consent.summary,
    freeTextBlockedReason: d.freeTextBlocked,
    templateBlockedReason: d.templateBlocked,
    templates: WHATSAPP_STAFF_TEMPLATE_KEYS.map((key) => {
      const status = statusByKey.get(key) ?? 'NOT_CREATED';
      return { key, status, approved: status === 'APPROVED', needs: key === 'jr_lembrete_compromisso' ? (['appointmentId'] as const).slice() : [] };
    }),
    appointments: upcoming
      .filter((a) => a.status !== 'cancelled')
      .map((a) => ({ id: a.id, title: a.title, startsAt: a.startsAt, professionalName: a.professionalName })),
    inviteAvailable,
  };
}
