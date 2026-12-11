/**
 * Web module “chat” (Mensagens) — docs/MODULES.md §chat, docs/modules/chat.md.
 *
 * Patient: tab “Mensagens” with unread badge and the full-screen conversation `/mensagens`
 * (no tab bar), plus a Home block while there are unread team messages.
 * Team: inbox `/painel/mensagens` (list · conversation · patient), nav badge, KPI “Mensagens sem
 * resposta”, patient tab “Mensagens”, slot `patient.actions` “Abrir conversa” and the settings page
 * `/painel/configuracoes/mensagens` (quick replies, team, hours, auto reply, notice).
 * Platform: the same settings form inside Plataforma → Clínica → Módulos.
 */
import { MessageCircle } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { defineWebModule } from '@/core/modules';
import { PageSpinner, Skeleton } from '@/core/ui';
import { PATIENT_CHAT_PATH, STAFF_INBOX_PATH } from './api';
import { usePatientChatBadge, useStaffChatBadge } from './badges';
import { chatMessages } from './i18n';
import { UnreadHomeSection } from './patient/UnreadHomeSection';
import { OpenConversationAction } from './staff/OpenConversationAction';
import { UnansweredStat } from './staff/UnansweredStat';

const PatientChatPage = lazy(() => import('./patient/PatientChatPage'));
const InboxPage = lazy(() => import('./staff/InboxPage'));
const ChatSettingsPage = lazy(() => import('./settings/ChatSettingsPage'));
const LazyPatientChatTab = lazy(() => import('./staff/PatientChatTab').then((m) => ({ default: m.PatientChatTab })));
const LazyPlatformSettingsPanel = lazy(() =>
  import('./settings/PlatformSettingsPanel').then((m) => ({ default: m.ChatPlatformSettingsPanel })),
);

/** The patient tab renders inside the core Tabs (no route Suspense boundary around it). */
function PatientChatTab({ patientId }: { patientId: string }) {
  return (
    <Suspense fallback={<PageSpinner />}>
      <LazyPatientChatTab patientId={patientId} />
    </Suspense>
  );
}

function PlatformSettingsPanel(props: { tenantId: string; settings: unknown; onChange(v: unknown): void }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <LazyPlatformSettingsPanel {...props} />
    </Suspense>
  );
}

export const chatWebModule = defineWebModule({
  key: 'chat',
  patient: {
    tabs: [
      {
        id: 'chat.messages',
        to: PATIENT_CHAT_PATH,
        label: 'chat.nav',
        icon: MessageCircle,
        order: 20,
        useBadge: usePatientChatBadge,
      },
    ],
    routes: [
      {
        path: PATIENT_CHAT_PATH.slice(1),
        element: <PatientChatPage />,
        handle: { layout: { hideTabBar: true, fullBleed: true } },
      },
    ],
    homeSections: [{ id: 'chat.unread', order: 20, Component: UnreadHomeSection }],
  },
  staff: {
    nav: [
      {
        id: 'chat.inbox',
        to: STAFF_INBOX_PATH,
        label: 'chat.nav',
        icon: MessageCircle,
        order: 20,
        permission: 'chat.read',
        useBadge: useStaffChatBadge,
      },
    ],
    // `mensagens`, `mensagens/:conversationId` and `mensagens/paciente/:patientId` — parsed by the page.
    routes: [{ path: 'mensagens/*', element: <InboxPage /> }],
    dashboardStats: [{ id: 'chat.unanswered', order: 40, Component: UnansweredStat }],
    patientTabs: [{ id: 'chat', label: 'chat.tab.label', order: 20, Component: PatientChatTab }],
    settings: [{ id: 'chat.settings', label: 'chat.settings.nav', order: 20, path: 'mensagens', Component: ChatSettingsPage, editsModuleSettings: true }],
  },
  platform: { settingsPanel: PlatformSettingsPanel },
  slots: {
    'patient.actions': OpenConversationAction,
  },
  i18n: chatMessages,
});

export default chatWebModule;
