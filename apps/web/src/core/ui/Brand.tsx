import { useState } from 'react';
import { useTheme } from '../tenant/ThemeProvider';
import { cn } from '../lib/cn';

const wordmarkSizes = { sm: 'text-xs', md: 'text-[0.8125rem]', lg: 'text-base', xl: 'text-xl' } as const;

export interface WordmarkProps {
  size?: keyof typeof wordmarkSizes;
  className?: string;
  /** Override the text (e.g. previews); default `theme.brand.wordmark.text`. */
  text?: string;
}

/**
 * Brand wordmark in text (“FADEL CLINIC”), using the theme wordmark settings
 * (letter spacing, weight, uppercase) via CSS variables. Color = currentColor.
 */
export function Wordmark({ size = 'md', className, text }: WordmarkProps) {
  const { theme } = useTheme();
  return (
    <span className={cn('wordmark inline-block font-sans', wordmarkSizes[size], className)} translate="no">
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

/** Tenant logo image when uploaded, otherwise the text wordmark. */
export function BrandLogo({ variant = 'default', size = 'md', className, imageClassName = 'h-8' }: BrandLogoProps) {
  const { theme, assets } = useTheme();
  const [failed, setFailed] = useState(false);
  const url = variant === 'onDark' ? (assets.logoDarkUrl ?? assets.logoUrl) : assets.logoUrl;
  if (url && !failed) {
    return (
      <img
        src={url}
        alt={theme.brand.name}
        className={cn('block w-auto max-w-[12rem] object-contain', imageClassName, className)}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className={className}>
      <span aria-hidden="true">
        <Wordmark size={size} />
      </span>
      <span className="sr-only">{theme.brand.name}</span>
    </span>
  );
}
