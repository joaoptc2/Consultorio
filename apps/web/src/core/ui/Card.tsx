import type { ComponentProps, ElementType, ReactNode } from 'react';
import { cn } from '../lib/cn';
import { SectionTitle } from './typography';

export type CardVariant = 'default' | 'muted' | 'dark' | 'outline';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

const variants: Record<CardVariant, string> = {
  default: 'border border-border bg-surface text-text',
  muted: 'bg-surface-muted text-text',
  dark: 'bg-primary text-primary-fg',
  outline: 'border border-border bg-transparent text-text',
};

const paddings: Record<CardPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6 sm:p-7',
};

export interface CardProps extends ComponentProps<'div'> {
  variant?: CardVariant;
  padding?: CardPadding;
  /** Render as another element (`section`, `article`, `li`…). */
  as?: ElementType;
}

/** Big-radius card (`theme.shape.radiusCard`). `variant="dark"` = the prototype procedure card. */
export function Card({ variant = 'default', padding = 'md', as: Tag = 'div', className, ...props }: CardProps) {
  return <Tag className={cn('rounded-card', variants[variant], paddings[padding], className)} {...props} />;
}

/** Card title row: title left, optional aside (counter / link) right. */
export function CardHeader({
  title,
  aside,
  className,
  as: Heading = 'h2',
}: {
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
  as?: ElementType;
}) {
  return (
    <div className={cn('mb-4 flex items-baseline justify-between gap-3', className)}>
      <SectionTitle as={Heading}>{title}</SectionTitle>
      {aside ? <div className="shrink-0 text-[0.8125rem] font-semibold">{aside}</div> : null}
    </div>
  );
}
