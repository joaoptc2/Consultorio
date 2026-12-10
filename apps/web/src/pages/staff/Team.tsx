import type { InviteResponse, StaffDto } from '@jornada/shared';
import { KeyRound, Pencil, Plus, UserCheck, UserCog, UserX } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatRelative } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import {
  ActionsMenu,
  Avatar,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  type DataTableColumn,
  Dialog,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  Switch,
  useToast,
} from '@/core/ui';
import { InviteLinkPanel, UserStatusBadge } from '../common/InviteLinkPanel';
import { useInviteStaff, useSetStaffEnabled, useTeam } from './queries';
import { StaffDialog } from './team/StaffDialog';

/**
 * `/painel/equipe` — clinic team. Admins (`staff.write`) invite, edit, re-invite and disable members;
 * other roles see the list read-only.
 */
export default function TeamPage() {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const { can, user } = useAuth();
  const canWrite = can('staff.write');
  const [includeDisabled, setIncludeDisabled] = useState(false);
  const query = useTeam(includeDisabled);
  const invite = useInviteStaff();
  const setEnabled = useSetStaffEnabled();
  const [dialog, setDialog] = useState<{ open: boolean; member: StaffDto | null }>({ open: false, member: null });
  const [confirmDisable, setConfirmDisable] = useState<StaffDto | null>(null);
  const [inviteResult, setInviteResult] = useState<{ member: StaffDto; invite: InviteResponse } | null>(null);

  const resend = async (member: StaffDto) => {
    try {
      setInviteResult({ member, invite: await invite.mutateAsync(member.id) });
    } catch (error) {
      toast.error(t('team.invite.error'), errorMessage(error));
    }
  };

  const toggle = async (member: StaffDto, enabled: boolean) => {
    try {
      await setEnabled.mutateAsync({ id: member.id, enabled });
      setConfirmDisable(null);
      toast.success(enabled ? t('team.enabled', { name: member.name }) : t('team.disabled', { name: member.name }));
    } catch (error) {
      toast.error(t('common.error.generic'), errorMessage(error));
    }
  };

  const columns = (() => {
    const cols: DataTableColumn<StaffDto>[] = [
      {
        id: 'member',
        header: t('team.column.member'),
        primary: true,
        cell: (m) => (
          <span className="flex min-w-0 items-center gap-3">
            <span className="relative shrink-0">
              <Avatar name={m.name} src={m.avatarUrl} size="sm" decorative />
              {m.isProfessional && m.color ? (
                <span
                  className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full ring-2 ring-surface"
                  // Agenda color chosen by the clinic for this professional (data, not theme).
                  style={{ background: m.color }}
                  aria-hidden="true"
                />
              ) : null}
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="truncate font-bold">{m.name}</span>
                {m.id === user?.id ? <span className="shrink-0 text-xs font-semibold text-text-muted">{t('team.you')}</span> : null}
              </span>
              <span className="block truncate text-[0.8125rem] text-text-muted">{m.email}</span>
            </span>
          </span>
        ),
      },
      {
        id: 'role',
        header: t('team.column.role'),
        cell: (m) => (
          <span className="block">
            <span className="block font-semibold">{m.jobTitle ?? t(`role.${m.role}`)}</span>
            {m.jobTitle ? <span className="block text-[0.8125rem] text-text-muted">{t(`role.${m.role}`)}</span> : null}
          </span>
        ),
      },
      {
        id: 'professional',
        header: t('team.column.agenda'),
        hideOnMobile: true,
        cell: (m) =>
          m.isProfessional ? (
            <span className="inline-flex items-center gap-2 text-sm">
              <span
                className="size-3 rounded-full border border-border"
                style={{ background: m.color ?? undefined }}
                aria-hidden="true"
              />
              {t('team.professional')}
            </span>
          ) : (
            <span className="text-sm text-text-muted">—</span>
          ),
      },
      { id: 'status', header: t('team.column.status'), cell: (m) => <UserStatusBadge status={m.status} /> },
      {
        id: 'lastLogin',
        header: t('team.column.lastLogin'),
        hideOnMobile: true,
        className: 'whitespace-nowrap text-sm text-text-muted',
        cell: (m) => (m.lastLoginAt ? formatRelative(m.lastLoginAt, tz) : t('patients.access.never')),
      },
    ];
    if (canWrite) {
      cols.push({
        id: 'actions',
        header: <span className="sr-only">{t('team.column.actions')}</span>,
        className: 'w-12 text-right',
        cell: (m) => (
          <ActionsMenu
            label={t('team.actions', { name: m.name })}
            items={[
              { id: 'edit', label: t('common.edit'), icon: Pencil, onSelect: () => setDialog({ open: true, member: m }) },
              {
                id: 'invite',
                label: m.status === 'active' ? t('team.action.newInvite') : t('team.action.resendInvite'),
                icon: KeyRound,
                hidden: m.status === 'disabled',
                onSelect: () => void resend(m),
              },
              {
                id: 'disable',
                label: t('team.action.disable'),
                icon: UserX,
                tone: 'danger',
                hidden: m.status === 'disabled' || m.id === user?.id,
                onSelect: () => setConfirmDisable(m),
              },
              { id: 'enable', label: t('team.action.enable'), icon: UserCheck, hidden: m.status !== 'disabled', onSelect: () => void toggle(m, true) },
            ]}
          />
        ),
      });
    }
    return cols;
  })();

  const items = query.data?.items ?? [];

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        eyebrow={t('staff.team.eyebrow')}
        title={t('staff.team.title')}
        description={query.data ? t.plural('team.count', items.filter((m) => m.status !== 'disabled').length) : undefined}
        actions={
          canWrite ? (
            <Button leftIcon={Plus} size="lg" onClick={() => setDialog({ open: true, member: null })}>
              {t('team.new.action')}
            </Button>
          ) : null
        }
      />

      {!canWrite ? <Notice tone="neutral">{t('team.readOnly')}</Notice> : null}

      <Card padding="none" className="px-5 pb-2 pt-4 sm:px-6">
        <div className="flex items-center justify-end border-b border-border pb-3">
          <Switch label={t('team.showDisabled')} checked={includeDisabled} onCheckedChange={setIncludeDisabled} className="gap-3" />
        </div>
        {query.isError && !query.data ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <DataTable
            columns={columns}
            rows={items}
            getRowId={(m) => m.id}
            loading={query.isPending}
            caption={t('staff.team.title')}
            onRowClick={canWrite ? (m) => setDialog({ open: true, member: m }) : undefined}
            empty={<EmptyState icon={UserCog} title={t('team.empty.title')} description={t('team.empty.description')} />}
          />
        )}
      </Card>

      {canWrite ? (
        <>
          <StaffDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} member={dialog.member} />
          <ConfirmDialog
            open={confirmDisable !== null}
            onOpenChange={(open) => (!open ? setConfirmDisable(null) : undefined)}
            title={t('team.disableTitle', { name: confirmDisable?.name ?? '' })}
            description={t('team.disableDescription')}
            confirmLabel={t('team.action.disable')}
            confirmVariant="danger"
            loading={setEnabled.isPending}
            onConfirm={() => (confirmDisable ? void toggle(confirmDisable, false) : undefined)}
          />
          <Dialog
            open={inviteResult !== null}
            onOpenChange={(open) => (!open ? setInviteResult(null) : undefined)}
            title={t('team.invited.resentTitle')}
            footer={<Button onClick={() => setInviteResult(null)}>{t('common.done')}</Button>}
          >
            {inviteResult ? <InviteLinkPanel invite={inviteResult.invite} name={inviteResult.member.name} timeZone={tz} /> : null}
          </Dialog>
        </>
      ) : null}
    </div>
  );
}

