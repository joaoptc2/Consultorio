import type { FastifyBaseLogger } from 'fastify';
import nodemailer, { type Transporter } from 'nodemailer';
import { maskEmail } from '../logging/index.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Display name for the From header (the clinic brand). The address comes from MAIL_FROM. */
  fromName?: string;
  replyTo?: string;
}

export interface Mailer {
  /** False when SMTP is not configured (messages are only logged). */
  readonly enabled: boolean;
  send(message: MailMessage): Promise<void>;
}

function parseFrom(mailFrom: string | undefined): { name?: string; address: string } {
  const fallback = { address: 'no-reply@localhost' };
  if (!mailFrom) return fallback;
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(mailFrom);
  if (m) return { name: m[1]?.trim() || undefined, address: m[2]!.trim() };
  return { address: mailFrom.trim() };
}

/** Real SMTP mailer (nodemailer) — used when SMTP_URL is set. */
export class SmtpMailer implements Mailer {
  readonly enabled = true;
  private readonly transporter: Transporter;
  private readonly from: { name?: string; address: string };

  constructor(smtpUrl: string, mailFrom: string | undefined, private readonly logger: FastifyBaseLogger) {
    this.transporter = nodemailer.createTransport(smtpUrl);
    this.from = parseFrom(mailFrom);
  }

  async send(message: MailMessage): Promise<void> {
    const name = (message.fromName ?? this.from.name ?? '').replace(/["\r\n<>]/g, '').trim();
    await this.transporter.sendMail({
      from: name ? { name, address: this.from.address } : this.from.address,
      to: message.to,
      subject: message.subject.replace(/[\r\n]/g, ' '),
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    });
    this.logger.info({ to: maskEmail(message.to), subject: message.subject }, 'mail sent');
  }
}

/** No SMTP configured: logs that a message would be sent (without its body, which may contain links). */
export class LogMailer implements Mailer {
  readonly enabled = false;
  constructor(private readonly logger: FastifyBaseLogger) {}
  async send(message: MailMessage): Promise<void> {
    this.logger.info({ to: maskEmail(message.to), subject: message.subject }, 'mail not sent (SMTP_URL not configured)');
  }
}

/** Test double: records messages. `enabled` simulates SMTP configured or not. */
export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(public enabled = true) {}
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
  last(): MailMessage | undefined {
    return this.sent[this.sent.length - 1];
  }
  reset(): void {
    this.sent.length = 0;
  }
}

export function createMailer(env: { SMTP_URL?: string; MAIL_FROM?: string }, logger: FastifyBaseLogger): Mailer {
  return env.SMTP_URL ? new SmtpMailer(env.SMTP_URL, env.MAIL_FROM, logger) : new LogMailer(logger);
}

/** Escapes text for inclusion in simple HTML e-mails. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Minimal, client-safe HTML layout for transactional e-mails. */
export function renderEmailHtml(opts: { title: string; paragraphs: string[]; action?: { label: string; url: string }; footer?: string }): string {
  const ps = opts.paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(p)}</p>`).join('');
  const button = opts.action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(opts.action.url)}" style="background:#2B302E;color:#ffffff;padding:12px 24px;border-radius:999px;text-decoration:none;display:inline-block;font-weight:600">${escapeHtml(opts.action.label)}</a></p><p style="margin:0 0 16px;font-size:13px;color:#6C706E;word-break:break-all">${escapeHtml(opts.action.url)}</p>`
    : '';
  const footer = opts.footer ? `<p style="margin:24px 0 0;font-size:12px;color:#6C706E">${escapeHtml(opts.footer)}</p>` : '';
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#F3F3F1;font-family:Arial,Helvetica,sans-serif;color:#1F2321"><div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px"><h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(opts.title)}</h1>${ps}${button}${footer}</div></body></html>`;
}
