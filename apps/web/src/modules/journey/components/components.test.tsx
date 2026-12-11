import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { file } from '../test/fixtures';
import { renderJourney } from '../test/render';
import { FilePreview } from './FileViews';
import { MetaParts } from './MetaParts';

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
