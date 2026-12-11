/**
 * “Pacientes em acompanhamento” table (prototype 5): Paciente (name + surgeon), Procedimento,
 * Cirurgia, Fase (badge) and Próximo passo. A real table from `md` up, stacked rows below.
 * Rows open the patient record on the Jornada tab.
 */
import type { JourneyCaseListItem } from '@jornada/shared';
import { ChevronRight } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Skeleton } from '@/core/ui';
import { staffPatientJourneyPath } from '../api';
import { PhaseBadge } from '../components/PhaseBadge';
import { shortDoctorName } from '../lib/format';

export interface CasesTableProps {
  rows: JourneyCaseListItem[];
  loading?: boolean;
  skeletonRows?: number;
  caption: string;
  className?: string;
}

export function CasesTable({ rows, loading = false, skeletonRows = 5, caption, className }: CasesTableProps) {
  const t = useT();
  const tz = useTimezone();
  const navigate = useNavigate();

  const open = (row: JourneyCaseListItem) => navigate(staffPatientJourneyPath(row.patient.id));
  const onRowClick = (event: MouseEvent, row: JourneyCaseListItem) => {
    if ((event.target as HTMLElement).closest('a,button')) return;
    open(row);
  };
  const onRowKey = (event: KeyboardEvent, row: JourneyCaseListItem) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      open(row);
    }
  };
  const surgery = (row: JourneyCaseListItem) => (row.surgeryAt ? formatDayMonth(row.surgeryAt, tz) : t('journey.toBeDefined'));
  const surgeon = (row: JourneyCaseListItem) => (row.surgeon ? shortDoctorName(row.surgeon.name) : null);

  return (
    <div className={className}>
      {/* Desktop */}
      <div className="hidden md:block">
        <table className="w-full table-fixed border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <colgroup>
            <col className="w-[25.5%]" />
            <col className="w-[22%]" />
            <col className="w-[12%]" />
            <col className="w-[18.5%]" />
            <col className="w-[22%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border">
              {['patient', 'procedure', 'surgery', 'phase', 'nextStep'].map((col, index) => (
                <th
                  key={col}
                  scope="col"
                  className={cn('pb-3.5 pt-1 text-[0.6875rem] font-semibold uppercase leading-[1.2] tracking-[0.1em] text-text-muted', index === 0 ? 'pl-3 pr-4' : 'pr-4')}
                >
                  {t(`journey.cases.col.${col}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: skeletonRows }, (_, i) => (
                  <tr key={`sk${i}`} className="border-b border-border last:border-0">
                    {[0, 1, 2, 3, 4].map((c) => (
                      <td key={c} className={cn('py-[1.125rem]', c === 0 ? 'pl-3 pr-4' : 'pr-4')}>
                        <Skeleton className={cn('h-4', c === 3 ? 'w-28 rounded-full!' : 'w-full max-w-[9rem]')} />
                        {c === 0 ? <Skeleton className="mt-1.5 h-3.5 w-20" /> : null}
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => (
                  <tr
                    key={row.id}
                    tabIndex={-1}
                    onClick={(e) => onRowClick(e, row)}
                    onKeyDown={(e) => onRowKey(e, row)}
                    className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-surface-muted/50"
                  >
                    <td className="py-[0.9375rem] pl-3 pr-4 align-middle">
                      <Link
                        to={staffPatientJourneyPath(row.patient.id)}
                        className="block truncate text-[0.8125rem] font-bold leading-[1.25] text-text hover:underline"
                      >
                        {row.patient.name}
                      </Link>
                      {surgeon(row) ? <p className="truncate text-xs leading-[1.25] text-text-muted">{surgeon(row)}</p> : null}
                    </td>
                    <td className="py-[0.9375rem] pr-4 align-middle text-[0.8125rem] leading-[1.25]">{row.procedureName}</td>
                    <td className={cn('py-[0.9375rem] pr-4 align-middle text-[0.8125rem] leading-[1.25]', !row.surgeryAt && 'text-text-muted')}>{surgery(row)}</td>
                    <td className="py-[0.9375rem] pr-4 align-middle">
                      <PhaseBadge phase={row.phase} density="compact" />
                    </td>
                    <td className="py-[0.9375rem] pr-2 align-middle text-[0.8125rem] leading-[1.25]">{row.nextStep ?? <span className="text-text-muted">—</span>}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>

      {/* Mobile */}
      <ul className="flex flex-col divide-y divide-border md:hidden" aria-label={caption}>
        {loading
          ? Array.from({ length: Math.min(skeletonRows, 3) }, (_, i) => (
              <li key={`sk${i}`} className="flex flex-col gap-2 py-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3.5 w-56" />
                <Skeleton className="h-6 w-32 rounded-full!" />
              </li>
            ))
          : rows.map((row) => (
              <li key={row.id}>
                <Link to={staffPatientJourneyPath(row.patient.id)} className="flex items-center gap-3 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.9375rem] font-bold leading-snug">{row.patient.name}</p>
                    <p className="mt-0.5 text-[0.8125rem] leading-snug text-text-muted">
                      {[row.procedureName, surgeon(row), surgery(row)].filter(Boolean).join(' · ')}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <PhaseBadge phase={row.phase} size="sm" />
                      {row.nextStep ? <span className="text-[0.8125rem] leading-snug">{row.nextStep}</span> : null}
                    </div>
                  </div>
                  <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
                </Link>
              </li>
            ))}
      </ul>
    </div>
  );
}
