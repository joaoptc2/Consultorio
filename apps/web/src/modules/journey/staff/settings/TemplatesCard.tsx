/**
 * Journey templates list (“Cirurgia de mama”, “Lipoaspiração”): counts, procedures using each one,
 * create / duplicate / activate / delete; “Editar” opens the editor (`?modelo=<id>`).
 */
import type { JourneyTemplateSummaryDto } from '@jornada/shared';
import { Copy, Eye, EyeOff, LayoutTemplate, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { ActionsMenu, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Input, Skeleton, Textarea, useToast } from '@/core/ui';
import { useTemplateMutations, useTemplates } from '../../hooks/catalog';
import { textOrNull } from '../../lib/format';
import { FormSheet } from '../forms/FormSheet';

function NewTemplateForm({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const { create } = useTemplateMutations();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t('journey.config.templates.nameRequired'));
      return;
    }
    setNameError(null);
    setError(null);
    try {
      const detail = await create.mutateAsync({ name: trimmed, description: textOrNull(description), stages: [], tasks: [], exams: [] });
      toast.success(t('journey.config.templates.created'));
      onCreated(detail.id);
    } catch (e) {
      setError(errorMessage(e, t('journey.form.error.save')));
    }
  };

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('journey.config.templates.newTitle')}
      description={t('journey.config.templates.newDescription')}
      submitLabel={t('journey.config.templates.createAndEdit')}
      saving={create.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <Input label={t('journey.config.templates.name')} value={name} onChange={(e) => setName(e.target.value)} error={nameError ?? undefined} maxLength={160} required autoFocus />
      <Textarea label={t('journey.config.templates.description')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={1000} optional />
    </FormSheet>
  );
}

export function countsLine(t: ReturnType<typeof useT>, counts: JourneyTemplateSummaryDto['counts']): string {
  return [
    t.plural('journey.config.templates.stages', counts.stages),
    t.plural('journey.config.templates.tasks', counts.preTasks + counts.postTasks),
    t.plural('journey.config.templates.exams', counts.exams),
  ].join(' · ');
}

export function TemplatesCard({ onEdit }: { onEdit: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const templates = useTemplates(true);
  const { updateMeta, duplicate, remove } = useTemplateMutations();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<JourneyTemplateSummaryDto | null>(null);
  const items = templates.data?.items ?? [];

  const onError = (e: unknown) => toast.error(t('journey.case.error.save'), errorMessage(e));

  const toggleActive = (tpl: JourneyTemplateSummaryDto) =>
    updateMeta.mutate(
      { id: tpl.id, body: { active: !tpl.active } },
      { onSuccess: () => toast.success(t(tpl.active ? 'journey.config.templates.deactivated' : 'journey.config.templates.activated')), onError },
    );

  const copy = (tpl: JourneyTemplateSummaryDto) =>
    duplicate.mutate(
      { id: tpl.id, name: t('journey.config.templates.copyName', { name: tpl.name }) },
      { onSuccess: () => toast.success(t('journey.config.templates.duplicated')), onError },
    );

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        toast.success(t('journey.config.templates.deleted'));
        setDeleting(null);
      },
      onError,
    });
  };

  return (
    <Card padding="lg" as="section" aria-labelledby="journey-templates-title">
      <CardHeader
        title={<span id="journey-templates-title">{t('journey.config.templates.title')}</span>}
        aside={
          <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => setCreating(true)}>
            {t('journey.config.templates.add')}
          </Button>
        }
      />
      <p className="-mt-2 mb-4 text-[0.875rem] text-text-muted">{t('journey.config.templates.description.section')}</p>
      {templates.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          {Array.from({ length: 2 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : templates.isError ? (
        <ErrorState compact error={templates.error} onRetry={() => void templates.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          icon={LayoutTemplate}
          title={t('journey.config.templates.empty.title')}
          description={t('journey.config.templates.empty.description')}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((tpl) => (
            <li key={tpl.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-surface-muted text-text-muted" aria-hidden="true">
                <LayoutTemplate className="size-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold">
                  {tpl.name}
                  {!tpl.active ? (
                    <Badge tone="neutral" size="sm">
                      {t('journey.config.inactive')}
                    </Badge>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[0.8125rem] text-text-muted">{countsLine(t, tpl.counts)}</p>
                {tpl.procedures.length > 0 ? (
                  <p className="mt-0.5 truncate text-[0.8125rem] text-text-muted">
                    {t('journey.config.templates.usedBy', { names: tpl.procedures.map((p) => p.name).join(', ') })}
                  </p>
                ) : null}
              </div>
              <Button variant="ghost" size="sm" leftIcon={Pencil} onClick={() => onEdit(tpl.id)} aria-label={t('journey.item.editNamed', { name: tpl.name })}>
                <span className="hidden sm:inline">{t('journey.item.edit')}</span>
              </Button>
              <ActionsMenu
                label={t('journey.item.actions', { name: tpl.name })}
                items={[
                  { id: 'duplicate', label: t('journey.config.templates.duplicate'), icon: Copy, onSelect: () => copy(tpl) },
                  { id: 'toggle', label: t(tpl.active ? 'journey.config.deactivate' : 'journey.config.activate'), icon: tpl.active ? EyeOff : Eye, onSelect: () => toggleActive(tpl) },
                  { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(tpl) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      {creating ? (
        <NewTemplateForm
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            onEdit(id);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.config.templates.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('journey.config.templates.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </Card>
  );
}
