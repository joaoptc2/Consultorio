import { Bell, BellRing } from 'lucide-react';
import { isApiError } from '../api/client';
import { useT } from '../i18n/I18nProvider';
import type { Translate } from '../i18n/translator';
import { Button } from '../ui/Button';
import { SettingsRow } from '../ui/SettingsRow';
import { useToast } from '../ui/Toast';
import { type PushApi, usePush } from './usePush';

function pushDescription(t: Translate, push: PushApi): string {
  if (push.subscribed) return t('push.enabledDescription');
  switch (push.state) {
    case 'unsupported':
      return t('push.unsupported');
    case 'ios-needs-install':
    case 'ios-too-old':
      return t('push.iosInstall');
    case 'unavailable':
      return t('push.unavailable');
    case 'not-configured':
      return t('push.notConfigured');
    case 'denied':
      return t('push.denied');
    default:
      return t('push.description');
  }
}

/**
 * “Notificações no aparelho” row: state of push on this device + “Ativar notificações” (user
 * gesture, iOS-aware) / “Desativar”. Used by the patient account and the team notifications page.
 */
export function PushRow() {
  const t = useT();
  const toast = useToast();
  const push = usePush();
  const onEnable = async () => {
    try {
      await push.subscribe();
    } catch (error) {
      toast.error(t('push.error'), isApiError(error) ? error.message : undefined);
    }
  };
  const action = push.subscribed ? (
    <Button
      variant="ghost"
      size="sm"
      loading={push.busy}
      onClick={async () => {
        await push.unsubscribe();
        toast.toast({ title: t('push.deactivated') });
      }}
    >
      {t('push.disable')}
    </Button>
  ) : push.canSubscribe ? (
    <Button
      size="sm"
      loading={push.busy}
      onClick={async () => {
        await onEnable();
      }}
    >
      {t('push.enable')}
    </Button>
  ) : null;
  return (
    <SettingsRow
      icon={push.subscribed ? BellRing : Bell}
      title={push.subscribed ? t('push.enabled') : t('account.notifications')}
      description={pushDescription(t, push)}
      action={action}
    />
  );
}
