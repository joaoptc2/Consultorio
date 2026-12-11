import { useState } from 'react';
import { useTheme } from '../tenant/ThemeProvider';
import { cn } from '../lib/cn';

const wordmarkSizes = { sm: 'text-xs', md: 'text-[0.8125rem]', lg: 'text-base', xl: 'text-xl' } as const;

export interface WordmarkProps {
  size?: keyof typeof wordmarkSizes;
  className?: string;
  /** Override the text (e.g. previews); default `theme.brand.wordmark.text`. */
  text?: string;
  /** Narrow slot: wrap a long name to at most 2 lines (`wordmark-fit`) instead of overflowing. */
  fit?: boolean;
}

/**
 * Brand wordmark in text (“FADEL CLINIC”), using the theme wordmark settings
 * (letter spacing, weight, uppercase) via CSS variables. Color = currentColor.
 */
export function Wordmark({ size = 'md', className, text, fit = false }: WordmarkProps) {
  const { theme } = useTheme();
  return (
    <span className={cn('wordmark inline-block font-sans', wordmarkSizes[size], fit && 'wordmark-fit', className)} translate="no">
      {text ?? theme.brand.wordmark.text}
    </span>
  );
}

export interface BrandLogoProps {
  /** `onDark` uses the dark-background logo (sidebar / dark headers) when uploaded. */
  variant?: 'default' | 'onDark';
  size?: keyof typeof wordmarkSizes;
  className?: string;
  /** Max height of the image logo (Tailwind class). */
  imageClassName?: string;
}

/**
 * Tenant logo image when uploaded, otherwise the text wordmark. Never wider than its slot (a flex
 * item that can shrink): a long clinic name wraps to 2 lines and a wide logo scales down, so neither
 * runs under the bell next to it.
 */
export function BrandLogo({ variant = 'default', size = 'md', className, imageClassName = 'h-8' }: BrandLogoProps) {
  const { theme, assets } = useTheme();
  const [failed, setFailed] = useState(false);
  const url = variant === 'onDark' ? (assets.logoDarkUrl ?? assets.logoUrl) : assets.logoUrl;
  if (url && !failed) {
    return (
      <span className={cn('block min-w-0', className)}>
        <img
          src={url}
          alt={theme.brand.name}
          className={cn('block w-auto max-w-[min(12rem,100%)] object-contain object-left', imageClassName)}
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  return (
    <span className={cn('block min-w-0', className)}>
      <span aria-hidden="true">
        <Wordmark size={size} fit />
      </span>
      <span className="sr-only">{theme.brand.name}</span>
    </span>
  );
}
