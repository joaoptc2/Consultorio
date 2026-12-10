import type { ModuleKey, Permission } from '@jornada/shared';
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';

/**
 * Web module contract (docs/ARCHITECTURE.md §6.3). Each module exports one
 * `WebModuleDefinition` from `src/modules/<key>/index.tsx` and is listed in `src/modules/index.ts`.
 * The core only renders contributions of modules that are enabled for the tenant (bootstrap).
 */
export interface NavItem {
  id: string;
  to: string;
  label: string;
  icon: LucideIcon;
  order: number;
  /** Numeric badge (accent). Called as a React hook inside the nav item — must follow hook rules. */
  useBadge?: () => number | undefined;
  /** Hide the item when the current user lacks this permission. */
  permission?: Permission;
}

/**
 * Slots: places in core/other modules' screens where modules contribute components.
 * - `patient.summary`: clinical summary block (journey) — props `{ patientId: string; compact?: boolean }`
 * - `patient.actions`: action buttons (chat "Abrir conversa", agenda "Ver na agenda") — props `{ patientId: string }`
 * - `patient.header.badges`: badges next to the patient name — props `{ patientId: string }`
 * - `staff.dashboard.primaryAction`: primary button of the staff dashboard header ("+ Novo agendamento") — no props
 */
export type SlotName = 'patient.summary' | 'patient.actions' | 'patient.header.badges' | 'staff.dashboard.primaryAction';

export interface WebModuleDefinition {
  key: ModuleKey;
  patient?: {
    routes?: RouteObject[]; // children of PatientLayout (root "/"), e.g. path "orientacoes"
    tabs?: NavItem[]; // bottom bar ("Início" belongs to the core, order 0)
    homeSections?: { id: string; order: number; Component: ComponentType }[]; // patient Home blocks
  };
  staff?: {
    routes?: RouteObject[]; // children of StaffLayout ("/painel"), e.g. path "agenda"
    nav?: NavItem[]; // sidebar (Painel=0 and Pacientes=90 belong to the core)
    dashboardStats?: { id: string; order: number; Component: ComponentType }[]; // KPI cards of the dashboard
    dashboardPanels?: { id: string; order: number; area: 'main' | 'side'; Component: ComponentType }[];
    patientTabs?: { id: string; label: string; order: number; Component: ComponentType<{ patientId: string }> }[];
    settings?: { id: string; label: string; order: number; path: string; Component: ComponentType }[]; // /painel/configuracoes/<path>
  };
  platform?: { settingsPanel?: ComponentType<{ tenantId: string; settings: unknown; onChange(v: unknown): void }> };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- slot props differ per slot (see SlotName docs)
  slots?: Partial<Record<SlotName, ComponentType<any>>>;
  i18n?: Record<string, string>; // keys "journey.*" etc. (pt-BR default)
}

/** Props passed by the core to each slot (documented contract for module authors). */
export interface SlotProps {
  'patient.summary': { patientId: string; compact?: boolean };
  'patient.actions': { patientId: string };
  'patient.header.badges': { patientId: string };
  'staff.dashboard.primaryAction': Record<string, never>;
}

/**
 * `handle` accepted on module/core routes to adjust the surrounding layout:
 * `{ path: 'mensagens', element: <Chat/>, handle: { layout: { hideTabBar: true, fullBleed: true } } }`
 */
export interface RouteLayoutHandle {
  layout?: {
    /** Patient layout: hide the bottom tab bar (e.g. full-screen chat with its own composer). */
    hideTabBar?: boolean;
    /** Remove the default page padding (page draws edge to edge, handles safe areas itself). */
    fullBleed?: boolean;
  };
}
