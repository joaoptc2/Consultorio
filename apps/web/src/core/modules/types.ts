import type { ChatConversationDetail, ModuleKey, Permission, Role } from '@jornada/shared';
import type { LucideIcon } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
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
 * - `chat.thread.banner`: notice above the staff composer of a conversation (e.g. WhatsApp 24h window,
 *   “send template”) — props `{ conversation: ChatConversationDetail; patient: ChatConversationDetail['patient']; appOnly?: boolean }`
 * - `account.sections`: extra sections of the account page (`/conta`), each renders its own
 *   `<section>` with a heading (e.g. WhatsApp opt-in) — props `{ userId: string; role: Role }`
 * - `auth.invite.fields`: optional fields of the invite acceptance form (`/convite/:token`), e.g. a
 *   WhatsApp opt-in checkbox. Each module keeps its value under its own key with `setValue(key, v)`;
 *   the values are sent as `extensions` and arrive in the `user.invite.accepted` event — props
 *   `AuthInviteFieldsSlotProps`
 * - `agenda.appointment.reminder`: the primary reminder action of an appointment in the staff agenda
 *   (whatsapp: approved template through the clinic's number). A contribution renders its own
 *   button, or the agenda's `fallback` (wa.me link) when it cannot send — props
 *   `AgendaAppointmentReminderSlotProps`. Without contributions the agenda shows its fallback.
 */
export type SlotName =
  | 'patient.summary'
  | 'patient.actions'
  | 'patient.header.badges'
  | 'staff.dashboard.primaryAction'
  | 'chat.thread.banner'
  | 'account.sections'
  | 'auth.invite.fields'
  | 'agenda.appointment.reminder';

export interface WebModuleDefinition {
  key: ModuleKey;
  patient?: {
    routes?: RouteObject[]; // children of PatientLayout (root "/"), e.g. path "orientacoes"
    tabs?: NavItem[]; // bottom bar ("Início" belongs to the core, order 0)
    /**
     * Patient Home blocks. A block may render nothing (return null); when every block is empty the
     * core shows its empty state. `greeting: true` = the block renders the page greeting and `<h1>`
     * itself (journey), so the core hides its own “Olá, {nome}” heading.
     */
    homeSections?: { id: string; order: number; Component: ComponentType; greeting?: boolean }[];
  };
  staff?: {
    routes?: RouteObject[]; // children of StaffLayout ("/painel"), e.g. path "agenda"
    nav?: NavItem[]; // sidebar (Painel=0 and Pacientes=90 belong to the core)
    dashboardStats?: { id: string; order: number; Component: ComponentType }[]; // KPI cards of the dashboard
    dashboardPanels?: { id: string; order: number; area: 'main' | 'side'; Component: ComponentType }[];
    patientTabs?: { id: string; label: string; order: number; Component: ComponentType<{ patientId: string }> }[];
    /**
     * Pages under /painel/configuracoes/<path>. `editsModuleSettings: true` = the page edits every
     * clinic-editable setting of the module (pt-BR labels, proper controls), so Configurações →
     * Módulos links to it instead of rendering the generic form. Modules without such a page get
     * the generic form, and must then label each clinic-editable key in i18n as
     * `<module>.settings.<key>` (+ optional `.hint`) — docs/MODULES.md.
     */
    settings?: { id: string; label: string; order: number; path: string; Component: ComponentType; editsModuleSettings?: boolean }[];
  };
  platform?: { settingsPanel?: ComponentType<PlatformSettingsPanelProps> };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- slot props differ per slot (see SlotName docs)
  slots?: Partial<Record<SlotName, ComponentType<any>>>;
  i18n?: Record<string, string>; // keys "journey.*" etc. (pt-BR default)
}

/**
 * Props of `platform.settingsPanel` (Plataforma → Clínica → Módulos). `settings` is the platform's
 * draft (the core owns saving); `state` is the module's live `publicState` for that clinic (e.g.
 * WhatsApp `{ connected, displayPhone }`) — null when the module is off or has none.
 */
export interface PlatformSettingsPanelProps {
  tenantId: string;
  settings: unknown;
  onChange(v: unknown): void;
  state?: Record<string, unknown> | null;
  /**
   * Field errors of the last refused save (API validation details mapped to setting keys, e.g.
   * `{ optOutKeywords: 'Palavra muito longa' }`); cleared when the draft changes. Panels show them
   * inline next to the field, merged with their own client-side validation.
   */
  errors?: Record<string, string>;
}

/** Props passed by the core to each slot (documented contract for module authors). */
export interface SlotProps {
  'patient.summary': { patientId: string; compact?: boolean };
  'patient.actions': { patientId: string };
  'patient.header.badges': { patientId: string };
  'staff.dashboard.primaryAction': Record<string, never>;
  'chat.thread.banner': {
    conversation: ChatConversationDetail;
    patient: ChatConversationDetail['patient'];
    /** The team switched the composer to “Responder só pelo app” (external-channel conversations). */
    appOnly?: boolean;
  };
  'account.sections': { userId: string; role: Role };
  'auth.invite.fields': AuthInviteFieldsSlotProps;
  'agenda.appointment.reminder': AgendaAppointmentReminderSlotProps;
}

/** Props of the `agenda.appointment.reminder` slot (staff agenda detail panel, active appointment with patient). */
export interface AgendaAppointmentReminderSlotProps {
  appointmentId: string;
  patientId: string;
  patientName: string;
  /** Safe `https://wa.me/…` link with the reminder text (null without a patient phone). */
  whatsappUrl: string | null;
  /** The agenda's own reminder action (wa.me button) — render it when the module cannot send. */
  fallback: ReactNode;
  /** Records the reminder on the appointment (“último lembrete”) after the module sent one. */
  onReminded: () => void;
}

/** Props of the `auth.invite.fields` slot (public page: no session yet). */
export interface AuthInviteFieldsSlotProps {
  role: Role;
  /** Phone of the invited user in E.164, when the clinic registered one. */
  phoneE164: string | null;
  /** Current values by module key (`extensions` of the accept request). */
  values: Readonly<Record<string, unknown>>;
  /** Sets the value of a module (use your own module key); `undefined` removes it. */
  setValue: (moduleKey: ModuleKey, value: unknown) => void;
  disabled: boolean;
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
