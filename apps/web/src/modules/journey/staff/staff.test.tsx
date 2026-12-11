import type { Permission } from '@jornada/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDS, caseDetail, listItem, summary } from '../test/fixtures';
import { renderJourney } from '../test/render';
import { CasesTable } from './CasesTable';
import { PatientSummarySlot } from './PatientSummary';
import { PatientJourneyTab } from './tab/PatientJourneyTab';

vi.mock('@/core/realtime', () => ({ useSocketEvent: () => undefined }));

const STAFF: Permission[] = ['journey.cases.read', 'journey.cases.manage', 'journey.exams.review', 'staff.read'];
const SUMMARY = `GET /api/m/journey/patients/${IDS.patient}/summary`;

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('patient.summary slot', () => {
  it('renders the full summary (prototype 7)', async () => {
    renderJourney(<PatientSummarySlot patientId={IDS.patient} />, { role: 'staff', permissions: STAFF, routes: { [SUMMARY]: { summary: summary() } } });
    expect(await screen.findByText('Mastopexia com prótese · Dr. Samir')).toBeInTheDocument();
    expect(screen.getByText('18 dez, 07:00')).toBeInTheDocument();
    expect(screen.getByText('Pré-operatório')).toBeInTheDocument();
    expect(screen.getByText('Hemograma e coagulograma')).toBeInTheDocument();
  });

  it('renders the pending item in accent and an undated surgery muted (regression: stacked colour classes)', async () => {
    renderJourney(<PatientSummarySlot patientId={IDS.patient} />, {
      role: 'staff',
      permissions: STAFF,
      routes: { [SUMMARY]: { summary: summary({ surgeryAt: null }) } },
    });
    const pending = await screen.findByText('Hemograma e coagulograma');
    expect(pending.tagName).toBe('DD');
    expect(pending).toHaveClass('text-accent-ink');
    expect(pending).not.toHaveClass('text-text');
    const surgery = screen.getByText('A definir');
    expect(surgery).toHaveClass('text-text-muted');
    expect(surgery).not.toHaveClass('text-text');
    expect(screen.getByText('Pré-operatório')).toHaveClass('text-text');
  });

  it('renders one line in compact mode', async () => {
    renderJourney(<PatientSummarySlot patientId={IDS.patient} compact />, { role: 'staff', permissions: STAFF, routes: { [SUMMARY]: { summary: summary() } } });
    expect(await screen.findByText('Mastopexia com prótese · Dr. Samir')).toBeInTheDocument();
    expect(screen.queryByText('Pendência')).not.toBeInTheDocument();
  });

  it('offers to create a journey when there is none', async () => {
    renderJourney(<PatientSummarySlot patientId={IDS.patient} />, { role: 'staff', permissions: STAFF, routes: { [SUMMARY]: { summary: null } } });
    expect(await screen.findByText('Sem jornada ativa.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Criar jornada/ })).toHaveAttribute('href', `/painel/pacientes/${IDS.patient}?aba=journey.case`);
  });

  it('renders nothing without journey permissions', async () => {
    const { container, fetchMock } = renderJourney(<PatientSummarySlot patientId={IDS.patient} />, { role: 'staff', permissions: [] });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/summary'))).toBe(false);
  });
});

describe('cases table', () => {
  it('lists patients with phase pill and next step', async () => {
    renderJourney(
      <CasesTable
        caption="Pacientes em acompanhamento"
        rows={[listItem(), listItem({ id: 'c2', patient: { id: 'p2', name: 'Fernanda Rocha', avatarUrl: null }, surgeryAt: null, phase: { key: 'evaluation', label: 'Avaliação feita', tone: 'info', postOpDay: null }, nextStep: 'Enviar orçamento e datas livres' })]}
      />,
      { role: 'staff', permissions: STAFF },
    );
    const table = await screen.findByRole('table', { name: 'Pacientes em acompanhamento' });
    expect(within(table).getByRole('link', { name: 'Mariana Costa' })).toHaveAttribute('href', `/painel/pacientes/${IDS.patient}?aba=journey.case`);
    expect(within(table).getAllByText('Dr. Samir')).toHaveLength(2);
    expect(within(table).getByText('Pré · exames pendentes')).toBeInTheDocument();
    expect(within(table).getByText('A definir')).toBeInTheDocument();
    expect(within(table).getByText('Enviar orçamento e datas livres')).toBeInTheDocument();
  });
});

describe('patient tab “Jornada”', () => {
  function routes(detail = caseDetail()) {
    return {
      [`GET /api/m/journey/patients/${IDS.patient}/cases`]: {
        currentCaseId: IDS.case,
        items: [
          {
            id: IDS.case,
            procedureName: detail.procedureName,
            surgeon: detail.surgeon,
            surgeryAt: detail.surgeryAt,
            status: detail.status,
            phase: detail.phase,
            active: true,
            startedAt: detail.startedAt,
            completedAt: null,
            createdAt: detail.createdAt,
          },
        ],
      },
      [`GET /api/m/journey/cases/${IDS.case}`]: detail,
    };
  }

  it('shows overview, exams, guidance and stages of the active journey', async () => {
    renderJourney(<PatientJourneyTab patientId={IDS.patient} />, { role: 'staff', permissions: STAFF, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Mastopexia com prótese' })).toBeInTheDocument();
    expect(screen.getByText('Dr. Samir Fádels')).toBeInTheDocument();
    expect(screen.getByText('Cobrar hemograma e coagulograma')).toBeInTheDocument();
    expect(screen.getByText('1 exame aguardando sua análise')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Etapas da jornada' })).toBeInTheDocument();
    expect(screen.getByText('Comprar o sutiã cirúrgico')).toBeInTheDocument();
  });

  it('approves a submitted exam from the review sheet', async () => {
    const user = userEvent.setup();
    const detail = caseDetail();
    const approved = caseDetail({
      exams: detail.exams.map((e, i) => (i === 0 ? { ...e, status: 'approved' as const, reviewedAt: '2026-12-10T12:00:00.000Z', reviewedBy: { id: 'u1', name: 'Ana' } } : e)),
    });
    const { calls } = renderJourney(<PatientJourneyTab patientId={IDS.patient} />, {
      role: 'staff',
      permissions: STAFF,
      routes: { ...routes(detail), [`POST /api/m/journey/cases/${IDS.case}/exams/${IDS.examA}/review`]: approved },
    });
    await user.click(await screen.findByRole('button', { name: 'Analisar: Hemograma' }));
    const sheet = await screen.findByRole('dialog', { name: 'Hemograma' });
    expect(within(sheet).getByTitle('Pré-visualização de hemograma.pdf')).toHaveAttribute('src', `/api/files/${IDS.file}`);
    await user.click(within(sheet).getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/review'))?.body).toEqual({ decision: 'approve' }));
    expect(await screen.findByText('Hemograma aprovado')).toBeInTheDocument();
  });

  it('requires a reason to reject', async () => {
    const user = userEvent.setup();
    const { calls } = renderJourney(<PatientJourneyTab patientId={IDS.patient} />, { role: 'staff', permissions: STAFF, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Analisar: Hemograma' }));
    const sheet = await screen.findByRole('dialog', { name: 'Hemograma' });
    await user.click(within(sheet).getByRole('button', { name: 'Recusar' }));
    await user.click(within(sheet).getByRole('button', { name: 'Confirmar recusa' }));
    expect(within(sheet).getByText('Informe o motivo para o paciente')).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/review'))).toBe(false);
  });

  it('marks a guidance task as done on behalf of the patient (optimistic)', async () => {
    const user = userEvent.setup();
    const detail = caseDetail();
    let resolve: (() => void) | null = null;
    const { calls } = renderJourney(<PatientJourneyTab patientId={IDS.patient} />, {
      role: 'staff',
      permissions: STAFF,
      routes: {
        ...routes(detail),
        [`PATCH /api/m/journey/cases/${IDS.case}/tasks/${IDS.taskCheck}`]: () =>
          new Promise<Response>((r) => {
            resolve = () => r(new Response(JSON.stringify(detail), { status: 200, headers: { 'content-type': 'application/json' } }));
          }),
      },
    });
    const checkbox = await screen.findByRole('checkbox', { name: 'Marcar “Comprar o sutiã cirúrgico” como feita' });
    await user.click(checkbox);
    expect(await screen.findByRole('checkbox', { name: 'Desmarcar “Comprar o sutiã cirúrgico”' })).toBeChecked();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ completed: true });
    resolve!();
  });

  it('is read-only without manage permission', async () => {
    renderJourney(<PatientJourneyTab patientId={IDS.patient} />, { role: 'staff', permissions: ['journey.cases.read'], routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Mastopexia com prótese' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Comprar o sutiã/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ver: Hemograma' })).toBeInTheDocument();
  });

  it('offers to create the first journey', async () => {
    renderJourney(<PatientJourneyTab patientId={IDS.patient} />, {
      role: 'staff',
      permissions: STAFF,
      routes: { [`GET /api/m/journey/patients/${IDS.patient}/cases`]: { currentCaseId: null, items: [] } },
    });
    expect(await screen.findByText('Nenhuma jornada ainda')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar jornada' })).toBeInTheDocument();
  });
});
