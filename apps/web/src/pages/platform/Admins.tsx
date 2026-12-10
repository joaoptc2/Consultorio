import { CreatePlatformAdminBodySchema, type PlatformAdminDetailDto } from '@jornada/shared';
import { ShieldCheck, UserPlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { usePlatformAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDate, formatDateTime } from '@/core/lib/format';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  Notice,
  PageHeader,
  PasswordInput,
  useToast,
} from '@/core/ui';
import { zodFieldErrors } from '../common/forms';
import { useCreatePlatformAdmin, usePlatformAdmins } from './queries';

// Platform operators are not tied to a clinic: dates use the platform default timezone.
const PLATFORM_TZ = 'America/Sao_Paulo';

function NewAdminDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const toast = useToast();
  const create = useCreatePlatformAdmin();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setForm({ name: '', email: '', password: '' });
      setErrors({});
      setFormError(null);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = CreatePlatformAdminBodySchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    try {
      const admin = await create.mutateAsync(parsed.data);
      toast.success(t('platform.admins.created', { name: admin.name }));
      close(false);
    } catch (error) {
      if (isApiError(error) && error.code === 'EMAIL_TAKEN') return setErrors({ email: error.message });
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) return setErrors(error.fieldErrors);
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t('platform.admins.newTitle')}
      description={t('platform.admins.newDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="platform-admin-form" loading={create.isPending}>
            {t('platform.admins.create')}
          </Button>
        </>
      }
    >
      <form id="platform-admin-form" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <Input label={t('platform.admin.name')} autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} />
        <Input
          label={t('platform.admin.email')}
          type="email"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
        />
        <PasswordInput
          label={t('platform.admins.password')}
          hint={t('platform.admins.passwordHint')}
          autoComplete="new-password"
          value={form.password}
          onChange={(e) => set('password', e.target.value)}
          error={errors.password}
        />
      </form>
    </Dialog>
  );
}

/** `/plataforma/admins` — platform operators (list + create with an initial password). */
export default function PlatformAdminsPage() {
  const t = useT();
  const { admin: me } = usePlatformAuth();
  const query = usePlatformAdmins();
  const [creating, setCreating] = useState(false);

  const columns: DataTableColumn<PlatformAdminDetailDto>[] = [
    {
      id: 'name',
      header: t('platform.admins.column.name'),
      cell: (row) => (
        <span className="flex items-center gap-3">
          <Avatar name={row.name} size="sm" decorative />
          <span className="min-w-0">
            <span className="flex items-center gap-2 font-semibold">
              <span className="truncate">{row.name}</span>
              {me?.id === row.id ? (
                <Badge size="sm" tone="neutral">
                  {t('team.you')}
                </Badge>
              ) : null}
            </span>
            <span className="block truncate text-[0.8125rem] text-text-muted">{row.email}</span>
          </span>
        </span>
      ),
    },
    {
      id: 'lastLogin',
      header: t('platform.admins.column.lastLogin'),
      hideOnMobile: true,
      cell: (row) => (
        <span className="text-sm text-text-muted">{row.lastLoginAt ? formatDateTime(row.lastLoginAt, PLATFORM_TZ) : t('platform.admins.never')}</span>
      ),
    },
    {
      id: 'created',
      header: t('platform.admins.column.created'),
      hideOnMobile: true,
      cell: (row) => <span className="text-sm text-text-muted">{formatDate(row.createdAt, PLATFORM_TZ)}</span>,
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={t('platform.tenants.eyebrow')}
        title={t('platform.admins.title')}
        description={t('platform.admins.description')}
        actions={
          <Button leftIcon={UserPlus} onClick={() => setCreating(true)}>
            {t('platform.admins.new')}
          </Button>
        }
      />
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} className="rounded-card border border-border bg-surface" />
      ) : query.data && query.data.items.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('platform.admins.empty')} className="rounded-card border border-border bg-surface" />
      ) : (
        <Card padding="none" className="px-5 pb-2 pt-4 sm:px-6">
          <DataTable columns={columns} rows={query.data?.items ?? []} getRowId={(row) => row.id} loading={query.isPending} caption={t('platform.admins.title')} />
        </Card>
      )}
      <NewAdminDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
