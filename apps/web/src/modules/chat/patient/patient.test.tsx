import { CHAT_SOCKET_EVENTS, type ChatMessagePage } from '@jornada/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePatientChatBadge } from '../badges';
import { clearPendingMessages } from '../lib/pending';
import { IDS, SAMIR, message, patientConversation } from '../test/fixtures';
import { type SocketHandlers, emitTo, json, renderChat } from '../test/render';
import PatientChatPage from './PatientChatPage';
import { UnreadHomeSection } from './UnreadHomeSection';

const socket = vi.hoisted(() => ({ handlers: new Map() as SocketHandlers, emitted: [] as unknown[][] }));
vi.mock('@/core/realtime', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    emitSocket: (...args: unknown[]) => socket.emitted.push(args),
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
  socket.emitted.length = 0;
});

const TODAY = new Date();
const at = (h: number, m: number) => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), h, m).toISOString();

function page(items = [
  message({ body: 'Bom dia, Mariana! Recebemos seu ECG.', createdAt: at(9, 12) }),
  message({ body: 'Bom dia! Faço o hemograma amanhã.', senderType: 'patient', createdAt: at(9, 20) }),
  message({ body: 'Lembre de suspender o anti-inflamatório.', sender: SAMIR, senderLabel: 'Dr. Samir Fádels', createdAt: at(11, 5) }),
]): ChatMessagePage {
  return { items, nextCursor: null };
}

const ROUTES = {
  'GET /api/m/chat/me/conversation': patientConversation(),
  'GET /api/m/chat/me/messages': page(),
  'GET /api/m/chat/me/unread-count': { count: 0 },
};

describe('patient conversation (/mensagens)', () => {
  it('renders the team header, WhatsApp notice, day separator, labels and bubbles (prototype 3)', async () => {
    renderChat(<PatientChatPage />, { routes: ROUTES, path: '/mensagens' });

    expect(await screen.findByText('Os avisos também chegam no seu WhatsApp.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Equipe Fadel' })).toBeInTheDocument();
    expect(screen.getByText('Seg a sex, 8h às 18h')).toBeInTheDocument();
    expect(screen.getByLabelText('Voltar')).toHaveAttribute('href', '/');
    const log = await screen.findByRole('log', { name: 'Conversa com Equipe Fadel' });
    expect(within(log).getByRole('separator', { name: 'Hoje' })).toBeInTheDocument();
    expect(within(log).getByText('Ana · Atendimento')).toBeInTheDocument();
    expect(within(log).getByText('Dr. Samir Fádels')).toBeInTheDocument();
    expect(within(log).getByText('Bom dia! Faço o hemograma amanhã.')).toBeInTheDocument();
    // The patient's own message has no sender label.
    expect(within(log).queryByText('Mariana')).not.toBeInTheDocument();
  });

  it('shows the message optimistically, then confirms it with the server copy (clientId)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: {
        ...ROUTES,
        'POST /api/m/chat/me/messages': async (init?: RequestInit) => {
          await gate;
          const body = JSON.parse(String(init?.body)) as { body: string; clientId: string };
          return json(201, message({ body: body.body, senderType: 'patient', clientId: body.clientId, createdAt: new Date().toISOString() }));
        },
      },
    });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');
    const input = screen.getByRole('textbox', { name: 'Escreva sua mensagem' });
    fireEvent.change(input, { target: { value: 'Posso tomar banho?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));

    expect(await screen.findByText('Posso tomar banho?')).toBeInTheDocument();
    expect(screen.getByText('Enviando…')).toBeInTheDocument();
    expect(input).toHaveValue('');
    await act(async () => release());
    await waitFor(() => expect(screen.queryByText('Enviando…')).not.toBeInTheDocument());
    expect(screen.getAllByText('Posso tomar banho?')).toHaveLength(1);
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/m/chat/me/messages');
    expect(post?.body).toMatchObject({ body: 'Posso tomar banho?', clientId: expect.stringMatching(/^[A-Za-z0-9_-]+$/) });
  });

  it('keeps failed sends on screen with retry', async () => {
    let attempts = 0;
    renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: {
        ...ROUTES,
        'POST /api/m/chat/me/messages': (init?: RequestInit) => {
          attempts += 1;
          if (attempts === 1) return json(500, { error: { code: 'INTERNAL', message: 'Falhou' } });
          const body = JSON.parse(String(init?.body)) as { body: string; clientId: string };
          return json(201, message({ body: body.body, senderType: 'patient', clientId: body.clientId, createdAt: new Date().toISOString() }));
        },
      },
    });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');
    const input = screen.getByRole('textbox', { name: 'Escreva sua mensagem' });
    fireEvent.change(input, { target: { value: 'Oi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByText('Não enviada')).not.toBeInTheDocument());
    expect(attempts).toBe(2);
  });

  it('appends team messages from the socket and marks them read', async () => {
    const { calls } = renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: { ...ROUTES, 'POST /api/m/chat/me/read': { conversationId: IDS.conversation, readAt: new Date().toISOString(), unreadCount: 0 } },
    });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');
    act(() =>
      emitTo(socket.handlers, CHAT_SOCKET_EVENTS.message, {
        conversationId: IDS.conversation,
        message: message({ body: 'Jejum de 8 horas.', createdAt: new Date().toISOString() }),
      }),
    );
    expect(await screen.findByText('Jejum de 8 horas.')).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/m/chat/me/read')).toBe(true));
  });

  it('shows the typing indicator of the team', async () => {
    renderChat(<PatientChatPage />, { routes: ROUTES, path: '/mensagens' });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');
    act(() => emitTo(socket.handlers, CHAT_SOCKET_EVENTS.typing, { conversationId: IDS.conversation, from: 'staff', typing: true }));
    expect(await screen.findByText('digitando…')).toBeInTheDocument();
  });

  it('shows an empty state and hides the attach button when attachments are off', async () => {
    renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: { ...ROUTES, 'GET /api/m/chat/me/conversation': patientConversation({ allowAttachments: false, whatsappNotice: null }), 'GET /api/m/chat/me/messages': page([]) },
    });
    expect(await screen.findByText('Fale com a equipe')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Anexar foto, PDF, áudio ou vídeo' })).not.toBeInTheDocument();
    expect(screen.queryByText('Os avisos também chegam no seu WhatsApp.')).not.toBeInTheDocument();
  });

  it('shows an error state when the conversation cannot load', async () => {
    renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: { 'GET /api/m/chat/me/conversation': json(500, { error: { code: 'INTERNAL', message: 'Erro no servidor' } }) },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Erro no servidor');
  });
});

describe('patient chat cache across screens', () => {
  /** Chat screen ↔ “Home” with the tab bar (and its badge hook) mounted, like the real shell. */
  function TabBarHost() {
    const badge = usePatientChatBadge();
    return <p>Início · {badge ?? 0} não lidas</p>;
  }
  function Shell() {
    const [chat, setChat] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setChat((v) => !v)}>
          alternar
        </button>
        {chat ? <PatientChatPage /> : <TabBarHost />}
      </>
    );
  }

  // Regression: the thread stayed "fresh" (staleTime) after leaving the screen, so a team message
  // received on Home was missing when the patient reopened Mensagens and was never marked read.
  it('shows and marks read a team message that arrived while the patient was on another screen', async () => {
    const late = message({ body: 'Chegou enquanto você estava no Início.', createdAt: new Date().toISOString() });
    let unread = 0;
    const { calls } = renderChat(<Shell />, {
      path: '/mensagens',
      routes: {
        'GET /api/m/chat/me/conversation': () => patientConversation({ unreadCount: unread }),
        'GET /api/m/chat/me/messages': () => (unread > 0 ? page([...page().items, late]) : page()),
        'GET /api/m/chat/me/unread-count': () => ({ count: unread }),
        'POST /api/m/chat/me/read': () => {
          unread = 0;
          return { conversationId: IDS.conversation, readAt: new Date().toISOString(), unreadCount: 0 };
        },
      },
    });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');

    fireEvent.click(screen.getByRole('button', { name: 'alternar' }));
    expect(await screen.findByText('Início · 0 não lidas')).toBeInTheDocument();
    unread = 1;
    act(() => emitTo(socket.handlers, CHAT_SOCKET_EVENTS.message, { conversationId: IDS.conversation, message: late }));
    expect(await screen.findByText('Início · 1 não lidas')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'alternar' }));
    expect(await screen.findByText('Chegou enquanto você estava no Início.')).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/m/chat/me/read')).toBe(true));
  });
});

describe('patient chat refetch race', () => {
  // Regression: a socket message applied while a refetch was in flight was wiped when that refetch
  // (answered from an older snapshot) landed.
  it('keeps a socket message that arrives while the thread is refetching', async () => {
    const live = message({ body: 'Chegou durante a atualização.', createdAt: new Date().toISOString() });
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { client } = renderChat(<PatientChatPage />, {
      path: '/mensagens',
      routes: {
        ...ROUTES,
        'GET /api/m/chat/me/messages': async () => {
          calls += 1;
          if (calls === 2) {
            await gate; // snapshot taken before the message existed
            return page();
          }
          return calls === 1 ? page() : page([...page().items, live]);
        },
        'POST /api/m/chat/me/read': { conversationId: IDS.conversation, readAt: new Date().toISOString(), unreadCount: 0 },
      },
    });
    await screen.findByText('Bom dia! Faço o hemograma amanhã.');

    act(() => void client.refetchQueries({ queryKey: ['chat', 'patient', 'messages'] }));
    await waitFor(() => expect(calls).toBe(2));
    act(() => emitTo(socket.handlers, CHAT_SOCKET_EVENTS.message, { conversationId: IDS.conversation, message: live }));
    expect(await screen.findByText('Chegou durante a atualização.')).toBeInTheDocument();

    await act(async () => release());
    await waitFor(() => expect(calls).toBe(3));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByText('Chegou durante a atualização.')).toBeInTheDocument();
  });
});

describe('patient Home block', () => {
  it('renders only when there are unread team messages', async () => {
    const first = renderChat(<UnreadHomeSection />, { routes: { 'GET /api/m/chat/me/unread-count': { count: 2 } } });
    const link = await screen.findByRole('link', { name: /2 mensagens novas/ });
    expect(link).toHaveAttribute('href', '/mensagens');
    expect(link).toHaveTextContent('Equipe Fadel');
    first.unmount();

    const { container } = renderChat(<UnreadHomeSection />, { routes: { 'GET /api/m/chat/me/unread-count': { count: 0 } } });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
