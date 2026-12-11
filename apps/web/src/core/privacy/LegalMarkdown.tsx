import { cn } from '@/core/lib/cn';

type Block = { type: 'h1' | 'h2' | 'p'; text: string } | { type: 'ul'; items: string[] };

/** Parses the small Markdown subset of the legal documents: `#`/`##` headings, paragraphs, `- ` lists. */
export function parseLegalMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', text: paragraph.join(' ') });
    paragraph = [];
    if (list) blocks.push({ type: 'ul', items: list });
    list = null;
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (line.startsWith('## ')) {
      flush();
      blocks.push({ type: 'h2', text: line.slice(3) });
    } else if (line.startsWith('# ')) {
      flush();
      blocks.push({ type: 'h1', text: line.slice(2) });
    } else if (/^[-*] /.test(line)) {
      if (paragraph.length) {
        blocks.push({ type: 'p', text: paragraph.join(' ') });
        paragraph = [];
      }
      (list ??= []).push(line.slice(2));
    } else {
      if (list) {
        blocks.push({ type: 'ul', items: list });
        list = null;
      }
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

/** Renders a legal document as text nodes only (no HTML injection). */
export function LegalMarkdown({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-3 text-[0.9375rem] leading-relaxed text-text', className)}>
      {parseLegalMarkdown(content).map((block, i) => {
        if (block.type === 'h1') return <h1 key={i} className="text-xl font-bold">{block.text}</h1>;
        if (block.type === 'h2') return <h2 key={i} className="pt-2 text-base font-semibold">{block.text}</h2>;
        if (block.type === 'ul') {
          return (
            <ul key={i} className="flex list-disc flex-col gap-1 pl-5">
              {block.items.map((item, j) => (
                <li key={j}>{item}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{block.text}</p>;
      })}
    </div>
  );
}
