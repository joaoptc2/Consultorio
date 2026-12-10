import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../i18n/I18nProvider';
import { useToast } from '../ui/Toast';
import { SW_MESSAGE, type SwMessage, sanitizeNotificationUrl } from './messages';
import { registerServiceWorker } from './register';

/**
 * Registers the service worker (production), shows the “Nova versão disponível — Atualizar” toast
 * and handles NAVIGATE messages from notification clicks. Mounted once inside the router.
 */
export function PwaManager() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    registerServiceWorker({
      onNeedRefresh: (update) =>
        toast.toast({
          id: 'pwa-update',
          title: t('pwa.updateAvailable'),
          duration: Number.POSITIVE_INFINITY,
          action: { label: t('pwa.update'), onClick: update },
        }),
    });
  }, [t, toast]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as SwMessage | undefined;
      if (data?.type === SW_MESSAGE.NAVIGATE) navigate(sanitizeNotificationUrl(data.url));
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  return null;
}
