import { useMemo } from 'react';
import { cn } from '@/core/lib/cn';
import { linkify } from '../lib/format';

/**
 * Message body rendered as plain text (React escapes it — never HTML) with http(s) links made
 * clickable. Line breaks are preserved.
 */
export function MessageText({ text, className, linkClassName }: { text: string; className?: string; linkClassName?: string }) {
  const parts = useMemo(() => linkify(text), [text]);
  return (
    <p className={cn('whitespace-pre-wrap break-words [overflow-wrap:anywhere]', className)}>
      {parts.map((part, index) =>
        part.type === 'link' ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={cn('underline decoration-1 underline-offset-2 hover:opacity-80', linkClassName)}
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}
