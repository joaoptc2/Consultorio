import { AddDomainBodySchema, type ClinicAdminDto, type CreateClinicAdminResponse, type TenantDetailDto, UpdateTenantBodySchema } from '@jornada/shared';
import { Globe, Mail, Plus, Server, Star, Trash2, UserPlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDate, formatDateTime } from '@/core/lib/format';
import {
  ActionsMenu,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Input,
  Notice,
  Select,
  Switch,
  showToast,
} from '@/core/ui';
import { InviteLinkPanel, UserStatusBadge } from '../../common/InviteLinkPanel';
import { emptyToNull, zodFieldErrors } from '../../common/forms';
import { ModuleBadges, timezoneOptions } from '../common';
import { useAddDomain, useInviteClinicAdmin, useRemoveDomain, useSetPrimaryDomain, useUpdateTenant } from '../queries';

// ------------------------------------------------------------------ identity

function IdentityCard({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const update = useUpdateTenant(tenant.id);
  const [name, setName] = useState(tenant.name);
  const [timezone, setTimezone] = useState(tenant.timezone);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  // Re-sync when the saved tenant changes (another tab, after save).
  const [synced, setSynced] = useState({ name: tenant.name, timezone: tenant.timezone });
  if (synced.name !== tenant.name || synced.timezone !== tenant.timezone) {
    setSynced({ name: tenant.name, timezone: tenant.timezone });
    setName(tenant.name);
    setTimezone(tenant.timezone);
  }
  const dirty = name.trim() !== tenant.name || timezone !== tenant.timezone;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = UpdateTenantBodySchema.safeParse({ name, timezone });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    try {
      await update.mutateAsync(parsed.data);
      showToast({ tone: 'success', title: t('platform.overview.saved') });
    } catch (error) {
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) return setErrors(error.fieldErrors);
      showToast({ tone: 'error', title: errorMessage(error, t('common.error.generic')) });
    }
  };

  return (
    <Card as="section" padding="lg" aria-labelledby="tenant-identity">
      <CardHeader as="h2" title={<span id="tenant-identity">{t('platform.overview.identity')}</span>} />
      <form onSubmit={(e) => void submit(e)} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          className="sm:col-span-2"
          label={t('platform.newTenant.name')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrors((er) => ({ ...er, name: undefined }));
          }}
          error={errors.name}
        />
        <Input label={t('platform.newTenant.slug')} value={tenant.slug} readOnly disabled hint={t('platform.overview.slugHint')} inputClassName="font-mono text-sm" />
        <Select
          label={t('platform.newTenant.timezone')}
          options={timezoneOptions(timezone)}
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          error={errors.timezone}
        />
        <div className="flex justify-end gap-2 sm:col-span-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setName(tenant.name);
                setTimezone(tenant.timezone);
                setErrors({});
              }}
            >
              {t('settings.form.discard')}
            </Button>
          ) : null}
          <Button type="submit" disabled={!dirty} loading={update.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ status

function StatusCard({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const update = useUpdateTenant(tenant.id);
  const [confirming, setConfirming] = useState(false);
  const active = tenant.status === 'active';

  const setStatus = async (status: 'active' | 'suspended') => {
    try {
      await update.mutateAsync({ status });
      setConfirming(false);
      showToast({ tone: 'success', title: t(status === 'active' ? 'platform.overview.activated' : 'platform.overview.suspended') });
    } catch (error) {
      showToast({ tone: 'error', title: errorMessage(error, t('common.error.generic')) });
    }
  };

  return (
    <Card as="section" padding="lg" aria-labelledby="tenant-status">
      <CardHeader as="h2" title={<span id="tenant-status">{t('platform.overview.status')}</span>} />
      <div className="flex flex-col gap-3">
        <Switch
          label={active ? t('platform.status.active') : t('platform.status.suspended')}
          description={active ? t('platform.overview.activeHint') : t('platform.overview.suspendedHint')}
          checked={active}
          disabled={update.isPending}
          onCheckedChange={(checked) => (checked ? void setStatus('active') : setConfirming(true))}
        />
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('platform.overview.suspendTitle', { name: tenant.name })}
        description={t('platform.overview.suspendDescription')}
        confirmLabel={t('platform.overview.suspendConfirm')}
        confirmVariant="danger"
        loading={update.isPending}
        onConfirm={() => void setStatus('suspended')}
      />
    </Card>
  );
}

// ------------------------------------------------------------------ domains

function DomainsCard({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const add = useAddDomain(tenant.id);
  const remove = useRemoveDomain(tenant.id);
  const setPrimary = useSetPrimaryDomain(tenant.id);
  const [domain, setDomain] = useState('');
  const [primary, setPrimaryFlag] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [removing, setRemoving] = useState<{ id: string; domain: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = AddDomainBodySchema.safeParse({ domain, isPrimary: primary || tenant.domains.length === 0 });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setError(undefined);
    try {
      await add.mutateAsync(parsed.data);
      setDomain('');
      setPrimaryFlag(false);
      showToast({ tone: 'success', title: t('platform.domains.added', { domain: parsed.data.domain }) });
    } catch (err) {
      setError(errorMessage(err, t('common.error.generic')));
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      showToast({ tone: 'success', title: t('platform.domains.removed', { domain: removing.domain }) });
      setRemoving(null);
    } catch (err) {
      showToast({ tone: 'error', title: errorMessage(err, t('common.error.generic')) });
    }
  };

  const makePrimary = async (id: string, name: string) => {
    try {
      await setPrimary.mutateAsync(id);
      showToast({ tone: 'success', title: t('platform.domains.primarySet', { domain: name }) });
    } catch (err) {
      showToast({ tone: 'error', title: errorMessage(err, t('common.error.generic')) });
    }
  };

  return (
    <Card as="section" padding="lg" aria-labelledby="tenant-domains">
      <CardHeader as="h2" className="mb-1" title={<span id="tenant-domains">{t('platform.domains.title')}</span>} />
      <p className="mt-1 text-sm text-text-muted">{t('platform.domains.description')}</p>

      {tenant.domains.length === 0 ? (
        <EmptyState compact icon={Globe} title={t('platform.domains.empty')} className="mt-4" />
      ) : (
        <ul className="mt-4 flex flex-col divide-y divide-border rounded-input border border-border">
          {tenant.domains.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-4 py-3">
              <Globe className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-mono text-sm">{d.domain}</span>
              {d.isPrimary ? (
                <Badge tone="dark" size="sm">
                  {t('platform.domains.primary')}
                </Badge>
              ) : null}
              <ActionsMenu
                label={t('platform.domains.actions', { domain: d.domain })}
                items={[
                  {
                    id: 'primary',
                    label: t('platform.domains.makePrimary'),
                    icon: Star,
                    hidden: d.isPrimary,
                    onSelect: () => void makePrimary(d.id, d.domain),
                  },
                  {
                    id: 'remove',
                    label: t('common.remove'),
                    icon: Trash2,
                    tone: 'danger',
                    onSelect: () => setRemoving({ id: d.id, domain: d.domain }),
                  },
                ]}
              />
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={(e) => void submit(e)} noValidate className="mt-5 flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <Input
            className="flex-1"
            label={t('platform.domains.add')}
            placeholder="app.suaclinica.com.br"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value);
              setError(undefined);
            }}
            error={error}
            inputClassName="font-mono text-sm"
          />
          <Button type="submit" variant="secondary" leftIcon={Plus} loading={add.isPending} className="sm:mt-7">
            {t('common.add')}
          </Button>
        </div>
        {tenant.domains.length > 0 ? (
          <Checkbox label={t('platform.domains.addAsPrimary')} checked={primary} onChange={(e) => setPrimaryFlag(e.target.checked)} />
        ) : null}
      </form>

      <Notice tone="neutral" icon={Server} title={t('platform.domains.dnsTitle')} className="mt-5">
        {t('platform.domains.dnsHint', { domain: tenant.primaryDomain ?? 'app.suaclinica.com.br' })}
      </Notice>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('platform.domains.removeTitle', { domain: removing?.domain ?? '' })}
        description={t('platform.domains.removeDescription')}
        confirmLabel={t('common.remove')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={() => void confirmRemove()}
      />
    </Card>
  );
}

// ------------------------------------------------------------------ clinic admins

function ClinicAdminDialog({
  tenant,
  admin,
  open,
  onOpenChange,
}: {
  tenant: TenantDetailDto;
  /** Re-invite an existing admin (form skipped) or create a new one (null). */
  admin: ClinicAdminDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const invite = useInviteClinicAdmin(tenant.id);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateClinicAdminResponse | null>(null);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setTimeout(() => {
        setForm({ name: '', email: '', phone: '' });
        setErrors({});
        setFormError(null);
        setResult(null);
        invite.reset();
      }, 200);
    }
  };

  const send = async (body: { name: string; email: string; phone: string | null }) => {
    setFormError(null);
    try {
      setResult(await invite.mutateAsync(body));
    } catch (error) {
      if (isApiError(error)) {
        if (error.code === 'EMAIL_TAKEN') return setErrors({ email: error.message });
        if (Object.keys(error.fieldErrors).length > 0 && !error.fieldErrors.domain) return setErrors(error.fieldErrors);
      }
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (form.name.trim().length < 2) nextErrors.name = t('platform.admin.nameRequired');
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) nextErrors.email = t('platform.admin.emailInvalid');
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    void send({ name: form.name.trim(), email: form.email.trim(), phone: emptyToNull(form.phone) });
  };

  if (result) {
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        title={t('platform.clinicAdmins.invitedTitle')}
        footer={<Button onClick={() => close(false)}>{t('common.done')}</Button>}
      >
        <InviteLinkPanel invite={result.invite} name={result.user.name} timeZone={tenant.timezone} />
      </Dialog>
    );
  }

  if (admin) {
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        size="sm"
        title={t('platform.clinicAdmins.reinviteTitle', { name: admin.name })}
        description={t('platform.clinicAdmins.reinviteDescription')}
        footer={
          <>
            <Button variant="secondary" onClick={() => close(false)} disabled={invite.isPending}>
              {t('common.cancel')}
            </Button>
            <Button loading={invite.isPending} onClick={() => void send({ name: admin.name, email: admin.email, phone: null })}>
              {t('platform.clinicAdmins.reinviteConfirm')}
            </Button>
          </>
        }
      >
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t('platform.clinicAdmins.newTitle')}
      description={t('platform.clinicAdmins.newDescription', { clinic: tenant.name })}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={invite.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="clinic-admin-form" loading={invite.isPending}>
            {t('platform.clinicAdmins.send')}
          </Button>
        </>
      }
    >
      <form id="clinic-admin-form" onSubmit={submit} noValidate className="flex flex-col gap-4 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        {tenant.domains.length === 0 ? <Notice tone="warning">{t('platform.clinicAdmins.needsDomain')}</Notice> : null}
        <Input
          label={t('platform.admin.name')}
          autoFocus
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          error={errors.name}
        />
        <Input
          label={t('platform.admin.email')}
          type="email"
          autoCapitalize="none"
          spellCheck={false}
          value={form.email}
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          error={errors.email}
        />
        <Input
          label={t('platform.admin.phone')}
          type="tel"
          optional
          hint={t('platform.admin.phoneHint')}
          value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          error={errors.phone}
        />
      </form>
    </Dialog>
  );
}

function ClinicAdminsCard({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const [dialog, setDialog] = useState<{ open: boolean; admin: ClinicAdminDto | null }>({ open: false, admin: null });

  return (
    <Card as="section" padding="lg" aria-labelledby="tenant-admins">
      <CardHeader
        as="h2"
        className="mb-1"
        title={<span id="tenant-admins">{t('platform.clinicAdmins.title')}</span>}
        aside={
          <Button size="sm" variant="secondary" leftIcon={UserPlus} onClick={() => setDialog({ open: true, admin: null })}>
            {t('platform.clinicAdmins.invite')}
          </Button>
        }
      />
      <p className="mt-1 text-sm text-text-muted">{t('platform.clinicAdmins.description')}</p>
      {tenant.clinicAdmins.length === 0 ? (
        <EmptyState compact icon={UserPlus} title={t('platform.clinicAdmins.empty')} className="mt-4" />
      ) : (
        <ul className="mt-4 flex flex-col divide-y divide-border">
          {tenant.clinicAdmins.map((admin) => (
            <li key={admin.id} className="flex items-center gap-3 py-3">
              <Avatar name={admin.name} size="sm" decorative />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{admin.name}</p>
                <p className="truncate text-[0.8125rem] text-text-muted">
                  {admin.email}
                  {admin.lastLoginAt ? ` · ${t('platform.clinicAdmins.lastLogin', { date: formatDateTime(admin.lastLoginAt, tenant.timezone) })}` : ''}
                </p>
              </div>
              <UserStatusBadge status={admin.status} size="sm" />
              {admin.status !== 'disabled' ? (
                <ActionsMenu
                  label={t('platform.clinicAdmins.actions', { name: admin.name })}
                  items={[
                    {
                      id: 'invite',
                      label: admin.status === 'invited' ? t('platform.clinicAdmins.resend') : t('platform.clinicAdmins.newLink'),
                      icon: Mail,
                      onSelect: () => setDialog({ open: true, admin }),
                    },
                  ]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ClinicAdminDialog tenant={tenant} admin={dialog.admin} open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </Card>
  );
}

// ------------------------------------------------------------------ summary

function SummaryCard({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const rows: { label: string; value: string }[] = [
    { label: t('platform.overview.patients'), value: String(tenant.counts.patients) },
    { label: t('platform.overview.staff'), value: String(tenant.counts.staff) },
    { label: t('platform.overview.createdAt'), value: formatDate(tenant.createdAt, tenant.timezone, { dateStyle: 'long' }) },
    { label: t('platform.overview.updatedAt'), value: formatDateTime(tenant.updatedAt, tenant.timezone) },
  ];
  return (
    <Card as="section" padding="lg" variant="muted" aria-labelledby="tenant-summary">
      <h2 id="tenant-summary" className="eyebrow text-text-muted">
        {t('platform.overview.summary')}
      </h2>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
        {rows.map((row) => (
          <div key={row.label} className="min-w-0">
            <dt className="text-[0.8125rem] text-text-muted">{row.label}</dt>
            <dd className="mt-0.5 truncate text-[0.9375rem] font-semibold">{row.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5">
        <p className="mb-2 text-[0.8125rem] text-text-muted">{t('platform.overview.modules')}</p>
        <ModuleBadges keys={tenant.enabledModules} />
      </div>
    </Card>
  );
}

/** “Visão geral”: identity, status, domains (+ DNS hint), clinic administrators and a summary. */
export function TenantOverviewTab({ tenant }: { tenant: TenantDetailDto }) {
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <IdentityCard tenant={tenant} />
        <DomainsCard tenant={tenant} />
        <ClinicAdminsCard tenant={tenant} />
      </div>
      <div className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-24">
        <SummaryCard tenant={tenant} />
        <StatusCard tenant={tenant} />
      </div>
    </div>
  );
}
