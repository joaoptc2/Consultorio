/**
 * Web module “whatsapp” (manual mode) — docs/MODULES.md §whatsapp, docs/WHATSAPP.md (operator guide).
 *
 * Team: settings page `/painel/configuracoes/whatsapp` (number, credentials, webhook, templates,
 * checklist, demo tools and the module settings), the unmatched numbers queue
 * `/painel/whatsapp/nao-identificados` (nav badge, realtime), the conversation banner (24 h window,
 * approved templates, consent), the patient consent badge/action and the agenda reminder by
 * template (wa.me stays as fallback).
 * Patient: “Receber avisos pelo WhatsApp” in Conta, a one-time Home card and the optional
 * (unchecked) invite checkbox.
 * Platform: live account state + the same settings form in Plataforma → Clínica → Módulos.
 */
import { MessageSquareDashed } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { useAuth } from '@/core/auth';
import { type PlatformSettingsPanelProps, defineWebModule, useModuleSettings } from '@/core/modules';
import { Skeleton } from '@/core/ui';
import { UNMATCHED_PATH } from './api';
import { useUnmatchedCount } from './hooks/queries';
import { useUnmatchedRealtime } from './hooks/realtime';
import { whatsappMessages } from './i18n';
import { AccountSection } from './patient/AccountSection';
import { HomeConsentCard } from './patient/HomeConsentCard';
import { InviteOptIn } from './patient/InviteOptIn';
import { AppointmentReminder } from './staff/AppointmentReminder';
import { ConsentAction } from './staff/ConsentAction';
import { ConsentBadge } from './staff/ConsentBadge';
import { ThreadBanner } from './staff/ThreadBanner';

const WhatsAppSettingsPage = lazy(() => import('./settings/WhatsAppSettingsPage'));
const UnmatchedPage = lazy(() => import('./staff/UnmatchedPage'));
const LazyPlatformSettingsPanel = lazy(() =>
  import('./settings/PlatformSettingsPanel').then((m) => ({ default: m.WhatsAppPlatformSettingsPanel })),
);

function PlatformSettingsPanel(props: PlatformSettingsPanelProps) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <LazyPlatformSettingsPanel {...props} />
    </Suspense>
  );
}

/** Open entries of the unmatched queue (nav badge), kept live by `whatsapp:unmatched`. */
function useUnmatchedBadge(): number | undefined {
  const { can } = useAuth();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const allowed = can('whatsapp.read');
  const count = useUnmatchedCount(allowed && connected);
  useUnmatchedRealtime();
  return allowed && count.data ? count.data : undefined;
}

export const whatsappWebModule = defineWebModule({
  key: 'whatsapp',
  patient: {
    homeSections: [{ id: 'whatsapp.consent', order: 15, Component: HomeConsentCard }],
  },
  staff: {
    nav: [
      {
        id: 'whatsapp.unmatched',
        to: UNMATCHED_PATH,
        label: 'whatsapp.unmatched.nav',
        icon: MessageSquareDashed,
        order: 21,
        permission: 'whatsapp.unmatched.manage',
        useBadge: useUnmatchedBadge,
      },
    ],
    routes: [{ path: UNMATCHED_PATH.replace('/painel/', ''), element: <UnmatchedPage /> }],
    settings: [
      { id: 'whatsapp.settings', label: 'whatsapp.settings.nav', order: 25, path: 'whatsapp', Component: WhatsAppSettingsPage, editsModuleSettings: true },
    ],
  },
  platform: { settingsPanel: PlatformSettingsPanel },
  slots: {
    'chat.thread.banner': ThreadBanner,
    'patient.header.badges': ConsentBadge,
    'patient.actions': ConsentAction,
    'account.sections': AccountSection,
    'auth.invite.fields': InviteOptIn,
    'agenda.appointment.reminder': AppointmentReminder,
  },
  i18n: whatsappMessages,
});

export default whatsappWebModule;
