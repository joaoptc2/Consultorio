import { type ClassValue, clsx } from 'clsx';

/** Joins class names (clsx). Components only use theme-token classes (bg-surface, text-text-muted…). */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
