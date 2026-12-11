import type { JourneyPhase } from '@jornada/shared';
import { cn } from '@/core/lib/cn';
import { Badge } from '@/core/ui';
import { badgeTone } from '../lib/tones';

/**
 * Overrides of the core Badge geometry (`cn` merges Tailwind groups, so these replace the Badge's
 * own radius/padding/size). The radius keeps one-line pills round and makes two-line ones a rounded
 * rectangle, as in the prototype.
 */
const DENSITY = {
  regular: 'rounded-[min(0.875rem,var(--jr-radius-control))] px-3 py-[0.3125rem] text-[0.8125rem] leading-[1.25]',
  /** Dense table rows (two-line pill like the prototype's “Pré · exames pendentes”). */
  compact: 'rounded-[min(0.875rem,var(--jr-radius-control))] px-2.5 py-[0.1875rem] text-[0.6875rem] leading-[1.2]',
} as const;

/** Phase pill (“Pré · exames pendentes”, “Pós · 6º dia”) colored by the phase tone (theme tokens). */
export function PhaseBadge({
  phase,
  size = 'md',
  density = 'regular',
  className,
}: {
  phase: Pick<JourneyPhase, 'label' | 'tone'>;
  size?: 'sm' | 'md';
  density?: keyof typeof DENSITY;
  className?: string;
}) {
  return (
    <Badge tone={badgeTone(phase.tone)} size={size} className={cn(size === 'md' && DENSITY[density], className)}>
      {phase.label}
    </Badge>
  );
}
