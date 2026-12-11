import type { PatientListResponse } from '@jornada/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react';
import { useId, useState } from 'react';
import { api, endpoints } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatPhone } from '@/core/lib/format';
import { Input, Spinner, useDebouncedValue } from '@/core/ui';

export interface PickedPatient {
  id: string;
  name: string;
  phone: string | null;
}

/**
 * Patient search (core `GET /api/patients?q=` — name, e-mail or phone digits) with a selectable
 * result list. Used by the unmatched queue (link a number) and the demo simulator.
 */
export function PatientSearch({
  value,
  onChange,
  label,
  autoFocus,
  disabled,
}: {
  value: PickedPatient | null;
  onChange: (patient: PickedPatient | null) => void;
  label?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  const listId = useId();
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 250);
  const search = useQuery({
    queryKey: ['whatsapp', 'patient-search', q],
    queryFn: ({ signal }) => api.get<PatientListResponse>(endpoints.patients.list, { query: { q, pageSize: 8 }, signal }),
    enabled: q.length >= 2,
    staleTime: 15_000,
  });
  const items = q.length >= 2 ? (search.data?.items ?? []) : [];

  return (
    <div className="flex flex-col gap-2">
      <Input
        label={label ?? t('whatsapp.patientSearch.label')}
        placeholder={t('whatsapp.patientSearch.placeholder')}
        value={text}
        autoFocus={autoFocus}
        disabled={disabled}
        leftIcon={Search}
        aria-controls={listId}
        onChange={(e) => setText(e.target.value)}
      />
      <div id={listId} role="listbox" aria-label={t('whatsapp.patientSearch.results')} className="flex flex-col gap-1">
        {q.length >= 2 && search.isFetching && items.length === 0 ? (
          <span className="flex items-center gap-2 px-1 py-2 text-[0.8125rem] text-text-muted">
            <Spinner size="sm" /> {t('whatsapp.patientSearch.searching')}
          </span>
        ) : null}
        {q.length >= 2 && search.isSuccess && items.length === 0 ? (
          <p className="px-1 py-2 text-[0.8125rem] text-text-muted">{t('whatsapp.patientSearch.empty')}</p>
        ) : null}
        {items.map((p) => {
          const selected = value?.id === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={disabled}
              onClick={() => onChange(selected ? null : { id: p.id, name: p.name, phone: p.phone })}
              className={cn(
                'flex items-center gap-3 rounded-input border px-3 py-2.5 text-left transition-colors',
                selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface-muted',
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{p.name}</span>
                <span className="block truncate text-[0.8125rem] text-text-muted">
                  {[p.phone ? formatPhone(p.phone) : null, p.email].filter(Boolean).join(' · ')}
                  {p.status === 'disabled' ? ` · ${t('whatsapp.patientSearch.disabled')}` : ''}
                </span>
              </span>
              {selected ? <Check className="size-4 shrink-0 text-primary" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
