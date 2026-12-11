import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { coreT } from '../i18n/translator';
import { cn } from '../lib/cn';

export type ToastTone = 'default' | 'success' | 'error' | 'info';

export interface ToastOptions {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** ms; `Infinity` keeps it until dismissed. Default 4500 (8000 with an action). */
  duration?: number;
  action?: { label: string; onClick: () => void };
  /** Replaces an existing toast with the same id (e.g. the PWA update prompt). */
  id?: string;
}

interface ToastItem extends ToastOptions {
  id: string;
}

export interface ToastApi {
  /** Shows a toast and returns its id. */
  toast: (options: ToastOptions) => string;
  success: (title: ReactNode, description?: ReactNode) => string;
  error: (title: ReactNode, description?: ReactNode) => string;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

let counter = 0;

/** Imperative bridge so non-React code (e.g. SW registration) can show toasts. */
let globalApi: ToastApi | null = null;
export function showToast(options: ToastOptions): string | null {
  return globalApi ? globalApi.toast(options) : null;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => setItems((list) => list.filter((t) => t.id !== id)), []);

  const toast = useCallback((options: ToastOptions) => {
    const id = options.id ?? `t${++counter}`;
    setItems((list) => [...list.filter((t) => t.id !== id), { ...options, id }].slice(-4));
    return id;
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      toast,
      dismiss,
      success: (title, description) => toast({ title, description, tone: 'success' }),
      error: (title, description) => toast({ title, description, tone: 'error' }),
    }),
    [toast, dismiss],
  );

  useEffect(() => {
    globalApi = api;
    return () => {
      if (globalApi === api) globalApi = null;
    };
  }, [api]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-none fixed inset-x-0 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6"
              role="region"
              aria-label={coreT('ui.toast.region')}
            >
              {items.map((item) => (
                <ToastView key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
              ))}
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

const toneIcon = { success: CircleCheck, error: CircleAlert, info: Info } as const;

function ToastView({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const duration = item.duration ?? (item.action ? 8000 : 4500);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!Number.isFinite(duration)) return;
    timer.current = setTimeout(onDismiss, duration);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [duration, onDismiss]);

  const Icon = item.tone && item.tone !== 'default' ? toneIcon[item.tone] : null;
  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      aria-live={item.tone === 'error' ? 'assertive' : 'polite'}
      className={cn(
        'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-card bg-primary px-4 py-3 text-primary-fg shadow-xl',
        'animate-[jr-toast-in_200ms_ease-out]',
      )}
    >
      {Icon ? (
        <Icon className={cn('mt-0.5 size-5 shrink-0', item.tone === 'error' ? 'text-danger-soft' : 'text-accent-soft')} aria-hidden="true" />
      ) : null}
      <div className="min-w-0 flex-1 py-0.5">
        <p className="text-sm font-semibold leading-snug">{item.title}</p>
        {item.description ? <p className="mt-0.5 text-[0.8125rem] leading-snug opacity-80">{item.description}</p> : null}
      </div>
      {item.action ? (
        <button
          type="button"
          onClick={() => {
            item.action?.onClick();
            onDismiss();
          }}
          className="shrink-0 rounded-control bg-primary-fg px-3.5 py-1.5 text-sm font-bold text-primary"
        >
          {item.action.label}
        </button>
      ) : null}
      <button
        type="button"
        onClick={onDismiss}
        className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-control opacity-70 hover:opacity-100"
        aria-label={coreT('ui.close')}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** `const toast = useToast(); toast.success('Salvo!'); toast.toast({ title, action: { label, onClick } })` */
export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside <ToastProvider>');
  return value;
}
