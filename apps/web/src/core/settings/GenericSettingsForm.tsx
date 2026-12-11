import { RotateCcw } from 'lucide-react';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input, Switch, Textarea } from '../ui/form';
import {
  type SettingsDraft,
  type SettingsFieldDescriptor,
  type SettingsValues,
  describeSettingsFields,
  diffSettings,
  humanizeKey,
  parseDraft,
  stableStringify,
  toDraft,
} from './fields';

export interface GenericSettingsFormProps {
  /** Module key — labels come from i18n `<moduleKey>.settings.<field>` (+ `.hint`) when present. */
  moduleKey: string;
  /** Current (saved) values. */
  values: SettingsValues;
  /** Defaults (enables “Restaurar padrões” and type inference for null values). */
  defaults?: SettingsValues;
  /** Restrict/order the fields (e.g. clinic-editable keys). Default: every key. */
  keys?: readonly string[];
  /** Receives only the changed keys. The draft is kept until `values` change (errors shown by the caller). */
  onSubmit: (patch: SettingsValues) => Promise<void> | void;
  /** Field errors from the server (key → message). */
  serverErrors?: Record<string, string>;
  submitting?: boolean;
  readOnly?: boolean;
  /** Extra badge per field (e.g. “Editável pela clínica”). */
  fieldBadge?: (key: string) => ReactNode;
  /** Shown when there are no fields. */
  emptyText?: string;
  className?: string;
}

function fieldLabel(t: ReturnType<typeof useT>, moduleKey: string, key: string): string {
  const i18nKey = `${moduleKey}.settings.${key}`;
  return t.has(i18nKey) ? t(i18nKey) : humanizeKey(key);
}

function fieldHint(t: ReturnType<typeof useT>, moduleKey: string, field: SettingsFieldDescriptor): string | undefined {
  const i18nKey = `${moduleKey}.settings.${field.key}.hint`;
  if (t.has(i18nKey)) return t(i18nKey);
  if (field.kind === 'json') return field.container === 'array' ? t('settings.form.jsonArrayHint') : t('settings.form.jsonObjectHint');
  if (field.nullable && field.kind !== 'boolean') return t('settings.form.nullableHint');
  return undefined;
}

/**
 * Generic editor for module settings (used when a module has no custom settings panel):
 * string → input (long text → textarea), number → number input, boolean → switch,
 * arrays/objects → JSON textarea with validation. Submits only the changed keys.
 */
export function GenericSettingsForm({
  moduleKey,
  values,
  defaults,
  keys,
  onSubmit,
  serverErrors,
  submitting = false,
  readOnly = false,
  fieldBadge,
  emptyText,
  className,
}: GenericSettingsFormProps) {
  const t = useT();
  const fields = useMemo(() => describeSettingsFields(values, defaults, keys), [values, defaults, keys]);
  const savedDraft = useMemo(() => toDraft(fields, values), [fields, values]);
  const [draft, setDraft] = useState<SettingsDraft>(savedDraft);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  // Re-sync when the saved values change (after a save / refetch).
  const [syncedFrom, setSyncedFrom] = useState(savedDraft);
  if (syncedFrom !== savedDraft) {
    setSyncedFrom(savedDraft);
    setDraft(savedDraft);
    setLocalErrors({});
  }

  const dirty = stableStringify(draft) !== stableStringify(savedDraft);
  const defaultsDraft = useMemo(() => (defaults ? toDraft(fields, { ...values, ...defaults }) : null), [defaults, fields, values]);
  const isDefault = defaultsDraft !== null && stableStringify(draft) === stableStringify(defaultsDraft);

  if (fields.length === 0) {
    return <p className={cn('rounded-input bg-surface-muted px-4 py-3 text-sm text-text-muted', className)}>{emptyText ?? t('settings.form.empty')}</p>;
  }

  const set = (key: string, value: string | boolean) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (localErrors[key]) setLocalErrors(({ [key]: _removed, ...rest }) => rest);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseDraft(fields, draft);
    setLocalErrors(parsed.errors);
    if (Object.keys(parsed.errors).length > 0) return;
    const patch = diffSettings(values, parsed.values);
    if (Object.keys(patch).length === 0) return;
    try {
      await onSubmit(patch);
    } catch {
      // The caller reports the failure (toast / serverErrors); the draft stays as typed.
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className={cn('flex flex-col gap-5', className)}>
      {fields.map((field) => {
        const label = fieldLabel(t, moduleKey, field.key);
        const hint = fieldHint(t, moduleKey, field);
        const error = localErrors[field.key] ?? serverErrors?.[field.key];
        const badge = fieldBadge?.(field.key);
        const labelNode = badge ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            {label}
            {badge}
          </span>
        ) : (
          label
        );
        const value = draft[field.key];
        if (field.kind === 'boolean') {
          return (
            <div key={field.key} className="flex flex-col gap-1">
              <Switch
                label={labelNode}
                description={hint}
                checked={value === true}
                onCheckedChange={(checked) => set(field.key, checked)}
                disabled={readOnly || submitting}
              />
              {error ? <p className="text-[0.8125rem] font-medium text-danger-ink">{error}</p> : null}
            </div>
          );
        }
        if (field.kind === 'json' || field.kind === 'text') {
          return (
            <Textarea
              key={field.key}
              label={labelNode}
              hint={hint}
              error={error}
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => set(field.key, e.target.value)}
              rows={field.kind === 'json' ? 6 : 4}
              spellCheck={field.kind !== 'json'}
              textareaClassName={field.kind === 'json' ? 'font-mono text-[0.8125rem]' : undefined}
              readOnly={readOnly}
              disabled={submitting}
            />
          );
        }
        return (
          <Input
            key={field.key}
            label={labelNode}
            hint={hint}
            error={error}
            type={field.kind === 'number' ? 'number' : 'text'}
            inputMode={field.kind === 'number' ? 'decimal' : undefined}
            step={field.kind === 'number' ? 'any' : undefined}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => set(field.key, e.target.value)}
            readOnly={readOnly}
            disabled={submitting}
          />
        );
      })}
      {!readOnly ? (
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          {dirty ? (
            <Badge tone="warning" size="sm" className="mr-auto">
              {t('settings.form.unsaved')}
            </Badge>
          ) : null}
          {defaultsDraft ? (
            <Button variant="ghost" leftIcon={RotateCcw} onClick={() => setDraft(defaultsDraft)} disabled={submitting || isDefault}>
              {t('settings.form.restoreDefaults')}
            </Button>
          ) : null}
          {dirty ? (
            <Button variant="secondary" onClick={() => setDraft(savedDraft)} disabled={submitting}>
              {t('settings.form.discard')}
            </Button>
          ) : null}
          <Button type="submit" loading={submitting} disabled={!dirty}>
            {t('common.save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
