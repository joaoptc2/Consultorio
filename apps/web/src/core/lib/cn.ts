import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * Theme tokens declared in `index.css` (`@theme inline` → `--color-*`, `--radius-*`, `--font-*`,
 * `--breakpoint-*`). tailwind-merge only knows Tailwind's default scale, so without this list
 * `rounded-card` and `rounded-full` would not be recognised as the same group and both would stay
 * (the winner would then depend on the order of the rules in the built CSS).
 */
export const THEME_TOKENS = {
  color: [
    'bg',
    'surface',
    'surface-muted',
    'border',
    'text',
    'text-muted',
    'primary',
    'primary-fg',
    'accent',
    'accent-soft',
    'accent-fg',
    'success',
    'success-soft',
    'warning',
    'warning-soft',
    'danger',
    'danger-soft',
    'info',
    'info-soft',
    'accent-ink',
    'success-ink',
    'warning-ink',
    'danger-ink',
    'info-ink',
    'sidebar-bg',
    'sidebar-fg',
    'sidebar-muted',
    'sidebar-active',
    'event-surgery',
    'event-surgery-fg',
    'event-consult',
    'event-consult-border',
    'event-return',
    'event-return-border',
    'current',
    'transparent',
  ],
  radius: ['card', 'control', 'input'],
  font: ['sans', 'heading'],
  breakpoint: ['xs'],
} as const;

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      color: [...THEME_TOKENS.color],
      radius: [...THEME_TOKENS.radius],
      font: [...THEME_TOKENS.font],
      breakpoint: [...THEME_TOKENS.breakpoint],
    },
  },
});

/**
 * Joins class names (clsx) and resolves Tailwind conflicts (tailwind-merge): the last class of a
 * group wins, so `className` overrides on core components (`<Badge className="rounded-input px-3">`)
 * work without `!` modifiers. Components only use theme-token classes (bg-surface, text-text-muted…).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
