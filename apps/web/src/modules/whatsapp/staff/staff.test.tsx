import { WHATSAPP_SOCKET_EVENTS, type WhatsAppConsentHistoryResponse } from '@jornada/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { whatsappWebModule } from '../index';
import { IDS, conversation, patientStatus, unmatched } from '../test/fixtures';
import { STAFF_PERMISSIONS, type SocketHandlers, emitTo, json, renderWa } from '../test/render';
import { AppointmentReminder } from './AppointmentReminder';
import { ConsentAction } from './ConsentAction';
import { ConsentBadge } from './ConsentBadge';
import { ThreadBanner } from './ThreadBanner';
import UnmatchedPage from './UnmatchedPage';

const socket = vi.hoisted(() => ({ handlers: new Map() as SocketHandlers }));
vi.mock('@/core/realtime', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    emitSocket: () => undefined,
    useSocketEvent: (event: string, handler: (payload: unknown) => void) => {
      const ref = useRef(handler);
      ref.current = handler;
      useEffect(() => {
        const fn = (payload: unknown) => ref.current(payload);
        if (!socket.handlers.has(event)) socket.handlers.set(event, new Set());
        socket.handlers.get(event)!.add(fn);
        return () => void socket.handlers.get(event)?.delete(fn);
      }, [event]);
    },
  };
});

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  socket.handlers.clear();
  localStorage.clear();
});

const STATUS_PATH = `/api/m/whatsapp/patients/${IDS.patient}`;

describe('chat.thread.banner (ThreadBanner)', () => {
  it('shows until when the 24 h window is open and where the reply goes', async () => {
    const expiresAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const status = patientStatus({ window: { open: true, expiresAt }, freeTextBlockedReason: null });
    const conv = conversation();
    function Harness() {
      const [appOnly, setAppOnly] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setAppOnly(true)}>
            só pelo app
          </button>
          <ThreadBanner conversation={conv} patient={conv.patient} appOnly={appOnly} />
        </>
      );
    }
    renderWa(<Harness />, { routes: { [`GET ${STATUS_PATH}`]: status } });
    expect(await screen.findByText(/^Janela do WhatsApp aberta até/)).toBeInTheDocument();
    expect(screen.getByText(/Responder pelo WhatsApp/)).toBeInTheDocument();
    expect(screen.getByText('WhatsApp autorizado')).toBeInTheDocument();
    // The chat composer switched to “Responder só pelo app”.
    fireEvent.click(screen.getByRole('button', { name: 'só pelo app' }));
    expect(await screen.findByText(/Responder pelo app/)).toBeInTheDocument();
  });

  it('outside the window offers approved templates with a live preview and sends the appointment reminder', async () => {
    const conv = conversation();
    const { calls } = renderWa(<ThreadBanner conversation={conv} patient={conv.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: patientStatus(),
        [`POST ${STATUS_PATH}/templates/send`]: () => json(202, { chatMessageId: null, status: 'queued' }),
      },
    });
    expect(await screen.findByText('Fora da janela de 24h — a mensagem vai pelo app.')).toBeInTheDocument();
    expect(screen.getByText('Envie um modelo aprovado para retomar pelo WhatsApp.')).toBeInTheDocument();
    // Contrast: the tone colours only the background/icon; the text is `text`, never faded.
    const banner = screen.getByRole('status');
    expect(banner.className).toContain('bg-warning-soft');
    expect(banner.className).toContain('text-text');
    expect(banner.className).not.toMatch(/\btext-warning\b/);
    expect(banner.querySelector('.opacity-90')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar modelo' }));

    const dialog = await screen.findByRole('dialog', { name: 'Enviar modelo aprovado' });
    expect(within(dialog).getByText(/Olá, Carla. A equipe da Minha Clínica respondeu/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText(/Lembrete de compromisso/));
    expect(within(dialog).getByLabelText('Compromisso')).toBeInTheDocument();
    expect(within(dialog).getByText(/compromisso em 17\/12 às 14:30/)).toBeInTheDocument();
    expect(within(dialog).getByText('Confirmar presença')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar pelo WhatsApp' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/templates/send'))).toBe(true));
    const sent = calls.find((c) => c.method === 'POST' && c.path.endsWith('/templates/send'))!;
    expect(sent.body).toEqual({ key: 'jr_lembrete_compromisso', params: { appointmentId: IDS.appointment } });
    expect(await screen.findByText('Modelo enviado')).toBeInTheDocument();
  });

  it('blocks templates without consent and offers to record it', async () => {
    const conv = conversation();
    renderWa(<ThreadBanner conversation={conv} patient={conv.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: patientStatus({
          consent: { state: 'none', phoneE164: '+5511991110003', source: null, updatedAt: null },
          templateBlockedReason: 'consent_required',
        }),
        [`GET ${STATUS_PATH}/consents`]: { consent: { state: 'none', phoneE164: '+5511991110003', source: null, updatedAt: null }, items: [] },
        'GET /api/m/whatsapp/public/consent-text': { available: true, text: { version: '1', text: 'Texto', sha256: 'a'.repeat(64) } },
      },
    });
    expect(await screen.findByText('WhatsApp sem autorização')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar modelo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Enviar modelo aprovado' });
    expect(within(dialog).getByText('Falta a autorização do paciente')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Enviar pelo WhatsApp' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    fireEvent.click(screen.getByRole('button', { name: 'Registrar consentimento' }));
    expect(await screen.findByRole('dialog', { name: 'WhatsApp do paciente' })).toBeInTheDocument();
  });

  it('explains opt-outs and stays silent for app conversations without authorization', async () => {
    const conv = conversation();
    renderWa(<ThreadBanner conversation={conv} patient={conv.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: patientStatus({
          consent: { state: 'opted_out', phoneE164: '+5511991110003', source: 'whatsapp_keyword', updatedAt: '2026-12-05T13:00:00.000Z' },
          freeTextBlockedReason: 'opted_out',
          templateBlockedReason: 'consent_required',
        }),
      },
    });
    expect(await screen.findByText('O paciente pediu para não receber mensagens pelo WhatsApp.')).toBeInTheDocument();
    expect(screen.getByText('Desde 5 dez. As respostas vão só pelo app.')).toBeInTheDocument();
    expect(screen.getByText('Saiu do WhatsApp')).toBeInTheDocument();
  });

  it('app conversations: nothing without authorization, a template shortcut with it', async () => {
    const appConv = conversation({ channel: 'app' });
    const view = renderWa(<ThreadBanner conversation={appConv} patient={appConv.patient} />, {
      routes: { [`GET ${STATUS_PATH}`]: patientStatus({ consent: { state: 'none', phoneE164: null, source: null, updatedAt: null }, templateBlockedReason: 'consent_required' }) },
    });
    await waitFor(() => expect(view.calls.some((c) => c.path === STATUS_PATH)).toBe(true));
    expect(screen.queryByRole('status')).toBeNull();
    view.unmount();

    renderWa(<ThreadBanner conversation={appConv} patient={appConv.patient} />, { routes: { [`GET ${STATUS_PATH}`]: patientStatus() } });
    expect(await screen.findByText('Conversa pelo app.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar modelo' })).toBeInTheDocument();
  });

  it('PW5: on small screens hints and consent stay behind a “details” toggle; the template action stays visible', async () => {
    const expiresAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const conv = conversation();
    renderWa(<ThreadBanner conversation={conv} patient={conv.patient} />, {
      routes: { [`GET ${STATUS_PATH}`]: patientStatus({ window: { open: true, expiresAt }, freeTextBlockedReason: null }) },
    });
    await screen.findByText(/^Janela do WhatsApp aberta até/);
    const toggle = screen.getByRole('button', { name: 'Ver detalhes do WhatsApp' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.className).toMatch(/\bsm:hidden\b/);
    const hint = screen.getByText(/Responder pelo WhatsApp/);
    const chip = screen.getByText('WhatsApp autorizado');
    // Collapsed on phones (hidden) but always shown from `sm` up: no information is lost.
    expect(hint.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(hint.className).toMatch(/\bsm:block\b/);
    expect(chip.closest('[data-banner-details]')!.className).toMatch(/(^|\s)hidden(\s|$)/);
    for (const id of toggle.getAttribute('aria-controls')!.split(' ')) expect(document.getElementById(id)).not.toBeNull();
    expect(screen.getByRole('button', { name: /Enviar modelo/ }).className).not.toMatch(/(^|\s)hidden(\s|$)/);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Ocultar detalhes do WhatsApp' })).toBe(toggle);
    expect(hint.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(chip.closest('[data-banner-details]')!.className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });

  it('refreshes when the patient writes on WhatsApp (whatsapp:contact)', async () => {
    let open = false;
    const conv = conversation();
    renderWa(<ThreadBanner conversation={conv} patient={conv.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: () =>
          open ? patientStatus({ window: { open: true, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, freeTextBlockedReason: null }) : patientStatus(),
      },
    });
    expect(await screen.findByText('Fora da janela de 24h — a mensagem vai pelo app.')).toBeInTheDocument();
    open = true;
    act(() => emitTo(socket.handlers, WHATSAPP_SOCKET_EVENTS.contact, { patientId: IDS.patient, lastInboundAt: new Date().toISOString(), windowExpiresAt: null }));
    expect(await screen.findByText(/^Janela do WhatsApp aberta até/)).toBeInTheDocument();
  });
});

describe('patient.header.badges / patient.actions (consent)', () => {
  it('shows the consent badge only while the number is connected', async () => {
    renderWa(<ConsentBadge patientId={IDS.patient} />, { routes: { [`GET ${STATUS_PATH}`]: patientStatus() } });
    expect(await screen.findByText('WhatsApp autorizado')).toBeInTheDocument();
  });

  it('renders nothing (and asks nothing) when the clinic is not connected', async () => {
    const { calls } = renderWa(<ConsentBadge patientId={IDS.patient} />, { publicSettings: { connected: false, displayPhone: null } });
    await waitFor(() => expect(calls.some((c) => c.path === '/api/auth/me')).toBe(true));
    expect(calls.some((c) => c.path === STATUS_PATH)).toBe(false);
    expect(screen.queryByText(/WhatsApp/)).toBeNull();
  });

  it('records a staff consent with a mandatory note', async () => {
    let history: WhatsAppConsentHistoryResponse = { consent: { state: 'none', phoneE164: '+5511991110003', source: null, updatedAt: null }, items: [] };
    const { calls } = renderWa(<ConsentAction patientId={IDS.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: patientStatus({ consent: history.consent, templateBlockedReason: 'consent_required' }),
        [`GET ${STATUS_PATH}/consents`]: () => history,
        [`POST ${STATUS_PATH}/consent`]: () => {
          history = {
            consent: { state: 'opted_in', phoneE164: '+5511991110003', source: 'staff', updatedAt: new Date().toISOString() },
            items: [
              {
                id: IDS.record,
                action: 'opt_in',
                source: 'staff',
                phoneE164: '+5511991110003',
                textVersion: '1',
                method: 'paper',
                note: 'Termo assinado na consulta',
                recordedBy: { id: IDS.ana, name: 'Ana Ribeiro' },
                createdAt: new Date().toISOString(),
              },
            ],
          };
          return history;
        },
        'GET /api/m/whatsapp/public/consent-text': { available: true, text: { version: '1', text: 'Autorizo a Fadel Clinic…', sha256: 'a'.repeat(64) } },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Registrar consentimento WhatsApp' }));
    const dialog = await screen.findByRole('dialog', { name: 'WhatsApp do paciente' });
    expect(await within(dialog).findByText('Nenhum registro ainda.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Texto de autorização \(versão 1\)/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar autorização' }));
    expect(await within(dialog).findByText('Descreva como o consentimento foi obtido')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText('Como foi obtido'), { target: { value: 'paper' } });
    fireEvent.change(within(dialog).getByLabelText('Observação'), { target: { value: 'Termo assinado na consulta' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar autorização' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ action: 'opt_in', method: 'paper', note: 'Termo assinado na consulta' }));
    expect(await within(dialog).findByText('“Termo assinado na consulta”')).toBeInTheDocument();
    expect(within(dialog).getByText('WhatsApp autorizado')).toBeInTheDocument();
  });

  it('sends the app invite as the jr_convite template (only with invite permission), showing the API refusal as is', async () => {
    const consent = { state: 'opted_in' as const, phoneE164: '+5511991110003', source: 'app' as const, updatedAt: '2026-12-01T13:00:00.000Z' };
    let attempt = 0;
    const routes = {
      // The API says the invite can go out; the send itself may still be refused (shown as is).
      [`GET ${STATUS_PATH}`]: patientStatus({ inviteAvailable: true }),
      [`GET ${STATUS_PATH}/consents`]: { consent, items: [] },
      [`POST ${STATUS_PATH}/invite`]: () => {
        attempt += 1;
        return attempt === 1
          ? json(409, { error: { code: 'WHATSAPP_INVITE_DISABLED', message: 'O envio de convites pelo WhatsApp está desligado nas configurações.' } })
          : json(202, { status: 'queued', expiresAt: '2026-12-18T13:00:00.000Z' });
      },
    };
    // Without `patients.invite` there is no invite button.
    const view = renderWa(<ConsentAction patientId={IDS.patient} />, { routes });
    fireEvent.click(await screen.findByRole('button', { name: 'Consentimento WhatsApp' }));
    let dialog = await screen.findByRole('dialog', { name: 'WhatsApp do paciente' });
    await within(dialog).findByRole('button', { name: 'Revogar autorização' });
    expect(within(dialog).queryByRole('button', { name: 'Enviar convite' })).toBeNull();
    view.unmount();

    const { calls } = renderWa(<ConsentAction patientId={IDS.patient} />, { routes, permissions: [...STAFF_PERMISSIONS, 'patients.invite'] });
    fireEvent.click(await screen.findByRole('button', { name: 'Consentimento WhatsApp' }));
    dialog = await screen.findByRole('dialog', { name: 'WhatsApp do paciente' });
    expect(within(dialog).getByRole('heading', { name: 'Convite do app pelo WhatsApp' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar convite' }));
    expect(await screen.findByText('O envio de convites pelo WhatsApp está desligado nas configurações.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar convite' }));
    expect(await screen.findByText('Convite enviado pelo WhatsApp')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST' && c.path === `${STATUS_PATH}/invite`)).toHaveLength(2);
  });

  it('PW7: shows the invite block only when the server says inviteAvailable: true', async () => {
    const consent = { state: 'opted_in' as const, phoneE164: '+5511991110003', source: 'app' as const, updatedAt: '2026-12-01T13:00:00.000Z' };
    const permissions = [...STAFF_PERMISSIONS, 'patients.invite' as const];
    const routesWith = (inviteAvailable: boolean | undefined) => ({
      [`GET ${STATUS_PATH}`]: patientStatus(inviteAvailable === undefined ? {} : { inviteAvailable }),
      [`GET ${STATUS_PATH}/consents`]: { consent, items: [] },
    });
    for (const [inviteAvailable, visible] of [[false, false], [true, true], [undefined, false]] as const) {
      const view = renderWa(<ConsentAction patientId={IDS.patient} />, { routes: routesWith(inviteAvailable), permissions });
      fireEvent.click(await screen.findByRole('button', { name: 'Consentimento WhatsApp' }));
      const dialog = await screen.findByRole('dialog', { name: 'WhatsApp do paciente' });
      await within(dialog).findByRole('button', { name: 'Revogar autorização' });
      expect(within(dialog).queryByRole('button', { name: 'Enviar convite' }) !== null).toBe(visible);
      view.unmount();
    }
  });

  it('revokes an existing consent', async () => {
    const consent = { state: 'opted_in' as const, phoneE164: '+5511991110003', source: 'app' as const, updatedAt: '2026-12-01T13:00:00.000Z' };
    const { calls } = renderWa(<ConsentAction patientId={IDS.patient} />, {
      routes: {
        [`GET ${STATUS_PATH}`]: patientStatus(),
        [`GET ${STATUS_PATH}/consents`]: { consent, items: [] },
        [`POST ${STATUS_PATH}/consent`]: { consent: { ...consent, state: 'opted_out', source: 'staff' }, items: [] },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Consentimento WhatsApp' }));
    const dialog = await screen.findByRole('dialog', { name: 'WhatsApp do paciente' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Revogar autorização' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Revogar' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ action: 'opt_out', method: 'verbal' }));
    expect(await screen.findByText('Autorização revogada')).toBeInTheDocument();
  });
});

describe('agenda.appointment.reminder (AppointmentReminder)', () => {
  const fallback = <button type="button">Enviar lembrete pelo WhatsApp (wa.me)</button>;

  it('sends the reminder as an approved template and records it', async () => {
    const onReminded = vi.fn();
    const { calls } = renderWa(
      <AppointmentReminder
        appointmentId={IDS.appointment}
        patientId={IDS.patient}
        patientName="Carla Mendes"
        whatsappUrl="https://wa.me/5511991110003?text=oi"
        fallback={fallback}
        onReminded={onReminded}
      />,
      {
        routes: {
          [`GET ${STATUS_PATH}`]: patientStatus(),
          [`POST ${STATUS_PATH}/templates/send`]: () => json(202, { chatMessageId: null, status: 'queued' }),
        },
      },
    );
    const button = await screen.findByRole('button', { name: 'Enviar lembrete pelo WhatsApp' });
    expect(screen.getByRole('link', { name: 'Abrir no meu WhatsApp' })).toHaveAttribute('href', 'https://wa.me/5511991110003?text=oi');
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Enviar modelo aprovado' });
    expect(within(dialog).getByLabelText(/Lembrete de compromisso/)).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar pelo WhatsApp' }));
    await waitFor(() => expect(onReminded).toHaveBeenCalledTimes(1));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ key: 'jr_lembrete_compromisso', params: { appointmentId: IDS.appointment } });
  });

  it('keeps the wa.me fallback without consent', async () => {
    const { calls } = renderWa(
      <AppointmentReminder appointmentId={IDS.appointment} patientId={IDS.patient} patientName="Carla" whatsappUrl={null} fallback={fallback} onReminded={() => {}} />,
      { routes: { [`GET ${STATUS_PATH}`]: patientStatus({ templateBlockedReason: 'consent_required' }) } },
    );
    await waitFor(() => expect(calls.some((c) => c.path === STATUS_PATH)).toBe(true));
    expect(await screen.findByRole('button', { name: 'Enviar lembrete pelo WhatsApp (wa.me)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar lembrete pelo WhatsApp' })).toBeNull();
  });
});

describe('unmatched queue', () => {
  it('lists numbers, links one to a patient and ignores another', async () => {
    let items = [unmatched(), unmatched({ id: IDS.other, profileName: null, phoneE164: '+5511977776666', waId: '5511977776666', preview: 'Promoção!' })];
    const { calls } = renderWa(<UnmatchedPage />, {
      routes: {
        'GET /api/m/whatsapp/unmatched': () => ({ items, openCount: items.length }),
        'GET /api/patients/phone-lookup': { phoneE164: '+5511988887777', duplicates: [] },
        'GET /api/patients': {
          items: [{ id: IDS.patient, name: 'Paula Souza Lima', email: 'paula@x.com', phone: '11988887777', status: 'active', avatarUrl: null, lastLoginAt: null, createdAt: '2026-12-01T00:00:00.000Z' }],
          total: 1,
          page: 1,
          pageSize: 8,
        },
        [`POST /api/m/whatsapp/unmatched/${IDS.unmatched}/link`]: () => {
          items = items.filter((i) => i.id !== IDS.unmatched);
          return { item: unmatched({ status: 'linked' }), replayed: 2, conversationId: IDS.conversation };
        },
        [`POST /api/m/whatsapp/unmatched/${IDS.other}/ignore`]: () => {
          items = items.filter((i) => i.id !== IDS.other);
          return { item: unmatched({ id: IDS.other, status: 'ignored' }) };
        },
      },
    });

    const paula = (await screen.findByText('Paula Souza')).closest('li')!;
    expect(within(paula).getByText('Oi, gostaria de marcar uma avaliação')).toBeInTheDocument();
    expect(within(paula).getByText('2 mensagens')).toBeInTheDocument();
    const create = within(paula).getByRole('link', { name: 'Cadastrar paciente' });
    expect(create.getAttribute('href')).toBe('/painel/pacientes?novo=1&telefone=%2B5511988887777&nome=Paula+Souza');

    fireEvent.click(within(paula).getByRole('button', { name: 'Vincular a paciente' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vincular número a um paciente' });
    fireEvent.change(within(dialog).getByLabelText('Buscar paciente'), { target: { value: 'Paula' } });
    fireEvent.click(await within(dialog).findByRole('option', { name: /Paula Souza Lima/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vincular a Paula Souza Lima' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/link'))?.body).toEqual({ patientId: IDS.patient }));
    expect(await screen.findByText('Número vinculado a Paula Souza Lima')).toBeInTheDocument();
    expect(screen.getByText('2 mensagens entregues na conversa.')).toBeInTheDocument();

    const unknown = (await screen.findByText('Sem nome no WhatsApp')).closest('li')!;
    fireEvent.click(within(unknown).getByRole('button', { name: 'Ignorar' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Ignorar este número?' })).getByRole('button', { name: 'Ignorar' }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/ignore'))).toBe(true));
    expect(await screen.findByText('Nenhum número aguardando')).toBeInTheDocument();
  });

  it('keeps the nav badge live through whatsapp:unmatched', async () => {
    const useBadge = whatsappWebModule.staff!.nav![0]!.useBadge!;
    function Badge() {
      return <span data-testid="badge">{useBadge() ?? 'none'}</span>;
    }
    renderWa(<Badge />, { routes: { 'GET /api/m/whatsapp/unmatched/count': { count: 2 } } });
    await waitFor(() => expect(screen.getByTestId('badge').textContent).toBe('2'));
    act(() => emitTo(socket.handlers, WHATSAPP_SOCKET_EVENTS.unmatched, { change: 'created', item: unmatched(), openCount: 3 }));
    await waitFor(() => expect(screen.getByTestId('badge').textContent).toBe('3'));
  });
});
