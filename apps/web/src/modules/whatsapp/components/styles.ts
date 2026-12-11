/** Outlined pill of the patient side columns (same look as the other modules' `patient.actions`). */
export const actionButtonClasses =
  'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control border-[1.5px] border-border bg-surface px-4 py-2 text-center text-[0.8125rem] font-semibold leading-tight text-text ' +
  'transition-colors hover:border-text/30 hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-50';

/** Filled pill of the side columns (same look as the agenda's primary panel action). */
export const primaryActionButtonClasses =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-primary px-4 text-[0.8125rem] font-bold text-primary-fg ' +
  'outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ' +
  'disabled:pointer-events-none disabled:opacity-50';
