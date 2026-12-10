import { describe, expect, it } from 'vitest';
import { parseThemeSafe } from '@jornada/shared';
import { inviteEmail, passwordResetEmail, resolveEmailLogoUrl } from './templates.js';

const theme = parseThemeSafe({
  brand: { name: 'Clínica Aurora', shortName: 'Aurora', wordmark: { text: 'AURORA', letterSpacing: '0.3em' } },
  colors: { primary: '#1B2A4A', primaryFg: '#FFFFFF', bg: '#F6F4EF' },
  copy: { 'reset.email.subject': 'Nova senha — {clinic}' },
});

describe('branded transactional e-mails', () => {
  it('invite: pt-BR, tenant name/colors, wordmark fallback, link in text and html', () => {
    const mail = inviteEmail({ theme, logoUrl: null }, { name: 'Maria <b>Silva</b>', link: 'https://aurora.test/convite/abc', isStaff: false, validDays: 7 });
    expect(mail.subject).toBe('Seu acesso ao app da Clínica Aurora');
    expect(mail.fromName).toBe('Clínica Aurora');
    expect(mail.text).toContain('Olá, Maria!');
    expect(mail.text).toContain('Criar minha senha: https://aurora.test/convite/abc');
    expect(mail.text).toContain('válido por 7 dias');
    expect(mail.html).toContain('lang="pt-BR"');
    expect(mail.html).toContain('background:#1B2A4A');
    expect(mail.html).toContain('color:#FFFFFF');
    expect(mail.html).toContain('background:#F6F4EF');
    expect(mail.html).toContain('>AURORA</span>');
    expect(mail.html).toContain('href="https://aurora.test/convite/abc"');
    expect(mail.html).not.toContain('<b>');
  });

  it('reset: theme.copy overrides, validity and optional logo', () => {
    const mail = passwordResetEmail({ theme, logoUrl: 'https://aurora.test/api/public/assets/logo?v=1' }, { name: 'João', link: 'https://aurora.test/redefinir-senha/t', validMinutes: 60 });
    expect(mail.subject).toBe('Nova senha — Clínica Aurora');
    expect(mail.text).toContain('válido por 1 hora');
    expect(mail.html).toContain('<img src="https://aurora.test/api/public/assets/logo?v=1" alt="Clínica Aurora"');
    expect(mail.html).toContain('Redefinir senha');
  });

  it('uses the logo only for raster formats and absolute base URLs', async () => {
    const asset = (mime: string) => ({
      assetFiles: async () => new Map([['logo' as const, { file: { id: '0f8e7d6c-5b4a-4321-8000-123456789abc', mime } as never, updatedAt: new Date() }]]),
    });
    expect(await resolveEmailLogoUrl(asset('image/png'), 't', 'https://aurora.test/')).toBe('https://aurora.test/api/public/assets/logo?v=0f8e7d6c5b4a');
    expect(await resolveEmailLogoUrl(asset('image/svg+xml'), 't', 'https://aurora.test')).toBeNull();
    expect(await resolveEmailLogoUrl(asset('image/png'), 't', null)).toBeNull();
  });
});
