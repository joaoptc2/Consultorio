import type { ChatConversationSummary, StaffDto } from '@jornada/shared';
import { Check, Users } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Avatar, Button, Dialog, ErrorState, Skeleton, useToast } from '@/core/ui';
import { useAssignConversation, useAssignableTeam } from '../hooks/queries';

export interface AssignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversation: Pick<ChatConversationSummary, 'id' | 'assignedTo' | 'patient'>;
}

/** Splits the team into professionals (doctors first) and the rest of the team. */
export function groupAssignees(team: readonly StaffDto[]): { professionals: StaffDto[]; others: StaffDto[] } {
  const professionals = team.filter((s) => s.isProfessional || s.role === 'doctor');
  const others = team.filter((s) => !(s.isProfessional || s.role === 'doctor'));
  return { professionals, others };
}

function Option({
  name,
  value,
  checked,
  onSelect,
  title,
  description,
  avatar,
}: {
  name: string;
  value: string;
  checked: boolean;
  onSelect: (value: string) => void;
  title: string;
  description?: string | null;
  avatar: ReactNode;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex min-h-14 cursor-pointer items-center gap-3 rounded-[min(0.875rem,var(--jr-radius-input))] border px-3 py-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface',
        checked ? 'border-primary bg-surface-muted/70' : 'border-border hover:bg-surface-muted/50',
      )}
    >
      <input id={id} type="radio" name={name} value={value} checked={checked} onChange={() => onSelect(value)} className="sr-only" />
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem] font-semibold">{title}</span>
        {description ? <span className="block truncate text-[0.8125rem] text-text-muted">{description}</span> : null}
      </span>
      <span
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full border-2',
          checked ? 'border-primary bg-primary text-primary-fg' : 'border-border',
        )}
        aria-hidden="true"
      >
        {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
      </span>
    </label>
  );
}

const NOBODY = '__team__';

/**
 * “Encaminhar ao médico”: picks who should answer the conversation (doctors first, then the rest
 * of the team) or hands it back to the whole team. The assignee is notified by the API.
 */
export function AssignDialog({ open, onOpenChange, conversation }: AssignDialogProps) {
  const t = useT();
  const toast = useToast();
  const me = useCurrentUser();
  const team = useAssignableTeam(open);
  const assign = useAssignConversation();
  const groupName = useId();
  const current = conversation.assignedTo?.id ?? NOBODY;
  const [selected, setSelected] = useState(current);
  const [syncedOpen, setSyncedOpen] = useState(open);
  if (syncedOpen !== open) {
    setSyncedOpen(open);
    if (open) setSelected(current);
  }

  const submit = async () => {
    const userId = selected === NOBODY ? null : selected;
    try {
      const summary = await assign.mutateAsync({ id: conversation.id, userId });
      onOpenChange(false);
      toast.success(summary.assignedTo ? t('chat.assign.done', { name: summary.assignedTo.name }) : t('chat.assign.cleared'));
    } catch (error) {
      toast.error(t('chat.assign.error'), errorMessage(error));
    }
  };

  const { professionals, others } = groupAssignees(team.data ?? []);
  const describe = (s: StaffDto) => [s.jobTitle || t(`role.${s.role}`), s.id === me.id ? t('chat.assign.you') : null].filter(Boolean).join(' · ');
  const renderGroup = (label: string, items: StaffDto[]) =>
    items.length > 0 ? (
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="eyebrow mb-2 text-[0.6875rem] text-text-muted">{label}</legend>
        {items.map((s) => (
          <Option
            key={s.id}
            name={groupName}
            value={s.id}
            checked={selected === s.id}
            onSelect={setSelected}
            title={s.name}
            description={describe(s)}
            avatar={<Avatar name={s.name} src={s.avatarUrl} size="sm" decorative />}
          />
        ))}
      </fieldset>
    ) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('chat.assign.title')}
      description={t('chat.assign.description', { name: conversation.patient.name })}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={assign.isPending}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} loading={assign.isPending} disabled={selected === current || team.isPending}>
            {selected === NOBODY ? t('chat.assign.submitClear') : t('chat.assign.submit')}
          </Button>
        </>
      }
    >
      {team.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-[min(0.875rem,var(--jr-radius-input))]" />
          ))}
        </div>
      ) : team.isError ? (
        <ErrorState compact error={team.error} onRetry={() => void team.refetch()} />
      ) : (
        <div className="flex flex-col gap-5 pt-2">
          {renderGroup(t('chat.assign.professionals'), professionals)}
          {renderGroup(t('chat.assign.team'), others)}
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="sr-only">{t('chat.assign.nobodyGroup')}</legend>
            <Option
              name={groupName}
              value={NOBODY}
              checked={selected === NOBODY}
              onSelect={setSelected}
              title={t('chat.assign.nobody')}
              description={t('chat.assign.nobodyDescription')}
              avatar={
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-text-muted" aria-hidden="true">
                  <Users className="size-[1.125rem]" />
                </span>
              }
            />
          </fieldset>
        </div>
      )}
    </Dialog>
  );
}
