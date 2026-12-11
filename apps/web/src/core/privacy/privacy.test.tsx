import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import InvitePage from '@/pages/auth/Invite';
import { InviteLinkPanel } from '@/pages/common/InviteLinkPanel';
import { renderCore } from '@/test/renderCore';
import { ConsentGate } from './ConsentGate';
import { parseLegalMarkdown } from './LegalMarkdown';

const doc = (kind: 'terms' | 'privacy', version: number) => ({
  kind,
  version,
  textSha256: `sha-${kind}-${version}`,
  publishedAt: '2026-12-01T12:00:00.000Z',
  isDefault: version === 1,
});

describe('LGPD web (SEC-4/SEC-5)', () => {
  it('parses the legal Markdown subset into headings, paragraphs and lists (text only)', () => {
    expect(parseLegalMarkdown('# Título\n\n## Seção\nLinha 1\nlinha 2\n- a\n- b <script>\n\nFim')).toEqual([
      { type: 'h1', text: 'Título' },
      { type: 'h2', text: 'Seção' },
      { type: 'p', text: 'Linha 1 linha 2' },
      { type: 'ul', items: ['a', 'b <script>'] },
      { type: 'p', text: 'Fim' },
    ]);
  });

  it('asks the patient to accept a new document version before showing the app', async () => {
    let accepted: unknown = null;
    const { calls } = renderCore(
      <ConsentGate>
        <p>conteúdo do app</p>
      </ConsentGate>,
      {
        routes: {
          'GET /api/me/consents': { documents: [doc('terms', 2), doc('privacy', 1)], consents: [], pending: ['terms'] },
          'POST /api/me/consents': (init: RequestInit | undefined) => {
            accepted = JSON.parse(String(init?.body));
            return { documents: [doc('terms', 2), doc('privacy', 1)], consents: [], pending: [] };
          },
        },
      },
    );
    expect(await screen.findByRole('heading', { name: 'Atualizamos nossos documentos' })).toBeInTheDocument();
    expect(screen.queryByText('conteúdo do app')).toBeNull();
    expect(screen.getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '/termos');
    expect(screen.queryByRole('link', { name: 'Política de privacidade' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Aceitar e continuar' }));
    expect(await screen.findByText('Para continuar, aceite os termos de uso e a política de privacidade.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Aceitar e continuar' }));
    expect(await screen.findByText('conteúdo do app')).toBeInTheDocument();
    expect(accepted).toEqual({ documents: [{ kind: 'terms', version: 2 }] });
  });

  it('shows no link to the team when a recovery link went only to the patient e-mail', () => {
    renderCore(
      <InviteLinkPanel
        invite={{ inviteUrl: null, recovery: true, whatsappUrl: null, emailed: true, expiresAt: '2026-12-12T12:00:00.000Z' }}
        name="Mariana"
        timeZone="America/Sao_Paulo"
      />,
    );
    return waitFor(() => {
      expect(screen.getByText('Link de recuperação de Mariana')).toBeInTheDocument();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByText(/wa\.me/)).toBeNull();
    });
  });

  it('links the terms and privacy policy on the invite page and sends the versions shown', async () => {
    let body: unknown = null;
    renderCore(<InvitePage />, {
      path: '/convite/abcdefghijklmnop',
      pattern: '/convite/:token',
      routes: {
        'GET /api/auth/invite/abcdefghijklmnop': {
          name: 'Juliana Alves',
          email: 'ju@exemplo.test',
          role: 'patient',
          tenantName: 'Clínica Aurora',
          expiresAt: '2026-12-18T12:00:00.000Z',
          requiresConsent: true,
          documents: [
            { kind: 'terms', version: 3 },
            { kind: 'privacy', version: 1 },
          ],
        },
        'POST /api/auth/invite/abcdefghijklmnop/accept': (init: RequestInit | undefined) => {
          body = JSON.parse(String(init?.body));
          return new Response(JSON.stringify({ error: { code: 'INVITE_INVALID', message: 'x' } }), { status: 404, headers: { 'content-type': 'application/json' } });
        },
      },
    });
    expect(await screen.findByRole('link', { name: 'Ler os termos de uso' })).toHaveAttribute('href', '/termos');
    expect(screen.getByRole('link', { name: 'Ler a política de privacidade' })).toHaveAttribute('href', '/privacidade');
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'senha-forte-1' } });
    fireEvent.change(screen.getByLabelText('Confirme a senha'), { target: { value: 'senha-forte-1' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({ acceptTerms: true, documents: [{ kind: 'terms', version: 3 }, { kind: 'privacy', version: 1 }] });
  });
});
