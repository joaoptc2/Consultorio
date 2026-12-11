import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WebModuleDefinition } from '@/core/modules';
import { renderCore } from '@/test/renderCore';
import HomePage from './Home';

function Nothing() {
  return null;
}

function Unread() {
  return <section aria-label="mensagens novas">2 mensagens novas</section>;
}

function JourneyLike() {
  return <h1>Sua cirurgia está chegando.</h1>;
}

const chatOnly: WebModuleDefinition = { key: 'chat', patient: { homeSections: [{ id: 'chat.unread', order: 20, Component: Nothing }] } };
const chatWithUnread: WebModuleDefinition = { key: 'chat', patient: { homeSections: [{ id: 'chat.unread', order: 20, Component: Unread }] } };
const journey: WebModuleDefinition = {
  key: 'journey',
  patient: { homeSections: [{ id: 'journey.home', order: 10, Component: JourneyLike, greeting: true }] },
};

const routes = { 'GET /api/notifications/unread-count': { count: 0 } };

describe('patient Home', () => {
  it('shows the core greeting and the empty state when every section renders nothing (chat only, no unread)', async () => {
    const { container } = renderCore(<HomePage />, { modules: [chatOnly], routes });
    expect(await screen.findByRole('heading', { level: 1, name: 'Olá, Mariana' })).toBeInTheDocument();
    const wrapper = container.querySelector('[data-home-section="chat.unread"]');
    expect(wrapper).toBeEmptyDOMElement();
    // The empty state follows the section wrappers; CSS hides it only after a non-empty wrapper.
    const empty = screen.getByText('Tudo certo por aqui').closest('div')!;
    expect(empty.className).toContain('[[data-home-section]:not(:empty)~&]:hidden');
    expect(container.querySelector('[data-home-section]:not(:empty) ~ div')).toBeNull();
  });

  it('keeps the greeting and lets a non-empty section hide the empty state', async () => {
    const { container } = renderCore(<HomePage />, { modules: [chatWithUnread], routes });
    expect(await screen.findByRole('heading', { level: 1, name: 'Olá, Mariana' })).toBeInTheDocument();
    expect(screen.getByLabelText('mensagens novas')).toBeInTheDocument();
    const empty = screen.getByText('Tudo certo por aqui').closest('div')!;
    expect(container.querySelector('[data-home-section]:not(:empty) ~ div')).toBe(empty);
  });

  it('hides the core greeting when a section renders its own (journey)', async () => {
    renderCore(<HomePage />, { modules: [journey, chatOnly], routes });
    expect(await screen.findByRole('heading', { level: 1, name: 'Sua cirurgia está chegando.' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('labels the bell with the singular/plural unread count', async () => {
    renderCore(<HomePage />, { modules: [], routes: { 'GET /api/notifications/unread-count': { count: 1 } } });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Notificações, 1 não lida' })).toBeInTheDocument());
  });
});
