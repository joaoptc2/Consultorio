/**
 * Catalog of the agenda (permission `agenda.manage`): appointment types (kind → grid color,
 * default duration, confirmation) and locations. In-use items are deactivated instead of deleted.
 */
import {
  AGENDA_APPOINTMENT_KINDS,
  AGENDA_LOCATION_KINDS,
  type AgendaAppointmentKind,
  type AgendaAppointmentTypeDto,
  type AgendaLocationDto,
  type AgendaLocationKind,
} from '@jornada/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { ActionsMenu, Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Input, Select, Skeleton, Switch, Textarea, useToast } from '@/core/ui';
import { KIND_SWATCH_CLASSES } from '../components/parts';
import { useAppointmentTypes, useDeleteLocation, useDeleteType, useLocations, useSaveLocation, useSaveType } from '../hooks/queries';
import { kindFamily } from '../lib/format';
import { formatDuration } from '../lib/time';

function KindSwatch({ kind }: { kind: AgendaAppointmentKind }) {
  const family = kindFamily(kind);
  return <span className={cn('size-3 shrink-0 rounded-[min(0.1875rem,var(--jr-radius-input))]', family === 'neutral' ? 'border border-border bg-surface-muted' : KIND_SWATCH_CLASSES[family])} aria-hidden="true" />;
}

function CardTitle({ id, title, description, action }: { id: string; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id={id} className="font-heading text-[1.0625rem] font-bold text-text">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-text-muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

// ================================================================= types

interface TypeDraft {
  name: string;
  kind: AgendaAppointmentKind;
  duration: string;
  requiresConfirmation: boolean;
  active: boolean;
}

export function TypesCard() {
  const t = useT();
  const toast = useToast();
  const { can } = useAuth();
  const canManage = can('agenda.manage');
  const query = useAppointmentTypes(true);
  const remove = useDeleteType();
  const [editing, setEditing] = useState<AgendaAppointmentTypeDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AgendaAppointmentTypeDto | null>(null);

  return (
    <Card as="section" padding="lg" aria-labelledby="agenda-types-title">
      <CardTitle
        id="agenda-types-title"
        title={t('agenda.settings.types.title')}
        description={t('agenda.settings.types.description')}
        action={
          canManage ? (
            <Button size="sm" variant="secondary" leftIcon={Plus} onClick={() => setEditing('new')}>
              {t('agenda.settings.types.new')}
            </Button>
          ) : null
        }
      />
      {query.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState compact title={t('agenda.settings.types.empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {query.data.items.map((type) => (
            <li key={type.id} className="flex items-center gap-3 py-2.5">
              <KindSwatch kind={type.kind} />
              <div className="min-w-0 flex-1">
                <p className={cn('truncate text-[0.9375rem] font-semibold', type.active ? 'text-text' : 'text-text-muted')}>{type.name}</p>
                <p className="text-[0.8125rem] text-text-muted">
                  {[t(`agenda.kind.${type.kind}`), formatDuration(type.defaultDurationMin), type.requiresConfirmation ? t('agenda.settings.types.confirmation') : null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              {!type.active ? <Badge size="sm">{t('agenda.settings.types.inactive')}</Badge> : null}
              {canManage ? (
                <ActionsMenu
                  label={t('agenda.settings.actions', { name: type.name })}
                  items={[
                    { id: 'edit', label: t('agenda.settings.edit'), icon: Pencil, onSelect: () => setEditing(type) },
                    { id: 'delete', label: t('agenda.settings.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(type) },
                  ]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <TypeDialog type={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('agenda.settings.types.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('agenda.settings.types.deleteDescription')}
        confirmLabel={t('agenda.settings.delete')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: (result) => {
              toast.success(result.deactivated ? t('agenda.settings.types.deactivated') : t('agenda.settings.types.deleted'));
              setDeleting(null);
            },
            onError: (error) => toast.error(t('agenda.settings.saveError'), errorMessage(error)),
          })
        }
      />
    </Card>
  );
}

function TypeDialog({ type, onClose }: { type: AgendaAppointmentTypeDto | 'new' | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const save = useSaveType();
  const formId = useId();
  const [draft, setDraft] = useState<TypeDraft>({ name: '', kind: 'consultation', duration: '60', requiresConfirmation: true, active: true });
  const [errors, setErrors] = useState<Partial<Record<'name' | 'duration', string>>>({});

  useEffect(() => {
    if (!type) return;
    setErrors({});
    setDraft(
      type === 'new'
        ? { name: '', kind: 'consultation', duration: '60', requiresConfirmation: true, active: true }
        : { name: type.name, kind: type.kind, duration: String(type.defaultDurationMin), requiresConfirmation: type.requiresConfirmation, active: type.active },
    );
  }, [type]);

  const submit = () => {
    const duration = Number(draft.duration);
    const found: typeof errors = {};
    if (draft.name.trim().length < 2) found.name = t('agenda.form.required');
    if (!Number.isInteger(duration) || duration < 5 || duration > 1440) found.duration = t('agenda.form.invalidTime');
    setErrors(found);
    if (Object.keys(found).length > 0 || !type) return;
    const body = { name: draft.name.trim(), kind: draft.kind, defaultDurationMin: duration, requiresConfirmation: draft.requiresConfirmation, active: draft.active };
    save.mutate(
      { id: type === 'new' ? null : type.id, body },
      {
        onSuccess: () => {
          toast.success(t('agenda.settings.types.saved'));
          onClose();
        },
        onError: (error) => {
          const fields = isApiError(error) ? error.fieldErrors : {};
          if (fields.name || fields.defaultDurationMin) setErrors({ name: fields.name, duration: fields.defaultDurationMin });
          else toast.error(t('agenda.settings.saveError'), errorMessage(error));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(type)}
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title={type === 'new' ? t('agenda.settings.types.new') : t('agenda.settings.types.edit')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {t('agenda.settings.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          label={t('agenda.settings.types.name')}
          placeholder={t('agenda.settings.types.namePlaceholder')}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          error={errors.name}
          maxLength={80}
          required
          autoFocus
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('agenda.settings.types.kind')}
            options={AGENDA_APPOINTMENT_KINDS.map((kind) => ({ value: kind, label: t(`agenda.kind.${kind}`) }))}
            value={draft.kind}
            onChange={(event) => setDraft({ ...draft, kind: event.target.value as AgendaAppointmentKind })}
          />
          <Input
            type="number"
            inputMode="numeric"
            min={5}
            max={1440}
            step={5}
            label={t('agenda.settings.types.duration')}
            value={draft.duration}
            onChange={(event) => setDraft({ ...draft, duration: event.target.value })}
            error={errors.duration}
          />
        </div>
        <Switch
          label={t('agenda.settings.types.requiresConfirmation')}
          description={t('agenda.settings.types.requiresConfirmationHint')}
          checked={draft.requiresConfirmation}
          onCheckedChange={(checked) => setDraft({ ...draft, requiresConfirmation: checked })}
        />
        <Switch
          label={t('agenda.settings.types.active')}
          description={t('agenda.settings.types.activeHint')}
          checked={draft.active}
          onCheckedChange={(checked) => setDraft({ ...draft, active: checked })}
        />
      </form>
    </Dialog>
  );
}

// ================================================================= locations

interface LocationDraft {
  name: string;
  address: string;
  kind: AgendaLocationKind;
  active: boolean;
}

export function LocationsCard() {
  const t = useT();
  const toast = useToast();
  const { can } = useAuth();
  const canManage = can('agenda.manage');
  const query = useLocations(true);
  const remove = useDeleteLocation();
  const [editing, setEditing] = useState<AgendaLocationDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AgendaLocationDto | null>(null);

  return (
    <Card as="section" padding="lg" aria-labelledby="agenda-locations-title">
      <CardTitle
        id="agenda-locations-title"
        title={t('agenda.settings.locations.title')}
        description={t('agenda.settings.locations.description')}
        action={
          canManage ? (
            <Button size="sm" variant="secondary" leftIcon={Plus} onClick={() => setEditing('new')}>
              {t('agenda.settings.locations.new')}
            </Button>
          ) : null
        }
      />
      {query.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.items.length === 0 ? (
        <EmptyState compact title={t('agenda.settings.locations.empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {query.data.items.map((location) => (
            <li key={location.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className={cn('truncate text-[0.9375rem] font-semibold', location.active ? 'text-text' : 'text-text-muted')}>{location.name}</p>
                <p className="truncate text-[0.8125rem] text-text-muted">
                  {[t(`agenda.settings.locations.kind.${location.kind}`), location.address].filter(Boolean).join(' · ')}
                </p>
              </div>
              {!location.active ? <Badge size="sm">{t('agenda.settings.types.inactive')}</Badge> : null}
              {canManage ? (
                <ActionsMenu
                  label={t('agenda.settings.actions', { name: location.name })}
                  items={[
                    { id: 'edit', label: t('agenda.settings.edit'), icon: Pencil, onSelect: () => setEditing(location) },
                    { id: 'delete', label: t('agenda.settings.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(location) },
                  ]}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <LocationDialog location={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('agenda.settings.locations.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('agenda.settings.locations.deleteDescription')}
        confirmLabel={t('agenda.settings.delete')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: (result) => {
              toast.success(result.deactivated ? t('agenda.settings.locations.deactivated') : t('agenda.settings.locations.deleted'));
              setDeleting(null);
            },
            onError: (error) => toast.error(t('agenda.settings.saveError'), errorMessage(error)),
          })
        }
      />
    </Card>
  );
}

function LocationDialog({ location, onClose }: { location: AgendaLocationDto | 'new' | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const save = useSaveLocation();
  const formId = useId();
  const [draft, setDraft] = useState<LocationDraft>({ name: '', address: '', kind: 'clinic', active: true });
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!location) return;
    setError(undefined);
    setDraft(
      location === 'new'
        ? { name: '', address: '', kind: 'clinic', active: true }
        : { name: location.name, address: location.address ?? '', kind: location.kind, active: location.active },
    );
  }, [location]);

  const submit = () => {
    if (draft.name.trim().length < 2) {
      setError(t('agenda.form.required'));
      return;
    }
    if (!location) return;
    const body = { name: draft.name.trim(), address: draft.address.trim() || null, kind: draft.kind, active: draft.active };
    save.mutate(
      { id: location === 'new' ? null : location.id, body },
      {
        onSuccess: () => {
          toast.success(t('agenda.settings.locations.saved'));
          onClose();
        },
        onError: (err) => {
          const fields = isApiError(err) ? err.fieldErrors : {};
          if (fields.name) setError(fields.name);
          else toast.error(t('agenda.settings.saveError'), errorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(location)}
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title={location === 'new' ? t('agenda.settings.locations.new') : t('agenda.settings.locations.edit')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {t('agenda.settings.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          label={t('agenda.settings.locations.name')}
          placeholder={t('agenda.settings.locations.namePlaceholder')}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          error={error}
          maxLength={120}
          required
          autoFocus
        />
        <Textarea
          label={t('agenda.settings.locations.address')}
          value={draft.address}
          onChange={(event) => setDraft({ ...draft, address: event.target.value })}
          rows={2}
          maxLength={300}
          optional
        />
        <Select
          label={t('agenda.settings.locations.kind')}
          options={AGENDA_LOCATION_KINDS.map((kind) => ({ value: kind, label: t(`agenda.settings.locations.kind.${kind}`) }))}
          value={draft.kind}
          onChange={(event) => setDraft({ ...draft, kind: event.target.value as AgendaLocationKind })}
        />
        <Switch label={t('agenda.settings.locations.active')} checked={draft.active} onCheckedChange={(checked) => setDraft({ ...draft, active: checked })} />
      </form>
    </Dialog>
  );
}
