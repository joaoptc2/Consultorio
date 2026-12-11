import { screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderCore } from '@/test/renderCore';
import PatientsPage from './Patients';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

const emptyList = { items: [], total: 0, page: 1, pageSize: 20 };

afterEach(() => vi.unstubAllGlobals());

describe('staff Patients page', () => {
  it('opens “Novo paciente” prefilled from ?novo=1&nome=&telefone= and drops the params from the URL', async () => {
    renderCore(
      <>
        <PatientsPage />
        <LocationProbe />
      </>,
      {
        role: 'staff',
        permissions: ['patients.read', 'patients.write'],
        path: '/painel/pacientes?novo=1&nome=Paula%20Souza&telefone=%2B5511988887777',
        routes: {
          'GET /api/patients': emptyList,
          'GET /api/patients/phone-lookup': { items: [] },
        },
      },
    );
    const dialog = await screen.findByRole('dialog', { name: 'Novo paciente' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo/)).toHaveValue('Paula Souza');
    expect(screen.getByLabelText(/Celular \(WhatsApp\)/)).toHaveValue('+5511988887777');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/painel\/pacientes$/));
  });

  it('keeps the dialog closed without ?novo=1', async () => {
    renderCore(<PatientsPage />, {
      role: 'staff',
      permissions: ['patients.read', 'patients.write'],
      path: '/painel/pacientes?nome=Paula',
      routes: { 'GET /api/patients': emptyList },
    });
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // PW10: at 375px the placeholder was cut (“…ou telefo”) and “Desativados” scrolled out of view.
  it('fits phones: short search placeholder (full accessible name) and compact status filter', async () => {
    renderCore(<PatientsPage />, {
      role: 'staff',
      permissions: ['patients.read'],
      path: '/painel/pacientes',
      routes: { 'GET /api/patients': emptyList },
    });
    const search = await screen.findByRole('searchbox', { name: 'Buscar paciente por nome, e-mail ou telefone' });
    expect(search).toHaveAttribute('placeholder', 'Nome, e-mail ou telefone');
    const filters = screen.getAllByRole('radio');
    expect(filters.map((f) => f.textContent)).toEqual(['Todos', 'Ativos', 'Pendentes', 'Desativados']);
    for (const f of filters) expect(f.className).toMatch(/(^|\s)whitespace-nowrap(\s|$).*(^|\s)px-2(\s|$).*sm:px-3/);
  });
});
