import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AuthInviteFieldsSlotProps, SlotProps, WebModuleDefinition } from '@/core/modules';
import { renderCore } from '@/test/renderCore';
import AccountPage from '../patient/Account';
import InvitePage from './Invite';

const TOKEN = 'abcdefghijklmnop';

function OptIn({ values, setValue, phoneE164, role, disabled }: AuthInviteFieldsSlotProps) {
  const checked = (values.agenda as { optIn?: boolean } | undefined)?.optIn === true;
  return (
    <label>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => setValue('agenda', e.target.checked ? { optIn: true } : undefined)} />
      Receber avisos no {phoneE164} ({role})
    </label>
  );
}

function AccountSection({ userId, role }: SlotProps['account.sections']) {
  return (
    <section aria-labelledby="conta-extra">
      <h2 id="conta-extra">Seção do módulo</h2>
      <p>
        {userId} · {role}
      </p>
    </section>
  );
}

const fakeModule: WebModuleDefinition = { key: 'agenda', slots: { 'auth.invite.fields': OptIn, 'account.sections': AccountSection } };

describe('core slots for optional module fields', () => {
  it('invite page renders auth.invite.fields and sends the values as extensions', async () => {
    const posted: unknown[] = [];
    renderCore(<InvitePage />, {
      role: 'patient',
      path: `/convite/${TOKEN}`,
      pattern: '/convite/:token',
      modules: [fakeModule],
      routes: {
        [`GET /api/auth/invite/${TOKEN}`]: {
          name: 'Mariana Costa',
          email: 'mariana@exemplo.test',
          role: 'patient',
          tenantName: 'Fadel Clinic',
          expiresAt: '2026-12-20T12:00:00.000Z',
          requiresConsent: false,
          documents: [],
          phoneE164: '+5511988887777',
        },
        [`POST /api/auth/invite/${TOKEN}/accept`]: (init?: RequestInit) => {
          posted.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ error: { code: 'INVITE_INVALID', message: 'Convite inválido.' } }), { status: 404, headers: { 'content-type': 'application/json' } });
        },
      },
    });
    const box = await screen.findByRole('checkbox', { name: 'Receber avisos no +5511988887777 (patient)' });
    fireEvent.click(box);
    const [password, confirm] = screen.getAllByLabelText(/senha/i).filter((el) => el.tagName === 'INPUT');
    fireEvent.change(password!, { target: { value: 'umaSenhaForte123' } });
    fireEvent.change(confirm!, { target: { value: 'umaSenhaForte123' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar|Ativar|Entrar|Continuar/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ password: 'umaSenhaForte123', extensions: { agenda: { optIn: true } } });
  });

  it('account page renders account.sections', async () => {
    renderCore(<AccountPage />, { role: 'patient', path: '/conta', modules: [fakeModule] });
    expect(await screen.findByRole('heading', { name: 'Seção do módulo' })).toBeInTheDocument();
    expect(screen.getByText('u1 · patient')).toBeInTheDocument();
  });
});
