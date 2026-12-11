import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { type InviteResponse, type StaffDto, type StaffRole, isStaffRole } from '@jornada/shared';
import type { CoreContext } from '../context.js';
import { INVITE_TTL_MS, avatarUrl } from '../auth/service.js';
import { type UserRow, tenantDomains, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { inviteEmail, passwordResetEmail, resolveEmailLogoUrl } from '../mail/templates.js';
import { tenantPublicBaseUrl } from '../platform/tenants.js';
import { normalizeHost } from '../tenancy/resolver.js';
import { loadTenantTheme, themeCopy } from '../tenancy/theme.js';

export function staffToDto(row: UserRow): StaffDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role as StaffRole,
    jobTitle: row.jobTitle,
    phone: row.phone,
    isProfessional: row.isProfessional,
    color: row.color,
    status: row.status as StaffDto['status'],
    avatarUrl: avatarUrl(row.avatarFileId),
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function findTenantUser(core: CoreContext, tenantId: string, userId: string): Promise<UserRow | null> {
  const [row] = await core.db
    .select()
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .limit(1);
  return row ?? null;
}

export async function findTenantUserByEmail(core: CoreContext, tenantId: string, email: string): Promise<UserRow | null> {
  const [row] = await core.db
    .select()
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.email, email.trim().toLowerCase())))
    .limit(1);
  return row ?? null;
}

export async function assertEmailAvailable(core: CoreContext, tenantId: string, email: string, exceptUserId?: string): Promise<void> {
  const existing = await findTenantUserByEmail(core, tenantId, email);
  if (existing && existing.id !== exceptUserId) {
    throw new AppError(409, 'EMAIL_TAKEN', 'Já existe um usuário com este e-mail nesta clínica.');
  }
}

/** `<protocol>://<host>` of the current request (honors X-Forwarded-* behind the proxy). */
export function requestBaseUrl(request: FastifyRequest): string {
  return `${request.protocol}://${request.host}`;
}

/**
 * Base URL for links e-mailed/sent to users of the request tenant (invites, password reset).
 * The request host is used only when it is one of the tenant's registered domains; otherwise
 * (DEFAULT_TENANT_SLUG fallback, forged `Host`/`X-Forwarded-Host`) the tenant's public URL
 * (primary domain / PUBLIC_BASE_URL_TEMPLATE) — a secret token is never sent to a host chosen by
 * whoever made the request (host header poisoning).
 */
export async function tenantLinkBaseUrl(core: CoreContext, request: FastifyRequest): Promise<string> {
  const tenantId = request.tenant.id;
  const host = normalizeHost(request.host);
  if (host) {
    const [match] = await core.db
      .select({ id: tenantDomains.id })
      .from(tenantDomains)
      .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.domain, host)))
      .limit(1);
    if (match) return requestBaseUrl(request);
  }
  return (await tenantPublicBaseUrl(core, tenantId, request)) ?? requestBaseUrl(request);
}

/** Phone digits for wa.me (Brazilian numbers without country code get 55). Null when unusable. */
export function phoneForWhatsapp(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (!phone.trim().startsWith('+')) {
    digits = digits.replace(/^0+/, '');
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  }
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const digits = phoneForWhatsapp(phone);
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Generates an invite link (`<base>/convite/<token>`, 7 days), a wa.me link with a ready pt-BR
 * message (if the user has a phone) and e-mails the invite when SMTP is configured. Texts can be
 * overridden per tenant in `theme.copy` (`invite.patient.whatsapp`, `invite.staff.whatsapp`,
 * `invite.email.subject`, `invite.email.body`) with `{firstName}`, `{name}`, `{clinic}`, `{link}`.
 */
export async function inviteUser(
  core: CoreContext,
  input: { user: UserRow; baseUrl: string; createdBy: string | null },
): Promise<InviteResponse> {
  const { user } = input;
  if (user.status === 'disabled') throw new AppError(409, 'USER_DISABLED', 'Reative o usuário antes de enviar um convite.');
  if (user.passwordHash) return issueRecoveryLink(core, input);
  const { token, expiresAt } = await core.auth.createUserToken({
    tenantId: user.tenantId,
    userId: user.id,
    kind: 'invite',
    createdBy: input.createdBy,
  });
  const inviteUrl = `${input.baseUrl.replace(/\/$/, '')}/convite/${token}`;
  const theme = await loadTenantTheme(core.db, user.tenantId);
  const clinic = theme.brand.name;
  const vars = { firstName: firstName(user.name), name: user.name, clinic, link: inviteUrl };
  const isStaff = isStaffRole(user.role);

  const waText = isStaff
    ? themeCopy(
        theme,
        'invite.staff.whatsapp',
        'Olá, {firstName}! Você foi convidado(a) para a equipe da {clinic} no app. Crie sua senha neste link: {link}',
        vars,
      )
    : themeCopy(
        theme,
        'invite.patient.whatsapp',
        'Olá, {firstName}! Aqui é da {clinic}. Para acompanhar sua jornada cirúrgica pelo nosso app, crie sua senha neste link: {link}',
        vars,
      );

  let emailed = false;
  if (core.mail.enabled && user.email) {
    try {
      const logoUrl = await resolveEmailLogoUrl(core.branding, user.tenantId, input.baseUrl);
      const mail = inviteEmail(
        { theme, logoUrl },
        { name: user.name, link: inviteUrl, isStaff, validDays: Math.round(INVITE_TTL_MS / 86_400_000) },
      );
      await core.mail.send({ to: user.email, subject: mail.subject, fromName: mail.fromName, text: mail.text, html: mail.html });
      emailed = true;
    } catch (err) {
      core.logger.error({ err, userId: user.id }, 'failed to e-mail invite');
    }
  }

  return { inviteUrl, recovery: false, whatsappUrl: whatsappUrl(user.phone, waText), expiresAt: expiresAt.toISOString(), emailed };
}

/** Validity of a recovery link issued by the team for an already-active account. */
export const RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * "Re-invite" of an account that was already activated = account recovery (SEC-4): a password
 * reset link, never an invite, so accepting it records no consent. With SMTP the link goes only to
 * the account's e-mail and the team never sees it (no silent takeover); without SMTP the team gets
 * the link to deliver it (the only recovery channel then) — accepting it ends every session,
 * notifies the account and is audited with who issued it.
 */
async function issueRecoveryLink(core: CoreContext, input: { user: UserRow; baseUrl: string; createdBy: string | null }): Promise<InviteResponse> {
  const { user } = input;
  const { token, expiresAt } = await core.auth.createUserToken({
    tenantId: user.tenantId,
    userId: user.id,
    kind: 'password_reset',
    createdBy: input.createdBy,
    ttlMs: RECOVERY_TTL_MS,
  });
  const link = `${input.baseUrl.replace(/\/$/, '')}/redefinir-senha/${token}`;
  const theme = await loadTenantTheme(core.db, user.tenantId);
  if (core.mail.enabled && user.email) {
    try {
      const logoUrl = await resolveEmailLogoUrl(core.branding, user.tenantId, input.baseUrl);
      const mail = passwordResetEmail({ theme, logoUrl }, { name: user.name, link, validMinutes: Math.round(RECOVERY_TTL_MS / 60_000) });
      await core.mail.send({ to: user.email, subject: mail.subject, fromName: mail.fromName, text: mail.text, html: mail.html });
      return { inviteUrl: null, recovery: true, whatsappUrl: null, expiresAt: expiresAt.toISOString(), emailed: true };
    } catch (err) {
      core.logger.error({ err, userId: user.id }, 'failed to e-mail recovery link');
    }
  }
  const waText = themeCopy(
    theme,
    'recovery.whatsapp',
    'Olá, {firstName}! Aqui é da {clinic}. Para criar uma nova senha no app, use este link (válido por 24 horas): {link}',
    { firstName: firstName(user.name), name: user.name, clinic: theme.brand.name, link },
  );
  return { inviteUrl: link, recovery: true, whatsappUrl: whatsappUrl(user.phone, waText), expiresAt: expiresAt.toISOString(), emailed: false };
}

export function assertSameTenant(row: UserRow | null, tenantId: string, notFoundMessage: string): asserts row is UserRow {
  if (!row || row.tenantId !== tenantId) throw Errors.notFound(notFoundMessage);
}
