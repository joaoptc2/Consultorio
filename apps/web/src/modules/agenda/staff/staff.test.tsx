import type { AgendaAppointmentDto } from '@jornada/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDS, appointment, clinic, consultation, detail, hospital, returnVisit, samir, samuel, stats, types } from '../test/fixtures';
import { chatStub, json, mockMatchMedia, renderAgenda } from '../test/render';
import AgendaPage from './AgendaPage';
import { AppointmentDialog } from './AppointmentDialog';
import { ConsultationsTodayStat, SurgeriesNextWeekStat } from './DashboardStats';
import { TodayPanel } from './TodayPanel';
import { itemTextLines } from './WeekGrid';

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

const A = '/api/m/agenda';
const week: AgendaAppointmentDto[] = [appointment(), consultation, returnVisit];
const pageRoutes = (overrides: Record<string, unknown> = {}) => ({
  [`GET ${A}/appointments`]: { items: week },
  [`GET ${A}/external-events`]: {
    items: [
      { id: IDS.external, professionalId: IDS.samir, title: null, startsAt: '2026-12-15T17:00:00.000Z', endsAt: '2026-12-15T18:00:00.000Z', allDay: false, calendarName: null },
    ],
  },
  [`GET ${A}/professionals`]: { items: [samir, samuel] },
  [`GET ${A}/reschedule-requests`]: { items: [] },
  [`GET ${A}/google/status`]: { configured: false, overall: 'not_configured', connections: [], links: [] },
  [`GET ${A}/appointments/${IDS.apptSurgery}`]: detail(appointment()),
  [`GET ${A}/appointments/${IDS.apptConsult}`]: detail(consultation, { reminder: { text: 'Olá', whatsappUrl: null, canSendInApp: true, chatEnabled: true } }),
  ...overrides,
});

describe('dashboard contributions (prototype 5)', () => {
  it('shows the KPIs with their hints', async () => {
    renderAgenda(
      <>
        <SurgeriesNextWeekStat />
        <ConsultationsTodayStat />
      </>,
      { routes: { [`GET ${A}/stats`]: stats } },
    );
    expect(await screen.findByText('2 com Dr. Samir · 2 com Dr. Samuel')).toBeInTheDocument();
    expect(screen.getByText('Cirurgias na próxima semana')).toBeInTheDocument();
    expect(screen.getByText('3 aguardando confirmação')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Cirurgias na próxima semana/ })).toHaveAttribute('href', '/painel/agenda?semana=2026-12-14');
  });

  it('hides the KPIs without agenda.read', () => {
    const { container } = renderAgenda(<SurgeriesNextWeekStat />, { permissions: ['patients.read'] });
    expect(container.querySelector('a')).toBeNull();
  });

  it('lists today with "Ver agenda"', async () => {
    renderAgenda(<TodayPanel />, { routes: { [`GET ${A}/today`]: { date: '2026-12-16', timezone: 'America/Sao_Paulo', items: [appointment(), consultation] } } });
    expect(await screen.findByText('Cirurgia · Juliana Prado')).toBeInTheDocument();
    expect(screen.getByText('Lipo U-Graft + miniabdômen · Dr. Samuel')).toBeInTheDocument();
    expect(screen.getByText('Dr. Samir · aguardando confirmação')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver agenda' })).toHaveAttribute('href', '/painel/agenda');
    expect(screen.getByRole('link', { name: /Juliana Prado/ })).toHaveAttribute('href', `/painel/agenda?appointment=${IDS.apptSurgery}`);
  });

  it('shows the empty day', async () => {
    renderAgenda(<TodayPanel />, { routes: { [`GET ${A}/today`]: { date: '2026-12-16', timezone: 'America/Sao_Paulo', items: [] } } });
    expect(await screen.findByText('Nenhum compromisso hoje.')).toBeInTheDocument();
  });
});

describe('AgendaPage — week grid (prototype 6)', () => {
  let restore: () => void = () => undefined;
  beforeEach(() => {
    restore = mockMatchMedia(true);
  });
  afterEach(() => restore());

  it('renders the week, filters and the items positioned by time', async () => {
    const { calls } = renderAgenda(<AgendaPage />, { path: '/painel/agenda?semana=2026-12-16', routes: pageRoutes() });
    expect(await screen.findByText('14 a 19 de dezembro')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Agenda' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('button', { name: 'Dr. Samir' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Novo agendamento/ })).toBeInTheDocument();

    const surgery = await screen.findByRole('button', { name: /07:00–11:30, Juliana Prado/ });
    // 07:00 is the first hour of the window → top inset only.
    expect(surgery.style.top).toBe('2px');
    expect(screen.getByRole('button', { name: /09:00–10:00, Lívia Santos/ }).style.top).toBe(`${2 * 56 + 2}px`);
    expect(screen.getByTitle(/Ocupado · 14:00–15:00/)).toBeInTheDocument();

    const list = calls.find((c) => c.path === `${A}/appointments`);
    expect(new URLSearchParams(list?.search).get('from')).toBe('2026-12-14T03:00:00.000Z');
    expect(new URLSearchParams(list?.search).get('to')).toBe('2026-12-21T03:00:00.000Z');

    fireEvent.click(screen.getByRole('button', { name: 'Dr. Samuel' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toContain(`profissional=${IDS.samuel}`));
    await waitFor(() => expect(calls.some((c) => c.path === `${A}/appointments` && c.search.includes(IDS.samuel))).toBe(true));
  });

  it('opens the detail with the reminders and the chat action', async () => {
    renderAgenda(<AgendaPage />, { path: '/painel/agenda?semana=2026-12-16', routes: pageRoutes(), modules: [chatStub] });
    fireEvent.click(await screen.findByRole('button', { name: /07:00–11:30, Juliana Prado/ }));
    const panel = await screen.findByRole('region', { name: 'Detalhes do agendamento' });
    expect(await within(panel).findByText('Qua 16/12 · 07:00–11:30')).toBeInTheDocument();
    expect(within(panel).getByText('Dr. Samuel Fadel')).toBeInTheDocument();
    expect(within(panel).getByText('Hospital Vila Serena')).toBeInTheDocument();
    const whatsapp = await within(panel).findByRole('link', { name: 'Enviar lembrete no WhatsApp' });
    expect(whatsapp.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5511988887777/);
    expect(whatsapp).toHaveAttribute('target', '_blank');
    expect(within(panel).getByRole('button', { name: /Abrir conversa/ })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Remarcar' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Cancelar agendamento' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /07:00–11:30, Juliana Prado/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sends the app reminder when chat is on and the patient has no phone', async () => {
    const { calls } = renderAgenda(<AgendaPage />, {
      path: `/painel/agenda?semana=2026-12-16&appointment=${IDS.apptConsult}`,
      modules: [chatStub],
      routes: pageRoutes({
        [`POST ${A}/appointments/${IDS.apptConsult}/remind`]: { via: 'app', text: 'Olá', whatsappUrl: null, notified: true, chatMessageId: 'm1', remindedAt: new Date().toISOString() },
      }),
    });
    const panel = await screen.findByRole('region', { name: 'Detalhes do agendamento' });
    expect(await within(panel).findByText('Cadastre o telefone do paciente para enviar pelo WhatsApp.')).toBeInTheDocument();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Enviar lembrete pelo app' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/remind'))?.body).toEqual({ via: 'app' }));
  });

  it('degrades without the chat module (no app reminder, no conversation)', async () => {
    renderAgenda(<AgendaPage />, {
      path: `/painel/agenda?semana=2026-12-16&appointment=${IDS.apptSurgery}`,
      routes: pageRoutes(),
    });
    const panel = await screen.findByRole('region', { name: 'Detalhes do agendamento' });
    await within(panel).findByRole('link', { name: 'Enviar lembrete no WhatsApp' });
    expect(within(panel).queryByRole('button', { name: 'Enviar lembrete pelo app' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Abrir conversa/ })).not.toBeInTheDocument();
  });

  it('cancels optimistically and restores the item when the server refuses', async () => {
    let fail: (response: Response) => void = () => undefined;
    const { calls } = renderAgenda(<AgendaPage />, {
      path: `/painel/agenda?semana=2026-12-16&appointment=${IDS.apptSurgery}`,
      routes: pageRoutes({
        [`POST ${A}/appointments/${IDS.apptSurgery}/cancel`]: () => new Promise<Response>((resolve) => (fail = resolve)),
      }),
    });
    const panel = await screen.findByRole('region', { name: 'Detalhes do agendamento' });
    await screen.findByRole('button', { name: /07:00–11:30, Juliana Prado/ });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Cancelar agendamento' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancelar agendamento?' });
    fireEvent.change(within(dialog).getByLabelText(/Motivo/), { target: { value: 'Paciente viajou' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar agendamento' }));

    // Gone from the grid before the server answers (`hidden`: the modal dialog hides the page).
    const gridItem = { name: /07:00–11:30, Juliana Prado/, hidden: true };
    await waitFor(() => expect(screen.queryByRole('button', gridItem)).not.toBeInTheDocument());
    expect(calls.find((c) => c.path.endsWith('/cancel'))?.body).toEqual({ reason: 'Paciente viajou', notifyPatient: true });

    fail(json(409, { error: { code: 'CONFLICT', message: 'Já foi cancelado' } }));
    expect(await screen.findByRole('button', gridItem)).toBeInTheDocument();
    expect(await screen.findByText('Não foi possível cancelar')).toBeInTheDocument();
  });

  it('is read-only without agenda.write', async () => {
    renderAgenda(<AgendaPage />, { path: '/painel/agenda?semana=2026-12-16', permissions: ['agenda.read'], routes: pageRoutes() });
    await screen.findByRole('button', { name: /07:00–11:30, Juliana Prado/ });
    expect(screen.queryByRole('button', { name: /Novo agendamento/ })).not.toBeInTheDocument();
  });
});

describe('AgendaPage — detail layout by viewport (PW4)', () => {
  let restore: () => void = () => undefined;
  afterEach(() => restore());

  it.each([1280, 1440])('at %ipx the detail opens as an overlay sheet and the grid keeps the full width', async (width) => {
    restore = mockMatchMedia(width);
    renderAgenda(<AgendaPage />, { path: `/painel/agenda?semana=2026-12-16&appointment=${IDS.apptSurgery}`, routes: pageRoutes() });
    const sheet = await screen.findByRole('dialog', { name: 'Detalhes do agendamento' });
    expect(await within(sheet).findByText('Qua 16/12 · 07:00–11:30')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Detalhes do agendamento' })).toBeNull();
  });

  it('at 1920px the detail sits beside the grid', async () => {
    restore = mockMatchMedia(1920);
    renderAgenda(<AgendaPage />, { path: `/painel/agenda?semana=2026-12-16&appointment=${IDS.apptSurgery}`, routes: pageRoutes() });
    const aside = await screen.findByRole('complementary', { name: 'Detalhes do agendamento' });
    expect(await within(aside).findByText('Qua 16/12 · 07:00–11:30')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives day columns a minimum width and scrolls sideways instead of crushing them', async () => {
    restore = mockMatchMedia(1024);
    renderAgenda(<AgendaPage />, { path: '/painel/agenda?semana=2026-12-16', routes: pageRoutes() });
    const region = await screen.findByRole('region', { name: /^Agenda da semana de/ });
    expect(region.className).toMatch(/\boverflow-x-auto\b/);
    const header = region.querySelector<HTMLElement>('[data-week-header]')!;
    expect(header.style.gridTemplateColumns).toMatch(/minmax\(6\.5rem, 1fr\)/);
  });
});

describe('AgendaPage — small screens', () => {
  let restore: () => void = () => undefined;
  beforeEach(() => {
    restore = mockMatchMedia(false);
  });
  afterEach(() => restore());

  it('lists the chosen day', async () => {
    renderAgenda(<AgendaPage />, { path: '/painel/agenda?semana=2026-12-16&dia=2026-12-16', routes: pageRoutes() });
    expect(await screen.findByText('Juliana Prado')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Quarta, 16 de dezembro/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Segunda, 14 de dezembro/ }));
    expect(await screen.findByText('Lívia Santos')).toBeInTheDocument();
  });
});

describe('AppointmentDialog', () => {
  const catalog = {
    [`GET ${A}/types`]: { items: types },
    [`GET ${A}/professionals`]: { items: [samir, samuel] },
    [`GET ${A}/locations`]: { items: [clinic, hospital] },
    [`GET ${A}/availability`]: {
      date: '2026-12-16',
      timezone: 'America/Sao_Paulo',
      workingDay: true,
      dayStart: '07:00',
      dayEnd: '19:00',
      slotMinutes: 30,
      durationMin: 240,
      busy: [],
      slots: [
        { startsAt: '2026-12-16T10:00:00.000Z', endsAt: '2026-12-16T14:00:00.000Z', available: true },
        { startsAt: '2026-12-16T13:00:00.000Z', endsAt: '2026-12-16T17:00:00.000Z', available: true },
      ],
    },
    [`GET /api/patients/${IDS.juliana}`]: { id: IDS.juliana, name: 'Juliana Prado' },
  };

  it('warns about conflicts and saves with "Agendar mesmo assim"', async () => {
    let attempts = 0;
    const onSaved = vi.fn();
    const { calls } = renderAgenda(
      <AppointmentDialog open onOpenChange={() => undefined} defaults={{ date: '2026-12-16', start: '07:00', professionalId: IDS.samuel, patientId: IDS.juliana }} onSaved={onSaved} />,
      {
        routes: {
          ...catalog,
          [`POST ${A}/appointments`]: () => {
            attempts += 1;
            if (attempts === 1) {
              return json(409, {
                error: {
                  code: 'AGENDA_CONFLICT',
                  message: 'Conflito de horário',
                  details: {
                    conflicts: [
                      { type: 'appointment', id: IDS.apptReturn, title: 'Retorno 14 dias', startsAt: '2026-12-16T12:00:00.000Z', endsAt: '2026-12-16T13:00:00.000Z', professionalId: IDS.samuel, patientName: 'Mariana Costa' },
                    ],
                  },
                },
              });
            }
            return appointment();
          },
        },
      },
    );
    const dialog = await screen.findByRole('dialog', { name: 'Novo agendamento' });
    // Defaults: first type (Cirurgia, 4h) → end 11:00 and admission 06:00.
    await waitFor(() => expect(within(dialog).getByLabelText('Fim')).toHaveValue('11:00'));
    expect(within(dialog).getByLabelText(/Internação/)).toHaveValue('06:00');
    await waitFor(() => expect(within(dialog).getByText('Juliana Prado')).toBeInTheDocument());

    fireEvent.click(within(dialog).getByRole('button', { name: 'Agendar' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Conflito de horário');
    expect(alert).toHaveTextContent('09:00–10:00 · Mariana Costa (Retorno 14 dias)');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Agendar mesmo assim' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const posts = calls.filter((c) => c.method === 'POST' && c.path === `${A}/appointments`);
    expect(posts).toHaveLength(2);
    expect(posts[0]?.body).not.toHaveProperty('force');
    expect(posts[1]?.body).toMatchObject({
      force: true,
      patientId: IDS.juliana,
      professionalId: IDS.samuel,
      typeId: IDS.typeSurgery,
      startsAt: '2026-12-16T10:00:00.000Z',
      endsAt: '2026-12-16T14:00:00.000Z',
      admissionAt: '2026-12-16T09:00:00.000Z',
      locationId: IDS.clinic,
    });
  });

  it('validates the patient before saving', async () => {
    const { calls } = renderAgenda(<AppointmentDialog open onOpenChange={() => undefined} defaults={{ date: '2026-12-16', professionalId: IDS.samir }} />, { routes: catalog });
    const dialog = await screen.findByRole('dialog', { name: 'Novo agendamento' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Agendar' }));
    expect(await within(dialog).findByText('Escolha o paciente.', { exact: false })).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('itemTextLines', () => {
  it('fits name and detail lines to the item height', () => {
    expect(itemTextLines(51, false)).toEqual({ nameLines: 1, detailLines: 1 }); // 1 hour
    expect(itemTextLines(23, false).detailLines).toBe(0);
    expect(itemTextLines(107, false)).toEqual({ nameLines: 2, detailLines: 4 }); // 2 hours
    expect(itemTextLines(200, true)).toEqual({ nameLines: 1, detailLines: 1 }); // narrow lane
  });
});
