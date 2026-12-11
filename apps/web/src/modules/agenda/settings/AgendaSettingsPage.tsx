/**
 * `/painel/configuracoes/agenda` (admin): appointment types, locations, working hours and
 * reminders, Google event privacy (module settings, saved together) and the Google Calendar
 * connection (status, connect, professional → calendar, sync now, disconnect).
 */
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Badge, Button, Card, ErrorState, Skeleton, useToast } from '@/core/ui';
import { useGoogleCallbackNotice } from '../hooks/googleCallback';
import { useAgendaAdminSettings, useSaveAgendaAdminSettings } from '../hooks/queries';
import { AgendaSettingsFields } from './AgendaSettingsFields';
import { LocationsCard, TypesCard } from './CatalogCards';
import { type AgendaSettingsDraft, type AgendaSettingsErrors, normalizeAgendaSettings, settingsPatch, validateAgendaSettings } from './draft';
import { GoogleSection } from './GoogleSection';

function SectionTitle({ id, title, description }: { id: string; title: string; description: string }) {
  return (
    <div className="mb-5">
      <h2 id={id} className="font-sans text-[1.0625rem] font-bold text-text">
        {title}
      </h2>
      <p className="mt-0.5 text-sm text-text-muted">{description}</p>
    </div>
  );
}

export default function AgendaSettingsPage() {
  const t = useT();
  const { can } = useAuth();
  useGoogleCallbackNotice();

  return (
    <div className="flex flex-col gap-5">
      <p className="-mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{t('agenda.settings.intro')}</p>
      <Card as="section" padding="lg" aria-labelledby="agenda-google-title">
        <SectionTitle id="agenda-google-title" title={t('agenda.settings.google.title')} description={t('agenda.settings.google.description')} />
        <GoogleSection mode="admin" />
      </Card>
      <TypesCard />
      <LocationsCard />
      {can('clinic.settings.manage') ? <ModuleSettingsForm /> : null}
    </div>
  );
}

function ModuleSettingsForm() {
  const t = useT();
  const toast = useToast();
  const query = useAgendaAdminSettings();
  const save = useSaveAgendaAdminSettings();
  const saved = useMemo(() => (query.data ? normalizeAgendaSettings(query.data.settings) : null), [query.data]);
  const [draft, setDraft] = useState<AgendaSettingsDraft | null>(saved);
  const [synced, setSynced] = useState(saved);
  const [errors, setErrors] = useState<AgendaSettingsErrors>({});

  if (synced !== saved) {
    setSynced(saved);
    setDraft(saved);
    setErrors({});
  }

  const editable = query.data?.clinicEditableSettings;
  const patch = draft && saved ? settingsPatch(draft, saved, editable) : {};
  const dirty = Object.keys(patch).length > 0;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const messages = {
    weekDays: t('agenda.settings.hours.weekDaysRequired'),
    time: t('agenda.form.invalidTime'),
    endBeforeStart: t('agenda.settings.hours.endBeforeStart'),
    remindersMax: t('agenda.settings.hours.remindersMax'),
  };

  const onChange = (next: AgendaSettingsDraft) => {
    setDraft(next);
    if (Object.keys(errors).length > 0) setErrors(validateAgendaSettings(next, messages));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !dirty) return;
    const found = validateAgendaSettings(draft, messages);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await save.mutateAsync(patch);
      toast.success(t('agenda.settings.saved'));
    } catch (error) {
      const fields = isApiError(error) ? error.fieldErrors : {};
      setErrors({ weekDays: fields.weekDays, dayStart: fields.dayStart, dayEnd: fields.dayEnd, reminderHoursBefore: fields.reminderHoursBefore });
      toast.error(t('agenda.settings.saveError'), errorMessage(error));
    }
  };

  if (query.isPending) {
    return (
      <Card padding="lg" className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="mt-2 h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </Card>
    );
  }
  if (query.isError || !draft) {
    return (
      <Card padding="none">
        <ErrorState title={t('agenda.settings.loadError')} error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-5">
      <Card as="section" padding="lg" aria-labelledby="agenda-hours-title">
        <SectionTitle id="agenda-hours-title" title={t('agenda.settings.hours.title')} description={t('agenda.settings.hours.description')} />
        <AgendaSettingsFields value={draft} onChange={onChange} errors={errors} section="hours" disabled={save.isPending} />
      </Card>
      <Card as="section" padding="lg" aria-labelledby="agenda-privacy-title">
        <SectionTitle id="agenda-privacy-title" title={t('agenda.settings.privacy.title')} description={t('agenda.settings.privacy.description')} />
        <AgendaSettingsFields value={draft} onChange={onChange} errors={errors} section="privacy" disabled={save.isPending} />
      </Card>
      <div
        className={cn(
          'z-10 flex flex-wrap items-center justify-end gap-2 rounded-card border border-border px-4 py-3',
          dirty ? 'sticky bottom-[max(1rem,env(safe-area-inset-bottom))] bg-surface/95 shadow-lg backdrop-blur' : 'bg-surface',
        )}
      >
        {dirty ? (
          <Badge tone="warning" size="sm" className="mr-auto">
            {t('agenda.settings.unsaved')}
          </Badge>
        ) : null}
        {dirty ? (
          <Button variant="ghost" disabled={save.isPending} onClick={() => setDraft(saved)}>
            {t('agenda.settings.discard')}
          </Button>
        ) : null}
        <Button type="submit" disabled={!dirty} loading={save.isPending}>
          {t('agenda.settings.save')}
        </Button>
      </div>
    </form>
  );
}
