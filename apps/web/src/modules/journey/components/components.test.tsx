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
  // `cn` does not merge Tailwind classes: an override of a Badge utility only applies when it is
  // important, otherwise the Badge's own class wins by stylesheet order (regression: two-line pills
  // rendered as stadiums with the Badge padding instead of the prototype's rounded rectangle).
  const BADGE_UTILITIES = /^(rounded|px|py|leading|text-xs$|text-\[)/;

  it.each(['regular', 'compact'] as const)('marks every %s geometry override important', (density) => {
    render(<PhaseBadge phase={{ label: 'Pré · exames pendentes', tone: 'accent' }} density={density} />);
    const classes = [...screen.getByText('Pré · exames pendentes').classList];
    const overrides = classes.filter((c) => c.endsWith('!'));
    expect(overrides.map((c) => c.split('-')[0])).toEqual(expect.arrayContaining(['rounded', 'px', 'py', 'text', 'leading']));
    const badgeOwn = classes.filter((c) => BADGE_UTILITIES.test(c) && !c.endsWith('!'));
    expect(badgeOwn.length).toBeGreaterThan(0);
    for (const own of badgeOwn) {
      const prefix = own.startsWith('text-') ? 'text-' : `${own.split('-')[0]}-`;
      expect(overrides.some((c) => c.startsWith(prefix)), `${own} has no important override`).toBe(true);
    }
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
