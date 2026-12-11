import { Fragment, type ReactNode } from 'react';

/**
 * “Leitura · até 17 dez · obrigatória” inside a `flex-wrap` line: each part stays on one line and the dot
 * travels with the part before it, so a wrapped line never starts with “·”.
 */
export function MetaParts({ parts }: { parts: ReactNode[] }) {
  const items = parts.filter((part) => part !== null && part !== undefined && part !== false && part !== '');
  return (
    <>
      {items.map((part, index) => (
        <Fragment key={index}>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            {part}
            {index < items.length - 1 ? <span aria-hidden="true">·</span> : null}
          </span>
        </Fragment>
      ))}
    </>
  );
}
