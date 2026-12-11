import type { ThemeConfig } from '@jornada/shared';
import type { BrandingService } from '../branding/service.js';
import { fileVersion } from '../branding/service.js';
import { themeCopy } from '../tenancy/theme.js';
import { escapeHtml } from './index.js';

/** A transactional e-mail ready for `Mailer.send` (plus the From display name). */
export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
  /** Clinic brand name, used as the From display name. */
  fromName: string;
}

export interface EmailBranding {
  theme: ThemeConfig;
  /** Absolute URL of a raster logo (PNG/JPEG), or null to render the wordmark text. */
  logoUrl: string | null;
}

/** Logo formats rendered by mainstream e-mail clients (SVG/WebP are not). */
const EMAIL_LOGO_MIME = new Set(['image/png', 'image/jpeg']);

/**
 * Public, cache-busted logo URL of the tenant for e-mails (`<base>/api/public/assets/logo?v=…`),
 * or null when the clinic has no PNG/JPEG logo (the wordmark text is used instead).
 */
export async function resolveEmailLogoUrl(
  branding: Pick<BrandingService, 'assetFiles'>,
  tenantId: string,
  baseUrl: string | null,
): Promise<string | null> {
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return null;
  const assets = await branding.assetFiles(tenantId, ['logo']);
  const logo = assets.get('logo');
  if (!logo || !EMAIL_LOGO_MIME.has(logo.file.mime)) return null;
  return `${baseUrl.replace(/\/$/, '')}/api/public/assets/logo?v=${fileVersion(logo.file.id)}`;
}

export interface EmailLayoutContent {
  /** Hidden preview line shown by inbox lists. */
  preheader: string;
  greeting: string;
  paragraphs: string[];
  action: { label: string; url: string };
  footer: string;
}

function firstFont(stack: string): string {
  return stack.replace(/["<>]/g, '').trim() || 'Arial, Helvetica, sans-serif';
}

/**
 * Branded transactional layout (pt-BR): clinic logo or wordmark, tenant palette (bg, surface,
 * text, primary button with primaryFg), table-based markup with inline styles for e-mail clients.
 * Every dynamic value is HTML-escaped; colors come from the validated theme.
 */
export function renderBrandedEmail(branding: EmailBranding, content: EmailLayoutContent): { html: string; text: string } {
  const { theme, logoUrl } = branding;
  const c = theme.colors;
  const font = escapeHtml(firstFont(theme.typography.fontSans));
  const brandName = escapeHtml(theme.brand.name);
  const wordmark = theme.brand.wordmark;
  const header = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="${brandName}" height="40" style="display:block;height:40px;width:auto;max-width:220px;border:0;outline:none;text-decoration:none">`
    : `<span style="font-size:15px;font-weight:${wordmark.weight};letter-spacing:${escapeHtml(wordmark.letterSpacing)};${wordmark.uppercase ? 'text-transform:uppercase;' : ''}color:${escapeHtml(c.text)}">${escapeHtml(wordmark.text || theme.brand.name)}</span>`;
  const paragraphs = content.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:${escapeHtml(c.text)}">${escapeHtml(p)}</p>`)
    .join('');
  const url = escapeHtml(content.action.url);
  const button = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 16px"><tr><td style="border-radius:999px;background:${escapeHtml(c.primary)}"><a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 28px;border-radius:999px;background:${escapeHtml(c.primary)};color:${escapeHtml(c.primaryFg)};font-family:${font};font-size:15px;font-weight:600;text-decoration:none">${escapeHtml(content.action.label)}</a></td></tr></table>`;
  const fallbackLink = `<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:${escapeHtml(c.textMuted)}">Se o botão não funcionar, copie e cole este endereço no navegador:</p><p style="margin:0 0 16px;font-size:13px;line-height:1.5;word-break:break-all"><a href="${url}" target="_blank" rel="noopener" style="color:${escapeHtml(c.text)}">${url}</a></p>`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${brandName}</title>
</head>
<body style="margin:0;padding:0;background:${escapeHtml(c.bg)};font-family:${font};color:${escapeHtml(c.text)}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${escapeHtml(c.bg)}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 8px 20px">${header}</td></tr>
<tr><td style="background:${escapeHtml(c.surface)};border-radius:20px;border-top:4px solid ${escapeHtml(c.primary)};padding:32px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;font-weight:700;color:${escapeHtml(c.text)}">${escapeHtml(content.greeting)}</h1>
${paragraphs}${button}${fallbackLink}
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:${escapeHtml(c.textMuted)}">${escapeHtml(content.footer)}</p>
</td></tr>
<tr><td style="padding:20px 8px 0;font-size:12px;line-height:1.5;color:${escapeHtml(c.textMuted)}">${brandName} · Mensagem automática, não é preciso responder.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    content.greeting,
    '',
    ...content.paragraphs.flatMap((p) => [p, '']),
    `${content.action.label}: ${content.action.url}`,
    '',
    content.footer,
    '',
    `— ${theme.brand.name}`,
  ].join('\n');
  return { html, text };
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Invite e-mail (patient or staff). Per-tenant overrides in `theme.copy`: `invite.email.subject`,
 * `invite.email.body` (placeholders `{firstName}`, `{name}`, `{clinic}`, `{link}`).
 */
export function inviteEmail(branding: EmailBranding, opts: { name: string; link: string; isStaff: boolean; validDays: number }): RenderedEmail {
  const { theme } = branding;
  const clinic = theme.brand.name;
  const vars = { firstName: firstName(opts.name), name: opts.name, clinic, link: opts.link };
  const subject = themeCopy(theme, 'invite.email.subject', 'Seu acesso ao app da {clinic}', vars);
  const intro = themeCopy(
    theme,
    'invite.email.body',
    opts.isStaff
      ? 'Você foi convidado(a) para acessar o app da equipe da {clinic}. Clique no botão abaixo para criar sua senha.'
      : 'A {clinic} convidou você para acompanhar sua jornada cirúrgica pelo app. Clique no botão abaixo para criar sua senha.',
    vars,
  );
  const footer = `O link é válido por ${opts.validDays} dias. Se você não esperava este convite, ignore este e-mail.`;
  const { html, text } = renderBrandedEmail(branding, {
    preheader: opts.isStaff ? `Crie sua senha para acessar o app da equipe da ${clinic}.` : `Crie sua senha e acompanhe sua jornada com a ${clinic}.`,
    greeting: `Olá, ${vars.firstName}!`,
    paragraphs: [intro],
    action: { label: 'Criar minha senha', url: opts.link },
    footer,
  });
  return { subject, text, html, fromName: clinic };
}

/**
 * Password reset e-mail. Per-tenant overrides in `theme.copy`: `reset.email.subject`,
 * `reset.email.body` (placeholders `{firstName}`, `{name}`, `{clinic}`, `{link}`).
 */
export function passwordResetEmail(branding: EmailBranding, opts: { name: string; link: string; validMinutes: number }): RenderedEmail {
  const { theme } = branding;
  const clinic = theme.brand.name;
  const vars = { firstName: firstName(opts.name), name: opts.name, clinic, link: opts.link };
  const subject = themeCopy(theme, 'reset.email.subject', 'Redefinição de senha — {clinic}', vars);
  const intro = themeCopy(
    theme,
    'reset.email.body',
    'Recebemos um pedido para redefinir a sua senha no app da {clinic}. Clique no botão abaixo para criar uma nova senha.',
    vars,
  );
  const validity = opts.validMinutes % 60 === 0 ? `${opts.validMinutes / 60} hora${opts.validMinutes === 60 ? '' : 's'}` : `${opts.validMinutes} minutos`;
  const footer = `O link é válido por ${validity}. Se você não pediu a redefinição, ignore este e-mail — sua senha continua a mesma.`;
  const { html, text } = renderBrandedEmail(branding, {
    preheader: `Redefina sua senha do app da ${clinic}.`,
    greeting: `Olá, ${vars.firstName}!`,
    paragraphs: [intro],
    action: { label: 'Redefinir senha', url: opts.link },
    footer,
  });
  return { subject, text, html, fromName: clinic };
}

/**
 * Security notice after a password reset. Per-tenant overrides in `theme.copy`:
 * `password_changed.email.subject` (placeholders `{firstName}`, `{name}`, `{clinic}`).
 */
export function passwordChangedEmail(branding: EmailBranding, opts: { name: string; link: string; byTeamLink: boolean }): RenderedEmail {
  const { theme } = branding;
  const clinic = theme.brand.name;
  const vars = { firstName: firstName(opts.name), name: opts.name, clinic };
  const subject = themeCopy(theme, 'password_changed.email.subject', 'Sua senha foi alterada — {clinic}', vars);
  const intro = opts.byTeamLink
    ? `A senha da sua conta no app da ${clinic} foi redefinida por um link de recuperação enviado pela equipe da clínica.`
    : `A senha da sua conta no app da ${clinic} foi redefinida.`;
  const { html, text } = renderBrandedEmail(branding, {
    preheader: `Aviso de segurança da sua conta no app da ${clinic}.`,
    greeting: `Olá, ${vars.firstName}!`,
    paragraphs: [intro, 'Se foi você, nada mais precisa ser feito. Se não foi, fale com a clínica imediatamente.'],
    action: { label: 'Entrar no app', url: opts.link },
    footer: 'Este é um aviso automático de segurança.',
  });
  return { subject, text, html, fromName: clinic };
}
