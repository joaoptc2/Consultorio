/**
 * File displays: compact list (patient exam cards, task uploads) and the large preview used by the
 * team to review exams (images inline, PDFs in a same-origin iframe when the browser has a PDF viewer;
 * otherwise → open/download).
 */
import type { JourneyFileDto } from '@jornada/shared';
import { Download, ExternalLink, FileText, ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatBytes, formatDateTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { buttonClasses } from '@/core/ui';
import { downloadUrl, isImageMime, isPdfMime, isPreviewableImage } from '../lib/files';

/** Compact list of attached files (opens each in a new tab). */
export function FileList({ files, className }: { files: JourneyFileDto[]; className?: string }) {
  const t = useT();
  if (files.length === 0) return null;
  return (
    <ul className={cn('flex flex-col gap-1.5', className)} aria-label={t('journey.files.label')}>
      {files.map((file) => {
        const Icon = isImageMime(file.mime) ? ImageIcon : FileText;
        return (
          <li key={file.id}>
            <a
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-11 items-center gap-2.5 rounded-input bg-surface-muted px-3 py-2 text-[0.8125rem] transition-colors hover:bg-border/60"
            >
              <Icon className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-semibold">{file.originalName}</span>
              <span className="shrink-0 text-text-muted">{formatBytes(file.size)}</span>
              <span className="sr-only">{t('journey.files.openNewTab')}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Browsers without a built-in PDF viewer (Android Chrome, some webviews) would show an empty frame. */
function canShowPdfInline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false;
}

/** Large preview with a thumbnail strip to switch files. */
export function FilePreview({ files, className }: { files: JourneyFileDto[]; className?: string }) {
  const t = useT();
  const tz = useTimezone();
  const [selectedId, setSelectedId] = useState<string | null>(files[0]?.id ?? null);
  const selected = files.find((f) => f.id === selectedId) ?? files[0];
  if (!selected) return <p className="rounded-input bg-surface-muted px-4 py-6 text-center text-sm text-text-muted">{t('journey.files.none')}</p>;

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="overflow-hidden rounded-input border border-border bg-surface-muted">
        {isPreviewableImage(selected.mime) ? (
          <img src={selected.url} alt={t('journey.files.previewAlt', { name: selected.originalName })} className="mx-auto max-h-[60vh] w-full object-contain" />
        ) : isPdfMime(selected.mime) && canShowPdfInline() ? (
          <iframe src={selected.url} title={t('journey.files.previewAlt', { name: selected.originalName })} className="h-[60vh] w-full bg-surface" />
        ) : isPdfMime(selected.mime) ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-text-muted">
            <FileText className="size-8" strokeWidth={1.5} aria-hidden="true" />
            {t('journey.files.pdfNoInline')}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-text-muted">
            <FileText className="size-8" strokeWidth={1.5} aria-hidden="true" />
            {t('journey.files.noPreview')}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{selected.originalName}</p>
          <p className="text-[0.8125rem] text-text-muted">
            {formatBytes(selected.size)} · {t('journey.files.sentAt', { date: formatDateTime(selected.attachedAt, tz) })}
          </p>
        </div>
        <div className="flex gap-2">
          <a href={selected.url} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
            <ExternalLink className="size-4" aria-hidden="true" />
            {t('journey.files.open')}
          </a>
          <a href={downloadUrl(selected.url)} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
            <Download className="size-4" aria-hidden="true" />
            {t('journey.files.download')}
          </a>
        </div>
      </div>
      {files.length > 1 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t('journey.files.label')}>
          {files.map((file) => {
            const active = file.id === selected.id;
            return (
              <li key={file.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  aria-pressed={active}
                  aria-label={file.originalName}
                  className={cn(
                    'flex size-16 items-center justify-center overflow-hidden rounded-[min(0.75rem,var(--jr-radius-input))] border-2 bg-surface-muted text-text-muted transition-colors',
                    active ? 'border-primary' : 'border-transparent hover:border-border',
                  )}
                >
                  {isPreviewableImage(file.mime) ? (
                    <img src={file.url} alt="" className="size-full object-cover" loading="lazy" />
                  ) : (
                    <FileText className="size-6" strokeWidth={1.5} aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
