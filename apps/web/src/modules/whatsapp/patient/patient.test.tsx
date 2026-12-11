import type { WhatsAppInviteExtension, WhatsAppMyConsentBody } from '@jornada/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDS, SHA, myConsent } from '../test/fixtures';
import { json, renderWa } from '../test/render';
import { AccountSection } from './AccountSection';
import { HomeConsentCard } from './HomeConsentCard';
import { InviteOptIn } from './InviteOptIn';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

const DISMISS_KEY = `jr.whatsapp.homeCard.dismissed.${IDS.patient}`;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('Conta → WhatsApp (slot account.sections)', () => {
  it('turns notices on with the version and hash of the text shown, and off again', async () => {
    let state = myConsent();
    const { calls } = renderWa(<AccountSection userId={IDS.patient} role="patient" />, {
      role: 'patient',
      routes: {
        'GET /api/m/whatsapp/me/consent': () => state,
        'PUT /api/m/whatsapp/me/consent': (init: RequestInit | undefined) => {
          const body = JSON.parse(String(init?.body)) as WhatsAppMyConsentBody;
          state = myConsent({
            consent: {
              state: body.optIn ? 'opted_in' : 'opted_out',
              phoneE164: '+5511991110003',
              source: 'app',
              updatedAt: '2026-12-11T13:00:00.000Z',
            },
          });
          return state;
        },
      },
    });
    const toggle = await screen.findByRole('switch', { name: /^Receber avisos pelo WhatsApp/ });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    // Clinic number in the patient format (PW8), kept on one line (no-break spaces / word joiner).
    expect(screen.getByText(/pelo número\s\+55\s\(11\)\s4000-⁠1234/)).toBeInTheDocument();
    expect(screen.getByText(/Autorizo a Fadel Clinic/)).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ optIn: true, textVersion: '1', textSha256: SHA });
    expect(await screen.findByText('Pronto! Os avisos também vão chegar no seu WhatsApp.')).toBeInTheDocument();
    expect(screen.getByText(/Ativado para o seu número\s\+55\s\(11\)\s99111-⁠0003/)).toBeInTheDocument();
    expect(screen.getByText('Autorizado em 11/12/2026.')).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(calls.filter((c) => c.method === 'PUT').at(-1)?.body).toEqual({ optIn: false });
    expect(screen.getByText('Você desativou em 11/12/2026.')).toBeInTheDocument();
  });

  it('reloads the text and asks again when the clinic changed it meanwhile', async () => {
    let version = '1';
    const { calls } = renderWa(<AccountSection userId={IDS.patient} role="patient" />, {
      role: 'patient',
      routes: {
        'GET /api/m/whatsapp/me/consent': () => myConsent({ text: { version, text: `Texto versão ${version}.`, sha256: SHA } }),
        'PUT /api/m/whatsapp/me/consent': () => {
          version = '2';
          return json(409, { error: { code: 'WHATSAPP_CONSENT_VERSION_CHANGED', message: 'O texto mudou.' } });
        },
      },
    });
    fireEvent.click(await screen.findByRole('switch', { name: /^Receber avisos pelo WhatsApp/ }));
    expect(await screen.findByText('O texto da autorização foi atualizado. Leia a nova versão e confirme de novo.')).toBeInTheDocument();
    expect(await screen.findByText('Texto versão 2.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Receber avisos pelo WhatsApp/ })).toHaveAttribute('aria-checked', 'false');
    expect(calls.filter((c) => c.method === 'GET' && c.path === '/api/m/whatsapp/me/consent')).toHaveLength(2);
  });

  it('asks for a phone before it can be turned on', async () => {
    renderWa(<AccountSection userId={IDS.patient} role="patient" />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/me/consent': myConsent({ hasPhone: false }) },
    });
    expect(await screen.findByText('Cadastre seu celular em Dados pessoais para ativar.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Receber avisos pelo WhatsApp/ })).toBeDisabled();
  });

  it('renders nothing when the clinic has no connected number', async () => {
    const { calls, container } = renderWa(<AccountSection userId={IDS.patient} role="patient" />, {
      role: 'patient',
      publicSettings: { connected: false, displayPhone: null },
      routes: { 'GET /api/m/whatsapp/me/consent': myConsent() },
    });
    await waitFor(() => expect(calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(container).toBeEmptyDOMElement();
    expect(calls.some((c) => c.path === '/api/m/whatsapp/me/consent')).toBe(false);
  });
});

describe('Home card (patient.homeSections)', () => {
  it('asks once; “Sim, quero receber” records the opt-in and the card goes away', async () => {
    let state = myConsent();
    const { calls } = renderWa(<HomeConsentCard />, {
      role: 'patient',
      routes: {
        'GET /api/m/whatsapp/me/consent': () => state,
        'PUT /api/m/whatsapp/me/consent': () => {
          state = myConsent({
            consent: { state: 'opted_in', phoneE164: '+5511991110003', source: 'app', updatedAt: '2026-12-11T13:00:00.000Z' },
          });
          return state;
        },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Quer receber os avisos também pelo WhatsApp?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, quero receber' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Quer receber os avisos também pelo WhatsApp?' })).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ optIn: true, textVersion: '1', textSha256: SHA });
  });

  it('“Agora não” hides it on this device without recording a decision', async () => {
    const { calls } = renderWa(<HomeConsentCard />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/me/consent': myConsent() },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Agora não' }));
    expect(screen.queryByRole('heading', { name: 'Quer receber os avisos também pelo WhatsApp?' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(DISMISS_KEY)).toBe('1');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('stays hidden after a decision, without a phone or once dismissed', async () => {
    const decided = renderWa(<HomeConsentCard />, {
      role: 'patient',
      routes: {
        'GET /api/m/whatsapp/me/consent': myConsent({
          consent: { state: 'opted_out', phoneE164: '+5511991110003', source: 'app', updatedAt: '2026-12-01T13:00:00.000Z' },
        }),
      },
    });
    await waitFor(() => expect(decided.calls.some((c) => c.path === '/api/m/whatsapp/me/consent')).toBe(true));
    expect(decided.container).toBeEmptyDOMElement();
    decided.unmount();

    const noPhone = renderWa(<HomeConsentCard />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/me/consent': myConsent({ hasPhone: false }) },
    });
    await waitFor(() => expect(noPhone.calls.some((c) => c.path === '/api/m/whatsapp/me/consent')).toBe(true));
    expect(noPhone.container).toBeEmptyDOMElement();
    noPhone.unmount();

    window.localStorage.setItem(DISMISS_KEY, '1');
    const dismissed = renderWa(<HomeConsentCard />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/me/consent': myConsent() },
    });
    await waitFor(() => expect(dismissed.calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(dismissed.container).toBeEmptyDOMElement();
    expect(dismissed.calls.some((c) => c.path === '/api/m/whatsapp/me/consent')).toBe(false);
  });
});

describe('Invite opt-in (slot auth.invite.fields)', () => {
  function Harness({ phoneE164, role = 'patient' }: { phoneE164: string | null; role?: 'patient' | 'staff' }) {
    const [values, setValues] = useState<Record<string, unknown>>({});
    return (
      <>
        <InviteOptIn
          role={role}
          phoneE164={phoneE164}
          values={values}
          disabled={false}
          setValue={(key, value) =>
            setValues((current) => {
              const next = { ...current };
              if (value === undefined) delete next[key];
              else next[key] = value;
              return next;
            })
          }
        />
        <output data-testid="values">{JSON.stringify(values)}</output>
      </>
    );
  }

  const publicText = { available: true, text: { version: '1', text: 'Autorizo a Fadel Clinic a me enviar mensagens.', sha256: SHA } };

  it('starts unchecked and carries the text version and hash when checked', async () => {
    renderWa(<Harness phoneE164="+5511991110003" />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/public/consent-text': publicText },
    });
    const box = await screen.findByRole('checkbox', { name: /Quero receber avisos pelo WhatsApp \(opcional\)/ });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/no número\s\+55\s\(11\)\s99111-⁠0003/)).toBeInTheDocument();
    expect(screen.getByTestId('values')).toHaveTextContent('{}');

    fireEvent.click(box);
    expect(box).toBeChecked();
    const expected: WhatsAppInviteExtension = { optIn: true, textVersion: '1', textSha256: SHA };
    expect(JSON.parse(screen.getByTestId('values').textContent ?? '{}')).toEqual({ whatsapp: expected });

    fireEvent.click(box);
    expect(screen.getByTestId('values')).toHaveTextContent('{}');
  });

  it('is not offered without a phone, to the team, or while the number is not connected', async () => {
    const noPhone = renderWa(<Harness phoneE164={null} />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/public/consent-text': publicText },
    });
    await waitFor(() => expect(noPhone.calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    noPhone.unmount();

    const team = renderWa(<Harness phoneE164="+5511991110003" role="staff" />, {
      role: 'patient',
      routes: { 'GET /api/m/whatsapp/public/consent-text': publicText },
    });
    await waitFor(() => expect(team.calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    team.unmount();

    const off = renderWa(<Harness phoneE164="+5511991110003" />, {
      role: 'patient',
      publicSettings: { connected: false, displayPhone: null },
      routes: { 'GET /api/m/whatsapp/public/consent-text': publicText },
    });
    await waitFor(() => expect(off.calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(off.calls.some((c) => c.path === '/api/m/whatsapp/public/consent-text')).toBe(false);
  });
});
