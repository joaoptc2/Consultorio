/**
 * Module "agenda" — STUB. Replaced by the agenda module agent (see docs/MODULES.md).
 * Patient tab "Agenda" + staff nav item "Agenda", each with a placeholder page.
 */
import { Calendar } from 'lucide-react';
import { ModulePlaceholder, defineWebModule } from '@/core/modules';

export const agendaWebModule = defineWebModule({
  key: 'agenda',
  patient: {
    tabs: [{ id: 'agenda.appointments', to: '/agenda', label: 'agenda.nav', icon: Calendar, order: 30 }],
    routes: [{ path: 'agenda', element: <ModulePlaceholder eyebrow="agenda.stub.eyebrow" title="agenda.nav" /> }],
  },
  staff: {
    nav: [{ id: 'agenda.calendar', to: '/painel/agenda', label: 'agenda.nav', icon: Calendar, order: 10, permission: 'agenda.read' }],
    routes: [{ path: 'agenda', element: <ModulePlaceholder eyebrow="agenda.stub.eyebrow" title="agenda.nav" /> }],
  },
  i18n: {
    'agenda.nav': 'Agenda',
    'agenda.stub.eyebrow': 'Módulo Agenda',
  },
});

export default agendaWebModule;
