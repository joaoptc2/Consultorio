import type { ModuleKey } from '@jornada/shared';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';
import type { NavItem, SlotName, WebModuleDefinition } from './types';

/** Anything with an `order` (and optional stable `id`). */
interface Ordered {
  order: number;
}

/** Sorts by `order`, keeping the original order on ties (stable). Does not mutate. */
export function sortByOrder<T extends Ordered>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.order - b.item.order || a.index - b.index)
    .map((x) => x.item);
}

/**
 * Registered modules that are enabled for the tenant (bootstrap `modules[].key`), in REGISTRY order
 * (`src/modules/index.ts`). Unknown keys (enabled in the API but without a web module) are ignored.
 */
export function selectEnabledModules(
  registered: readonly WebModuleDefinition[],
  enabledKeys: readonly ModuleKey[] | ReadonlySet<ModuleKey>,
): WebModuleDefinition[] {
  const enabled = enabledKeys instanceof Set ? enabledKeys : new Set(enabledKeys as readonly ModuleKey[]);
  return registered.filter((m) => enabled.has(m.key));
}

/** Item tagged with the module that contributed it. */
export type FromModule<T> = T & { moduleKey: ModuleKey };

function collect<T extends Ordered>(
  modules: readonly WebModuleDefinition[],
  pick: (m: WebModuleDefinition) => readonly T[] | undefined,
): FromModule<T>[] {
  const all: FromModule<T>[] = [];
  for (const m of modules) {
    for (const item of pick(m) ?? []) all.push({ ...item, moduleKey: m.key });
  }
  return sortByOrder(all);
}

/** Patient bottom-bar tabs of the given modules, merged with `core` items, sorted by order. */
export function collectPatientTabs(modules: readonly WebModuleDefinition[], core: readonly NavItem[] = []): (NavItem & { moduleKey?: ModuleKey })[] {
  return sortByOrder([...core, ...collect(modules, (m) => m.patient?.tabs)]);
}

/** Staff sidebar items of the given modules, merged with `core` items, sorted by order. */
export function collectStaffNav(modules: readonly WebModuleDefinition[], core: readonly NavItem[] = []): (NavItem & { moduleKey?: ModuleKey })[] {
  return sortByOrder([...core, ...collect(modules, (m) => m.staff?.nav)]);
}

export type HomeSection = NonNullable<NonNullable<WebModuleDefinition['patient']>['homeSections']>[number];
export type DashboardStat = NonNullable<NonNullable<WebModuleDefinition['staff']>['dashboardStats']>[number];
export type DashboardPanel = NonNullable<NonNullable<WebModuleDefinition['staff']>['dashboardPanels']>[number];
export type PatientTab = NonNullable<NonNullable<WebModuleDefinition['staff']>['patientTabs']>[number];
export type SettingsEntry = NonNullable<NonNullable<WebModuleDefinition['staff']>['settings']>[number];

export function collectHomeSections(modules: readonly WebModuleDefinition[]): FromModule<HomeSection>[] {
  return collect(modules, (m) => m.patient?.homeSections);
}

export function collectDashboardStats(modules: readonly WebModuleDefinition[]): FromModule<DashboardStat>[] {
  return collect(modules, (m) => m.staff?.dashboardStats);
}

export function collectDashboardPanels(
  modules: readonly WebModuleDefinition[],
  area?: DashboardPanel['area'],
): FromModule<DashboardPanel>[] {
  const panels = collect(modules, (m) => m.staff?.dashboardPanels);
  return area ? panels.filter((p) => p.area === area) : panels;
}

export function collectPatientTabsForStaff(modules: readonly WebModuleDefinition[]): FromModule<PatientTab>[] {
  return collect(modules, (m) => m.staff?.patientTabs);
}

export function collectSettings(modules: readonly WebModuleDefinition[]): FromModule<SettingsEntry>[] {
  return collect(modules, (m) => m.staff?.settings);
}

/** Patient routes (children of "/") contributed by the given modules, in registry order. */
export function collectPatientRoutes(modules: readonly WebModuleDefinition[]): RouteObject[] {
  return modules.flatMap((m) => m.patient?.routes ?? []);
}

/** Staff routes (children of "/painel") contributed by the given modules, in registry order. */
export function collectStaffRoutes(modules: readonly WebModuleDefinition[]): RouteObject[] {
  return modules.flatMap((m) => m.staff?.routes ?? []);
}

/** Slot contributions (`[moduleKey, Component]`) for a slot name, in registry order. */
export function collectSlot(
  modules: readonly WebModuleDefinition[],
  name: SlotName,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- slot props are slot-specific
): { moduleKey: ModuleKey; Component: ComponentType<any> }[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: { moduleKey: ModuleKey; Component: ComponentType<any> }[] = [];
  for (const m of modules) {
    const Component = m.slots?.[name];
    if (Component) out.push({ moduleKey: m.key, Component });
  }
  return out;
}
