import { Compass, Download, Share, SquarePlus, Smartphone, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { useToast } from '../ui/Toast';
import { useInstallPrompt } from './install';
import { iosBrowser } from './platform';

/**
 * iOS "Share → Add to Home Screen" instructions (bottom sheet). Inside an app's built-in browser
 * (Instagram, Facebook…) there is no such option: the first step is opening the page in Safari.
 */
export function IosInstallSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const browser = iosBrowser() ?? 'safari';
  const steps: { icon: ReactNode; title: string; hint: string }[] = [
    ...(browser === 'in-app'
      ? [{ icon: <Compass className="size-5" aria-hidden="true" />, title: t('install.ios.openInSafari'), hint: t('install.ios.openInSafariHint') }]
      : []),
    {
      icon: <Share className="size-5" aria-hidden="true" />,
      title: t('install.ios.step1'),
      hint: t(browser === 'other' ? 'install.ios.step1HintOther' : 'install.ios.step1Hint'),
    },
    { icon: <SquarePlus className="size-5" aria-hidden="true" />, title: t('install.ios.step2'), hint: t('install.ios.step2Hint') },
    { icon: <Smartphone className="size-5" aria-hidden="true" />, title: t('install.ios.step3'), hint: t('install.ios.step3Hint') },
  ];
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('install.ios.title')}
      description={t('install.ios.intro')}
      side="bottom"
      footer={
        <Button fullWidth onClick={() => onOpenChange(false)}>
          {t('install.ios.ok')}
        </Button>
      }
    >
      <ol className="flex flex-col gap-4 pt-2">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-start gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-muted text-text">{step.icon}</span>
            <div className="min-w-0 pt-0.5">
              <p className="text-[0.9375rem] font-semibold">
                <span className="mr-1 text-text-muted">{index + 1}.</span>
                {step.title}
              </p>
              <p className="text-sm text-text-muted">{step.hint}</p>
            </div>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}

/**
 * Starts the install flow: native prompt (Android/desktop Chromium) or iOS instructions.
 * Returns `{ start, sheet }` — render `sheet` once in the tree.
 */
export function useInstallFlow() {
  const install = useInstallPrompt();
  const toast = useToast();
  const t = useT();
  const [iosOpen, setIosOpen] = useState(false);

  const start = async () => {
    if (install.canPrompt) {
      const accepted = await install.promptInstall();
      if (accepted) toast.success(t('install.installed'));
      return;
    }
    if (install.needsIosInstructions) {
      setIosOpen(true);
      return;
    }
    toast.toast({ title: t('install.other.title'), description: t('install.other.description'), tone: 'info' });
  };

  return { install, start, sheet: <IosInstallSheet open={iosOpen} onOpenChange={setIosOpen} /> };
}

/** “Instale o app” banner for the patient Home (Android prompt / iOS instructions; dismissible). */
export function InstallBanner({ className }: { className?: string }) {
  const t = useT();
  const { install, start, sheet } = useInstallFlow();
  if (!install.shouldShowBanner) return sheet;
  return (
    <>
      <div className={cn('flex items-start gap-3 rounded-card border border-border bg-surface p-4', className)} role="region" aria-label={t('install.title')}>
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
          <Download className="size-5" aria-hidden="true" />
        </span>
        {/* Text on its own column with the action below it: keeps lines readable on 360–390px screens. */}
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-[0.9375rem] font-bold leading-snug">{t('install.title')}</p>
          <p className="text-[0.8125rem] leading-snug text-text-muted">{t('install.description')}</p>
          <Button size="sm" className="mt-3" onClick={() => void start()}>
            {t('install.action')}
          </Button>
        </div>
        <button
          type="button"
          onClick={install.dismiss}
          className="-mr-1 -mt-1 flex size-9 shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text"
          aria-label={t('install.dismiss')}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {sheet}
    </>
  );
}
