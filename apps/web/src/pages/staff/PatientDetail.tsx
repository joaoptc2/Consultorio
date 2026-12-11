import type { InviteResponse, PatientDto } from '@jornada/shared';
import { ChevronLeft, KeyRound, Mail, Phone, ShieldCheck, UserX } from 'lucide-react';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { navLabel } from '@/core/layouts';
import { formatDate, formatDateTime, formatPhone } from '@/core/lib/format';
import { Slot, collectPatientTabsForStaff, useEnabledModules, useHasSlot } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import {
  Avatar,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  SectionLabel,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@/core/ui';
import { type FieldErrors, apiFieldErrors } from '../common/forms';
import { InviteLinkPanel, UserStatusBadge } from '../common/InviteLinkPanel';
import { PrivacyCard } from './patients/PrivacyCard';
import { type PatientField, PatientFields, type PatientFormState, patientToForm, validatePatientForm } from './patients/PatientForm';
import { useInvitePatient, usePatient, useSetPatientEnabled, useUpdatePatient } from './queries';

const CORE_TAB = 'dados';

/**
 * `/painel/pacientes/:id` — patient record: header (avatar, contact, status, `patient.header.badges`),
 * aside with `patient.summary` + `patient.actions` and access info, tabs “Dados” (core) + module
 * patient tabs, synced with `?aba=`.
 */
export default function PatientDetailPage() {
  const t = useT();
  const { id = '' } = useParams();
  const query = usePatient(id);

  if (query.isPending) return <PatientDetailSkeleton />;
  if (query.isError) {
    const notFound = isApiError(query.error) && query.error.status === 404;
    return (
      <div className="flex flex-col gap-8">
        <PageHeader backTo="/painel/pacientes" backLabel={t('staff.patients.title')} eyebrow={t('staff.patient.eyebrow')} title={t('staff.patient.title')} />
        <Card>
          {notFound ? (
            <EmptyState icon={UserX} title={t('patients.detail.notFound.title')} description={t('patients.detail.notFound.description')} />
          ) : (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          )}
        </Card>
      </div>
    );
  }
  return <PatientRecord patient={query.data} />;
}

function PatientDetailSkeleton() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true">
      <div className="flex items-center gap-4">
        <Skeleton className="size-16 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Skeleton className="h-80 rounded-card" />
        <Skeleton className="h-64 rounded-card" />
      </div>
    </div>
  );
}

function PatientRecord({ patient }: { patient: PatientDto }) {
  const t = useT();
  const modules = useEnabledModules();
  const moduleTabs = useMemo(() => collectPatientTabsForStaff(modules), [modules]);
  const [params, setParams] = useSearchParams();
  const requested = params.get('aba');
  const activeTab = requested && moduleTabs.some((tab) => tab.id === requested) ? requested : CORE_TAB;
  const hasSummary = useHasSlot('patient.summary');
  const hasActions = useHasSlot('patient.actions');

  const onTabChange = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === CORE_TAB) next.delete('aba');
        else next.set('aba', value);
        return next;
      },
      { replace: true },
    );

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-col gap-3">
        <Link
          to="/painel/pacientes"
          className="-ml-2 inline-flex h-9 w-fit items-center gap-1 rounded-control pl-1 pr-3 text-sm font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
        >
          <ChevronLeft className="size-[1.125rem]" aria-hidden="true" />
          {t('staff.patients.title')}
        </Link>
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={patient.name} src={patient.avatarUrl} size="lg" decorative />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="break-words font-heading text-[1.75rem] font-bold leading-[1.1] tracking-[-0.01em] sm:text-[2rem]">{patient.name}</h1>
              <UserStatusBadge status={patient.status} />
              <Slot name="patient.header.badges" props={{ patientId: patient.id }} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.9375rem] text-text-muted">
              <a href={`mailto:${patient.email}`} className="inline-flex min-w-0 items-center gap-1.5 break-all hover:text-text">
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                {patient.email}
              </a>
              {patient.phone ? (
                <a href={`tel:${patient.phone}`} className="inline-flex items-center gap-1.5 hover:text-text">
                  <Phone className="size-4" aria-hidden="true" />
                  {formatPhone(patient.phone)}
                </a>
              ) : null}
            </p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <Tabs value={activeTab} onValueChange={onTabChange}>
            <TabsList aria-label={t('staff.patient.eyebrow')}>
              <TabsTrigger value={CORE_TAB}>{t('patients.tab.data')}</TabsTrigger>
              {moduleTabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id}>
                  {navLabel(t, tab.label)}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={CORE_TAB}>
              <PatientDataTab patient={patient} />
            </TabsContent>
            {moduleTabs.map(({ id: tabId, Component }) => (
              <TabsContent key={tabId} value={tabId}>
                <Component patientId={patient.id} />
              </TabsContent>
            ))}
          </Tabs>
        </div>

        <aside className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-8 lg:self-start" aria-label={t('patients.aside.label')}>
          {hasSummary || hasActions ? (
            <Card padding="lg" className="flex flex-col gap-5">
              <SectionLabel>{t('patients.aside.summary')}</SectionLabel>
              <Slot name="patient.summary" props={{ patientId: patient.id }} />
              {hasActions ? (
                <div className="flex flex-col gap-3 border-t border-border pt-5 [&_a]:w-full [&_button]:w-full">
                  <Slot name="patient.actions" props={{ patientId: patient.id }} />
                </div>
              ) : null}
            </Card>
          ) : null}
          <AccessCard patient={patient} />
          <PrivacyCard patient={patient} />
        </aside>
      </div>
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[0.8125rem] text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-[0.9375rem] font-semibold">{children}</dd>
    </div>
  );
}

/** App access: status, last login, LGPD consent, new invite, disable/enable. */
function AccessCard({ patient }: { patient: PatientDto }) {
  const t = useT();
  const tz = useTimezone();
  const { can } = useAuth();
  const toast = useToast();
  const invite = useInvitePatient();
  const setEnabled = useSetPatientEnabled(patient.id);
  const [inviteResult, setInviteResult] = useState<InviteResponse | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const disabled = patient.status === 'disabled';

  const generate = async () => {
    try {
      setInviteResult(await invite.mutateAsync(patient.id));
    } catch (error) {
      toast.error(t('patients.invite.error'), errorMessage(error));
    }
  };

  const toggle = async (enabled: boolean) => {
    try {
      await setEnabled.mutateAsync(enabled);
      setConfirmDisable(false);
      toast.success(enabled ? t('patients.access.enabled') : t('patients.access.disabled'));
    } catch (error) {
      toast.error(t('common.error.generic'), errorMessage(error));
    }
  };

  return (
    <Card padding="lg">
      <CardHeader title={t('patients.access.title')} aside={<UserStatusBadge status={patient.status} size="sm" />} />
      <dl className="flex flex-col gap-3.5">
        <InfoRow label={t('patients.access.lastLogin')}>
          {patient.lastLoginAt ? formatDateTime(patient.lastLoginAt, tz) : t('patients.access.never')}
        </InfoRow>
        <InfoRow label={t('patients.access.consent')}>
          {patient.consentAt ? (
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-4 text-success-ink" aria-hidden="true" />
              {formatDateTime(patient.consentAt, tz)}
            </span>
          ) : (
            t('patients.access.noConsent')
          )}
        </InfoRow>
        <InfoRow label={t('patients.access.created')}>{formatDate(patient.createdAt, tz, { dateStyle: 'long' })}</InfoRow>
      </dl>
      {patient.status === 'invited' ? <p className="mt-4 text-[0.8125rem] leading-relaxed text-text-muted">{t('patients.access.invitedHint')}</p> : null}

      <div className="mt-5 flex flex-col gap-2.5 border-t border-border pt-5">
        {can('patients.invite') && !disabled ? (
          <Button variant="secondary" leftIcon={KeyRound} fullWidth loading={invite.isPending} onClick={() => void generate()}>
            {patient.status === 'active' ? t('patients.access.newInvite') : t('patients.access.resendInvite')}
          </Button>
        ) : null}
        {can('patients.disable') ? (
          disabled ? (
            <Button variant="secondary" fullWidth loading={setEnabled.isPending} onClick={() => void toggle(true)}>
              {t('patients.access.enable')}
            </Button>
          ) : (
            <Button variant="ghost" fullWidth className="text-danger-ink" onClick={() => setConfirmDisable(true)}>
              {t('patients.access.disable')}
            </Button>
          )
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDisable}
        onOpenChange={setConfirmDisable}
        title={t('patients.access.disableTitle', { name: patient.name })}
        description={t('patients.access.disableDescription')}
        confirmLabel={t('patients.access.disable')}
        confirmVariant="danger"
        loading={setEnabled.isPending}
        onConfirm={() => void toggle(false)}
      />
      <Dialog
        open={inviteResult !== null}
        onOpenChange={(open) => (!open ? setInviteResult(null) : undefined)}
        title={t('patients.access.inviteTitle')}
        footer={<Button onClick={() => setInviteResult(null)}>{t('common.done')}</Button>}
      >
        {inviteResult ? <InviteLinkPanel invite={inviteResult} name={patient.name} timeZone={tz} /> : null}
      </Dialog>
    </Card>
  );
}

/** “Dados” tab: editable personal data. */
function PatientDataTab({ patient }: { patient: PatientDto }) {
  const t = useT();
  const toast = useToast();
  const { can } = useAuth();
  const update = useUpdatePatient(patient.id);
  const saved = useMemo(() => patientToForm(patient), [patient]);
  const [form, setForm] = useState<PatientFormState>(saved);
  const [errors, setErrors] = useState<FieldErrors<PatientField>>({});
  const [syncedFrom, setSyncedFrom] = useState(saved);
  if (syncedFrom !== saved) {
    setSyncedFrom(saved);
    setForm(saved);
  }
  const readOnly = !can('patients.write');
  const dirty = (Object.keys(form) as PatientField[]).some((k) => form[k] !== saved[k]);

  const onChange = (field: PatientField, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { body, errors: nextErrors } = validatePatientForm(form);
    setErrors(nextErrors);
    if (!body) return;
    try {
      await update.mutateAsync(body);
      toast.success(t('patients.detail.saved'));
    } catch (error) {
      const fields = apiFieldErrors(error) as FieldErrors<PatientField>;
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(t('common.error.generic'), errorMessage(error));
    }
  };

  return (
    <Card padding="lg">
      <CardHeader title={t('patients.detail.personal')} />
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5">
        {readOnly ? <Notice tone="neutral">{t('patients.detail.readOnly')}</Notice> : null}
        <PatientFields
          form={form}
          onChange={onChange}
          errors={errors}
          disabled={readOnly || update.isPending}
          phoneCheck={readOnly ? undefined : { excludeId: patient.id, savedPhone: patient.phone }}
        />
        {!readOnly ? (
          <div className="flex justify-end gap-3 border-t border-border pt-4">
            {dirty ? (
              <Button variant="secondary" onClick={() => setForm(saved)} disabled={update.isPending}>
                {t('settings.form.discard')}
              </Button>
            ) : null}
            <Button type="submit" loading={update.isPending} disabled={!dirty}>
              {t('common.save')}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}
