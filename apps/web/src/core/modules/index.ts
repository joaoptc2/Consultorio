export type { AgendaAppointmentReminderSlotProps, AuthInviteFieldsSlotProps, NavItem, PlatformSettingsPanelProps, RouteLayoutHandle, SlotName, SlotProps, WebModuleDefinition } from './types';
export {
  collectDashboardPanels,
  collectDashboardStats,
  collectHomeSections,
  collectPatientRoutes,
  collectPatientTabs,
  collectPatientTabsForStaff,
  collectSettings,
  collectSlot,
  collectStaffNav,
  collectStaffRoutes,
  selectEnabledModules,
  sortByOrder,
} from './registry';
export type { DashboardPanel, DashboardStat, FromModule, HomeSection, PatientTab, SettingsEntry } from './registry';
export { ModulesProvider, useEnabledModules, useModuleEnabled, useModuleSettings, useModules } from './ModulesProvider';
export type { ModulesContextValue } from './ModulesProvider';
export { ModulePlaceholder } from './ModulePlaceholder';
export { Slot, useHasSlot } from './Slot';

/** Helper for module authors: identity function that type-checks a module definition. */
export function defineWebModule<T extends import('./types').WebModuleDefinition>(definition: T): T {
  return definition;
}
