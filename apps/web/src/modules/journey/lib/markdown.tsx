/**
 * Tiny, safe Markdown renderer for reading tasks (“Jejum de 8 horas”). Content is written by the
 * clinic team, but it is still rendered as React elements only — never as HTML — so nothing in it
 * can run. Supported: `#`–`###` headings, paragraphs (single line breaks kept), `-`/`*` and `1.`
 * lists, `>` quotes, `---` rules, `**bold**`, `*italic*`/`_italic_`, `` `code` `` and
 * `[links](https://…)` (http(s), mailto, tel and same-site paths only).
 */
import { Fragment, type ReactNode } from 'react';
import { cn } from '@/core/lib/cn';

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'br' };

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'quote'; children: Inline[] }
  | { type: 'rule' };

const SAFE_HREF = /^(https?:\/\/|mailto:|tel:|\/(?![/\\]))/i;
/**
 * URL parsers drop tabs/newlines anywhere and treat `\` as `/` in http(s) URLs, so `/\evil.example`
 * or `/<TAB>/evil.example` would become the protocol-relative `//evil.example` (an open redirect).
 * Whitespace, control characters and backslashes are therefore refused outright.
 */
const UNSAFE_CHARS = /[\u0000-\u0020\u007f-\u009f\u00a0\u1680\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff\\]/;

/** Only http(s), mailto, tel and same-site absolute paths; anything else (javascript:, data:, //host, /\host…) → null. */
export function safeHref(href: string): string | null {
  const value = href.trim();
  if (!value || UNSAFE_CHARS.test(value)) return null;
  return SAFE_HREF.test(value) ? value : null;
}

/** Parses inline markup of one block (newlines become `br`). */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ type: 'text', text: buffer });
    buffer = '';
  };
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    const ch = source[i]!;

    if (ch === '\\' && i + 1 < source.length && /[\\`*_[\]()#>-]/.test(source[i + 1]!)) {
      buffer += source[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      flush();
      out.push({ type: 'br' });
      i += 1;
      continue;
    }
    if (ch === '`') {
      const end = source.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: 'code', text: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const strong = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (strong) {
      flush();
      out.push({ type: 'strong', children: parseInline(strong[2]!) });
      i += strong[0].length;
      continue;
    }
    const em = /^(\*|_)(?=\S)([\s\S]*?\S)\1(?![*_])/.exec(rest);
    if (em && !(ch === '_' && /\w/.test(source[i - 1] ?? ''))) {
      flush();
      out.push({ type: 'em', children: parseInline(em[2]!) });
      i += em[0].length;
      continue;
    }
    const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(rest);
    if (link) {
      const href = safeHref(link[2]!);
      flush();
      if (href) out.push({ type: 'link', href, children: parseInline(link[1]!) });
      else out.push(...parseInline(link[1]!));
      i += link[0].length;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

const HEADING = /^(#{1,3})\s+(.+?)\s*#*\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

/** Parses Markdown source into blocks. */
export function parseMarkdown(source: string | null | undefined): Block[] {
  const lines = (source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
      paragraph = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      flushParagraph();
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      flushParagraph();
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({ type: 'heading', level: heading[1]!.length as 1 | 2 | 3, children: parseInline(heading[2]!) });
      i += 1;
      continue;
    }
    const ordered = ORDERED.test(line);
    if (BULLET.test(line) || ordered) {
      flushParagraph();
      const re = ordered ? ORDERED : BULLET;
      const items: Inline[][] = [];
      while (i < lines.length && re.test(lines[i]!)) {
        let text = re.exec(lines[i]!)![1]!;
        i += 1;
        // Indented continuation lines belong to the item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !BULLET.test(lines[i]!) && !ORDERED.test(lines[i]!)) {
          text += `\n${lines[i]!.trim()}`;
          i += 1;
        }
        items.push(parseInline(text));
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (QUOTE.test(line)) {
      flushParagraph();
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) {
        quoted.push(QUOTE.exec(lines[i]!)![1]!);
        i += 1;
      }
      blocks.push({ type: 'quote', children: parseInline(quoted.join('\n')) });
      continue;
    }
    paragraph.push(line.trim());
    i += 1;
  }
  flushParagraph();
  return blocks;
}

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.text}</Fragment>;
      case 'br':
        return <br key={index} />;
      case 'strong':
        return (
          <strong key={index} className="font-semibold text-text">
            {renderInline(node.children)}
          </strong>
        );
      case 'em':
        return <em key={index}>{renderInline(node.children)}</em>;
      case 'code':
        return (
          <code key={index} className="rounded-[min(0.35rem,var(--jr-radius-input))] bg-surface-muted px-1.5 py-0.5 text-[0.85em]">
            {node.text}
          </code>
        );
      case 'link': {
        const external = /^https?:/i.test(node.href);
        return (
          <a
            key={index}
            href={node.href}
            className="font-semibold text-accent-ink underline underline-offset-2"
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {renderInline(node.children)}
          </a>
        );
      }
      default:
        return null;
    }
  });
}

/** Renders Markdown with the module's reading typography. */
export function Markdown({ source, className }: { source: string | null | undefined; className?: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className={cn('flex flex-col gap-3 text-[0.9375rem] leading-relaxed text-text', className)}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const Tag = (['h3', 'h3', 'h4', 'h5'] as const)[block.level];
            return (
              <Tag key={index} className={cn('font-bold leading-snug text-text', block.level === 1 ? 'text-lg' : 'text-base', index > 0 && 'mt-2')}>
                {renderInline(block.children)}
              </Tag>
            );
          }
          case 'paragraph':
            return <p key={index}>{renderInline(block.children)}</p>;
          case 'list': {
            const Tag = block.ordered ? 'ol' : 'ul';
            return (
              <Tag key={index} className={cn('flex flex-col gap-1.5 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}>
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="pl-1 marker:text-text-muted">
                    {renderInline(item)}
                  </li>
                ))}
              </Tag>
            );
          }
          case 'quote':
            return (
              <blockquote key={index} className="rounded-input border-l-4 border-accent bg-accent-soft px-4 py-3 text-text">
                {renderInline(block.children)}
              </blockquote>
            );
          case 'rule':
            return <hr key={index} className="border-border" />;
          default:
            return null;
        }
      })}
    </div>
  );
}
