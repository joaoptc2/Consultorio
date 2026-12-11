import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDS, patientCase } from '../test/fixtures';
import { renderJourney } from '../test/render';
import { JourneyHomeSection } from './HomeJourney';

vi.mock('@/core/realtime', () => ({ useSocketEvent: () => undefined }));

const CURRENT = 'GET /api/m/journey/me/current';

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('patient Home section', () => {
  it('renders greeting, hero, “Para fazer agora” and the timeline (prototype 1)', async () => {
    renderJourney(<JourneyHomeSection />, { permissions: ['journey.self'], routes: { [CURRENT]: { case: patientCase() } } });

    expect(await screen.findByText('Olá, Mariana')).toBeInTheDocument();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Sua cirurgia está chegando.');

    const hero = screen.getByRole('region', { name: 'Sua cirurgia' });
    expect(within(hero).getByText('Mastopexia com prótese')).toBeInTheDocument();
    expect(within(hero).getByText('Dr. Samir Fádels')).toBeInTheDocument();
    expect(within(hero).getByText('Faltam 8 dias para a cirurgia')).toBeInTheDocument();
    expect(within(hero).getByText('18 dez')).toBeInTheDocument();
    expect(within(hero).getByText('06:00')).toBeInTheDocument();
    expect(within(hero).getByText('Hospital Vila Serena')).toBeInTheDocument();

    expect(screen.getByText('Para fazer agora')).toBeInTheDocument();
    expect(screen.getByText('2 pendências')).toBeInTheDocument();
    expect(screen.getByText('Enviar 2 exames')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Enviar: Enviar 2 exames' })).toHaveAttribute('href', '/orientacoes/exames');
    expect(screen.getByRole('button', { name: 'Abrir: Jejum de 8 horas' })).toBeInTheDocument();

    expect(screen.getByText('Sua jornada')).toBeInTheDocument();
    expect(screen.getByText('2 de 4 enviados')).toBeInTheDocument();
    expect(screen.getByText('até 11 dez')).toBeInTheDocument();
  });

  it('opens the reading and marks it as read optimistically', async () => {
    const user = userEvent.setup();
    const reading = {
      id: IDS.taskRead,
      caseId: IDS.case,
      phase: 'pre',
      order: 1,
      kind: 'reading',
      title: 'Jejum de 8 horas',
      description: null,
      content: '**Sem comida** nem água a partir das 22:00.',
      estimatedMinutes: 3,
      dueOffsetDays: -1,
      dueAt: null,
      manualDate: false,
      required: true,
      uploadCategory: null,
      completedAt: null,
      completedBy: null,
      overdue: false,
      files: [],
    };
    let done = false;
    const base = patientCase();
    const { calls } = renderJourney(<JourneyHomeSection />, {
      permissions: ['journey.self'],
      routes: {
        // After the server confirms, the refetch no longer lists the reading.
        [CURRENT]: () => ({ case: done ? { ...base, todo: base.todo.slice(0, 1) } : base }),
        [`GET /api/m/journey/me/tasks/${IDS.taskRead}`]: () => (done ? { ...reading, completedAt: '2026-12-10T12:00:00.000Z' } : reading),
        [`POST /api/m/journey/me/tasks/${IDS.taskRead}/complete`]: () => {
          done = true;
          return { ...reading, completedAt: '2026-12-10T12:00:00.000Z' };
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Abrir: Jejum de 8 horas' }));
    expect(await screen.findByText('Sem comida')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Li e entendi' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/complete'))).toBe(true));
    await waitFor(() => expect(screen.queryByText('1 pendência')).toBeInTheDocument());
  });

  it('shows an empty state without a journey', async () => {
    renderJourney(<JourneyHomeSection />, { permissions: ['journey.self'], routes: { [CURRENT]: { case: null } } });
    expect(await screen.findByText('Nenhum acompanhamento ativo')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sua jornada começa aqui.');
  });

  it('shows an error with retry when the API fails', async () => {
    renderJourney(<JourneyHomeSection />, {
      permissions: ['journey.self'],
      routes: { [CURRENT]: () => new Response(JSON.stringify({ error: { code: 'X', message: 'falhou' } }), { status: 500 }) },
    });
    expect(await screen.findByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });
});
