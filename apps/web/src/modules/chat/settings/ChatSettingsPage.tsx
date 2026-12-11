import type { ChatSettings } from '@jornada/shared';
import { Lock } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useBootstrap } from '@/core/tenant';
import { Badge, Button, Card, EmptyState, ErrorState, Notice, Skeleton, useToast } from '@/core/ui';
import { useChatAdminSettings, useSaveChatAdminSettings } from '../hooks/queries';
import { ChatSettingsFields } from './ChatSettingsFields';
import { QuickRepliesCard } from './QuickRepliesCard';
import { type ChatSettingsErrors, chatSettingsErrorsFromDetails, diffChatSettings, normalizeChatSettings, validateChatSettings } from './draft';

function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      {[0, 1].map((i) => (
        <Card key={i} padding="lg" className="flex flex-col gap-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="mt-2 h-12 w-full" />
        </Card>
      ))}
    </div>
  );
}

/**
 * `/painel/configuracoes/mensagens` (admin): quick replies (immediate CRUD, `chat.quick_replies.manage`)
 * and the chat module settings (`clinic.settings.manage`) — team name/initials, opening hours,
 * out-of-hours auto reply, WhatsApp notice, attachments and notified roles — saved together through
 * `PUT /api/admin/modules/chat/settings`.
 */
export default function ChatSettingsPage() {
  const t = useT();
  const { can } = useAuth();
  const canManageReplies = can('chat.quick_replies.manage');
  const canManageSettings = can('clinic.settings.manage');

  if (!canManageReplies && !canManageSettings) {
    return (
      <Card padding="none">
        <EmptyState icon={Lock} title={t('chat.settings.forbidden.title')} description={t('chat.settings.forbidden.description')} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="-mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{t('chat.settings.intro')}</p>
      {canManageReplies ? <QuickRepliesCard /> : null}
      {canManageSettings ? <ChatSettingsForm /> : null}
    </div>
  );
}

/** Module settings form: local draft, client validation, partial save of the changed keys. */
function ChatSettingsForm() {
  const t = useT();
  const brand = useBootstrap().theme.brand;
  const toast = useToast();
  const query = useChatAdminSettings();
  const save = useSaveChatAdminSettings();

  const saved = useMemo(() => (query.data ? normalizeChatSettings(query.data.settings) : null), [query.data]);
  const [draft, setDraft] = useState<ChatSettings | null>(saved);
  const [synced, setSynced] = useState(saved);
  const [errors, setErrors] = useState<ChatSettingsErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  if (synced !== saved) {
    setSynced(saved);
    setDraft(saved);
    setErrors({});
  }

  const changes = draft && saved ? diffChatSettings(draft, saved) : {};
  const dirty = Object.keys(changes).length > 0;

  // Warn before leaving the page with unsaved changes (reload/close tab).
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  /** Brings the first highlighted field into view (after React rendered the errors). */
  const focusFirstError = () =>
    requestAnimationFrame(() => {
      const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!field) return;
      // `scrollIntoView` is missing in some embedded/test DOMs; focusing still works there.
      if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: 'center', behavior: 'smooth' });
      field.focus({ preventScroll: true });
    });

  const onChange = (next: ChatSettings) => {
    setDraft(next);
    if (Object.keys(errors).length > 0) setErrors(validateChatSettings(next));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !dirty) return;
    const clientErrors = validateChatSettings(draft);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      toast.error(t('chat.settings.invalid'));
      focusFirstError();
      return;
    }
    try {
      await save.mutateAsync(changes as Record<string, unknown>);
      setErrors({});
      toast.success(t('chat.settings.saved'));
    } catch (error) {
      const mapped = isApiError(error) ? chatSettingsErrorsFromDetails(error.details, t('chat.settings.forbiddenField')) : {};
      setErrors(mapped);
      toast.error(t('chat.settings.saveError'), errorMessage(error));
      if (Object.keys(mapped).length > 0) focusFirstError();
    }
  };

  return (
    <>
      {query.isPending ? (
        <SettingsSkeleton />
      ) : query.isError ? (
        <Card padding="none">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : !draft ? (
        <Notice tone="warning">{t('chat.settings.unavailable')}</Notice>
      ) : (
        <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5">
          <ChatSettingsFields value={draft} onChange={onChange} errors={errors} clinicName={brand.name} disabled={save.isPending} />
          {/* Sticky only while there is something to save, so it never covers the form otherwise. */}
          <div
            className={cn(
              'z-10 flex flex-wrap items-center justify-end gap-2 rounded-card border border-border px-4 py-3',
              dirty ? 'sticky bottom-[max(1rem,env(safe-area-inset-bottom))] bg-surface/95 shadow-lg backdrop-blur' : 'bg-surface',
            )}
          >
            {dirty ? (
              <Badge tone="warning" size="sm" className="mr-auto">
                {t('chat.settings.unsaved')}
              </Badge>
            ) : (
              <span className="mr-auto text-[0.8125rem] text-text-muted">{t('chat.settings.upToDate')}</span>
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
                {t('chat.settings.discard')}
              </Button>
            ) : null}
            <Button type="submit" disabled={!dirty} loading={save.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
