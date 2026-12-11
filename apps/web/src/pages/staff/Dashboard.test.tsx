import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WebModuleDefinition } from '@/core/modules';
import { renderCore } from '@/test/renderCore';
import DashboardPage from './Dashboard';

function TodayPanel() {
  return <section aria-label="Hoje">Hoje</section>;
}

function CasesPanel() {
  return <section aria-label="Pacientes em acompanhamento">Casos</section>;
}

const agendaOnly: WebModuleDefinition = {
  key: 'agenda',
  staff: { dashboardPanels: [{ id: 'agenda.today', order: 20, area: 'side', Component: TodayPanel }] },
};
const journey: WebModuleDefinition = {
  key: 'journey',
  staff: { dashboardPanels: [{ id: 'journey.cases', order: 10, area: 'main', Component: CasesPanel }] },
};

describe('staff Dashboard', () => {
  it('greets doctors by their first name, not by their title', async () => {
    renderCore(<DashboardPage />, { role: 'doctor', name: 'Dr. Samir Fádel', path: '/painel' });
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1.textContent).toMatch(/^(Bom dia|Boa tarde|Boa noite), Samir$/);
  });

  it('lets side panels fill the width when no module contributes a main panel', async () => {
    renderCore(<DashboardPage />, { role: 'staff', name: 'Ana Souza', path: '/painel', modules: [agendaOnly] });
    const panel = await screen.findByRole('region', { name: 'Hoje' });
    const column = panel.parentElement!;
    expect(column.className).toContain('grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]');
    expect(column.className).not.toContain('lg:grid-cols-2');
    // Single column outer grid (no 2/3 + 1/3 split).
    expect(column.parentElement!.className).not.toContain('xl:grid-cols-');
  });

  it('keeps the 2/3 + 1/3 split when there are main and side panels', async () => {
    renderCore(<DashboardPage />, { role: 'staff', name: 'Ana Souza', path: '/painel', modules: [journey, agendaOnly] });
    const panel = await screen.findByRole('region', { name: 'Hoje' });
    expect(panel.parentElement!.className).toContain('content-start');
    expect(panel.parentElement!.parentElement!.className).toContain('xl:grid-cols-[minmax(0,1fr)_minmax(18rem,30%)]');
  });

  it('keeps the patient search usable on phones (min width, wraps the primary action)', async () => {
    renderCore(<DashboardPage />, { role: 'staff', name: 'Ana Souza', path: '/painel', permissions: ['patients.read'] });
    const search = await screen.findByRole('search');
    expect(search.className).toContain('min-w-[12rem]');
    expect(search.className).toContain('flex-1');
  });
});
