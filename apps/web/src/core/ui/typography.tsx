import { ChevronLeft } from 'lucide-react';
import type { ElementType, ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';

/**
 * Typography roles (white label): titles use the theme heading font (`font-heading`), eyebrows use
 * the text font. Pick the role, not the tag: a caps label rendered as `<h2>` stays an eyebrow, and a
 * section title never forces `font-sans` back.
 */

/** Section / card title role (“Para fazer agora”, “Sua jornada”). Heading font, bold. Defaults to `<h2>`. */
export function SectionTitle({
  children,
  as: Tag = 'h2',
  className,
  id,
}: {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  id?: string;
}) {
  return (
    <Tag id={id} className={cn('font-heading text-base font-bold leading-tight', className)}>
      {children}
    </Tag>
  );
}

/** Eyebrow role: caps, letter-spaced label (“PROCEDIMENTO”, “PRÓXIMOS COMPROMISSOS”), always in the text font. */
export function SectionLabel({
  children,
  as: Tag = 'p',
  className,
  tone = 'muted',
}: {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  tone?: 'muted' | 'inherit' | 'accent';
}) {
  return (
    <Tag
      className={cn(
        'eyebrow',
        tone === 'muted' && 'text-text-muted',
        tone === 'accent' && 'text-accent-ink',
        tone === 'inherit' && 'opacity-75',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export interface PageHeaderProps {
  /** Small caps line above the title (“PRÓXIMOS COMPROMISSOS”). */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Right side (buttons, search…). Wraps under the title on small screens. */
  actions?: ReactNode;
  /** Back link (renders a chevron button before the eyebrow). */
  backTo?: string;
  backLabel?: string;
  className?: string;
  /** `lg` = staff dashboard (“Bom dia, Ana”); `md` = patient pages. */
  size?: 'md' | 'lg';
}

/** Page title block: eyebrow + big heading (+ actions). Renders the page `<h1>`. */
export function PageHeader({ eyebrow, title, description, actions, backTo, backLabel, className, size = 'md' }: PageHeaderProps) {
  const t = useT();
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-4', className)}>
      <div className="min-w-0">
        {backTo ? (
          <Link
            to={backTo}
            className="-ml-2 mb-2 inline-flex h-9 items-center gap-1 rounded-control pl-1 pr-3 text-sm font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
          >
            <ChevronLeft className="size-[1.125rem]" aria-hidden="true" />
            {backLabel ?? t('common.back')}
          </Link>
        ) : null}
        {eyebrow ? (
          typeof eyebrow === 'string' ? (
            <SectionLabel className="mb-1.5">{eyebrow}</SectionLabel>
          ) : (
            <div className="mb-0.5 text-[0.9375rem] leading-snug text-text-muted">{eyebrow}</div>
          )
        ) : null}
        <h1
          className={cn(
            'font-heading font-bold leading-[1.1] tracking-[-0.01em] text-text',
            size === 'lg' ? 'text-[2rem] sm:text-[2.25rem]' : 'text-[1.875rem]',
          )}
        >
          {title}
        </h1>
        {description ? <p className="mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{actions}</div> : null}
    </header>
  );
}
