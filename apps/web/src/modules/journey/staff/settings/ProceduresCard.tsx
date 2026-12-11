/**
 * Clinic procedures (“Mastopexia com prótese”…): name, description, default journey template and
 * active flag. Used when the team creates a journey.
 */
import type { JourneyProcedureDto } from '@jornada/shared';
import { Eye, EyeOff, Pencil, Plus, Stethoscope, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { ActionsMenu, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Input, Select, Skeleton, Switch, Textarea, useToast } from '@/core/ui';
import { useProcedureMutations, useProcedures, useTemplates } from '../../hooks/catalog';
import { textOrNull } from '../../lib/format';
import { FormSheet } from '../forms/FormSheet';

function ProcedureForm({ procedure, onClose }: { procedure: JourneyProcedureDto | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const templates = useTemplates(true);
  const { create, update } = useProcedureMutations();
  const [name, setName] = useState(procedure?.name ?? '');
  const [description, setDescription] = useState(procedure?.description ?? '');
  const [templateId, setTemplateId] = useState(procedure?.defaultTemplateId ?? '');
  const [active, setActive] = useState(procedure?.active ?? true);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = create.isPending || update.isPending;

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t('journey.config.procedures.nameRequired'));
      return;
    }
    setNameError(null);
    setError(null);
    const body = { name: trimmed, description: textOrNull(description), defaultTemplateId: templateId || null, active };
    try {
      if (procedure) await update.mutateAsync({ id: procedure.id, body });
      else await create.mutateAsync(body);
      toast.success(t(procedure ? 'journey.config.procedures.saved' : 'journey.config.procedures.created'));
      onClose();
    } catch (e) {
      setError(errorMessage(e, t('journey.form.error.save')));
    }
  };

  const templateOptions = [
    { value: '', label: t('journey.config.procedures.noTemplate') },
    ...(templates.data?.items ?? [])
      .filter((tpl) => tpl.active || tpl.id === procedure?.defaultTemplateId)
      .map((tpl) => ({ value: tpl.id, label: tpl.name })),
  ];

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(procedure ? 'journey.config.procedures.editTitle' : 'journey.config.procedures.newTitle')}
      submitLabel={t(procedure ? 'journey.form.save' : 'journey.form.add')}
      saving={saving}
      error={error}
      onSubmit={() => void submit()}
    >
      <Input label={t('journey.config.procedures.name')} value={name} onChange={(e) => setName(e.target.value)} error={nameError ?? undefined} maxLength={160} required autoFocus />
      <Textarea label={t('journey.config.procedures.description')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={1000} optional />
      <Select
        label={t('journey.config.procedures.template')}
        hint={t('journey.config.procedures.templateHint')}
        value={templateId}
        onChange={(e) => setTemplateId(e.target.value)}
        options={templateOptions}
      />
      <Switch label={t('journey.config.procedures.active')} description={t('journey.config.procedures.activeHint')} checked={active} onCheckedChange={setActive} />
    </FormSheet>
  );
}

export function ProceduresCard() {
  const t = useT();
  const toast = useToast();
  const procedures = useProcedures(true);
  const { update, remove } = useProcedureMutations();
  const [form, setForm] = useState<{ procedure: JourneyProcedureDto | null } | null>(null);
  const [deleting, setDeleting] = useState<JourneyProcedureDto | null>(null);
  const items = procedures.data?.items ?? [];

  const toggleActive = (p: JourneyProcedureDto) =>
    update.mutate(
      { id: p.id, body: { active: !p.active } },
      {
        onSuccess: () => toast.success(t(p.active ? 'journey.config.procedures.deactivated' : 'journey.config.procedures.activated')),
        onError: (e) => toast.error(t('journey.case.error.save'), errorMessage(e)),
      },
    );

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        toast.success(t('journey.config.procedures.deleted'));
        setDeleting(null);
      },
      onError: (e) => toast.error(t('journey.case.error.save'), errorMessage(e)),
    });
  };

  return (
    <Card padding="lg" as="section" aria-labelledby="journey-procedures-title">
      <CardHeader
        title={<span id="journey-procedures-title">{t('journey.config.procedures.title')}</span>}
        aside={
          <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => setForm({ procedure: null })}>
            {t('journey.config.procedures.add')}
          </Button>
        }
      />
      <p className="-mt-2 mb-4 text-[0.875rem] text-text-muted">{t('journey.config.procedures.description.section')}</p>
      {procedures.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : procedures.isError ? (
        <ErrorState compact error={procedures.error} onRetry={() => void procedures.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState compact icon={Stethoscope} title={t('journey.config.procedures.empty.title')} description={t('journey.config.procedures.empty.description')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold">
                  {p.name}
                  {!p.active ? (
                    <Badge tone="neutral" size="sm">
                      {t('journey.config.inactive')}
                    </Badge>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[0.8125rem] text-text-muted">
                  {p.defaultTemplateName
                    ? t('journey.config.procedures.templateLine', { name: p.defaultTemplateName })
                    : t('journey.config.procedures.noTemplate')}
                  {' · '}
                  {t.plural('journey.config.procedures.cases', p.casesCount)}
                </p>
              </div>
              <Button variant="ghost" size="sm" leftIcon={Pencil} onClick={() => setForm({ procedure: p })} aria-label={t('journey.item.editNamed', { name: p.name })}>
                <span className="hidden sm:inline">{t('journey.item.edit')}</span>
              </Button>
              <ActionsMenu
                label={t('journey.item.actions', { name: p.name })}
                items={[
                  { id: 'toggle', label: t(p.active ? 'journey.config.deactivate' : 'journey.config.activate'), icon: p.active ? EyeOff : Eye, onSelect: () => toggleActive(p) },
                  { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(p) },
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      {form ? <ProcedureForm procedure={form.procedure} onClose={() => setForm(null)} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.config.procedures.deleteTitle', { name: deleting?.name ?? '' })}
        description={t(deleting && deleting.casesCount > 0 ? 'journey.config.procedures.deleteUsed' : 'journey.config.procedures.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </Card>
  );
}
