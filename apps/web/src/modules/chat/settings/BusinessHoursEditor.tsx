import type { ChatBusinessHours, ChatBusinessInterval, ChatWeekday } from '@jornada/shared';
import { CopyCheck, Plus, X } from 'lucide-react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Switch } from '@/core/ui';
import { WEEKDAY_DISPLAY_ORDER } from '../lib/format';
import { type ChatSettingsErrors, copyToWeekdays, nextInterval, setDayIntervals } from './draft';

const timeInputClasses =
  'h-10 w-[8.25rem] rounded-input border bg-surface px-3 text-[0.9375rem] tabular-nums text-text outline-none transition-[border-color,box-shadow] ' +
  'focus:border-text-muted focus:ring-[3px] focus:ring-accent/20 disabled:opacity-50';

export interface BusinessHoursEditorProps {
  value: ChatBusinessHours;
  onChange: (value: ChatBusinessHours) => void;
  errors: ChatSettingsErrors;
  disabled?: boolean;
}

/**
 * Weekly opening hours (tenant time zone): a switch per day and up to 4 intervals each
 * (“08:00 às 12:00 e 14:00 às 18:00”). Monday can be copied to the other weekdays.
 */
export function BusinessHoursEditor({ value, onChange, errors, disabled }: BusinessHoursEditorProps) {
  const t = useT();

  const update = (day: ChatWeekday, intervals: ChatBusinessInterval[]) => onChange(setDayIntervals(value, day, intervals));

  return (
    <ul className="flex flex-col divide-y divide-border rounded-input border border-border">
      {WEEKDAY_DISPLAY_ORDER.map((day) => {
        const intervals = value[day] ?? [];
        const open = intervals.length > 0;
        const dayLabel = t(`chat.weekday.${day}`);
        const canAdd = nextInterval(intervals) !== null;
        return (
          <li key={day} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
            <div className="flex min-h-10 w-40 shrink-0 items-center gap-3">
              <Switch
                id={`chat-hours-${day}`}
                checked={open}
                disabled={disabled}
                onCheckedChange={(checked: boolean) => update(day, checked ? [nextInterval([])!] : [])}
              />
              <label htmlFor={`chat-hours-${day}`} className="cursor-pointer text-[0.9375rem] font-semibold">
                {dayLabel}
              </label>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {open ? (
                intervals.map((interval, index) => {
                  const startError = errors[`businessHours.${day}.${index}.start`];
                  const endError = errors[`businessHours.${day}.${index}.end`];
                  const error = startError ?? endError;
                  const errorId = `chat-hours-${day}-${index}-error`;
                  return (
                    <div key={index} className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="time"
                          step={900}
                          value={interval.start}
                          disabled={disabled}
                          onChange={(e) => update(day, intervals.map((it, i) => (i === index ? { ...it, start: e.target.value } : it)))}
                          aria-label={t('chat.settings.hours.start', { day: dayLabel, n: index + 1 })}
                          aria-invalid={startError ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                          className={cn(timeInputClasses, startError ? 'border-danger' : 'border-border')}
                        />
                        <span className="text-sm text-text-muted">{t('chat.settings.hours.until')}</span>
                        <input
                          type="time"
                          step={900}
                          value={interval.end}
                          disabled={disabled}
                          onChange={(e) => update(day, intervals.map((it, i) => (i === index ? { ...it, end: e.target.value } : it)))}
                          aria-label={t('chat.settings.hours.end', { day: dayLabel, n: index + 1 })}
                          aria-invalid={endError ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                          className={cn(timeInputClasses, endError ? 'border-danger' : 'border-border')}
                        />
                        {intervals.length > 1 ? (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => update(day, intervals.filter((_, i) => i !== index))}
                            className="flex size-10 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text"
                            aria-label={t('chat.settings.hours.remove', { day: dayLabel, n: index + 1 })}
                          >
                            <X className="size-4" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                      {error ? (
                        <p id={errorId} className="text-[0.8125rem] font-medium text-danger-ink">
                          {error}
                        </p>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                <p className="flex min-h-10 items-center text-[0.9375rem] text-text-muted">{t('chat.settings.hours.closed')}</p>
              )}
              {open ? (
                <div className="flex flex-wrap gap-x-1">
                  {canAdd ? (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const next = nextInterval(intervals);
                        if (next) update(day, [...intervals, next]);
                      }}
                      className="-ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-control px-2 text-[0.8125rem] font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      {t('chat.settings.hours.add')}
                    </button>
                  ) : null}
                  {day === 'mon' ? (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(copyToWeekdays(value, 'mon'))}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-2 text-[0.8125rem] font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
                    >
                      <CopyCheck className="size-4" aria-hidden="true" />
                      {t('chat.settings.hours.copyWeekdays')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
