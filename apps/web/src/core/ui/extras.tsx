import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronLeft, ChevronRight, Copy, type LucideIcon, MoreHorizontal } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { Field } from './form';
import { IconButton } from './IconButton';

// ---------------------------------------------------------------- clipboard

/** Copies text to the clipboard (Clipboard API, with a textarea fallback for older/insecure contexts). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface CopyButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  onCopied?: () => void;
}

/** Button that copies `value` and shows “Copiado” for 2 s. */
export function CopyButton({ value, label, copiedLabel, variant = 'secondary', size = 'md', className, onCopied }: CopyButtonProps) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      leftIcon={copied ? Check : Copy}
      onClick={async () => {
        if (await copyText(value)) {
          setCopied(true);
          onCopied?.();
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        }
      }}
      aria-live="polite"
    >
      {copied ? (copiedLabel ?? t('ui.copied')) : (label ?? t('ui.copy'))}
    </Button>
  );
}

// ---------------------------------------------------------------- pagination

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  className?: string;
}

/** “1–20 de 54” + previous/next buttons. Hidden when everything fits in one page. */
export function Pagination({ page, pageSize, total, onPageChange, className }: PaginationProps) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && page <= 1) return null;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label={t('ui.pagination.label')} className={cn('flex items-center justify-between gap-4', className)}>
      <p className="text-sm text-text-muted" aria-live="polite">
        {t('ui.pagination.range', { from, to, total })}
      </p>
      <div className="flex items-center gap-2">
        <IconButton icon={ChevronLeft} size="sm" aria-label={t('ui.pagination.previous')} disabled={page <= 1} onClick={() => onPageChange(page - 1)} />
        <span className="min-w-14 text-center text-sm font-semibold">{t('ui.pagination.page', { page, pages })}</span>
        <IconButton icon={ChevronRight} size="sm" aria-label={t('ui.pagination.next')} disabled={page >= pages} onClick={() => onPageChange(page + 1)} />
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------- color input

const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** Normalizes a CSS color for `<input type="color">` (needs #rrggbb). Unknown formats → null. */
export function toPickerHex(value: string): string | null {
  const v = value.trim();
  if (HEX6.test(v)) return v.toLowerCase();
  if (/^#[0-9a-fA-F]{3,4}$/.test(v)) {
    const [r, g, b] = [v[1]!, v[2]!, v[3]!];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{8}$/.test(v)) return v.slice(0, 7).toLowerCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i.exec(v);
  if (rgb) {
    const hex = rgb
      .slice(1, 4)
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('');
    return `#${hex}`;
  }
  return null;
}

export interface ColorInputProps {
  label?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** Compact single-row layout (theme editor grids). */
  compact?: boolean;
}

/** Color swatch picker + editable hex/rgb text. */
export function ColorInput({ label, value, onChange, hint, error, disabled, className, compact }: ColorInputProps) {
  const id = useId();
  const pickerHex = toPickerHex(value);
  return (
    <Field id={id} label={label} hint={hint} error={error} className={className}>
      <div
        className={cn(
          'flex items-center gap-2 rounded-input border bg-surface pl-1.5 pr-1 transition-[border-color,box-shadow] focus-within:border-text-muted focus-within:ring-[3px] focus-within:ring-accent/20',
          compact ? 'h-10' : 'h-12',
          error ? 'border-danger' : 'border-border',
        )}
      >
        <span className="relative inline-flex shrink-0">
          <span
            className={cn('block rounded-[min(0.5rem,var(--jr-radius-input))] border border-border', compact ? 'size-7' : 'size-9')}
            // The swatch shows user data (the color being edited), not a hard-coded brand color.
            style={{ background: pickerHex ?? value }}
            aria-hidden="true"
          />
          <input
            type="color"
            value={pickerHex ?? '#000000'}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            disabled={disabled}
            className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            // Mouse/touch shortcut only: keyboard and screen-reader users edit the labelled text field.
            aria-hidden="true"
            tabIndex={-1}
          />
        </span>
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          className="h-full min-w-0 flex-1 bg-transparent font-mono text-[0.8125rem] uppercase text-text outline-none disabled:text-text-muted"
        />
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- actions menu

export interface ActionsMenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  hidden?: boolean;
}

/** Kebab “…” menu (Radix dropdown) for row actions. */
export function ActionsMenu({ items, label, className }: { items: ActionsMenuItem[]; label: string; className?: string }) {
  const visible = items.filter((i) => !i.hidden);
  if (visible.length === 0) return null;
  return (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger asChild>
        <IconButton
          icon={MoreHorizontal}
          variant="ghost"
          size="sm"
          aria-label={label}
          className={className}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-48 rounded-input border border-border bg-surface p-1.5 text-text shadow-xl animate-[jr-fade-in_120ms_ease-out]"
          onClick={(e) => e.stopPropagation()}
        >
          {visible.map((item) => {
            const Icon = item.icon;
            return (
              <RadixMenu.Item
                key={item.id}
                disabled={item.disabled}
                onSelect={() => item.onSelect()}
                className={cn(
                  'flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-[min(0.6rem,var(--jr-radius-input))] px-3 text-sm font-medium outline-none',
                  'data-[highlighted]:bg-surface-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
                  item.tone === 'danger' && 'text-danger-ink',
                )}
              >
                {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
                {item.label}
              </RadixMenu.Item>
            );
          })}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

// ---------------------------------------------------------------- hooks

/** Debounced copy of a value (search inputs). */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}
