/**
 * Side sheet holding one form (create/edit a stage, task, exam, case…): sticky footer with
 * “Cancelar” / submit, error banner, focus stays inside the sheet (Radix).
 */
import { type FormEvent, type ReactNode, useId } from 'react';
import { useT } from '@/core/i18n';
import { Button, Notice, Sheet } from '@/core/ui';

export interface FormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  saving: boolean;
  error: string | null;
  onSubmit: () => void;
  children: ReactNode;
  /** Extra footer content on the left (e.g. a delete button). */
  footerStart?: ReactNode;
  widthClassName?: string;
}

export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  saving,
  error,
  onSubmit,
  children,
  footerStart,
  widthClassName = 'md:max-w-lg',
}: FormSheetProps) {
  const t = useT();
  const formId = useId();
  const handle = (event: FormEvent) => {
    event.preventDefault();
    if (!saving) onSubmit();
  };
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      title={title}
      description={description}
      widthClassName={widthClassName}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          {footerStart ? <div className="mr-auto">{footerStart}</div> : null}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('journey.form.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={saving}>
            {submitLabel}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handle} noValidate className="flex flex-col gap-4">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {children}
      </form>
    </Sheet>
  );
}
