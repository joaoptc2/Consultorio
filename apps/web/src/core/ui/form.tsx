import * as RadixSwitch from '@radix-ui/react-switch';
import { Check, ChevronDown, Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';

// ---------------------------------------------------------------- Field shell

export interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Marks the label as optional (“opcional”). */
  optional?: boolean;
  className?: string;
}

/** Label + control + hint/error, wiring ids for accessibility. */
export function Field({
  id,
  label,
  hint,
  error,
  optional,
  className,
  children,
}: FieldProps & { id: string; children: ReactNode }) {
  const t = useT();
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label ? (
        <label htmlFor={id} className="text-sm font-semibold text-text">
          {label}
          {optional ? <span className="ml-1 font-normal text-text-muted">({t('common.optional')})</span> : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-[0.8125rem] font-medium text-danger-ink">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[0.8125rem] text-text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, error?: ReactNode, hint?: ReactNode): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

const controlBase =
  'w-full border bg-surface text-[0.9375rem] text-text placeholder:text-text-muted/80 transition-[border-color,box-shadow] duration-150 ' +
  'focus:border-text-muted focus:outline-none focus-visible:outline-none focus:ring-[3px] focus:ring-accent/20 ' +
  'disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-text-muted';

// ---------------------------------------------------------------- Input

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'>, FieldProps {
  leftIcon?: LucideIcon;
  /** Element at the right edge inside the input (button, unit…). */
  rightSlot?: ReactNode;
  /** Pill shape (search bars) instead of `radiusInput`. */
  pill?: boolean;
  inputClassName?: string;
}

export function Input({
  id: idProp,
  label,
  hint,
  error,
  optional,
  className,
  inputClassName,
  leftIcon: LeftIcon,
  rightSlot,
  pill,
  ...props
}: InputProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <Field id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <div className="relative">
        {LeftIcon ? (
          <LeftIcon className="pointer-events-none absolute left-4 top-1/2 size-[1.125rem] -translate-y-1/2 text-text-muted" aria-hidden="true" />
        ) : null}
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
          className={cn(
            controlBase,
            'h-12',
            pill ? 'rounded-control px-5' : 'rounded-input px-4',
            LeftIcon && (pill ? 'pl-12' : 'pl-11'),
            rightSlot ? 'pr-12' : null,
            error ? 'border-danger' : 'border-border',
            inputClassName,
          )}
          {...props}
        />
        {rightSlot ? <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center">{rightSlot}</div> : null}
      </div>
    </Field>
  );
}

/** Password input with show/hide toggle. */
export function PasswordInput(props: Omit<InputProps, 'type' | 'rightSlot'>) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <Input
      {...props}
      type={visible ? 'text' : 'password'}
      rightSlot={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="flex size-10 items-center justify-center rounded-control text-text-muted hover:text-text"
          aria-label={visible ? t('auth.password.hide') : t('auth.password.show')}
          aria-pressed={visible}
        >
          <Icon className="size-[1.125rem]" aria-hidden="true" />
        </button>
      }
    />
  );
}

// ---------------------------------------------------------------- Textarea

export interface TextareaProps extends ComponentProps<'textarea'>, FieldProps {
  textareaClassName?: string;
}

export function Textarea({ id: idProp, label, hint, error, optional, className, textareaClassName, rows = 4, ...props }: TextareaProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <Field id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <textarea
        id={id}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={cn(controlBase, 'min-h-24 resize-y rounded-input px-4 py-3 leading-relaxed', error ? 'border-danger' : 'border-border', textareaClassName)}
        {...props}
      />
    </Field>
  );
}

// ---------------------------------------------------------------- Select (native)

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<ComponentProps<'select'>, 'children'>, FieldProps {
  options: SelectOption[];
  /** First empty option (e.g. “Selecione…”). */
  placeholder?: string;
  selectClassName?: string;
}

export function Select({ id: idProp, label, hint, error, optional, className, selectClassName, options, placeholder, ...props }: SelectProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <Field id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
          className={cn(controlBase, 'h-12 appearance-none rounded-input pl-4 pr-11', error ? 'border-danger' : 'border-border', selectClassName)}
          {...props}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-[1.125rem] -translate-y-1/2 text-text-muted" aria-hidden="true" />
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- Checkbox

export interface CheckboxProps extends Omit<ComponentProps<'input'>, 'type' | 'size'> {
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  /** Visual size of the box. */
  size?: 'md' | 'lg';
}

/** Dark rounded-square checkbox with a check mark (prototype “Orientações”). Native input underneath. */
export function Checkbox({ id: idProp, label, description, error, size = 'md', className, ...props }: CheckboxProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const box = size === 'lg' ? 'size-6 rounded-[min(0.5rem,var(--jr-radius-input))]' : 'size-5 rounded-[min(0.4rem,var(--jr-radius-input))]';
  const control = (
    <span className="relative inline-flex shrink-0">
      <input
        id={id}
        type="checkbox"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : description ? `${id}-desc` : undefined}
        className={cn(
          'peer appearance-none border-2 bg-surface transition-colors duration-150',
          'checked:border-primary checked:bg-primary disabled:opacity-50',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          error ? 'border-danger' : 'border-text-muted/60',
          box,
        )}
        {...props}
      />
      <Check
        className={cn(
          'pointer-events-none absolute inset-0 m-auto hidden text-primary-fg peer-checked:block',
          size === 'lg' ? 'size-4' : 'size-3.5',
        )}
        strokeWidth={3}
        aria-hidden="true"
      />
    </span>
  );
  if (!label && !description) return <span className={className}>{control}</span>;
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
        <span className="mt-0.5">{control}</span>
        <span className="min-w-0 text-sm leading-relaxed">
          {label ? <span className="font-medium text-text">{label}</span> : null}
          {description ? (
            <span id={`${id}-desc`} className="block text-text-muted">
              {description}
            </span>
          ) : null}
        </span>
      </label>
      {error ? (
        <p id={`${id}-error`} className="pl-8 text-[0.8125rem] font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Switch (Radix)

export interface SwitchProps extends Omit<ComponentProps<typeof RadixSwitch.Root>, 'children'> {
  label?: ReactNode;
  description?: ReactNode;
  /**
   * `sm`: the description is only shown from the `sm` breakpoint up (compact rows on phones); it
   * stays in the DOM as the switch's accessible description.
   */
  descriptionFrom?: 'sm';
}

export function Switch({ id: idProp, label, description, descriptionFrom, className, ...props }: SwitchProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const control = (
    <RadixSwitch.Root
      id={id}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent bg-border transition-colors duration-150',
        'data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-50',
      )}
      aria-describedby={description ? `${id}-desc` : undefined}
      {...props}
    >
      <RadixSwitch.Thumb className="block size-6 rounded-full bg-surface shadow-sm transition-transform duration-150 data-[state=checked]:translate-x-5" />
    </RadixSwitch.Root>
  );
  if (!label) return <span className={className}>{control}</span>;
  return (
    <div className={cn('flex items-center justify-between gap-4', className)}>
      <label htmlFor={id} className="min-w-0 cursor-pointer text-sm leading-relaxed">
        <span className="font-semibold text-text">{label}</span>
        {description ? (
          <span id={`${id}-desc`} className={cn('block text-text-muted', descriptionFrom === 'sm' && 'sr-only sm:not-sr-only')}>
            {description}
          </span>
        ) : null}
      </label>
      {control}
    </div>
  );
}
