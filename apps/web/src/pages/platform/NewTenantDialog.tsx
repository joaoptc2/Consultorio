import { CreateTenantBodySchema, type CreateTenantBody, type CreateTenantResponse, DEFAULT_TIMEZONE, MODULE_CATALOG, MODULE_KEYS, type ModuleKey, moduleDependents } from '@jornada/shared';
import { Server } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, Checkbox, Dialog, Input, Notice, Select, Switch } from '@/core/ui';
import { emptyToNull, slugify } from '../common/forms';
import { InviteLinkPanel } from '../common/InviteLinkPanel';
import { timezoneOptions } from './common';
import { useCreateTenant } from './queries';

interface FormState {
  name: string;
  slug: string;
  slugTouched: boolean;
  primaryDomain: string;
  timezone: string;
  modules: ModuleKey[];
  inviteAdmin: boolean;
  adminName: string;
  adminEmail: string;
  adminPhone: string;
}

const INITIAL: FormState = {
  name: '',
  slug: '',
  slugTouched: false,
  primaryDomain: '',
  timezone: DEFAULT_TIMEZONE,
  modules: [...MODULE_KEYS],
  inviteAdmin: true,
  adminName: '',
  adminEmail: '',
  adminPhone: '',
};

type Errors = Partial<Record<string, string>>;

/** Zod issues keyed by their full path (`admin.email`). */
function issuesByPath(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Errors {
  const out: Errors = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join('.');
    if (key && out[key] === undefined) out[key] = issue.message;
  }
  return out;
}

/** Toggles a module keeping dependencies consistent (deps are checked with it; dependents unchecked with it). */
function toggleModule(current: ModuleKey[], key: ModuleKey, checked: boolean): ModuleKey[] {
  const set = new Set(current);
  if (checked) {
    const add = (k: ModuleKey) => {
      set.add(k);
      MODULE_CATALOG[k].dependsOn.forEach(add);
    };
    add(key);
  } else {
    const remove = (k: ModuleKey) => {
      set.delete(k);
      moduleDependents(k).forEach(remove);
    };
    remove(key);
  }
  return MODULE_KEYS.filter((k) => set.has(k));
}

/** “Nova clínica”: name, slug (suggested from the name), primary domain, timezone, modules and first admin. */
export function NewTenantDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const create = useCreateTenant();
  const [form, setForm] = useState<FormState>(INITIAL);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateTenantResponse | null>(null);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setTimeout(() => {
        setForm(INITIAL);
        setErrors({});
        setFormError(null);
        setResult(null);
        create.reset();
      }, 200);
    }
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K], errorKey: string = key) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[errorKey]) setErrors((e) => ({ ...e, [errorKey]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const body: CreateTenantBody = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      timezone: form.timezone,
      primaryDomain: emptyToNull(form.primaryDomain) ?? undefined,
      modules: form.modules,
      admin: form.inviteAdmin
        ? { name: form.adminName.trim(), email: form.adminEmail.trim(), phone: emptyToNull(form.adminPhone) }
        : undefined,
    };
    const parsed = CreateTenantBodySchema.safeParse(body);
    const nextErrors = parsed.success ? {} : issuesByPath(parsed.error.issues);
    if (form.inviteAdmin && !body.primaryDomain) nextErrors.primaryDomain ??= t('platform.newTenant.domainRequiredForAdmin');
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    try {
      setResult(await create.mutateAsync(body));
    } catch (error) {
      if (isApiError(error)) {
        if (error.code === 'SLUG_TAKEN') return setErrors({ slug: error.message });
        if (error.code === 'DOMAIN_TAKEN') return setErrors({ primaryDomain: error.message });
        const fields = error.fieldErrors;
        if (Object.keys(fields).length > 0) return setErrors(fields);
      }
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  if (result) {
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        size="md"
        title={t('platform.newTenant.createdTitle')}
        description={t('platform.newTenant.createdDescription', { name: result.tenant.name })}
        footer={
          <>
            <Button variant="secondary" onClick={() => close(false)}>
              {t('common.close')}
            </Button>
            <Button
              onClick={() => {
                close(false);
                navigate(`/plataforma/clinicas/${result.tenant.id}`);
              }}
            >
              {t('platform.newTenant.open')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {result.tenant.primaryDomain ? (
            <Notice tone="neutral" icon={Server} title={t('platform.domains.dnsTitle')}>
              {t('platform.domains.dnsHint', { domain: result.tenant.primaryDomain })}
            </Notice>
          ) : null}
          {result.adminInvite && result.tenant.clinicAdmins[0] ? (
            <InviteLinkPanel invite={result.adminInvite} name={result.tenant.clinicAdmins[0].name} timeZone={result.tenant.timezone} />
          ) : null}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      size="lg"
      title={t('platform.newTenant.title')}
      description={t('platform.newTenant.description')}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="new-tenant-form" loading={create.isPending}>
            {t('platform.newTenant.submit')}
          </Button>
        </>
      }
    >
      <form id="new-tenant-form" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-6 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            className="sm:col-span-2"
            label={t('platform.newTenant.name')}
            placeholder={t('platform.newTenant.namePlaceholder')}
            autoFocus
            value={form.name}
            onChange={(e) => {
              const name = e.target.value;
              setForm((f) => ({ ...f, name, slug: f.slugTouched ? f.slug : slugify(name) }));
              if (errors.name || errors.slug) setErrors((er) => ({ ...er, name: undefined, slug: form.slugTouched ? er.slug : undefined }));
            }}
            error={errors.name}
          />
          <Input
            label={t('platform.newTenant.slug')}
            hint={t('platform.newTenant.slugHint')}
            autoCapitalize="none"
            spellCheck={false}
            value={form.slug}
            onChange={(e) => {
              setForm((f) => ({ ...f, slug: e.target.value.toLowerCase(), slugTouched: true }));
              if (errors.slug) setErrors((er) => ({ ...er, slug: undefined }));
            }}
            error={errors.slug}
            inputClassName="font-mono text-sm"
          />
          <Select
            label={t('platform.newTenant.timezone')}
            options={timezoneOptions(form.timezone)}
            value={form.timezone}
            onChange={(e) => set('timezone', e.target.value)}
            error={errors.timezone}
          />
          <Input
            className="sm:col-span-2"
            label={t('platform.newTenant.domain')}
            hint={t('platform.newTenant.domainHint')}
            placeholder="app.suaclinica.com.br"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
            value={form.primaryDomain}
            onChange={(e) => set('primaryDomain', e.target.value)}
            error={errors.primaryDomain}
            inputClassName="font-mono text-sm"
            optional={!form.inviteAdmin}
          />
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">{t('platform.newTenant.modules')}</legend>
          {MODULE_KEYS.map((key) => (
            <Checkbox
              key={key}
              label={MODULE_CATALOG[key].name}
              description={MODULE_CATALOG[key].description}
              checked={form.modules.includes(key)}
              onChange={(e) => set('modules', toggleModule(form.modules, key, e.target.checked), 'modules')}
            />
          ))}
          {errors.modules ? <p className="text-[0.8125rem] font-medium text-danger-ink">{errors.modules}</p> : null}
        </fieldset>

        <div className="flex flex-col gap-4 rounded-input border border-border p-4">
          <Switch
            label={t('platform.newTenant.inviteAdmin')}
            description={t('platform.newTenant.inviteAdminHint')}
            checked={form.inviteAdmin}
            onCheckedChange={(checked) => set('inviteAdmin', checked)}
          />
          {form.inviteAdmin ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                className="sm:col-span-2"
                label={t('platform.admin.name')}
                value={form.adminName}
                onChange={(e) => set('adminName', e.target.value, 'admin.name')}
                error={errors['admin.name']}
              />
              <Input
                label={t('platform.admin.email')}
                type="email"
                autoCapitalize="none"
                spellCheck={false}
                value={form.adminEmail}
                onChange={(e) => set('adminEmail', e.target.value, 'admin.email')}
                error={errors['admin.email']}
              />
              <Input
                label={t('platform.admin.phone')}
                type="tel"
                optional
                value={form.adminPhone}
                onChange={(e) => set('adminPhone', e.target.value, 'admin.phone')}
                error={errors['admin.phone']}
              />
            </div>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
