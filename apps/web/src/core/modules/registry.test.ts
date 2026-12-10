import { Calendar, House, LayoutGrid, MessageCircle, SquareCheck, Users } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import {
  collectDashboardPanels,
  collectDashboardStats,
  collectHomeSections,
  collectPatientRoutes,
  collectPatientTabs,
  collectSettings,
  collectStaffNav,
  collectStaffRoutes,
  selectEnabledModules,
  sortByOrder,
} from './registry';
import type { NavItem, WebModuleDefinition } from './types';

const Noop = () => null;

const journey: WebModuleDefinition = {
  key: 'journey',
  patient: {
    tabs: [{ id: 'journey.tab', to: '/orientacoes', label: 'Orientações', icon: SquareCheck, order: 10 }],
    routes: [{ path: 'orientacoes', element: null }],
    homeSections: [
      { id: 'journey.timeline', order: 40, Component: Noop },
      { id: 'journey.hero', order: 10, Component: Noop },
    ],
  },
  staff: {
    dashboardStats: [{ id: 'journey.exams', order: 30, Component: Noop }],
    dashboardPanels: [{ id: 'journey.cases', order: 10, area: 'main', Component: Noop }],
    settings: [{ id: 'journey.settings', label: 'Jornada', order: 20, path: 'jornada', Component: Noop }],
  },
};

const chat: WebModuleDefinition = {
  key: 'chat',
  patient: { tabs: [{ id: 'chat.tab', to: '/mensagens', label: 'Mensagens', icon: MessageCircle, order: 20 }] },
  staff: {
    nav: [{ id: 'chat.nav', to: '/painel/mensagens', label: 'Mensagens', icon: MessageCircle, order: 20 }],
    routes: [{ path: 'mensagens', element: null }],
    dashboardStats: [{ id: 'chat.awaiting', order: 40, Component: Noop }],
    settings: [{ id: 'chat.settings', label: 'Mensagens', order: 10, path: 'mensagens', Component: Noop }],
  },
};

const agenda: WebModuleDefinition = {
  key: 'agenda',
  patient: {
    tabs: [{ id: 'agenda.tab', to: '/agenda', label: 'Agenda', icon: Calendar, order: 30 }],
    homeSections: [{ id: 'agenda.next', order: 20, Component: Noop }],
  },
  staff: {
    nav: [{ id: 'agenda.nav', to: '/painel/agenda', label: 'Agenda', icon: Calendar, order: 10 }],
    routes: [{ path: 'agenda', element: null }],
    dashboardStats: [
      { id: 'agenda.surgeries', order: 10, Component: Noop },
      { id: 'agenda.today', order: 20, Component: Noop },
    ],
    dashboardPanels: [{ id: 'agenda.today', order: 10, area: 'side', Component: Noop }],
  },
};

const registered = [journey, chat, agenda];

describe('module registry', () => {
  it('keeps only enabled modules, in registry order, ignoring unknown keys', () => {
    expect(selectEnabledModules(registered, ['agenda', 'journey']).map((m) => m.key)).toEqual(['journey', 'agenda']);
    expect(selectEnabledModules(registered, new Set(['chat'] as const)).map((m) => m.key)).toEqual(['chat']);
    expect(selectEnabledModules(registered, [])).toEqual([]);
    expect(selectEnabledModules([journey], ['chat'])).toEqual([]);
  });

  it('merges core patient tabs with module tabs sorted by order', () => {
    const core: NavItem[] = [{ id: 'core.home', to: '/', label: 'Início', icon: House, order: 0 }];
    const all = collectPatientTabs(registered, core).map((t) => t.id);
    expect(all).toEqual(['core.home', 'journey.tab', 'chat.tab', 'agenda.tab']);

    const withoutChat = collectPatientTabs(selectEnabledModules(registered, ['journey', 'agenda']), core).map((t) => t.id);
    expect(withoutChat).toEqual(['core.home', 'journey.tab', 'agenda.tab']);
  });

  it('places module staff nav between core Painel (0) and Pacientes (90)', () => {
    const core: NavItem[] = [
      { id: 'core.dashboard', to: '/painel', label: 'Painel', icon: LayoutGrid, order: 0 },
      { id: 'core.patients', to: '/painel/pacientes', label: 'Pacientes', icon: Users, order: 90 },
    ];
    expect(collectStaffNav(registered, core).map((n) => n.id)).toEqual(['core.dashboard', 'agenda.nav', 'chat.nav', 'core.patients']);
    expect(collectStaffNav(selectEnabledModules(registered, ['journey']), core).map((n) => n.id)).toEqual(['core.dashboard', 'core.patients']);
  });

  it('sorts home sections, stats, panels and settings by order across modules', () => {
    expect(collectHomeSections(registered).map((s) => s.id)).toEqual(['journey.hero', 'agenda.next', 'journey.timeline']);
    expect(collectDashboardStats(registered).map((s) => s.id)).toEqual(['agenda.surgeries', 'agenda.today', 'journey.exams', 'chat.awaiting']);
    expect(collectDashboardPanels(registered, 'main').map((p) => p.id)).toEqual(['journey.cases']);
    expect(collectDashboardPanels(registered, 'side').map((p) => p.id)).toEqual(['agenda.today']);
    expect(collectSettings(registered).map((s) => `${s.moduleKey}:${s.path}`)).toEqual(['chat:mensagens', 'journey:jornada']);
  });

  it('collects routes of enabled modules only', () => {
    const enabled = selectEnabledModules(registered, ['journey', 'agenda']);
    expect(collectPatientRoutes(enabled).map((r) => r.path)).toEqual(['orientacoes']);
    expect(collectStaffRoutes(enabled).map((r) => r.path)).toEqual(['agenda']);
  });

  it('sortByOrder is stable for equal orders', () => {
    const items = [
      { id: 'a', order: 1 },
      { id: 'b', order: 0 },
      { id: 'c', order: 1 },
      { id: 'd', order: 0 },
    ];
    expect(sortByOrder(items).map((i) => i.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
