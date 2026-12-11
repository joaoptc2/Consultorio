import { CHAT_CLINIC_EDITABLE_SETTINGS } from '@jornada/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { quickReply } from '../test/fixtures';
import { STAFF_PERMISSIONS, json, renderChat } from '../test/render';
import ChatSettingsPage from './ChatSettingsPage';

vi.mock('@/core/realtime', () => ({ useSocketEvent: () => undefined, emitSocket: () => undefined }));

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

const ADMIN = [...STAFF_PERMISSIONS, 'chat.quick_replies.manage', 'clinic.settings.manage'] as const;

function chatModule(settings: Record<string, unknown> = {}) {
  return {
    key: 'chat',
    name: 'Mensagens',
    description: 'Conversa entre paciente e equipe',
    settings: { teamName: 'Equipe Fadel', teamInitials: 'FC', whatsappNotice: 'Os avisos também chegam no seu WhatsApp.', ...settings },
    clinicEditableSettings: [...CHAT_CLINIC_EDITABLE_SETTINGS],
  };
}

describe('chat settings (/painel/configuracoes/mensagens)', () => {
  it('saves only the changed keys', async () => {
    const puts: unknown[] = [];
    renderChat(<ChatSettingsPage />, {
      role: 'admin',
      permissions: [...ADMIN],
      routes: {
        'GET /api/m/chat/quick-replies': { items: [quickReply({ title: 'Lembrete de exames' })] },
        'GET /api/admin/modules': { items: [chatModule()] },
        'PUT /api/admin/modules/chat/settings': (init?: RequestInit) => {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          puts.push(body);
          return chatModule(body);
        },
      },
    });
    expect(await screen.findByText('Lembrete de exames')).toBeInTheDocument();
    const name = await screen.findByLabelText('Nome da equipe', { exact: true });
    expect(name).toHaveValue('Equipe Fadel');
    fireEvent.change(name, { target: { value: 'Equipe Dr. Samir' } });
    expect(screen.getByText('Alterações não salvas')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(puts).toEqual([{ teamName: 'Equipe Dr. Samir' }]));
    expect(await screen.findByText('Configurações de mensagens salvas')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Alterações não salvas')).not.toBeInTheDocument());
  });

  it('blocks invalid opening hours before calling the API', async () => {
    const puts: unknown[] = [];
    renderChat(<ChatSettingsPage />, {
      role: 'admin',
      permissions: [...ADMIN],
      routes: {
        'GET /api/m/chat/quick-replies': { items: [] },
        'GET /api/admin/modules': { items: [chatModule()] },
        'PUT /api/admin/modules/chat/settings': (init?: RequestInit) => {
          puts.push(JSON.parse(String(init?.body)));
          return chatModule();
        },
      },
    });
    const end = await screen.findByLabelText('Fim do intervalo 1 de Segunda');
    fireEvent.change(end, { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('O fim deve ser depois do início')).toBeInTheDocument();
    expect(end).toHaveAttribute('aria-invalid', 'true');
    expect(puts).toEqual([]);
    // The first invalid field gets the focus even where `scrollIntoView` does not exist (jsdom):
    // this used to throw an uncaught TypeError from the animation frame.
    await waitFor(() => expect(end).toHaveFocus());
  });

  it('maps server validation errors to the fields', async () => {
    renderChat(<ChatSettingsPage />, {
      role: 'admin',
      permissions: [...ADMIN],
      routes: {
        'GET /api/m/chat/quick-replies': { items: [] },
        'GET /api/admin/modules': { items: [chatModule()] },
        'PUT /api/admin/modules/chat/settings': json(400, {
          error: { code: 'VALIDATION_ERROR', message: 'Dados inválidos', details: [{ path: 'body.teamName', message: 'Nome reservado' }] },
        }),
      },
    });
    fireEvent.change(await screen.findByLabelText('Nome da equipe', { exact: true }), { target: { value: 'Equipe X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Nome reservado')).toBeInTheDocument();
  });

  it('shows an empty quick-reply list and opens the editor', async () => {
    renderChat(<ChatSettingsPage />, {
      role: 'admin',
      permissions: [...ADMIN],
      routes: { 'GET /api/m/chat/quick-replies': { items: [] }, 'GET /api/admin/modules': { items: [chatModule()] } },
    });
    expect(await screen.findByText('Nenhuma resposta rápida')).toBeInTheDocument();
    // PW10: the intro keeps a 16rem basis so “Nova resposta” wraps below it on phones (the text was
    // squeezed into a ~120px column at 375px).
    expect(document.querySelector('[data-quick-replies-intro]')?.className).toContain('flex-[1_1_16rem]');
    fireEvent.click(screen.getByRole('button', { name: 'Nova resposta' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nova resposta rápida' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialog).findAllByRole('textbox')).toHaveLength(2);
  });

  it('is restricted for users without the admin permissions', async () => {
    renderChat(<ChatSettingsPage />, { role: 'staff' });
    expect(await screen.findByText('Acesso restrito')).toBeInTheDocument();
  });
});
