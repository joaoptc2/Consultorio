import { describe, expect, it } from 'vitest';
import { agendaWebModule } from './index';

describe('agenda web module definition', () => {
  it('registers the patient tab, route and home section', () => {
    expect(agendaWebModule.key).toBe('agenda');
    expect(agendaWebModule.patient?.tabs?.[0]).toMatchObject({ to: '/agenda', label: 'agenda.nav' });
    expect(agendaWebModule.patient?.routes?.map((r) => r.path)).toEqual(['agenda']);
    expect(agendaWebModule.patient?.homeSections?.map((s) => s.id)).toEqual(['agenda.next']);
  });

  it('registers the team agenda, KPIs, "Hoje" panel, patient tab and settings', () => {
    expect(agendaWebModule.staff?.nav?.[0]).toMatchObject({ to: '/painel/agenda', permission: 'agenda.read' });
    expect(agendaWebModule.staff?.routes?.map((r) => r.path)).toEqual(['agenda']);
    expect(agendaWebModule.staff?.dashboardStats?.map((s) => s.id)).toEqual(['agenda.surgeriesNextWeek', 'agenda.consultationsToday']);
    expect(agendaWebModule.staff?.dashboardPanels).toEqual([expect.objectContaining({ id: 'agenda.today', area: 'side' })]);
    expect(agendaWebModule.staff?.patientTabs?.map((s) => s.label)).toEqual(['agenda.patientTab']);
    expect(agendaWebModule.staff?.settings?.map((s) => s.path)).toEqual(['agenda']);
  });

  it('contributes slots, the platform panel and the dictionary', () => {
    expect(agendaWebModule.slots?.['patient.actions']).toBeDefined();
    expect(agendaWebModule.slots?.['staff.dashboard.primaryAction']).toBeDefined();
    expect(agendaWebModule.platform?.settingsPanel).toBeDefined();
    expect(agendaWebModule.i18n?.['agenda.nav']).toBe('Agenda');
  });
});
