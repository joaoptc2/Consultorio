import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDS, googleStatus, samir, samuel } from '../test/fixtures';
import { renderAgenda } from '../test/render';
import { GooglePrivacyCard } from './GooglePrivacyCard';
import { GoogleSection } from './GoogleSection';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  vi.unstubAllGlobals();
});

const A = '/api/m/agenda';
const CONNECTION = '77777777-7777-4777-8777-777777777777';

describe('GoogleSection', () => {
  it('explains when the server has no Google credentials', async () => {
    renderAgenda(<GoogleSection mode="admin" />, { role: 'admin', routes: { [`GET ${A}/google/status`]: googleStatus() } });
    expect(await screen.findByText('Google Agenda não configurado')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conectar conta Google' })).not.toBeInTheDocument();
  });

  it('maps a professional to a calendar of a connected account', async () => {
    const status = googleStatus({
      configured: true,
      overall: 'not_connected',
      connections: [
        { id: CONNECTION, googleEmail: 'agenda@fadel.demo', status: 'active', lastError: null, owner: { id: 'u1', name: 'Admin' }, canManage: true, createdAt: '2026-12-01T12:00:00.000Z' },
      ],
    });
    const { calls } = renderAgenda(<GoogleSection mode="admin" />, {
      role: 'admin',
      routes: {
        [`GET ${A}/google/status`]: status,
        [`GET ${A}/professionals`]: { items: [samir, samuel] },
        [`GET ${A}/google/connections/${CONNECTION}/calendars`]: {
          items: [
            { id: 'primary-cal', name: 'agenda@fadel.demo', primary: true, accessRole: 'owner', timeZone: 'America/Sao_Paulo', linkedProfessionalId: null },
            { id: 'samir-cal', name: 'Cirurgias Dr. Samir', primary: false, accessRole: 'owner', timeZone: 'America/Sao_Paulo', linkedProfessionalId: null },
          ],
        },
        [`PUT ${A}/google/links`]: { ...status, overall: 'syncing' },
      },
    });
    expect(await screen.findByText('Não conectado')).toBeInTheDocument();
    expect(screen.getByText('agenda@fadel.demo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conectar conta Google' })).toBeInTheDocument();

    const select = await screen.findByLabelText('Agenda de cada profissional: Dr. Samir Fádels');
    await waitFor(() => expect(select).not.toBeDisabled());
    expect(within(select).getByRole('option', { name: 'agenda@fadel.demo (principal)' })).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Salvar agendas' });
    expect(save).toBeDisabled();

    fireEvent.change(select, { target: { value: `${CONNECTION}::samir-cal` } });
    expect(await screen.findByText('Bloquear horários ocupados no Google')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      links: [{ professionalId: IDS.samir, connectionId: CONNECTION, calendarId: 'samir-cal', calendarName: 'Cirurgias Dr. Samir', importExternal: true }],
    });
    expect(await screen.findByText('Agendas salvas. A sincronização começou.')).toBeInTheDocument();
  });
});

describe('GooglePrivacyCard (SEC-6)', () => {
  it('a mode with patient data can only be saved after accepting the LGPD notice', async () => {
    const { calls } = renderAgenda(<GooglePrivacyCard />, {
      role: 'admin',
      routes: {
        [`GET ${A}/google/status`]: googleStatus(),
        [`PUT ${A}/google/privacy`]: googleStatus({
          privacy: 'name_and_type',
          privacyRequested: 'name_and_type',
          privacyAck: { mode: 'name_and_type', userId: 'u1', userName: 'Marta Siqueira', at: '2026-12-10T12:00:00.000Z', noticeVersion: 1 },
        }),
      },
    });
    const typeOnly = await screen.findByRole('radio', { name: /Só o tipo/ });
    expect(typeOnly).toBeChecked();
    const save = screen.getByRole('button', { name: 'Salvar privacidade' });
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: /Nome e tipo/ }));
    expect(screen.getByText('Aviso de privacidade (LGPD)')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Li o aviso e autorizo/ }));
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ mode: 'name_and_type', acknowledged: true });
    expect(await screen.findByText(/Confirmado por Marta Siqueira/)).toBeInTheDocument();
  });

  it('warns when a mode chosen elsewhere was never acknowledged (Google gets only the type)', async () => {
    renderAgenda(<GooglePrivacyCard />, { role: 'admin', routes: { [`GET ${A}/google/status`]: googleStatus({ privacyRequested: 'full', privacy: 'type_only' }) } });
    expect(await screen.findByText('Aguardando confirmação')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Completo/ })).toBeChecked();
  });
});
