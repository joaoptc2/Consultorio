import { type KeyboardEvent, useId, useRef } from 'react';
import { cn } from '../lib/cn';

export interface SegmentedOption<V extends string> {
  value: V;
  label: string;
  /** Optional count shown after the label. */
  count?: number;
}

export interface SegmentedControlProps<V extends string> {
  options: SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  'aria-label': string;
  className?: string;
  size?: 'md' | 'lg';
}

/**
 * Pill segmented control (prototype “Antes da cirurgia | Pós-operatório”). Behaves as a radio
 * group: arrow keys move the selection.
 */
export function SegmentedControl<V extends string>({
  options,
  value,
  onChange,
  className,
  size = 'lg',
  ...aria
}: SegmentedControlProps<V>) {
  const name = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = (index + delta + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={aria['aria-label']} className={cn('flex rounded-control bg-surface-muted p-1', className)}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            name={name}
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cn(
              // Tighter padding on phones: four labels (e.g. “Desativados”) fit 375px without scrolling.
              'flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-2 font-semibold transition-colors duration-150 sm:px-3',
              size === 'lg' ? 'h-11 text-[0.9375rem]' : 'h-9 text-sm',
              selected ? 'bg-primary text-primary-fg shadow-sm' : 'text-text-muted hover:text-text',
            )}
          >
            {option.label}
            {option.count !== undefined ? <span className={cn('text-xs', selected ? 'opacity-80' : '')}>{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
