import type { BootstrapModule } from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ModulesProvider, useModuleEnabled, useModuleSettings } from './ModulesProvider';
import { Slot } from './Slot';
import type { WebModuleDefinition } from './types';

const registered: WebModuleDefinition[] = [
  {
    key: 'journey',
    slots: { 'patient.summary': ({ patientId }: { patientId: string }) => <p>Resumo {patientId}</p> },
  },
  {
    key: 'chat',
    slots: { 'patient.actions': ({ patientId }: { patientId: string }) => <button type="button">Abrir conversa {patientId}</button> },
  },
  {
    key: 'agenda',
    slots: { 'patient.actions': ({ patientId }: { patientId: string }) => <button type="button">Ver na agenda {patientId}</button> },
  },
];

function renderWith(enabled: BootstrapModule[], ui: React.ReactNode) {
  return render(
    <ModulesProvider registered={registered} bootstrapModules={enabled}>
      {ui}
    </ModulesProvider>,
  );
}

describe('<Slot>', () => {
  it('renders contributions of enabled modules only, in registry order', () => {
    renderWith(
      [
        { key: 'agenda', settings: {} },
        { key: 'chat', settings: {} },
      ],
      <Slot name="patient.actions" props={{ patientId: 'p1' }} />,
    );
    const buttons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual(['Abrir conversa p1', 'Ver na agenda p1']);
  });

  it('skips disabled modules', () => {
    renderWith([{ key: 'agenda', settings: {} }], <Slot name="patient.actions" props={{ patientId: 'p2' }} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Ver na agenda p2']);
    expect(screen.queryByText(/Abrir conversa/)).not.toBeInTheDocument();
  });

  it('renders nothing (or the fallback) when no enabled module contributes', () => {
    const { container } = renderWith([{ key: 'chat', settings: {} }], <Slot name="patient.summary" props={{ patientId: 'p3' }} />);
    expect(container).toBeEmptyDOMElement();

    renderWith([], <Slot name="patient.actions" props={{ patientId: 'p4' }} fallback={<span>Sem ações</span>} />);
    expect(screen.getByText('Sem ações')).toBeInTheDocument();
  });

  it('exposes module enabled state and public settings from the bootstrap', () => {
    function Probe() {
      const chatOn = useModuleEnabled('chat');
      const journeyOn = useModuleEnabled('journey');
      const settings = useModuleSettings<{ teamName?: string }>('chat');
      return (
        <p>
          {String(chatOn)}|{String(journeyOn)}|{settings.teamName}
        </p>
      );
    }
    renderWith([{ key: 'chat', settings: { teamName: 'Equipe Fadel' } }], <Probe />);
    expect(screen.getByText('true|false|Equipe Fadel')).toBeInTheDocument();
  });
});
