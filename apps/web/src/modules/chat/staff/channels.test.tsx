import type { ChatConversationDetail, ChatMessage } from '@jornada/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SlotProps, WebModuleDefinition } from '@/core/modules';
import { Attachments } from '../components/Attachments';
import { MessageRow } from '../components/MessageRow';
import { clearPendingMessages } from '../lib/pending';
import { IDS, detail, message, quickReply } from '../test/fixtures';
import { json, renderChat } from '../test/render';
import InboxPage from './InboxPage';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  clearPendingMessages();
});

function row(m: ChatMessage, viewer: 'staff' | 'patient' = 'staff') {
  const side = (viewer === 'staff') === (m.senderType !== 'patient') ? 'out' : 'in';
  return (
    <MessageRow
      entry={{ type: 'message', key: m.id, message: m, side, groupStart: true, groupEnd: true }}
      viewer={viewer}
      selfId={null}
      timeZone="America/Sao_Paulo"
    />
  );
}

const at = '2026-12-10T12:00:00.000Z';

describe('chat — external channel UI', () => {
  it('marks WhatsApp bubbles and shows delivery ticks with accessible labels (team view)', async () => {
    const messages = [
      message({ id: 'a0000000-0000-4000-8000-000000000001', channel: 'whatsapp', delivery: { status: 'sent', updatedAt: at, reason: null, error: null } }),
      message({ id: 'a0000000-0000-4000-8000-000000000002', channel: 'whatsapp', delivery: { status: 'delivered', updatedAt: at, reason: null, error: null } }),
      message({ id: 'a0000000-0000-4000-8000-000000000003', channel: 'whatsapp', delivery: { status: 'read', updatedAt: at, reason: null, error: null } }),
      message({
        id: 'a0000000-0000-4000-8000-000000000004',
        channel: 'whatsapp',
        delivery: { status: 'failed', updatedAt: at, reason: 'provider_error', error: { code: '131047', title: 'Re-engagement message', detail: null } },
      }),
      message({ id: 'a0000000-0000-4000-8000-000000000005', channel: 'whatsapp', delivery: { status: 'skipped', updatedAt: at, reason: 'window_closed', error: null } }),
      message({ id: 'a0000000-0000-4000-8000-000000000006', channel: 'whatsapp', senderType: 'patient', body: 'Oi pelo WhatsApp' }),
      message({ id: 'a0000000-0000-4000-8000-000000000007', channel: 'app', body: 'Pelo app' }),
    ];
    const { container } = renderChat(<div>{messages.map((m) => <div key={m.id}>{row(m)}</div>)}</div>, { role: 'staff' });

    const sent = await screen.findByRole('img', { name: 'Enviada pelo WhatsApp' });
    expect(sent.className).toContain('text-text-muted');
    expect(screen.getByRole('img', { name: 'Entregue no WhatsApp' }).className).toContain('text-text-muted');
    expect(screen.getByRole('img', { name: 'Lida no WhatsApp' }).className).toContain('text-info-ink');

    const failed = container.querySelector('[data-delivery="failed"]')!;
    expect(failed.className).toContain('text-danger-ink');
    expect(failed.textContent).toContain('Falhou');
    // The reason and the Meta code reach screen readers too, not only the tooltip.
    const failedText = 'Falha no envio pelo WhatsApp. A mensagem continua no app do paciente. Motivo: Re-engagement message (código 131047).';
    expect(within(failed as HTMLElement).getByText(failedText)).toHaveClass('sr-only');
    expect(failed.getAttribute('title')).toBe(failedText);

    const skipped = container.querySelector('[data-delivery="skipped"]')!;
    expect(skipped.textContent).toContain('Só no app');
    expect(skipped.getAttribute('title')).toBe('Não enviada pelo WhatsApp (fora da janela de 24 horas) — entregue no app.');

    // Per-bubble marker on WhatsApp messages (patient ones included), none on app messages nor on
    // team messages that never went out through WhatsApp (skipped → only “Só no app”).
    const markers = screen.getAllByTitle('Mensagem pelo WhatsApp');
    expect(markers).toHaveLength(5);
    const skippedRow = container.querySelector('[data-message-id="a0000000-0000-4000-8000-000000000005"]')!;
    expect(within(skippedRow as HTMLElement).queryByTitle('Mensagem pelo WhatsApp')).toBeNull();
    const appRow = container.querySelector('[data-message-id="a0000000-0000-4000-8000-000000000007"]')!;
    expect(appRow.textContent).not.toContain('WhatsApp');
    // Patient messages never carry ticks.
    const patientRow = container.querySelector('[data-message-id="a0000000-0000-4000-8000-000000000006"]')!;
    expect(patientRow.querySelector('[data-delivery]')).toBeNull();
    // No literal colours: only theme tokens.
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
  });

  it('patient view: WhatsApp marker only on messages that really went through WhatsApp', async () => {
    const messages = [
      message({ id: 'b0000000-0000-4000-8000-000000000001', body: 'Entregue', channel: 'whatsapp', delivery: { status: 'delivered', updatedAt: at, reason: null, error: null } }),
      message({ id: 'b0000000-0000-4000-8000-000000000002', body: 'Pulada', channel: 'whatsapp', delivery: { status: 'skipped', updatedAt: at, reason: 'module_disabled', error: null } }),
      message({
        id: 'b0000000-0000-4000-8000-000000000003',
        body: 'Falhou',
        channel: 'whatsapp',
        delivery: { status: 'failed', updatedAt: at, reason: 'provider_error', error: { code: '131026', title: 'Undeliverable', detail: null } },
      }),
      message({ id: 'b0000000-0000-4000-8000-000000000004', body: 'Minha', channel: 'whatsapp', senderType: 'patient' }),
    ];
    const { container } = renderChat(<div>{messages.map((m) => <div key={m.id}>{row(m, 'patient')}</div>)}</div>, { role: 'patient' });
    await screen.findByText('Entregue');
    const marker = (id: string) => within(container.querySelector(`[data-message-id="${id}"]`) as HTMLElement).queryByTitle('Mensagem pelo WhatsApp');
    expect(marker('b0000000-0000-4000-8000-000000000001')).not.toBeNull();
    expect(marker('b0000000-0000-4000-8000-000000000002')).toBeNull();
    expect(marker('b0000000-0000-4000-8000-000000000003')).toBeNull();
    expect(marker('b0000000-0000-4000-8000-000000000004')).not.toBeNull();
    expect(container.querySelector('[data-delivery]')).toBeNull();
  });

  it('does not show delivery ticks to the patient', async () => {
    const m = message({ channel: 'whatsapp', delivery: { status: 'read', updatedAt: at, reason: null, error: null } });
    const { container } = renderChat(row(m, 'patient'), { role: 'patient' });
    await screen.findByText('Olá');
    expect(container.querySelector('[data-delivery]')).toBeNull();
  });

  it('plays audio and video attachments inline, with a download link', async () => {
    const { container } = renderChat(
      <Attachments
        tone="onLight"
        items={[
          { id: 'f1', name: 'audio.ogg', mime: 'audio/ogg', size: 12_000, url: '/api/files/f1' },
          { id: 'f2', name: 'video.mp4', mime: 'video/mp4', size: 900_000, url: '/api/files/f2' },
          { id: 'f3', name: 'exame.pdf', mime: 'application/pdf', size: 50_000, url: '/api/files/f3' },
          { id: 'f4', name: 'enviando.ogg', mime: 'audio/ogg', size: 1_000, url: null, progress: 40 },
        ]}
      />,
      { role: 'staff' },
    );
    const audio = await screen.findByLabelText('Áudio audio.ogg');
    expect(audio.tagName).toBe('AUDIO');
    expect(audio.getAttribute('src')).toBe('/api/files/f1');
    expect(audio.hasAttribute('controls')).toBe(true);
    const video = screen.getByLabelText('Vídeo video.mp4');
    expect(video.tagName).toBe('VIDEO');
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(screen.getByRole('link', { name: 'Baixar video.mp4' }).getAttribute('href')).toBe('/api/files/f2?download=1');
    expect(screen.getByRole('link', { name: 'Abrir arquivo exame.pdf' })).toBeInTheDocument();
    // While uploading, media shows the progress chip instead of a player.
    expect(screen.getByText('Enviando… 40%')).toBeInTheDocument();
    expect(container.querySelectorAll('audio')).toHaveLength(1);
  });

  function threadRoutes(conversation: ChatConversationDetail, posted: unknown[]) {
    return {
      'GET /api/m/chat/conversations': { items: [], nextCursor: null },
      [`GET /api/m/chat/conversations/${IDS.conversation}`]: conversation,
      [`GET /api/m/chat/conversations/${IDS.conversation}/messages`]: { items: [message({ senderType: 'patient', body: 'Oi', channel: conversation.channel })], nextCursor: null },
      [`POST /api/m/chat/conversations/${IDS.conversation}/read`]: { conversationId: IDS.conversation, readAt: new Date().toISOString(), unreadCount: 0 },
      'GET /api/m/chat/quick-replies': { items: [quickReply()] },
      'GET /api/m/chat/stats': { awaitingReply: 0, byChannel: { app: 0, whatsapp: 0 }, unreadConversations: 0, unreadMessages: 0, openConversations: 1, mine: 0 },
      'GET /api/m/chat/unread-count': { count: 0, conversations: 0 },
      [`POST /api/m/chat/conversations/${IDS.conversation}/messages`]: (init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { body: string; clientId: string; via?: string };
        posted.push(body);
        return json(201, message({ body: body.body, clientId: body.clientId, channel: body.via === 'app' ? 'app' : conversation.channel, createdAt: new Date().toISOString() }));
      },
    };
  }

  it('renders the chat.thread.banner slot and lets the team answer only in the app', async () => {
    const seen: SlotProps['chat.thread.banner'][] = [];
    function Banner(props: SlotProps['chat.thread.banner']) {
      seen.push(props);
      return <p>Janela de 24h aberta para {props.patient.name}</p>;
    }
    const bannerModule: WebModuleDefinition = { key: 'whatsapp', slots: { 'chat.thread.banner': Banner } };
    const posted: unknown[] = [];
    const conversation = detail({ channel: 'whatsapp' });
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(conversation, posted),
      extraModules: [bannerModule],
    });
    expect(await screen.findByText('Janela de 24h aberta para Mariana Costa')).toBeInTheDocument();
    expect(seen.at(-1)!.conversation.id).toBe(IDS.conversation);

    const input = screen.getByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    fireEvent.change(input, { target: { value: 'Pelo WhatsApp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).not.toHaveProperty('via');

    const toggle = screen.getByRole('switch', { name: /^Responder só pelo app/ });
    expect(screen.getByText('A resposta fica no app do paciente, com notificação, e não vai pelo WhatsApp.')).toBeInTheDocument();
    fireEvent.click(toggle);
    fireEvent.change(input, { target: { value: 'Só no app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({ body: 'Só no app', via: 'app' });
  });

  it('hides the empty banner wrapper when the slot contribution renders nothing', async () => {
    const nullBanner: WebModuleDefinition = { key: 'whatsapp', slots: { 'chat.thread.banner': () => null } };
    const { container } = renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(detail({ channel: 'app' }), []),
      extraModules: [nullBanner],
    });
    await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    const wrappers = [...container.querySelectorAll('div.pt-3.border-t')].filter((el) => el.childElementCount === 0 && !el.textContent);
    expect(wrappers.length).toBeGreaterThan(0);
    for (const el of wrappers) expect(el.className).toContain('empty:hidden');
  });

  // PW10: at 375px “Responder como Ana · Atendimento” was cut mid-word in the field; phones show a
  // short placeholder while the field keeps the full name for screen readers.
  it('shows a short composer placeholder on phones and keeps the full accessible name', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({ matches: query.includes('max-width: 39.999rem'), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    try {
      renderChat(<InboxPage />, {
        role: 'staff',
        path: `/painel/mensagens/${IDS.conversation}`,
        pattern: '/painel/mensagens/*',
        routes: threadRoutes(detail({ channel: 'app' }), []),
      });
      const input = await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' });
      expect(input).toHaveAttribute('placeholder', 'Responder…');
    } finally {
      media.mockRestore();
    }
  });

  it('shows the full “Responder como …” placeholder on wider screens', async () => {
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(detail({ channel: 'app' }), []),
    });
    const input = await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    expect(input).toHaveAttribute('placeholder', 'Responder como Ana · Atendimento');
  });

  it('has no app-only switch in a WhatsApp conversation when the WhatsApp module is off', async () => {
    const posted: unknown[] = [];
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(detail({ channel: 'whatsapp' }), posted),
    });
    const input = await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    expect(screen.queryByRole('switch', { name: /^Responder só pelo app/ })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Oi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).not.toHaveProperty('via');
  });

  it('PW6: has no app-only switch when the channel module reports it is not connected (generic, via bootstrap settings)', async () => {
    const whatsappModule: WebModuleDefinition = { key: 'whatsapp' };
    const render = (settings: Record<string, unknown>) =>
      renderChat(<InboxPage />, {
        role: 'staff',
        path: `/painel/mensagens/${IDS.conversation}`,
        pattern: '/painel/mensagens/*',
        routes: threadRoutes(detail({ channel: 'whatsapp' }), []),
        extraModules: [whatsappModule],
        moduleSettings: { whatsapp: settings },
      });
    const off = render({ connected: false });
    await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' });
    expect(screen.queryByRole('switch', { name: /^Responder só pelo app/ })).not.toBeInTheDocument();
    off.unmount();
    // Connected, or a channel module that does not report it: the switch stays.
    for (const settings of [{ connected: true }, {}]) {
      const view = render(settings);
      expect(await screen.findByRole('switch', { name: /^Responder só pelo app/ })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('PW5: the app-only switch keeps its description for assistive tech but shows it only from sm up', async () => {
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(detail({ channel: 'whatsapp' }), []),
      extraModules: [{ key: 'whatsapp' }],
    });
    const toggle = await screen.findByRole('switch', { name: /^Responder só pelo app/ });
    expect(toggle).toHaveAccessibleDescription('A resposta fica no app do paciente, com notificação, e não vai pelo WhatsApp.');
    const description = screen.getByText('A resposta fica no app do paciente, com notificação, e não vai pelo WhatsApp.');
    expect(description.className).toMatch(/\bsr-only\b/);
    expect(description.className).toMatch(/\bsm:not-sr-only\b/);
  });

  it('has no app-only switch in app conversations', async () => {
    renderChat(<InboxPage />, {
      role: 'staff',
      path: `/painel/mensagens/${IDS.conversation}`,
      pattern: '/painel/mensagens/*',
      routes: threadRoutes(detail({ channel: 'app' }), []),
    });
    expect(await screen.findByRole('textbox', { name: 'Responder como Ana · Atendimento' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /^Responder só pelo app/ })).not.toBeInTheDocument();
  });
});
