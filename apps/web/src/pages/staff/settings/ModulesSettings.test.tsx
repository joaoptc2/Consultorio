import { AGENDA_CLINIC_EDITABLE_SETTINGS, CHAT_CLINIC_EDITABLE_SETTINGS, type ClinicModuleDto } from '@jornada/shared';
import { screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { collectSettings } from '@/core/modules';
import { webModules } from '@/modules';
import { renderCore } from '@/test/renderCore';
import ModulesSettingsPage from './ModulesSettings';

beforeAll(() => {
  // jsdom has no ResizeObserver (used by Radix Switch to measure its thumb).
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

/** Mirrors JOURNEY_CLINIC_EDITABLE_SETTINGS (apps/api/src/modules/journey/settings.ts). */
const JOURNEY_KEYS = ['pendingExamsWindowDays', 'todoWindowDays', 'taskReminders', 'reminderHour', 'notifyStaffOnExamSubmitted', 'patientExamUpload'];

const items: ClinicModuleDto[] = [
  {
    key: 'journey',
    name: 'Jornada',
    description: 'Jornada cirúrgica.',
    settings: { pendingExamsWindowDays: 30, todoWindowDays: 7, taskReminders: true, reminderHour: 9, notifyStaffOnExamSubmitted: true, patientExamUpload: true, maxFilesPerExam: 5 },
    clinicEditableSettings: JOURNEY_KEYS,
  },
  {
    key: 'chat',
    name: 'Mensagens',
    description: 'Conversa com a equipe.',
    settings: { teamName: 'Equipe Fadel', teamInitials: 'EF', businessHours: { mon: [] }, notifyRoles: ['admin'], allowAttachments: true },
    clinicEditableSettings: [...CHAT_CLINIC_EDITABLE_SETTINGS],
  },
  {
    key: 'agenda',
    name: 'Agenda',
    description: 'Consultas e cirurgias.',
    settings: { weekDays: [1, 2, 3, 4, 5], dayStart: '07:00', dayEnd: '19:00', slotMinutes: 30, googleEventPrivacy: 'name_and_type', patientCanReschedule: true },
    clinicEditableSettings: [...AGENDA_CLINIC_EDITABLE_SETTINGS],
  },
];

describe('Configurações → Módulos (MOD-1)', () => {
  it('links chat and agenda to their own pt-BR pages instead of the generic form', async () => {
    renderCore(<ModulesSettingsPage />, {
      role: 'admin',
      path: '/painel/configuracoes/modulos',
      modules: [...webModules],
      routes: { 'GET /api/admin/modules': { items } },
    });
    const chat = await screen.findByRole('article', { name: 'Mensagens' });
    expect(within(chat).getByRole('link', { name: 'Mensagens' })).toHaveAttribute('href', '/painel/configuracoes/mensagens');
    expect(within(chat).getByText('Os ajustes deste módulo ficam em Mensagens.')).toBeInTheDocument();
    const agenda = screen.getByRole('article', { name: 'Agenda' });
    expect(within(agenda).getByRole('link', { name: 'Agenda' })).toHaveAttribute('href', '/painel/configuracoes/agenda');

    // No English fallback labels nor raw JSON editors anywhere on the page.
    for (const english of ['Team name', 'Business hours', 'Notify roles', 'Week days', 'Day start', 'Google event privacy', 'Patient can reschedule']) {
      expect(screen.queryByText(english)).not.toBeInTheDocument();
    }
    expect(screen.queryByDisplayValue('name_and_type')).not.toBeInTheDocument();
    expect(within(chat).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(agenda).queryByRole('textbox')).not.toBeInTheDocument();

    // Journey has no settings page of its own for these keys → generic form, labelled in pt-BR.
    const journey = screen.getByRole('article', { name: 'Jornada' });
    expect(within(journey).getByText('Lembrar o paciente das orientações')).toBeInTheDocument();
    expect(within(journey).getByText('Antecedência do “Para fazer agora” (dias)')).toBeInTheDocument();
  });

  it('labels every clinic-editable key of modules that rely on the generic form', () => {
    const ownPage = new Set(collectSettings(webModules).filter((s) => s.editsModuleSettings).map((s) => s.moduleKey));
    expect([...ownPage].sort()).toEqual(['agenda', 'chat', 'whatsapp']);
    const messages = Object.fromEntries(webModules.map((m) => [m.key, m.i18n ?? {}]));
    const unlabeled = items
      .filter((m) => !ownPage.has(m.key))
      .flatMap((m) => m.clinicEditableSettings.filter((key) => !messages[m.key]?.[`${m.key}.settings.${key}`]).map((key) => `${m.key}.${key}`));
    expect(unlabeled).toEqual([]);
  });
});
