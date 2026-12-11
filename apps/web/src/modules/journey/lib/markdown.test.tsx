import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown, parseInline, parseMarkdown, safeHref } from './markdown';

describe('markdown', () => {
  it('only allows safe link targets', () => {
    expect(safeHref('https://clinica.example/x')).toBe('https://clinica.example/x');
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeHref('/orientacoes')).toBe('/orientacoes');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('data:text/html,x')).toBeNull();
  });

  it('refuses paths that browsers resolve as protocol-relative (regression: /\\host open redirect)', () => {
    expect(safeHref('/\\evil.example')).toBeNull();
    expect(safeHref('/\\/evil.example')).toBeNull();
    expect(safeHref('/\t/evil.example')).toBeNull();
    expect(safeHref('/\n/evil.example')).toBeNull();
    expect(safeHref('https://ok.example/a\\b')).toBeNull();
    expect(safeHref('/orientacoes/jejum?x=1#topo')).toBe('/orientacoes/jejum?x=1#topo');
    const { container } = render(<Markdown source={'[Ver](/\\evil.example)'} />);
    expect(container.querySelector('a')).toBeNull();
    expect(screen.getByText('Ver')).toBeInTheDocument();
  });

  it('parses inline marks', () => {
    expect(parseInline('**forte** e *leve* e `cod`')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'forte' }] },
      { type: 'text', text: ' e ' },
      { type: 'em', children: [{ type: 'text', text: 'leve' }] },
      { type: 'text', text: ' e ' },
      { type: 'code', text: 'cod' },
    ]);
  });

  it('parses blocks', () => {
    const blocks = parseMarkdown('# Jejum\n\nSem comida.\n\n- água até 22h\n- nada depois\n\n1. um\n2. dois\n\n> atenção');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'quote']);
  });

  it('renders React elements, never raw HTML, and drops unsafe links', () => {
    const { container } = render(
      <Markdown source={'**Atenção** <img src=x onerror=alert(1)>\n\n[ok](https://a.example) [mal](javascript:alert(1))'} />,
    );
    expect(screen.getByText('Atenção').tagName).toBe('STRONG');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://a.example');
    expect(links[0]).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});
