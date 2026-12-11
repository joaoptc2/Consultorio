import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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

/** Box ratio from the inline `aspect-ratio` (jsdom normalises `0.75` to `0.75 / 1`). */
function ratioOf(el: HTMLElement): number {
  const [a, b = '1'] = el.style.aspectRatio.split('/').map((part) => part.trim());
  return Number(a) / Number(b);
}

/** Simulates the browser decoding the image (jsdom has no layout/decoder). */
function loadImage(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height });
  fireEvent.load(img);
}

describe('single image thumbnail (PW3: natural aspect ratio, no layout shift)', () => {
  const portrait = { id: 'p1', name: 'exame-retrato.jpg', mime: 'image/jpeg', size: 98_765, url: '/api/files/p1' };

  it('keeps a fixed height and takes the natural width of a portrait photo once decoded', async () => {
    renderChat(<Attachments tone="onLight" items={[portrait]} />);
    const button = await screen.findByRole('button', { name: /exame-retrato\.jpg/ });
    const heightClass = button.className.match(/\bh-\[[^\]]+\]/)?.[0];
    expect(heightClass).toBeTruthy();
    // Placeholder box before the image is decoded (landscape 4:3).
    expect(ratioOf(button)).toBeCloseTo(4 / 3, 4);
    loadImage(button.querySelector('img')!, 900, 1200);
    expect(ratioOf(button)).toBeCloseTo(0.75, 4);
    // Same height before/after → rows below never move; only the width adapts.
    expect(button.className).toContain(heightClass!);
    expect(button.querySelector('img')!.className).toMatch(/\bobject-contain\b/);
  });

  it('clamps extreme ratios to the bounds (whole image still visible)', async () => {
    renderChat(<Attachments tone="onLight" items={[{ ...portrait, id: 'p2', name: 'print-longo.png', size: 1 }]} />);
    const button = await screen.findByRole('button', { name: /print-longo\.png/ });
    loadImage(button.querySelector('img')!, 500, 2000);
    expect(ratioOf(button)).toBeCloseTo(9 / 16, 4);
    renderChat(<Attachments tone="onLight" items={[{ ...portrait, id: 'p3', name: 'panorama.jpg', size: 2 }]} />);
    const wide = await screen.findByRole('button', { name: /panorama\.jpg/ });
    loadImage(wide.querySelector('img')!, 4000, 1000);
    expect(ratioOf(wide)).toBeCloseTo(4 / 3, 4);
  });

  it('remembers the ratio so a re-rendered (or sent → confirmed) image does not jump', async () => {
    const first = renderChat(<Attachments tone="onLight" items={[{ ...portrait, id: 'local-1', size: 55_555, url: 'blob:preview' }]} />);
    loadImage((await screen.findByRole('button', { name: /exame-retrato\.jpg/ })).querySelector('img')!, 600, 800);
    first.unmount();
    // Server copy of the same upload: other id/url, same name and size.
    renderChat(<Attachments tone="onLight" items={[{ ...portrait, id: 'server-1', size: 55_555, url: '/api/files/server-1' }]} />);
    expect(ratioOf((await screen.findByRole('button', { name: /exame-retrato\.jpg/ })))).toBeCloseTo(0.75, 4);
  });

  it('keeps square cells for a group of images', async () => {
    renderChat(<Attachments tone="onLight" items={[portrait, { ...portrait, id: 'p9', name: 'outra.jpg', size: 3 }]} />);
    const cells = await screen.findAllByRole('button', { name: /Abrir imagem|\.jpg/ });
    for (const cell of cells) expect(cell.className).toMatch(/\baspect-square\b/);
  });
});

describe('image viewer focus', () => {
  it('gives the focus back to the thumbnail when closed', async () => {
    renderChat(<Attachments tone="onLight" items={[{ id: 'v1', name: 'foto.jpg', mime: 'image/jpeg', size: 10, url: '/api/files/v1' }]} />);
    const thumb = await screen.findByRole('button', { name: /foto\.jpg/ });
    thumb.focus();
    fireEvent.click(thumb);
    const viewer = await screen.findByRole('dialog', { name: 'foto.jpg' });
    fireEvent.keyDown(viewer, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.activeElement).toBe(thumb);
  });
});
