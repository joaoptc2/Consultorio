import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { file } from '../test/fixtures';
import { renderJourney } from '../test/render';
import { FilePreview } from './FileViews';
import { MetaParts } from './MetaParts';
import { PhaseBadge } from './PhaseBadge';

vi.mock('@/core/realtime', () => ({ useSocketEvent: () => undefined }));

describe('MetaParts', () => {
  it('puts the separator after each part except the last and skips empty parts', () => {
    const { container } = render(
      <p>
        <MetaParts parts={['Leitura', null, 'até 17 dez', false, 'obrigatória']} />
      </p>,
    );
    expect(container.textContent).toBe('Leitura·até 17 dez·obrigatória');
    const spans = container.querySelectorAll('p > span');
    expect(spans).toHaveLength(3);
    expect(spans[2]?.textContent).toBe('obrigatória');
  });
});

describe('PhaseBadge', () => {
  // `cn` merges Tailwind classes (tailwind-merge with the theme tokens): PhaseBadge's geometry must
  // replace the Badge's own classes — no `!important`, no conflicting leftovers (regression: two-line
  // pills rendered as stadiums with the Badge padding instead of the prototype's rounded rectangle).
  it.each(['regular', 'compact'] as const)('replaces every Badge geometry class in %s density', (density) => {
    render(<PhaseBadge phase={{ label: 'Pré · exames pendentes', tone: 'accent' }} density={density} />);
    const classes = [...screen.getByText('Pré · exames pendentes').classList];
    expect(classes.filter((c) => c.endsWith('!') || c.startsWith('!'))).toEqual([]);
    const one = (re: RegExp) => classes.filter((c) => re.test(c));
    expect(one(/^rounded(-|$)/)).toEqual(['rounded-[min(0.875rem,var(--jr-radius-control))]']);
    expect(one(/^py-/)).toHaveLength(1);
    expect(one(/^px-/)).toHaveLength(1);
    expect(one(/^leading-/)).toHaveLength(1);
    // Font size: the PhaseBadge one only (Badge's `text-xs`/`text-[0.6875rem]` are gone).
    expect(one(/^text-(xs|\[[\d.]+rem\])$/)).toEqual([density === 'regular' ? 'text-[0.8125rem]' : 'text-[0.6875rem]']);
    expect(classes).not.toContain('rounded-control');
    expect(classes).toEqual(expect.arrayContaining(['bg-accent-soft', 'text-accent']));
  });
});

describe('FilePreview', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'pdfViewerEnabled');
  });

  it('shows a PDF inline when the browser has a PDF viewer', async () => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true, configurable: true });
    renderJourney(<FilePreview files={[file()]} />);
    const frame = await screen.findByTitle('Pré-visualização de hemograma.pdf');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('src')).toBe(file().url);
  });

  it('falls back to open/download when the browser cannot show PDFs', async () => {
    Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false, configurable: true });
    renderJourney(<FilePreview files={[file()]} />);
    expect(await screen.findByText(/Este navegador não exibe PDFs aqui/)).toBeInTheDocument();
    expect(screen.queryByTitle('Pré-visualização de hemograma.pdf')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Baixar/ })).toHaveAttribute('href', expect.stringContaining('download=1'));
  });

  it('previews images inline', async () => {
    renderJourney(<FilePreview files={[file({ mime: 'image/jpeg', originalName: 'foto.jpg' })]} />);
    const img = await screen.findByAltText('Pré-visualização de foto.jpg');
    expect(img.tagName).toBe('IMG');
  });
});
