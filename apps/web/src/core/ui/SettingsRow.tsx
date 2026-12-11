import { ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SettingsRowProps {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  /** Button/switch on the right (wraps below the text when the row is narrow). */
  action?: ReactNode;
  /** Makes the whole row a button with a chevron. */
  onClick?: () => void;
}

/**
 * List row of account/settings cards: round icon, title + description and an optional action.
 * Text and action share a wrapping line: when the text would get narrower than ~11rem (phones, the
 * 480px patient column) the action drops below it, aligned with the text.
 */
export function SettingsRow({ icon: Icon, title, description, action, onClick }: SettingsRowProps) {
  const content = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-text">
        <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2.5">
        <span className="min-w-[11rem] flex-1">
          <span className="block text-[0.9375rem] font-semibold leading-snug">{title}</span>
          {description ? <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">{description}</span> : null}
        </span>
        {action ? <span className="shrink-0">{action}</span> : null}
      </span>
      {!action && onClick ? <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" /> : null}
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="flex w-full items-center gap-3.5 px-5 py-4 text-left transition-colors hover:bg-surface-muted/60">
        {content}
      </button>
    );
  }
  return <div className="flex items-center gap-3.5 px-5 py-4">{content}</div>;
}
