import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export type IconButtonVariant = 'surface' | 'ghost' | 'primary' | 'onDark';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children' | 'aria-label'> {
  icon: LucideIcon;
  /** Accessible name — required (icon-only button). */
  'aria-label': string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  /** `true` → accent dot; number → accent count badge (hidden when 0/undefined). */
  badge?: boolean | number;
}

const variants: Record<IconButtonVariant, string> = {
  surface: 'border border-border bg-surface text-text hover:bg-surface-muted',
  ghost: 'bg-transparent text-text hover:bg-surface-muted',
  primary: 'bg-primary text-primary-fg hover:opacity-90',
  onDark: 'bg-transparent text-sidebar-fg hover:bg-sidebar-active',
};

const sizes: Record<IconButtonSize, { box: string; icon: string }> = {
  sm: { box: 'size-9', icon: 'size-[1.125rem]' },
  md: { box: 'size-11', icon: 'size-[1.375rem]' },
  lg: { box: 'size-12', icon: 'size-6' },
};

/** Round icon-only button (≥ 44px touch target at size md). */
export function IconButton({
  icon: Icon,
  variant = 'surface',
  size = 'md',
  badge,
  className,
  type = 'button',
  ...props
}: IconButtonProps) {
  const count = typeof badge === 'number' ? badge : 0;
  return (
    <button
      type={type}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-150',
        'disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size].box,
        className,
      )}
      {...props}
    >
      <Icon className={sizes[size].icon} strokeWidth={1.75} aria-hidden="true" />
      {badge === true ? (
        <span className="absolute right-[0.55rem] top-[0.5rem] size-2.5 rounded-full bg-accent ring-2 ring-surface" aria-hidden="true" />
      ) : null}
      {count > 0 ? (
        <span
          className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[0.6875rem] font-bold text-accent-fg ring-2 ring-surface"
          aria-hidden="true"
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </button>
  );
}
