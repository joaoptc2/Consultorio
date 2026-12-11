/**
 * Camera-friendly upload sheet: “Tirar foto” (rear camera on phones) or “Escolher arquivos”
 * (images/PDF, several at once), previews, client-side checks, overall progress, then the caller
 * attaches the uploaded file ids (exam or guidance task).
 */
import { DEFAULT_UPLOAD_MAX_MB } from '@jornada/shared';
import { Camera, FileText, Paperclip, X } from 'lucide-react';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import { errorMessage, uploadFiles } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatBytes } from '@/core/lib/format';
import { cn } from '@/core/lib/cn';
import { Button, IconButton, Notice, ProgressBar, Sheet } from '@/core/ui';
import { CAMERA_ACCEPT, type FileProblem, UPLOAD_ACCEPT, isPreviewableImage, mimeOf, validateUpload } from '../lib/files';

interface Picked {
  key: string;
  file: File;
  preview: string | null;
  problem: FileProblem | null;
}

export interface UploadSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string | null;
  /** `journey.exam` / `journey.task_upload`. */
  purpose: string;
  /** Staff uploading on behalf of a patient. */
  patientId?: string;
  /** How many files may still be attached. */
  maxFiles: number;
  /** Called with the uploaded file ids; throw to keep the sheet open with an error. */
  onSubmit: (fileIds: string[]) => Promise<void>;
  submitLabel?: string;
  /** Hide the camera button (desktop staff screens). */
  hideCamera?: boolean;
}

let counter = 0;

export function UploadSheet({ open, onOpenChange, title, description, purpose, patientId, maxFiles, onSubmit, submitLabel, hideCamera }: UploadSheetProps) {
  const t = useT();
  const cameraId = useId();
  const filesId = useId();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pickedRef = useRef<Picked[]>([]);
  pickedRef.current = picked;

  const busy = progress !== null || saving;
  const valid = picked.filter((p) => !p.problem);
  const overLimit = valid.length > maxFiles;

  const reset = () => {
    for (const p of pickedRef.current) if (p.preview) URL.revokeObjectURL(p.preview);
    setPicked([]);
    setProgress(null);
    setSaving(false);
    setError(null);
  };

  // Revoke previews when the component goes away.
  useEffect(() => () => {
    for (const p of pickedRef.current) if (p.preview) URL.revokeObjectURL(p.preview);
    abortRef.current?.abort();
  }, []);

  const close = (next: boolean) => {
    if (!next) {
      abortRef.current?.abort();
      reset();
    }
    onOpenChange(next);
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (list.length === 0) return;
    setError(null);
    setPicked((prev) => [
      ...prev,
      ...list.map((file) => {
        const problem = validateUpload(file, DEFAULT_UPLOAD_MAX_MB);
        counter += 1;
        return {
          key: `f${counter}`,
          file,
          problem,
          preview: !problem && isPreviewableImage(mimeOf(file)) && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null,
        };
      }),
    ]);
  };

  const remove = (key: string) =>
    setPicked((prev) => {
      const item = prev.find((p) => p.key === key);
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return prev.filter((p) => p.key !== key);
    });

  const submit = async () => {
    if (valid.length === 0 || overLimit || busy) return;
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setProgress(0);
      const uploaded = await uploadFiles(
        valid.map((p) => p.file),
        { purpose, patientId, signal: controller.signal, onProgress: (p) => setProgress(p.percent) },
      );
      setProgress(null);
      setSaving(true);
      await onSubmit(uploaded.map((f) => f.id));
      reset();
      onOpenChange(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setProgress(null);
      setSaving(false);
      setError(errorMessage(err, t('journey.upload.error')));
    } finally {
      abortRef.current = null;
    }
  };

  const problemText = (problem: FileProblem) =>
    problem === 'size' ? t('journey.upload.problem.size', { max: DEFAULT_UPLOAD_MAX_MB }) : problem === 'type' ? t('journey.upload.problem.type') : t('journey.upload.problem.empty');

  return (
    <Sheet
      open={open}
      onOpenChange={close}
      title={title}
      description={description ?? undefined}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={valid.length === 0 || overLimit}>
            {submitLabel ?? t('journey.upload.submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className={cn('grid gap-3', hideCamera ? 'grid-cols-1' : 'grid-cols-2')}>
          {!hideCamera ? (
            <label
              htmlFor={cameraId}
              className={cn(
                'flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border border-border bg-surface-muted px-3 py-4 text-center text-sm font-semibold transition-colors hover:bg-border/60',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
                busy && 'pointer-events-none opacity-50',
              )}
            >
              <Camera className="size-6 text-accent" strokeWidth={1.75} aria-hidden="true" />
              {t('journey.upload.camera')}
              <input id={cameraId} type="file" accept={CAMERA_ACCEPT} capture="environment" className="sr-only" onChange={onPick} disabled={busy} />
            </label>
          ) : null}
          <label
            htmlFor={filesId}
            className={cn(
              'flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border border-border bg-surface-muted px-3 py-4 text-center text-sm font-semibold transition-colors hover:bg-border/60',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
              busy && 'pointer-events-none opacity-50',
            )}
          >
            <Paperclip className="size-6 text-accent" strokeWidth={1.75} aria-hidden="true" />
            {t('journey.upload.files')}
            <input id={filesId} type="file" accept={UPLOAD_ACCEPT} multiple className="sr-only" onChange={onPick} disabled={busy} />
          </label>
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-text-muted">
          {t('journey.upload.hint', { max: DEFAULT_UPLOAD_MAX_MB })} {t.plural('journey.upload.limit', maxFiles)}
        </p>

        {picked.length > 0 ? (
          <ul className="flex flex-col gap-2" aria-label={t('journey.upload.selected')}>
            {picked.map((p) => (
              <li key={p.key} className="flex items-center gap-3 rounded-input border border-border bg-surface p-2 pr-1">
                <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-[min(0.6rem,var(--jr-radius-input))] bg-surface-muted text-text-muted">
                  {p.preview ? <img src={p.preview} alt="" className="size-full object-cover" /> : <FileText className="size-5" aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{p.file.name}</span>
                  <span className={cn('block text-[0.8125rem]', p.problem ? 'font-medium text-danger' : 'text-text-muted')}>
                    {p.problem ? problemText(p.problem) : formatBytes(p.file.size)}
                  </span>
                </span>
                <IconButton
                  icon={X}
                  variant="ghost"
                  aria-label={t('journey.upload.remove', { name: p.file.name })}
                  onClick={() => remove(p.key)}
                  disabled={busy}
                />
              </li>
            ))}
          </ul>
        ) : null}

        {overLimit ? <Notice tone="warning">{t.plural('journey.upload.tooMany', maxFiles)}</Notice> : null}

        {progress !== null ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            <p className="text-sm font-semibold">{t('journey.upload.progress', { percent: progress })}</p>
            <ProgressBar value={progress} max={100} label={t('journey.upload.progressLabel')} tone="accent" />
          </div>
        ) : saving ? (
          <p className="text-sm font-semibold" aria-live="polite">
            {t('journey.upload.saving')}
          </p>
        ) : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    </Sheet>
  );
}
