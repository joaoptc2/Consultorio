import { describe, expect, it } from 'vitest';
import { chatWebModule } from './index';

describe('chat web module definition', () => {
  it('registers the patient tab and the full-screen conversation route', () => {
    const tab = chatWebModule.patient?.tabs?.[0];
    expect(tab).toMatchObject({ to: '/mensagens', label: 'chat.nav' });
    expect(typeof tab?.useBadge).toBe('function');
    const route = chatWebModule.patient?.routes?.find((r) => r.path === 'mensagens');
    expect(route?.handle).toEqual({ layout: { hideTabBar: true, fullBleed: true } });
    expect(chatWebModule.patient?.homeSections?.map((s) => s.id)).toEqual(['chat.unread']);
  });

  it('registers the team inbox, KPI, patient tab, settings, slot and platform panel', () => {
    expect(chatWebModule.staff?.nav?.[0]).toMatchObject({ to: '/painel/mensagens', permission: 'chat.read' });
    expect(chatWebModule.staff?.routes?.map((r) => r.path)).toEqual(['mensagens/*']);
    expect(chatWebModule.staff?.dashboardStats?.map((s) => s.id)).toEqual(['chat.unanswered']);
    expect(chatWebModule.staff?.patientTabs?.map((s) => s.label)).toEqual(['chat.tab.label']);
    expect(chatWebModule.staff?.settings?.map((s) => s.path)).toEqual(['mensagens']);
    expect(chatWebModule.slots?.['patient.actions']).toBeDefined();
    expect(chatWebModule.platform?.settingsPanel).toBeDefined();
    expect(chatWebModule.i18n?.['chat.nav']).toBe('Mensagens');
  });
});
