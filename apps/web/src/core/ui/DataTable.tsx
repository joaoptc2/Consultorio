import type { KeyboardEvent, ReactNode } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { Skeleton } from './feedback';

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
  /** Hidden in the stacked (mobile) layout. */
  hideOnMobile?: boolean;
  /** Primary column: shown as the card title in the mobile layout (default: first column). */
  primary?: boolean;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Accessible table caption (visually hidden). */
  caption?: string;
  loading?: boolean;
  /** Rendered when there are no rows. */
  empty?: ReactNode;
  className?: string;
  /** Number of skeleton rows while loading. */
  skeletonRows?: number;
}

/**
 * Clean table (prototype “Pacientes em acompanhamento”): caps letter-spaced headers, row dividers.
 * From `md` up it is a real `<table>`; below, rows become stacked cards.
 */
export function DataTable<T>({
  columns,
  rows,
  getRowId,
  onRowClick,
  caption,
  loading,
  empty,
  className,
  skeletonRows = 4,
}: DataTableProps<T>) {
  const t = useT();
  const primary = columns.find((c) => c.primary) ?? columns[0];
  const secondary = columns.filter((c) => c !== primary && !c.hideOnMobile);

  const rowProps = (row: T) =>
    onRowClick
      ? {
          onClick: () => onRowClick(row),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onRowClick(row);
            }
          },
          tabIndex: 0,
          role: 'button' as const,
          className: 'cursor-pointer hover:bg-surface-muted/60 focus-visible:bg-surface-muted/60',
        }
      : {};

  if (!loading && rows.length === 0) {
    return <div className={className}>{empty ?? <p className="py-10 text-center text-sm text-text-muted">{t('ui.table.empty')}</p>}</div>;
  }

  return (
    <div className={className}>
      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="border-b border-border">
              {columns.map((col) => (
                <th
                  key={col.id}
                  scope="col"
                  className={cn('eyebrow px-4 pb-3 pt-1 text-[0.6875rem] font-semibold text-text-muted first:pl-0 last:pr-0', col.headerClassName)}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: skeletonRows }, (_, i) => (
                  <tr key={`sk${i}`} className="border-b border-border last:border-0">
                    {columns.map((col) => (
                      <td key={col.id} className="px-4 py-4 first:pl-0 last:pr-0">
                        <Skeleton className="h-4 w-full max-w-[10rem]" />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => {
                  const { className: interactive, ...handlers } = rowProps(row);
                  return (
                    <tr key={getRowId(row)} className={cn('border-b border-border transition-colors last:border-0', interactive)} {...handlers}>
                      {columns.map((col) => (
                        <td key={col.id} className={cn('px-4 py-4 align-middle text-[0.9375rem] first:pl-0 last:pr-0', col.className)}>
                          {col.cell(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>

      {/* Mobile stacked list */}
      <ul className="flex flex-col divide-y divide-border md:hidden" aria-label={caption}>
        {loading
          ? Array.from({ length: skeletonRows }, (_, i) => (
              <li key={`sk${i}`} className="flex flex-col gap-2 py-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3.5 w-56" />
              </li>
            ))
          : rows.map((row) => {
              const { className: interactive, ...handlers } = rowProps(row);
              return (
                <li key={getRowId(row)} className={cn('flex flex-col gap-2 py-4', interactive)} {...handlers}>
                  {primary ? <div className="text-[0.9375rem]">{primary.cell(row)}</div> : null}
                  {secondary.length > 0 ? (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                      {secondary.map((col) => (
                        <div key={col.id} className="contents">
                          <dt className="eyebrow self-center text-[0.625rem] text-text-muted">{col.header}</dt>
                          <dd className="min-w-0">{col.cell(row)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              );
            })}
      </ul>
    </div>
  );
}
