import { useState } from 'react';
import { initials } from '../lib/format';
import { cn } from '../lib/cn';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AvatarTone = 'muted' | 'primary' | 'accent' | 'surface';

const sizes: Record<AvatarSize, string> = {
  xs: 'size-7 text-[0.625rem]',
  sm: 'size-9 text-xs',
  md: 'size-11 text-sm',
  lg: 'size-14 text-base',
  xl: 'size-20 text-xl',
};

const tones: Record<AvatarTone, string> = {
  muted: 'bg-surface-muted text-text',
  primary: 'bg-primary text-primary-fg',
  accent: 'bg-accent-soft text-accent-ink',
  surface: 'border border-border bg-surface text-text',
};

export interface AvatarProps {
  name: string;
  /** Image URL (authenticated `/api/files/:id` works: same-origin cookies). */
  src?: string | null;
  size?: AvatarSize;
  tone?: AvatarTone;
  className?: string;
  /** Decorative avatars (name shown next to it) are hidden from screen readers. */
  decorative?: boolean;
}

/** Round avatar with image or initials (“MC”). */
export function Avatar({ name, src, size = 'md', tone = 'muted', className, decorative = false }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;
  return (
    <span
      className={cn('relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-bold', sizes[size], tones[tone], className)}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {showImage ? (
        <img src={src ?? undefined} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
    </span>
  );
}
