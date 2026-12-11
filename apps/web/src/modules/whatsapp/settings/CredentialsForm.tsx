import { WHATSAPP_ERROR_CODES, type WhatsAppAccountDto, WhatsAppManualCredentialsBodySchema, whatsappErrorMessage } from '@jornada/shared';
import { KeyRound } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, Input, Notice, PasswordInput, useToast } from '@/core/ui';
import { useConnectWhatsApp } from '../hooks/queries';
import { clinicPhone } from '../lib/format';

type Field = 'wabaId' | 'phoneNumberId' | 'accessToken' | 'appSecret';
type Errors = Partial<Record<Field, string>>;

interface GraphDetails {
  metaCode?: string | number | null;
  metaSubcode?: string | number | null;
  metaMessage?: string | null;
}

function graphDetails(details: unknown): GraphDetails | null {
  if (typeof details !== 'object' || details === null || !('metaCode' in details || 'metaMessage' in details)) return null;
  return details as GraphDetails;
}

function fieldErrors(details: unknown): Errors {
  const out: Errors = {};
  const list = typeof details === 'object' && details !== null && 'fields' in details ? (details as { fields: unknown }).fields : details;
  if (!Array.isArray(list)) return out;
  for (const item of list as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { path, message } = item as { path?: unknown; message?: unknown };
    const key = String(path ?? '').split('.').pop() as Field;
    if (['wabaId', 'phoneNumberId', 'accessToken', 'appSecret'].includes(key) && typeof message === 'string') out[key] ??= message;
  }
  return out;
}

/**
 * Manual credentials (A.7): WABA ID, Phone Number ID, permanent token and App Secret. Secrets are
 * never shown back — only “salvo, termina em ••1234”; leaving them blank keeps the stored ones
 * (same Phone Number ID). The API validates everything against the Graph API before saving.
 */
export function CredentialsForm({
  account,
  onConnected,
  onCancel,
}: {
  account: WhatsAppAccountDto | null;
  onConnected: (verifyToken: string | null) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const connect = useConnectWhatsApp();
  const manual = account?.mode === 'manual' ? account : null;
  const [wabaId, setWabaId] = useState(manual?.wabaId ?? '');
  const [phoneNumberId, setPhoneNumberId] = useState(manual?.phoneNumberId ?? '');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<{ title: string; message: string; meta: GraphDetails | null } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  /** After a failed submit, move the keyboard/screen-reader focus to the first invalid field. */
  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!field) return;
      if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: 'center', behavior: 'smooth' });
      field.focus({ preventScroll: true });
    });

  // Stored secrets can be kept only for the same number of a manual account.
  const canKeepSecrets = !!manual && manual.phoneNumberId === phoneNumberId.trim();
  const tokenSaved = canKeepSecrets && !!manual?.tokenLast4;
  const secretSaved = canKeepSecrets && !!manual?.hasAppSecret;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const body = {
      wabaId: wabaId.trim(),
      phoneNumberId: phoneNumberId.trim(),
      ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
      ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
    };
    const parsed = WhatsAppManualCredentialsBodySchema.safeParse(body);
    const next: Errors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Field;
        next[key] ??= issue.message;
      }
    }
    if (!body.accessToken && !tokenSaved) next.accessToken ??= t('whatsapp.credentials.required');
    if (!body.appSecret && !secretSaved) next.appSecret ??= t('whatsapp.credentials.required');
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsed.success) {
      focusFirstError();
      return;
    }
    try {
      const result = await connect.mutateAsync(parsed.data);
      setAccessToken('');
      setAppSecret('');
      toast.success(t('whatsapp.credentials.saved'), clinicPhone(result.account.displayPhoneNumber) || undefined);
      onConnected(result.verifyToken);
    } catch (error) {
      if (isApiError(error)) {
        const serverErrors = fieldErrors(error.details);
        setErrors(serverErrors);
        if (Object.keys(serverErrors).length > 0) focusFirstError();
        const meta = graphDetails(error.details);
        const friendly = meta?.metaCode != null ? whatsappErrorMessage(meta.metaCode) : null;
        // Meta unreachable (network, outage) is not a rejection of the credentials.
        const title = error.code === WHATSAPP_ERROR_CODES.unreachable && meta?.metaCode == null ? t('whatsapp.credentials.unreachable') : t('whatsapp.credentials.failed');
        setFailure({ title, message: friendly ?? errorMessage(error), meta });
      } else {
        setFailure({ title: t('whatsapp.credentials.saveError'), message: errorMessage(error), meta: null });
      }
    }
  };

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4" aria-label={t('whatsapp.credentials.title')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t('whatsapp.credentials.wabaId')}
          hint={t('whatsapp.credentials.wabaIdHint')}
          value={wabaId}
          inputMode="numeric"
          autoComplete="off"
          error={errors.wabaId}
          disabled={connect.isPending}
          onChange={(e) => setWabaId(e.target.value)}
        />
        <Input
          label={t('whatsapp.credentials.phoneNumberId')}
          hint={t('whatsapp.credentials.phoneNumberIdHint')}
          value={phoneNumberId}
          inputMode="numeric"
          autoComplete="off"
          error={errors.phoneNumberId}
          disabled={connect.isPending}
          onChange={(e) => setPhoneNumberId(e.target.value)}
        />
      </div>
      <PasswordInput
        label={t('whatsapp.credentials.accessToken')}
        hint={tokenSaved ? t('whatsapp.credentials.tokenSaved', { last4: manual?.tokenLast4 ?? '' }) : t('whatsapp.credentials.accessTokenHint')}
        placeholder={tokenSaved ? t('whatsapp.credentials.keepPlaceholder') : undefined}
        value={accessToken}
        autoComplete="off"
        spellCheck={false}
        error={errors.accessToken}
        disabled={connect.isPending}
        onChange={(e) => setAccessToken(e.target.value)}
      />
      <PasswordInput
        label={t('whatsapp.credentials.appSecret')}
        hint={secretSaved ? t('whatsapp.credentials.secretSaved') : t('whatsapp.credentials.appSecretHint')}
        placeholder={secretSaved ? t('whatsapp.credentials.keepPlaceholder') : undefined}
        value={appSecret}
        autoComplete="off"
        spellCheck={false}
        error={errors.appSecret}
        disabled={connect.isPending}
        onChange={(e) => setAppSecret(e.target.value)}
      />
      {failure ? (
        <Notice tone="danger" title={failure.title}>
          <p>{failure.message}</p>
          {failure.meta?.metaCode != null ? (
            <p className="mt-1 text-[0.8125rem] opacity-90">
              {t('whatsapp.account.errorCode', { code: [failure.meta.metaCode, failure.meta.metaSubcode].filter((v) => v != null).join(' / ') })}
              {failure.meta.metaMessage ? ` · ${failure.meta.metaMessage}` : ''}
            </p>
          ) : null}
        </Notice>
      ) : null}
      <p className="text-[0.8125rem] leading-relaxed text-text-muted">{t('whatsapp.credentials.privacy')}</p>
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel} disabled={connect.isPending}>
            {t('common.cancel')}
          </Button>
        ) : null}
        <Button type="submit" leftIcon={KeyRound} loading={connect.isPending}>
          {manual ? t('whatsapp.credentials.update') : t('whatsapp.credentials.connect')}
        </Button>
      </div>
    </form>
  );
}
