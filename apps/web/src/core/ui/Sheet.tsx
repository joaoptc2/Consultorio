import * as RadixDialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { useReturnFocus } from './useReturnFocus';

export type SheetSide = 'auto' | 'bottom' | 'right' | 'left';

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** Visually hide the title (still announced). */
  hideTitle?: boolean;
  children?: ReactNode;
  /** Sticky footer (actions). */
  footer?: ReactNode;
  /**
   * `auto` (default): bottom sheet on mobile, side panel (right) from `md` up.
   * `left` is used by the staff mobile drawer.
   */
  side?: SheetSide;
  className?: string;
  /** Width of side panels (default `md:max-w-md`). */
  widthClassName?: string;
}

const sideClasses: Record<SheetSide, string> = {
  auto:
    'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-card animate-[jr-sheet-up_220ms_ease-out] ' +
    'md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:h-dvh md:w-full md:rounded-none md:rounded-l-card md:animate-[jr-sheet-right_220ms_ease-out]',
  bottom: 'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-card animate-[jr-sheet-up_220ms_ease-out] mx-auto max-w-[480px]',
  right: 'inset-y-0 right-0 h-dvh w-full rounded-l-card animate-[jr-sheet-right_220ms_ease-out]',
  left: 'inset-y-0 left-0 h-dvh w-[18rem] max-w-[85vw] animate-[jr-sheet-left_220ms_ease-out]',
};

/** Bottom sheet on mobile / side panel on desktop (Radix Dialog: focus trap, Esc, scroll lock). */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  hideTitle,
  children,
  footer,
  side = 'auto',
  className,
  widthClassName = 'md:max-w-md',
}: SheetProps) {
  const t = useT();
  // Opened by state (no Radix `Trigger`): give the focus back to the opener on close (as Dialog).
  const returnFocus = useReturnFocus();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-text/45 animate-[jr-fade-in_180ms_ease-out]" />
        <RadixDialog.Content
          className={cn(
            'fixed z-50 flex flex-col bg-surface text-text shadow-2xl outline-none',
            sideClasses[side],
            side !== 'left' && side !== 'bottom' ? widthClassName : null,
            side === 'right' ? 'max-w-md' : null,
            className,
          )}
          {...(description ? {} : { 'aria-describedby': undefined })}
          {...returnFocus}
        >
          {side === 'auto' || side === 'bottom' ? (
            <div className={cn('flex justify-center pt-2.5', side === 'auto' && 'md:hidden')} aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-border" />
            </div>
          ) : null}
          <div className={cn('flex items-start justify-between gap-4 px-5 pb-2 pt-4 sm:px-6', hideTitle && 'sr-only')}>
            <div className="min-w-0">
              <RadixDialog.Title className="text-lg font-bold leading-snug">{title}</RadixDialog.Title>
              {description ? (
                <RadixDialog.Description className="mt-1 text-sm leading-relaxed text-text-muted">{description}</RadixDialog.Description>
              ) : null}
            </div>
            <RadixDialog.Close
              className="-mr-2 -mt-1 flex size-10 shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text"
              aria-label={t('ui.close')}
            >
              <X className="size-5" aria-hidden="true" />
            </RadixDialog.Close>
          </div>
          <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6', !footer && 'pb-[max(1.25rem,env(safe-area-inset-bottom))]')}>
            {children}
          </div>
          {footer ? (
            <div className="flex flex-wrap justify-end gap-3 border-t border-border px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-6">
              {footer}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
