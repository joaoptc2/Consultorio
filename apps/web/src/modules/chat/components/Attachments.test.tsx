import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderChat } from '../test/render';
import { Attachments } from './Attachments';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

describe('chat image attachments (E2E-8)', () => {
  it('shows the whole image (letterboxed) instead of a center crop', async () => {
    renderChat(
      <Attachments
        tone="onLight"
        items={[{ id: 'f1', name: 'rg-frente.jpg', mime: 'image/jpeg', size: 120_000, url: '/api/files/f1' }]}
      />,
    );
    const button = await screen.findByRole('button', { name: /rg-frente\.jpg/ });
    const img = button.querySelector('img')!;
    expect(img.className).toMatch(/\bobject-contain\b/);
    expect(img.className).not.toMatch(/\bobject-cover\b/);
    // Neutral surface behind the letterbox bars.
    expect(button.className).toMatch(/\bbg-surface-muted\b/);
  });
});
