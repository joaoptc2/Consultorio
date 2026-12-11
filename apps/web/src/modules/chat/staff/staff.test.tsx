import { CHAT_SOCKET_EVENTS, type ChatConversationSummary, type ChatMessagePage, type StaffDto } from '@jornada/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStaffChatBadge } from '../badges';
import { clearPendingMessages } from '../lib/pending';
import { ANA, IDS, SAMIR, detail, message, quickReply, summary } from '../test/fixtures';
import { STAFF_PERMISSIONS, type SocketHandlers, emitTo, json, renderChat } from '../test/render';
import InboxPage from './InboxPage';
import { OpenConversationAction } from './OpenConversationAction';
import { PatientChatTab } from './PatientChatTab';
import { UnansweredStat } from './UnansweredStat';

const socket = vi.hoisted(() => ({ handlers: new Map() as SocketHandlers }));
vi.mock('@/core/realtime', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    emitSocket: () => undefined,
    useSocketEvent: (event: string, handler: (payload: unknown) => void) => {
      const ref = useRef(handler);
      ref.current = handler;
      useEffect(() => {
        const fn = (payload: unknown) => ref.current(payload);
        if (!socket.handlers.has(event)) socket.handlers.set(event, new Set());
        socket.handlers.get(event)!.add(fn);
        return () => void socket.handlers.get(event)?.delete(fn);
      }, [event]);
    },
  };
});

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  clearPendingMessages();
  socket.handlers.clear();
});

const STATS = { awaitingReply: 5, byChannel: { app: 3, whatsapp: 2 }, unreadConversations: 2, unreadMessages: 4, openConversations: 6, mine: 1 };

function staffMember(overrides: Partial<StaffDto>): StaffDto {
  return {
    id: IDS.ana,
    name: 'Ana Ribeiro',
    email: 'ana@fadel.demo',
    role: 'staff',
    jobTitle: 'Atendimento',
    phone: null,
    isProfessional: false,
    color: null,
    status: 'active',
    avatarUrl: null,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function inboxRoutes(extra: Record<string, unknown> = {}) {
  const conversation = detail();
  const carla = summary({ patient: { id: '00000000-0000-4000-8000-0000000000a2', name: 'Carla Mendes', avatarUrl: null, status: 'active' }, channel: 'whatsapp', unreadCount: 2, lastMessageAt: '2026-12-10T11:47:00.000Z', lastMessagePreview: 'Oi! Posso tomar banho normalmente?' });
  const { patient: _patient, ...rest } = conversation;
  const row: ChatConversationSummary = { ...rest, patient: { id: IDS.patient, name: 'Mariana Costa', avatarUrl: null, status: 'active' } };
  return {
    'GET /api/m/chat/conversations': { items: [row, carla], nextCursor: null },
    [`GET /api/m/chat/conversations/${IDS.conversation}`]: conversation,
    [`GET /api/m/chat/conversations/${IDS.conversation}/messages`]: {
      items: [
        message({ body: 'Bom dia! Faço o hemograma amanhã cedo.', senderType: 'patient', createdAt: '2026-12-10T12:20:00.000Z' }),
        message({ body: 'Perfeito. Sua avaliação anestésica ficou para 12/12.', createdAt: '2026-12-10T12:22:00.000Z' }),
      ],
      nextCursor: null,
    },
    [`POST /api/m/chat/conversations/${IDS.conversation}/read`]: { conversationId: IDS.conversation, readAt: new Date().toISOString(), unreadCount: 0 },
    'GET /api/m/chat/quick-replies': { items: [quickReply({ title: 'Lembrete de exames', body: 'Olá, {nome}! Envie seus exames por aqui.' }), quickReply({ title: 'Confirmar horário', body: 'Pode confirmar o horário?' })] },
    'GET /api/m/chat/stats': STATS,
    'GET /api/m/chat/unread-count': { count: 4, conversations: 2 },
    ...extra,
  };
}

describe('team inbox (/painel/mensagens)', () => {
  it('lists conversations with channel tags, unread markers and the selected thread (prototype 7)', async () => {
    renderChat(<InboxPage />, { role: 'staff', path: `/painel/mensagens/${IDS.conversation}`, pattern: '/painel/mensagens/*', routes: inboxRoutes() });

    const list = await screen.findByRole('list', { name: 'Conversas' });
    const rows = within(list).getAllByRole('link');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('aria-current', 'page');
    expect(within(rows[1]!).getByText('WhatsApp')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('2 mensagens não lidas')).toBeInTheDocument();

    const thread = await screen.findByRole('region', { name: 'Conversa com Mariana Costa' });
    expect(within(thread).getByRole('heading', { name: 'Mariana Costa' })).toBeInTheDocument();
    expect(within(thread).getByText('Mastopexia com prótese · Dr. Samir')).toBeInTheDocument();
    expect(within(thread).getByText('Via app')).toBeInTheDocument();
    expect(await within(thread).findByText('Perfeito. Sua avaliação anestésica ficou para 12/12.')).toBeInTheDocument();
    expect(within(thread).getByText(/^Ana · \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(thread).getByRole('textbox', { name: 'Responder como Ana · Atendimento' })).toBeInTheDocument();
  });

  it('inserts a quick reply with the patient name and sends it optimistically', async () => {
    const posted: unknown[] = [];
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes({
        [`POST /api/m/chat/conversations/${IDS.conversation}/messages`]: (init?: RequestInit) => {
          const body = JSON.parse(String(init?.body)) as { body: string; clientId: string };
          posted.push(body);
          return json(201, message({ body: body.body, clientId: body.clientId, createdAt: new Date().toISOString() }));
        },
      }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Inserir resposta rápida “Lembrete de exames”' }));
    const input = screen.getByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    expect(input).toHaveValue('Olá, Mariana! Envie seus exames por aqui.');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('Olá, Mariana! Envie seus exames por aqui.')).toBeInTheDocument());
    expect(posted[0]).toMatchObject({ body: 'Olá, Mariana! Envie seus exames por aqui.', clientId: expect.any(String) });
    expect(input).toHaveValue('');
  });

  it('assigns the conversation to a doctor', async () => {
    let assignBody: unknown;
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes({
        'GET /api/staff': { items: [staffMember({}), staffMember({ id: IDS.samir, name: 'Dr. Samir Fádels', role: 'doctor', jobTitle: 'Cirurgião plástico', isProfessional: true })] },
        [`POST /api/m/chat/conversations/${IDS.conversation}/assign`]: (init?: RequestInit) => {
          assignBody = JSON.parse(String(init?.body));
          return { ...summary({ id: IDS.conversation }), assignedTo: { id: SAMIR.id, name: SAMIR.name, jobTitle: SAMIR.jobTitle, role: 'doctor' } };
        },
      }),
    });
    const [button] = await screen.findAllByRole('button', { name: 'Encaminhar ao médico' });
    fireEvent.click(button!);
    const dialog = await screen.findByRole('dialog', { name: 'Encaminhar ao médico' });
    expect(await within(dialog).findByText('Médicos e profissionais')).toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /Dr\. Samir Fádels/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Encaminhar' }));
    await waitFor(() => expect(assignBody).toEqual({ userId: SAMIR.id }));
    expect(await screen.findByText('Conversa encaminhada para Dr. Samir Fádels')).toBeInTheDocument();
  });

  it('filters by the URL and shows the active filter as a removable pill', async () => {
    const { calls } = renderChat(<InboxPage />, { role: 'staff', path: '/painel/mensagens?filtro=awaiting', pattern: '/painel/mensagens/*', routes: inboxRoutes() });
    expect(await screen.findByRole('button', { name: 'Remover filtro “Sem resposta”' })).toBeInTheDocument();
    expect(screen.getByText('Selecione uma conversa')).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path === '/api/m/chat/conversations')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Remover filtro “Sem resposta”' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Remover filtro/ })).not.toBeInTheDocument());
  });

  // PW8: system messages are auto replies, agenda reminders and WhatsApp template copies the team
  // sent — the summary carries no kind, so the preview names the clinic (like the thread does).
  it('prefixes the preview with “Você” for team messages and “Clínica” for system ones', async () => {
    const auto = summary({
      patient: { id: '00000000-0000-4000-8000-0000000000a3', name: 'Juliana Prado', avatarUrl: null, status: 'active' },
      lastMessageSenderType: 'system',
      lastMessagePreview: 'Recebemos sua mensagem fora do horário.',
    });
    const team = summary({
      patient: { id: '00000000-0000-4000-8000-0000000000a4', name: 'Beatriz Lima', avatarUrl: null, status: 'active' },
      lastMessageSenderType: 'staff',
      lastMessagePreview: 'Está tudo bem com o curativo.',
    });
    renderChat(<InboxPage />, {
      role: 'staff',
      path: '/painel/mensagens',
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes({ 'GET /api/m/chat/conversations': { items: [auto, team], nextCursor: null } }),
    });
    expect(await screen.findByText('Clínica: Recebemos sua mensagem fora do horário.')).toBeInTheDocument();
    expect(screen.getByText('Você: Está tudo bem com o curativo.')).toBeInTheDocument();
    expect(screen.queryByText(/^Você: Recebemos/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Automática:/)).not.toBeInTheDocument();
  });

  it('hides the attachment button when the clinic turned attachments off', async () => {
    const first = renderChat(<InboxPage />, { role: 'staff', path: `/painel/mensagens/${IDS.conversation}`, pattern: '/painel/mensagens/*', routes: inboxRoutes() });
    expect(await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anexar foto, PDF, áudio ou vídeo' })).toBeInTheDocument();
    first.unmount();
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes(),
      chatSettings: { allowAttachments: false },
    });
    expect(await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anexar foto, PDF, áudio ou vídeo' })).not.toBeInTheDocument();
  });

  it('shows the empty state of an empty inbox', async () => {
    renderChat(<InboxPage />, { role: 'staff', path: '/painel/mensagens', pattern: '/painel/mensagens/*', routes: inboxRoutes({ 'GET /api/m/chat/conversations': { items: [], nextCursor: null } }) });
    expect(await screen.findByText('Nenhuma conversa ainda')).toBeInTheDocument();
  });

  it('shows a not-found state for an unknown conversation', async () => {
    renderChat(<InboxPage />, {
      role: 'staff',
      path: '/painel/mensagens/00000000-0000-4000-8000-00000000dead',
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes({ 'GET /api/m/chat/conversations/00000000-0000-4000-8000-00000000dead': json(404, { error: { code: 'NOT_FOUND', message: 'Conversa não encontrada' } }) }),
    });
    expect(await screen.findByText('Ela pode ter sido removida ou pertencer a outra clínica.')).toBeInTheDocument();
  });
});

describe('inbox cache across screens', () => {
  /** Inbox ↔ another staff page with the sidebar (and its badge hook) mounted, like the real shell. */
  function SidebarHost() {
    const badge = useStaffChatBadge();
    return <p>Painel · {badge ?? 0} conversas</p>;
  }
  function Shell() {
    const [inbox, setInbox] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setInbox((v) => !v)}>
          alternar
        </button>
        {inbox ? <InboxPage /> : <SidebarHost />}
      </>
    );
  }

  // Regression: lists and threads stayed "fresh" (staleTime) after leaving the inbox, so a patient
  // message received on another page was missing from both when the inbox was opened again.
  it('shows a patient message that arrived while the user was on another page', async () => {
    const base = inboxRoutes();
    const firstPage = base[`GET /api/m/chat/conversations/${IDS.conversation}/messages`] as ChatMessagePage;
    const list = base['GET /api/m/chat/conversations'] as { items: ChatConversationSummary[]; nextCursor: null };
    const late = message({ body: 'Posso levar o exame na consulta?', senderType: 'patient', createdAt: new Date().toISOString() });
    const updatedRow: ChatConversationSummary = { ...list.items[0]!, unreadCount: 1, lastMessageAt: late.createdAt, lastMessagePreview: late.body, lastMessageSenderType: 'patient' };
    let arrived = false;
    renderChat(<Shell />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: {
        ...base,
        'GET /api/m/chat/conversations': () => (arrived ? { items: [updatedRow, list.items[1]!], nextCursor: null } : list),
        [`GET /api/m/chat/conversations/${IDS.conversation}/messages`]: () =>
          arrived ? { items: [...firstPage.items, late], nextCursor: null } : firstPage,
        'GET /api/m/chat/unread-count': () => ({ count: arrived ? 5 : 4, conversations: arrived ? 3 : 2 }),
      },
    });
    const thread = await screen.findByRole('region', { name: 'Conversa com Mariana Costa' });
    await within(thread).findByText('Perfeito. Sua avaliação anestésica ficou para 12/12.');

    fireEvent.click(screen.getByRole('button', { name: 'alternar' }));
    expect(await screen.findByText('Painel · 2 conversas')).toBeInTheDocument();
    arrived = true;
    act(() =>
      emitTo(socket.handlers, CHAT_SOCKET_EVENTS.message, { conversationId: IDS.conversation, patientId: IDS.patient, message: late, conversation: updatedRow }),
    );
    expect(await screen.findByText('Painel · 3 conversas')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'alternar' }));
    const rows = within(await screen.findByRole('list', { name: 'Conversas' }));
    expect(await rows.findByText('Posso levar o exame na consulta?')).toBeInTheDocument();
    const reopened = await screen.findByRole('region', { name: 'Conversa com Mariana Costa' });
    expect(await within(reopened).findByText('Posso levar o exame na consulta?')).toBeInTheDocument();
  });
});

describe('dashboard KPI', () => {
  it('shows unanswered conversations per channel and links to the filtered inbox', async () => {
    renderChat(<UnansweredStat />, { role: 'staff', routes: { 'GET /api/m/chat/stats': STATS } });
    const link = await screen.findByRole('link', { name: /Mensagens sem resposta/ });
    expect(link).toHaveAttribute('href', '/painel/mensagens?filtro=awaiting');
    expect(await within(link).findByText('5')).toBeInTheDocument();
    expect(within(link).getByText('3 pelo app · 2 pelo WhatsApp')).toBeInTheDocument();
  });
});

describe('patient record integration', () => {
  it('“Abrir conversa” links to the patient conversation and needs chat.read', async () => {
    const first = renderChat(<OpenConversationAction patientId={IDS.patient} />, { role: 'staff', path: '/painel/pacientes/x' });
    expect(await screen.findByRole('link', { name: 'Abrir conversa' })).toHaveAttribute('href', `/painel/mensagens/paciente/${IDS.patient}`);
    first.unmount();
    const { container } = renderChat(<OpenConversationAction patientId={IDS.patient} />, { role: 'staff', permissions: ['patients.read'], path: '/painel/pacientes/x' });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('the “Mensagens” tab embeds the conversation of the patient', async () => {
    renderChat(<PatientChatTab patientId={IDS.patient} />, {
      role: 'staff',
      path: `/painel/pacientes/${IDS.patient}?aba=chat`,
      routes: { ...inboxRoutes(), [`GET /api/m/chat/patients/${IDS.patient}/conversation`]: detail() },
    });
    expect(await screen.findByRole('heading', { name: 'Conversa com Mariana' })).toBeInTheDocument();
    expect(await screen.findByText('Bom dia! Faço o hemograma amanhã cedo.')).toBeInTheDocument();
  });

  it('the tab explains when the user cannot read messages', async () => {
    renderChat(<PatientChatTab patientId={IDS.patient} />, { role: 'staff', permissions: STAFF_PERMISSIONS.filter((p) => p !== 'chat.read') });
    expect(await screen.findByText('Você não tem acesso às mensagens deste paciente.')).toBeInTheDocument();
  });
});

describe('read-only access', () => {
  it('hides the composer without chat.reply', async () => {
    renderChat(<InboxPage />, {
      role: 'staff',
      permissions: ['chat.read', 'patients.read'],
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: inboxRoutes(),
    });
    expect(await screen.findByText('Você pode ler esta conversa, mas não responder.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Responder como/ })).not.toBeInTheDocument();
    await act(async () => undefined);
    expect(ANA.name).toBe('Ana Ribeiro');
  });
});
