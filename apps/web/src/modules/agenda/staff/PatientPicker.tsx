/**
 * Patient search of the appointment dialog (combobox over the core patients list): type a name,
 * e-mail or phone, pick with mouse or arrows + Enter. Shows the chosen patient with "Trocar".
 */
import { Search } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatPhone } from '@/core/lib/format';
import { Avatar, Input, Spinner, useDebouncedValue } from '@/core/ui';
import { usePatientSearch } from '../hooks/queries';

export interface PickedPatient {
  id: string;
  name: string;
}

export function PatientPicker({
  value,
  onChange,
  error,
  disabled,
}: {
  value: PickedPatient | null;
  onChange: (patient: PickedPatient | null) => void;
  error?: string;
  disabled?: boolean;
}) {
  const t = useT();
  const listId = useId();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const q = useDebouncedValue(text.trim(), 250);
  const search = usePatientSearch(q, !value && !disabled);
  const items = search.data?.items ?? [];
  const showList = !value && !disabled;

  if (value) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-text">{t('agenda.form.patient')}</span>
        <div className="flex items-center gap-3 rounded-input border border-border bg-surface-muted px-3 py-2">
          <Avatar name={value.name} size="sm" decorative />
          <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold text-text">{value.name}</span>
          {!disabled ? (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setText('');
              }}
              className="inline-flex h-10 items-center rounded-control px-3 text-sm font-semibold text-text underline-offset-4 hover:bg-surface hover:underline"
            >
              {t('agenda.form.patientChange')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const select = (index: number) => {
    const item = items[index];
    if (item) onChange({ id: item.id, name: item.name });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      select(active);
    }
  };

  const activeId = items[active] ? `${listId}-${items[active].id}` : undefined;

  return (
    <div className="flex flex-col gap-2">
      <Input
        label={t('agenda.form.patient')}
        placeholder={t('agenda.form.patientSearch')}
        leftIcon={Search}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        error={error}
        role="combobox"
        aria-expanded={showList && items.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        autoComplete="off"
        disabled={disabled}
        rightSlot={search.isFetching ? <Spinner size="sm" className="mr-3 text-text-muted" label={t('agenda.form.patientSearching')} /> : undefined}
      />
      {showList ? (
        <ul id={listId} role="listbox" aria-label={t('agenda.form.patient')} className="max-h-56 overflow-y-auto rounded-input border border-border bg-surface p-1">
          {search.isPending ? (
            <li className="px-3 py-2.5 text-sm text-text-muted">{t('agenda.form.patientSearching')}</li>
          ) : items.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-text-muted">{t('agenda.form.patientNone')}</li>
          ) : (
            items.map((item, index) => (
              <li
                key={item.id}
                id={`${listId}-${item.id}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(index)}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-3 rounded-[calc(var(--jr-radius-input)*0.8)] px-3 py-2',
                  index === active ? 'bg-surface-muted' : null,
                )}
              >
                <Avatar name={item.name} size="sm" decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.9375rem] font-semibold text-text">{item.name}</span>
                  <span className="block truncate text-[0.8125rem] text-text-muted">
                    {[item.phone ? formatPhone(item.phone) : null, item.email].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
