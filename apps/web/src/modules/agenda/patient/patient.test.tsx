import type { AgendaPatientAppointmentsResponse } from '@jornada/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDS, patientAppointment, patientSurgery } from '../test/fixtures';
import { journeyStub, renderAgenda } from '../test/render';
import { NextAppointmentHomeSection, homeAppointment } from './NextAppointmentHomeSection';
import PatientAgendaPage from './PatientAgendaPage';
import { preferredPeriodsText } from './RescheduleSheet';

const socket = { handlers: new Map<string, Set<(payload: unknown) => void>>() };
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
  vi.unstubAllGlobals();
});

const LIST = 'GET /api/m/agenda/me/appointments';
const list = (): AgendaPatientAppointmentsResponse => ({ upcoming: [patientAppointment(), patientSurgery], recent: [] });

describe('PatientAgendaPage (prototype 4)', () => {
  it('lists upcoming appointments with the prototype lines', async () => {
    renderAgenda(<PatientAgendaPage />, { role: 'patient', permissions: ['agenda.self'], routes: { [LIST]: list() } });
    expect(await screen.findByRole('heading', { name: 'Minha agenda' })).toBeInTheDocument();
    const first = (await screen.findByRole('article', { name: 'Avaliação anestésica' })) as HTMLElement;
    expect(within(first).getByText('Sábado, 10:00 · 30 min')).toBeInTheDocument();
    expect(within(first).getByText('Fadel Clinic')).toBeInTheDocument();
    expect(within(first).getByText('Aguardando confirmação')).toBeInTheDocument();
    expect(within(first).getByRole('link', { name: 'Adicionar ao calendário' })).toHaveAttribute('href', `/api/m/agenda/me/appointments/${IDS.apptConsult}/ics`);

    const surgery = screen.getByRole('article', { name: 'Cirurgia · Mastopexia com prótese' });
    expect(within(surgery).getByText('Quinta, internação às 06:00')).toBeInTheDocument();
    expect(within(surgery).getByText('Confirmado')).toBeInTheDocument();
    expect(within(surgery).queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument();
    expect(within(surgery).getByRole('button', { name: 'Remarcar' })).toBeInTheDocument();
  });

  it('confirms optimistically', async () => {
    let release: (value: unknown) => void = () => undefined;
    const { calls } = renderAgenda(<PatientAgendaPage />, {
      role: 'patient',
      permissions: ['agenda.self'],
      routes: {
        [LIST]: list(),
        [`POST /api/m/agenda/me/appointments/${IDS.apptConsult}/confirm`]: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      },
    });
    const card = (await screen.findByRole('article', { name: 'Avaliação anestésica' })) as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Confirmar' }));
    // The badge flips before the server answers.
    await waitFor(() => expect(within(card).getByText('Confirmado')).toBeInTheDocument());
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/confirm'))).toBe(true);
    await act(async () => release(patientAppointment({ status: 'confirmed', canConfirm: false, confirmedAt: new Date().toISOString() })));
    expect(await screen.findByText('Presença confirmada. Até lá!')).toBeInTheDocument();
  });

  it('rolls the optimistic confirmation back on error', async () => {
    renderAgenda(<PatientAgendaPage />, {
      role: 'patient',
      permissions: ['agenda.self'],
      routes: {
        [LIST]: list(),
        [`POST /api/m/agenda/me/appointments/${IDS.apptConsult}/confirm`]: () =>
          new Response(JSON.stringify({ error: { code: 'AGENDA_INVALID_STATUS', message: 'Este compromisso não aguarda confirmação.' } }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          }),
      },
    });
    const card = (await screen.findByRole('article', { name: 'Avaliação anestésica' })) as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Não foi possível confirmar')).toBeInTheDocument();
    expect(within(card).getByText('Aguardando confirmação')).toBeInTheDocument();
  });

  it('sends a reschedule request with message and preferred periods', async () => {
    const { calls } = renderAgenda(<PatientAgendaPage />, {
      role: 'patient',
      permissions: ['agenda.self'],
      routes: {
        [LIST]: list(),
        [`POST /api/m/agenda/me/appointments/${IDS.apptSurgery}/reschedule`]: () =>
          ({ ...patientSurgery, status: 'reschedule_requested', rescheduleRequest: { id: IDS.apptBlock, message: 'Viagem', preferredPeriods: 'Manhãs', createdAt: new Date().toISOString() } }),
      },
    });
    const surgery = (await screen.findByRole('article', { name: 'Cirurgia · Mastopexia com prótese' })) as HTMLElement;
    fireEvent.click(within(surgery).getByRole('button', { name: 'Remarcar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remarcar compromisso' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar pedido' }));
    expect(await within(dialog).findByText('Conte o motivo ou o melhor horário.')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Mensagem para a equipe'), { target: { value: 'Viagem a trabalho' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Manhãs' }));
    fireEvent.change(within(dialog).getByLabelText('Períodos preferidos'), { target: { value: 'quinta' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar pedido' }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/reschedule'))).toBe(true));
    expect(calls.find((c) => c.path.endsWith('/reschedule'))?.body).toEqual({ message: 'Viagem a trabalho', preferredPeriods: 'Manhãs · quinta' });
    expect(await screen.findByText('Pedido de remarcação enviado')).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    renderAgenda(<PatientAgendaPage />, { role: 'patient', permissions: ['agenda.self'], routes: { [LIST]: { upcoming: [], recent: [] } } });
    expect(await screen.findByText('Nenhum compromisso agendado')).toBeInTheDocument();
  });
});

describe('patient Home section', () => {
  it('features a pending confirmation, or the next appointment without the journey', () => {
    const pending = patientAppointment();
    expect(homeAppointment([patientSurgery, pending], true)).toBe(pending);
    expect(homeAppointment([patientSurgery], true)).toBeNull();
    expect(homeAppointment([patientSurgery], false)).toBe(patientSurgery);
    expect(homeAppointment([], false)).toBeNull();
  });

  it('stays hidden with the journey on when nothing waits for confirmation', async () => {
    const { calls } = renderAgenda(<NextAppointmentHomeSection />, {
      role: 'patient',
      permissions: ['agenda.self'],
      modules: [journeyStub],
      routes: { [LIST]: { upcoming: [patientSurgery], recent: [] } },
    });
    await waitFor(() => expect(calls.some((c) => c.path === '/api/m/agenda/me/appointments')).toBe(true));
    expect(screen.queryByText('Próximo compromisso')).not.toBeInTheDocument();
  });

  it('asks for confirmation on the Home', async () => {
    renderAgenda(<NextAppointmentHomeSection />, { role: 'patient', permissions: ['agenda.self'], routes: { [LIST]: list() } });
    expect(await screen.findByRole('heading', { name: 'Confirme sua presença' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument();
  });
});

describe('preferredPeriodsText', () => {
  it('joins chips and free text (or null)', () => {
    expect(preferredPeriodsText(['Manhãs', 'Sábados'], ' quinta ')).toBe('Manhãs, Sábados · quinta');
    expect(preferredPeriodsText([], '')).toBeNull();
    expect(preferredPeriodsText([], 'x'.repeat(400))).toHaveLength(300);
  });
});
