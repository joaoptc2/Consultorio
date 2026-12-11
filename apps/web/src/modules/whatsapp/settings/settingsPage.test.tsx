import { WhatsAppSettingsSchema } from '@jornada/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { account, template } from '../test/fixtures';
import { ADMIN_PERMISSIONS, json, renderWa } from '../test/render';
import { WhatsAppPlatformSettingsPanel } from './PlatformSettingsPanel';
import WhatsAppSettingsPage from './WhatsAppSettingsPage';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

const DEFAULTS = WhatsAppSettingsSchema.parse({});
const MODULES = {
  items: [
    { key: 'whatsapp', name: 'WhatsApp', description: '', settings: DEFAULTS, clinicEditableSettings: Object.keys(DEFAULTS) },
  ],
};
const TEMPLATES = {
  items: [
    template(),
    template({ key: 'jr_lembrete_compromisso', name: 'jr_lembrete_compromisso', status: 'PENDING', body: 'Olá, {{1}}! Lembrete da {{2}}: {{3}} às {{4}}.', params: ['Primeiro nome', 'Nome da clínica', 'Data', 'Hora'] }),
  ],
};

function routes(extra: Record<string, unknown> = {}) {
  return {
    'GET /api/m/whatsapp/account': { account: account(), graphVersion: 'v25.0', fakeGateway: false },
    'GET /api/m/whatsapp/templates': TEMPLATES,
    'GET /api/admin/modules': MODULES,
    ...extra,
  };
}

describe('/painel/configuracoes/whatsapp', () => {
  it('shows the connected number, webhook and templates — secrets are never shown back', async () => {
    const { calls } = renderWa(<WhatsAppSettingsPage />, { role: 'admin', permissions: ADMIN_PERMISSIONS, routes: routes({
      'PUT /api/m/whatsapp/account': (init: RequestInit | undefined) => ({ account: account(), verifyToken: null, _body: init?.body }),
    }) });
    const card = (await screen.findByRole('heading', { name: 'Número conectado' })).closest('section')!;
    expect(within(card).getByText('Conectado')).toBeInTheDocument();
    expect(within(card).getByText('Fadel Clinic')).toBeInTheDocument();
    expect(within(card).getByText('Alta')).toBeInTheDocument();
    expect(within(card).getByText('1.000 pessoas a cada 24 h')).toBeInTheDocument();
    expect(screen.getByText(account().webhookUrl)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copiar URL' })).toBeInTheDocument();
    expect(screen.getByText(/URL verificada pela Meta em/)).toBeInTheDocument();
    expect(await screen.findByText('1 de 2 aprovados')).toBeInTheDocument();
    expect(screen.getByText('Em análise')).toBeInTheDocument();
    expect(screen.getByText(/Olá, \[Primeiro nome\]! Lembrete da \[Nome da clínica\]/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver preços na Meta/ })).toHaveAttribute('href', 'https://developers.facebook.com/docs/whatsapp/pricing');

    // Editing keeps the stored secrets when left blank.
    fireEvent.click(screen.getByRole('button', { name: 'Alterar credenciais' }));
    expect(await screen.findByText('Salvo, termina em ••9xQz. Deixe em branco para manter.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Token de acesso permanente/)).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar credenciais' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ wabaId: '102030405060', phoneNumberId: '998877665544' }));
  });

  it('connects a new number, shows Meta errors in plain words and reveals the verify token once', async () => {
    let attempt = 0;
    let connected = false;
    renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({
        'GET /api/m/whatsapp/account': () => ({ account: connected ? account() : null, graphVersion: 'v25.0', fakeGateway: false }),
        'GET /api/m/whatsapp/templates': { items: [] },
        'PUT /api/m/whatsapp/account': () => {
          attempt += 1;
          if (attempt === 1) {
            return json(400, {
              error: {
                code: 'WHATSAPP_INVALID_TOKEN',
                message: 'Token inválido.',
                details: { metaCode: '190', metaSubcode: '463', metaTitle: null, metaMessage: 'Session has expired' },
              },
            });
          }
          connected = true;
          return { account: account(), verifyToken: 'vt_abcdefghijklmnopqrstuvwx' };
        },
      }),
    });
    const form = await screen.findByRole('form', { name: 'Credenciais' });
    expect(screen.getByRole('heading', { name: 'Passo a passo' })).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Conectar' }));
    expect(await within(form).findAllByText('Obrigatório')).toHaveLength(2);
    // Keyboard/screen-reader users land on the first invalid field.
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText(/WABA ID/)));

    fireEvent.change(within(form).getByLabelText(/WABA ID/), { target: { value: '102030405060' } });
    fireEvent.change(within(form).getByLabelText(/Phone Number ID/), { target: { value: '998877665544' } });
    fireEvent.change(within(form).getByLabelText(/Token de acesso permanente/), { target: { value: 'EAAG'.padEnd(60, 'x') } });
    fireEvent.change(within(form).getByLabelText(/App Secret/), { target: { value: '0123456789abcdef0123456789abcdef' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Conectar' }));
    expect(await screen.findByText('A Meta recusou as credenciais')).toBeInTheDocument();
    expect(screen.getByText(/Código 190 \/ 463/)).toBeInTheDocument();

    fireEvent.click(within(form).getByRole('button', { name: 'Conectar' }));
    expect(await screen.findByText('vt_abcdefghijklmnopqrstuvwx')).toBeInTheDocument();
    expect(screen.getByText('Copie agora e cole na Meta: este token não será mostrado de novo.')).toBeInTheDocument();
  });

  it('says Meta could not be reached (not that it refused) when the Graph API is down', async () => {
    renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({
        'GET /api/m/whatsapp/account': { account: null, graphVersion: 'v25.0', fakeGateway: false },
        'GET /api/m/whatsapp/templates': { items: [] },
        'PUT /api/m/whatsapp/account': () =>
          json(502, { error: { code: 'WHATSAPP_UNREACHABLE', message: 'Não foi possível falar com a Meta agora. Tente de novo em instantes.' } }),
      }),
    });
    const form = await screen.findByRole('form', { name: 'Credenciais' });
    fireEvent.change(within(form).getByLabelText(/WABA ID/), { target: { value: '102030405060' } });
    fireEvent.change(within(form).getByLabelText(/Phone Number ID/), { target: { value: '998877665544' } });
    fireEvent.change(within(form).getByLabelText(/Token de acesso permanente/), { target: { value: 'EAAG'.padEnd(60, 'x') } });
    fireEvent.change(within(form).getByLabelText(/App Secret/), { target: { value: '0123456789abcdef0123456789abcdef' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Conectar' }));
    expect(await screen.findByText('Não foi possível falar com a Meta')).toBeInTheDocument();
    expect(screen.getByText('Não foi possível falar com a Meta agora. Tente de novo em instantes.')).toBeInTheDocument();
    expect(screen.queryByText('A Meta recusou as credenciais')).not.toBeInTheDocument();
  });

  it('asks to type DESCONECTAR before disconnecting', async () => {
    const { calls } = renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({ 'DELETE /api/m/whatsapp/account': { account: account({ status: 'disconnected' }) } }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Desconectar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Desconectar o WhatsApp?' });
    const confirm = within(dialog).getByRole('button', { name: 'Desconectar' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Digite DESCONECTAR para confirmar'), { target: { value: 'desconectar' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    expect(calls.find((c) => c.method === 'DELETE')!.query.get('confirm')).toBe('DESCONECTAR');
  });

  it('disconnected number: says so and “Conectar de novo” takes the admin to the credentials form', async () => {
    renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({ 'GET /api/m/whatsapp/account': { account: account({ status: 'disconnected' }), graphVersion: 'v25.0', fakeGateway: false } }),
    });
    expect(await screen.findByRole('heading', { name: 'Número desconectado' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Número conectado' })).toBeNull();
    const form = screen.getByRole('form', { name: 'Credenciais' });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar de novo' }));
    expect(document.activeElement).toBe(within(form).getByLabelText(/WABA ID/));
  });

  it('demo account: notice and the inbound simulator', async () => {
    const { calls } = renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({
        'GET /api/m/whatsapp/account': { account: account({ mode: 'demo', tokenLast4: null, hasAppSecret: false, hasVerifyToken: false }), graphVersion: 'v25.0', fakeGateway: false },
        'POST /api/m/whatsapp/demo/inbound': () => json(202, { wamid: 'wamid.fake', queued: true }),
      }),
    });
    expect(await screen.findByText('Conta de demonstração')).toBeInTheDocument();
    // AA contrast: the demo notice uses the info tone (accent on accent-soft is ≈3.8:1).
    const notice = screen.getByText('Conta de demonstração').closest('[role="status"]')!;
    expect(notice.className).toContain('bg-info-soft');
    expect(screen.queryByText('Webhook (recebimento de mensagens)')).toBeNull();
    const demo = screen.getByRole('heading', { name: 'Simular mensagem recebida' }).closest('section')!;
    fireEvent.click(within(demo).getByRole('radio', { name: 'Número desconhecido' }));
    fireEvent.change(within(demo).getByLabelText('Número de WhatsApp'), { target: { value: '(11) 98888-7777' } });
    fireEvent.change(within(demo).getByLabelText(/Nome no WhatsApp/), { target: { value: 'Paula' } });
    fireEvent.change(within(demo).getByLabelText('Mensagem'), { target: { value: 'Quero agendar' } });
    fireEvent.click(within(demo).getByRole('button', { name: 'Simular mensagem' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/m/whatsapp/demo/inbound')?.body).toEqual({ phone: '(11) 98888-7777', text: 'Quero agendar', profileName: 'Paula' }),
    );
    expect(await screen.findByRole('link', { name: 'Ver números a identificar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conectar o número da clínica' })).toBeInTheDocument();
  });

  it('creates the catalog templates on Meta', async () => {
    const { calls } = renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({ 'POST /api/m/whatsapp/templates/create': { items: TEMPLATES.items, created: ['jr_convite'], failed: [] } }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Criar modelos na Meta' }));
    expect(await screen.findByText('1 modelo enviado para análise')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/api/m/whatsapp/templates/create')).toBe(true);
  });

  it('saves only the changed settings, with pt-BR labels', async () => {
    const { calls } = renderWa(<WhatsAppSettingsPage />, {
      role: 'admin',
      permissions: ADMIN_PERMISSIONS,
      routes: routes({
        'PUT /api/admin/modules/whatsapp/settings': (init: RequestInit | undefined) => ({
          ...MODULES.items[0],
          settings: { ...DEFAULTS, ...(JSON.parse(String(init?.body)) as object) },
        }),
      }),
    });
    const toggle = await screen.findByRole('switch', { name: /Lembretes de orientações pendentes/ });
    expect(screen.getByText('Enviar as respostas da equipe pelo WhatsApp')).toBeInTheDocument();
    expect(screen.getByLabelText('Palavras para parar de receber')).toHaveValue('PARAR, SAIR, STOP, CANCELAR');
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText('Palavras para parar de receber'), { target: { value: 'parar, chega' } });
    expect(screen.getByText('Alterações não salvas')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/api/admin/modules/whatsapp/settings')?.body).toEqual({ journeyReminders: true, optOutKeywords: ['PARAR', 'CHEGA'] }),
    );
    expect(await screen.findByText('Configurações do WhatsApp salvas')).toBeInTheDocument();
  });

  it('is closed to users without permission', async () => {
    renderWa(<WhatsAppSettingsPage />, { role: 'staff', permissions: ['whatsapp.read'] });
    expect(await screen.findByText('Só administradores da clínica configuram o WhatsApp.')).toBeInTheDocument();
  });
});

describe('platform settings panel', () => {
  it('shows the live account state of the clinic', async () => {
    const view = renderWa(<WhatsAppPlatformSettingsPanel tenantId="t" settings={{}} onChange={() => {}} state={{ connected: true, displayPhone: '+55 11 4000-1234' }} />, {
      role: 'admin',
    });
    // PW8: same format as patient numbers (Meta sends “+55 11 4000-1234”).
    expect(await screen.findByText('A clínica envia e recebe pelo número +55 (11) 4000-1234.')).toBeInTheDocument();
    expect(screen.getByText('Enviar as respostas da equipe pelo WhatsApp')).toBeInTheDocument();
    view.unmount();
    renderWa(<WhatsAppPlatformSettingsPanel tenantId="t" settings={{}} onChange={() => {}} state={null} />, { role: 'admin' });
    expect(await screen.findByText('Sem número conectado')).toBeInTheDocument();
  });
});
