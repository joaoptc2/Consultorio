/**
 * Markdown editor for reading tasks: textarea + live preview (same safe renderer the patient sees).
 */
import { useId, useState } from 'react';
import { useT } from '@/core/i18n';
import { SegmentedControl, Textarea } from '@/core/ui';
import { Markdown } from '../../lib/markdown';

export function MarkdownField({
  label,
  value,
  onChange,
  error,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const t = useT();
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const previewId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">{label}</span>
        <SegmentedControl
          aria-label={t('journey.form.markdown.mode')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'write', label: t('journey.form.markdown.write') },
            { value: 'preview', label: t('journey.form.markdown.preview') },
          ]}
        />
      </div>
      {mode === 'write' ? (
        <Textarea
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={10}
          hint={t('journey.form.markdown.hint')}
          error={error ?? undefined}
          disabled={disabled}
          textareaClassName="font-mono text-[0.8125rem]"
        />
      ) : (
        <div id={previewId} aria-live="polite" className="min-h-40 rounded-input border border-border bg-surface-muted px-4 py-3">
          {value.trim() ? (
            <Markdown source={value} />
          ) : (
            <p className="text-sm text-text-muted">{t('journey.form.markdown.empty')}</p>
          )}
        </div>
      )}
    </div>
  );
}
