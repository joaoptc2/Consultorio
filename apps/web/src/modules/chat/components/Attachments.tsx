import * as RadixDialog from '@radix-ui/react-dialog';
import { Download, FileText, ImageOff, X } from 'lucide-react';
import { type SyntheticEvent, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useReturnFocus } from '@/core/ui';
import { formatBytes } from '@/core/lib/format';
import { isAudioMime, isImageMime, isVideoMime } from '../lib/format';

export interface AttachmentView {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** Authenticated file URL (`/api/files/:id`) or a local object URL while uploading. */
  url: string | null;
  /** Upload progress (pending messages only). */
  progress?: number;
}

function downloadUrl(url: string): string {
  return url.startsWith('/api/') ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url;
}

/** Full-screen image viewer (pinch-zoom friendly `object-contain`, download link, Esc to close). */
function ImageViewer({ image, onClose }: { image: AttachmentView | null; onClose: () => void }) {
  const t = useT();
  // Opened by state: closing gives the focus back to the thumbnail that opened it.
  const returnFocus = useReturnFocus();
  return (
    <RadixDialog.Root open={image !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-primary/95 animate-[jr-fade-in_160ms_ease-out]" />
        <RadixDialog.Content
          className="fixed inset-0 z-50 flex flex-col text-primary-fg outline-none"
          aria-describedby={undefined}
          {...returnFocus}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="flex items-center gap-2 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <RadixDialog.Title className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{image?.name}</RadixDialog.Title>
            {image?.url ? (
              <a
                href={downloadUrl(image.url)}
                className="flex size-11 items-center justify-center rounded-control hover:bg-primary-fg/10"
                aria-label={t('chat.attachment.download', { name: image.name })}
              >
                <Download className="size-5" aria-hidden="true" />
              </a>
            ) : null}
            <RadixDialog.Close className="flex size-11 items-center justify-center rounded-control hover:bg-primary-fg/10" aria-label={t('ui.close')}>
              <X className="size-6" aria-hidden="true" />
            </RadixDialog.Close>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center justify-center p-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            {image?.url ? <img src={image.url} alt={image.name} className="max-h-full max-w-full rounded-[min(0.75rem,var(--jr-radius-card))] object-contain" /> : null}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * Single-image thumbnail box: fixed height (rows below never move when the image decodes) and a
 * width that follows the natural aspect ratio, clamped between a tall 9:16 and a landscape 4:3
 * (15rem wide at most). Inside those bounds the photo fills the box exactly; beyond them the whole
 * image is still shown (`object-contain`) with thin bars, never cropped (E2E-8).
 */
const SINGLE_MIN_RATIO = 9 / 16;
const SINGLE_MAX_RATIO = 4 / 3;
/** Ratios already decoded, by upload identity (name + size): the confirmed copy of a just-sent image starts at the right width. */
const decodedRatios = new Map<string, number>();
const ratioKey = (a: AttachmentView) => `${a.name}|${a.size}`;

function ImageThumb({ attachment, onOpen, single }: { attachment: AttachmentView; onOpen: () => void; single: boolean }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState<number | null>(() => decodedRatios.get(ratioKey(attachment)) ?? null);
  const uploading = attachment.progress !== undefined && attachment.progress < 100;
  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    if (!naturalWidth || !naturalHeight) return;
    const next = Math.min(SINGLE_MAX_RATIO, Math.max(SINGLE_MIN_RATIO, naturalWidth / naturalHeight));
    decodedRatios.set(ratioKey(attachment), next);
    setRatio(next);
  };
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!attachment.url || failed}
      className={cn(
        'relative block overflow-hidden rounded-[min(0.75rem,var(--jr-radius-card))] bg-surface-muted focus-visible:outline-offset-[-2px]',
        single ? 'h-[11.25rem] max-w-full' : 'aspect-square w-full',
      )}
      style={single ? { aspectRatio: String(ratio ?? SINGLE_MAX_RATIO) } : undefined}
      aria-label={t('chat.attachment.openImage', { name: attachment.name })}
    >
      {attachment.url && !failed ? (
        // Whole image (`object-contain`): portrait exam/document photos stay recognisable (a center
        // crop of a 3:4 page is mostly blank margin). Single images get a box with their own ratio;
        // grid cells stay square.
        <img src={attachment.url} alt="" loading="lazy" className="size-full object-contain" onLoad={single ? onLoad : undefined} onError={() => setFailed(true)} />
      ) : (
        <span className="flex size-full items-center justify-center text-text-muted">
          <ImageOff className="size-6" aria-hidden="true" />
        </span>
      )}
      {uploading ? (
        <span className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-surface/60" aria-hidden="true">
          <span className="block h-full rounded-full bg-surface transition-[width]" style={{ width: `${attachment.progress ?? 0}%` }} />
        </span>
      ) : null}
    </button>
  );
}

function FileChip({ attachment, tone }: { attachment: AttachmentView; tone: 'onDark' | 'onLight' }) {
  const t = useT();
  const uploading = attachment.progress !== undefined && attachment.progress < 100;
  const content = (
    <>
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-[min(0.625rem,var(--jr-radius-input))]',
          tone === 'onDark' ? 'bg-primary-fg/15 text-primary-fg' : 'bg-accent-soft text-accent-ink',
        )}
      >
        <FileText className="size-5" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.875rem] font-semibold">{attachment.name}</span>
        <span className={cn('block text-xs', tone === 'onDark' ? 'text-primary-fg/70' : 'text-text-muted')}>
          {uploading ? t('chat.attachment.uploading', { percent: attachment.progress ?? 0 }) : formatBytes(attachment.size)}
        </span>
      </span>
    </>
  );
  const classes = cn(
    'flex w-[15rem] max-w-full items-center gap-3 rounded-[min(0.75rem,var(--jr-radius-card))] p-2 pr-3 text-left',
    tone === 'onDark' ? 'bg-primary-fg/10' : 'bg-surface-muted',
  );
  if (!attachment.url || uploading) return <div className={classes}>{content}</div>;
  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(classes, 'transition-opacity hover:opacity-90')}
      aria-label={t('chat.attachment.openFile', { name: attachment.name })}
    >
      {content}
    </a>
  );
}

/** Inline player of an audio/video attachment (falls back to the file chip while uploading or on error). */
function MediaPlayer({ attachment, kind, tone }: { attachment: AttachmentView; kind: 'audio' | 'video'; tone: 'onDark' | 'onLight' }) {
  const t = useT();
  const [failed, setFailed] = useState(false);
  const uploading = attachment.progress !== undefined && attachment.progress < 100;
  if (!attachment.url || uploading || failed) return <FileChip attachment={attachment} tone={tone} />;
  const label = t(kind === 'audio' ? 'chat.attachment.audio' : 'chat.attachment.video', { name: attachment.name });
  return (
    <div className="flex w-[15rem] max-w-full flex-col gap-1">
      {kind === 'audio' ? (
        <audio controls preload="metadata" src={attachment.url} aria-label={label} className="h-10 w-full" onError={() => setFailed(true)} />
      ) : (
        <video
          controls
          playsInline
          preload="metadata"
          src={attachment.url}
          aria-label={label}
          className="aspect-video w-full rounded-[min(0.75rem,var(--jr-radius-card))] bg-surface-muted object-contain"
          onError={() => setFailed(true)}
        />
      )}
      <a
        href={downloadUrl(attachment.url)}
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 self-start truncate rounded-control px-1 text-xs font-medium underline-offset-4 hover:underline',
          tone === 'onDark' ? 'text-primary-fg/80' : 'text-text-muted',
        )}
        aria-label={t('chat.attachment.download', { name: attachment.name })}
      >
        <Download className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">
          {attachment.name} · {formatBytes(attachment.size)}
        </span>
      </a>
    </div>
  );
}

/** Images (thumbnails → viewer), audio/video (inline players) and documents (PDF chips) of a message. */
export function Attachments({ items, tone }: { items: AttachmentView[]; tone: 'onDark' | 'onLight' }) {
  const [viewing, setViewing] = useState<AttachmentView | null>(null);
  if (items.length === 0) return null;
  const images = items.filter((a) => isImageMime(a.mime));
  const media = items.filter((a) => isAudioMime(a.mime) || isVideoMime(a.mime));
  const files = items.filter((a) => !isImageMime(a.mime) && !isAudioMime(a.mime) && !isVideoMime(a.mime));
  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 ? (
        <div className={cn('grid gap-1.5', images.length === 1 ? 'grid-cols-1' : 'w-[15rem] max-w-full grid-cols-2')}>
          {images.map((image) => (
            <ImageThumb key={image.id} attachment={image} single={images.length === 1} onOpen={() => setViewing(image)} />
          ))}
        </div>
      ) : null}
      {media.map((item) => (
        <MediaPlayer key={item.id} attachment={item} kind={isAudioMime(item.mime) ? 'audio' : 'video'} tone={tone} />
      ))}
      {files.map((file) => (
        <FileChip key={file.id} attachment={file} tone={tone} />
      ))}
      <ImageViewer image={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
