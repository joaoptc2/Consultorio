/**
 * Module "chat" — STUB. Replaced by the chat module agent (see docs/MODULES.md).
 * Patient tab "Mensagens" + staff nav item "Mensagens", each with a placeholder page.
 */
import { MessageCircle } from 'lucide-react';
import { ModulePlaceholder, defineWebModule } from '@/core/modules';

export const chatWebModule = defineWebModule({
  key: 'chat',
  patient: {
    tabs: [{ id: 'chat.messages', to: '/mensagens', label: 'chat.nav', icon: MessageCircle, order: 20 }],
    routes: [{ path: 'mensagens', element: <ModulePlaceholder eyebrow="chat.stub.eyebrow" title="chat.nav" /> }],
  },
  staff: {
    nav: [{ id: 'chat.inbox', to: '/painel/mensagens', label: 'chat.nav', icon: MessageCircle, order: 20, permission: 'chat.read' }],
    routes: [{ path: 'mensagens', element: <ModulePlaceholder eyebrow="chat.stub.eyebrow" title="chat.nav" /> }],
  },
  i18n: {
    'chat.nav': 'Mensagens',
    'chat.stub.eyebrow': 'Módulo Mensagens',
  },
});

export default chatWebModule;
