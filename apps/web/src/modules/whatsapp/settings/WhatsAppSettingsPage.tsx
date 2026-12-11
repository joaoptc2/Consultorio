import type { WhatsAppSettings } from '@jornada/shared';
import { FlaskConical, Lock } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Badge, Button, Card, EmptyState, ErrorState, Notice, Skeleton, useToast } from '@/core/ui';
import { useSaveWhatsAppAdminSettings, useWhatsAppAccount, useWhatsAppAdminSettings, useWhatsAppTemplates } from '../hooks/queries';
import { useAccountRealtime } from '../hooks/realtime';
import { ConnectionCard, WebhookCard } from './AccountCards';
import { ChecklistCard } from './ChecklistCard';
import { CredentialsForm } from './CredentialsForm';
import { DemoInboundCard } from './DemoInboundCard';
import { TemplatesCard } from './TemplatesCard';
import { WhatsAppSettingsFields } from './WhatsAppSettingsFields';
import {
  type WhatsAppSettingsErrors,
  diffWhatsAppSettings,
  normalizeWhatsAppSettings,
  validateWhatsAppSettings,
  whatsappSettingsErrorsFromDetails,
} from './draft';

function CardsSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} padding="lg" className="flex flex-col gap-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="mt-2 h-12 w-full" />
        </Card>
      ))}
    </div>
  );
}

function SectionHeading({ children, description }: { children: ReactNode; description?: string }) {
  return (
    <div className="mt-2">
      <h2 className="text-lg font-bold leading-snug">{children}</h2>
      {description ? <p className="mt-1 max-w-2xl text-[0.875rem] leading-relaxed text-text-muted">{description}</p> : null}
    </div>
  );
}

/**
 * `/painel/configuracoes/whatsapp`: the clinic's WhatsApp number (admin, `whatsapp.manage`) —
 * connection, manual credentials, webhook, templates, checklist, demo tools — and the module
 * settings (`clinic.settings.manage`) saved through `PUT /api/admin/modules/whatsapp/settings`.
 */
export default function WhatsAppSettingsPage() {
  const t = useT();
  const { can } = useAuth();
  const canManageAccount = can('whatsapp.manage');
  const canManageSettings = can('clinic.settings.manage');

  if (!canManageAccount && !canManageSettings) {
    return (
      <Card padding="none">
        <EmptyState icon={Lock} title={t('whatsapp.settings.forbidden.title')} description={t('whatsapp.settings.forbidden.description')} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="-mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{t('whatsapp.settings.intro')}</p>
      {canManageAccount ? <AccountSection /> : null}
      {canManageSettings ? (
        <>
          <SectionHeading description={t('whatsapp.settings.behaviorHint')}>{t('whatsapp.settings.behavior')}</SectionHeading>
          <WhatsAppSettingsForm />
        </>
      ) : null}
    </div>
  );
}

/** Account part of the page; the plain verify token lives here only until the page is left. */
function AccountSection() {
  const t = useT();
  const query = useWhatsAppAccount();
  const templates = useWhatsAppTemplates(query.isSuccess);
  useAccountRealtime();
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const formBoxRef = useRef<HTMLDivElement>(null);

  if (query.isPending) return <CardsSkeleton />;
  if (query.isError) {
    return (
      <Card padding="none">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  const { account, fakeGateway } = query.data;
  const demo = account?.mode === 'demo';
  const manual = account?.mode === 'manual' ? account : null;
  const usable = !!account && (account.status === 'active' || account.status === 'restricted');
  const showForm = !account || account.status === 'disconnected' || editing || (!!manual && !manual.tokenLast4);
  const onConnected = (token: string | null) => {
    if (token) setRevealedToken(token);
    setEditing(false);
  };
  // “Conectar de novo” on a disconnected number: the credentials form is already open below, so
  // take the admin (keyboard and small screens included) to its first field.
  const reconnect = () => {
    if (!showForm) return setEditing(true);
    const field = formBoxRef.current?.querySelector<HTMLElement>('input');
    if (!field) return;
    if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: 'center', behavior: 'smooth' });
    field.focus({ preventScroll: true });
  };

  return (
    <>
      <SectionHeading description={t('whatsapp.account.sectionHint')}>{t('whatsapp.account.section')}</SectionHeading>
      {fakeGateway ? (
        <Notice tone="info" icon={FlaskConical}>
          {t('whatsapp.account.fakeGateway')}
        </Notice>
      ) : null}
      {demo ? (
        <Notice tone="info" icon={FlaskConical} title={t('whatsapp.demo.noticeTitle')}>
          {t('whatsapp.demo.notice')}
        </Notice>
      ) : null}

      {account ? (
        <ConnectionCard
          account={account}
          onReconnect={reconnect}
          edit={
            !showForm && (demo || manual)
              ? { label: demo ? t('whatsapp.credentials.replaceDemo') : t('whatsapp.credentials.edit'), onClick: () => setEditing(true) }
              : undefined
          }
        />
      ) : null}
      {demo && usable ? <DemoInboundCard /> : null}

      {showForm ? (
        <div ref={formBoxRef} className="contents">
        <Card as="section" padding="lg" className="flex flex-col gap-4" aria-labelledby="wa-credentials-title">
          <div>
            <h3 id="wa-credentials-title" className="text-base font-bold leading-snug">
              {demo ? t('whatsapp.credentials.replaceDemo') : manual ? t('whatsapp.credentials.title') : t('whatsapp.credentials.connectTitle')}
            </h3>
            <p className="mt-1 max-w-2xl text-[0.875rem] leading-relaxed text-text-muted">
              {demo ? t('whatsapp.credentials.replaceDemoHint') : t('whatsapp.credentials.description')}
            </p>
          </div>
          <CredentialsForm account={account} onConnected={onConnected} onCancel={editing ? () => setEditing(false) : undefined} />
        </Card>
        </div>
      ) : null}

      {manual && manual.status !== 'disconnected' ? <WebhookCard account={manual} revealedToken={revealedToken} onTokenRevealed={setRevealedToken} /> : null}
      {account && account.status !== 'disconnected' ? <TemplatesCard usable={usable} /> : null}
      {!demo ? <ChecklistCard account={account} templates={templates.data?.items} /> : null}
    </>
  );
}

/** Module settings form: local draft, client validation, partial save of the changed keys. */
function WhatsAppSettingsForm() {
  const t = useT();
  const toast = useToast();
  const query = useWhatsAppAdminSettings();
  const save = useSaveWhatsAppAdminSettings();

  const saved = useMemo(() => (query.data ? normalizeWhatsAppSettings(query.data.settings) : null), [query.data]);
  const [draft, setDraft] = useState<WhatsAppSettings | null>(saved);
  const [synced, setSynced] = useState(saved);
  const [errors, setErrors] = useState<WhatsAppSettingsErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  if (synced !== saved) {
    setSynced(saved);
    setDraft(saved);
    setErrors({});
  }

  const changes = draft && saved ? diffWhatsAppSettings(draft, saved) : {};
  const dirty = Object.keys(changes).length > 0;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!field) return;
      if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: 'center', behavior: 'smooth' });
      field.focus({ preventScroll: true });
    });

  const onChange = (next: WhatsAppSettings) => {
    setDraft(next);
    if (Object.keys(errors).length > 0) setErrors(validateWhatsAppSettings(next));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !dirty) return;
    const clientErrors = validateWhatsAppSettings(draft);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      toast.error(t('whatsapp.settings.invalid'));
      focusFirstError();
      return;
    }
    try {
      await save.mutateAsync(changes as Record<string, unknown>);
      setErrors({});
      toast.success(t('whatsapp.settings.saved'));
    } catch (error) {
      const mapped = isApiError(error) ? whatsappSettingsErrorsFromDetails(error.details, t('whatsapp.settings.forbiddenField')) : {};
      setErrors(mapped);
      toast.error(t('whatsapp.settings.saveError'), errorMessage(error));
      if (Object.keys(mapped).length > 0) focusFirstError();
    }
  };

  if (query.isPending) return <CardsSkeleton count={3} />;
  if (query.isError) {
    return (
      <Card padding="none">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }
  if (!draft) return <Notice tone="warning">{t('whatsapp.settings.unavailable')}</Notice>;

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5" aria-label={t('whatsapp.settings.behavior')}>
      <WhatsAppSettingsFields value={draft} onChange={onChange} errors={errors} disabled={save.isPending} />
      <div
        className={cn(
          'z-10 flex flex-wrap items-center justify-end gap-2 rounded-card border border-border px-4 py-3',
          dirty ? 'sticky bottom-[max(1rem,env(safe-area-inset-bottom))] bg-surface/95 shadow-lg backdrop-blur' : 'bg-surface',
        )}
      >
        {dirty ? (
          <Badge tone="warning" size="sm" className="mr-auto">
            {t('whatsapp.settings.unsaved')}
          </Badge>
        ) : (
          <span className="mr-auto text-[0.8125rem] text-text-muted">{t('whatsapp.settings.upToDate')}</span>
        )}
        {dirty ? (
          <Button
            variant="ghost"
            disabled={save.isPending}
            onClick={() => {
              setDraft(saved);
              setErrors({});
            }}
          >
            {t('whatsapp.settings.discard')}
          </Button>
        ) : null}
        <Button type="submit" disabled={!dirty} loading={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
