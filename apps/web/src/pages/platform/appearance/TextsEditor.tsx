import { MODULE_CATALOG, type ThemeConfig, isModuleKey } from '@jornada/shared';
import { RotateCcw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { listKnownI18nKeys, useT } from '@/core/i18n';
import { Badge, Button, IconButton, Input, Switch, Textarea, useDebouncedValue } from '@/core/ui';
import { webModules } from '@/modules';
import { editableTextKeys, filterTexts, setCopy } from './draft';
import { EditorSection, type SectionProps } from './sections';

const PAGE = 40;

function placeholders(text: string): string[] {
  return [...new Set(text.match(/\{\w+\}/g) ?? [])];
}

/** “Textos”: every known text (core, modules, server messages) with its default and an override field. */
export function TextsEditor({ draft, errors, onChange }: SectionProps) {
  const t = useT();
  const all = useMemo(() => editableTextKeys(listKnownI18nKeys(webModules)), []);
  const [search, setSearch] = useState('');
  const query = useDebouncedValue(search, 150);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const items = useMemo(() => filterTexts(all, draft.copy, query, onlyChanged), [all, draft.copy, query, onlyChanged]);
  const changedCount = Object.keys(draft.copy).length;
  const visible = items.slice(0, limit);

  const update = (key: string, value: string) => onChange(setCopy(draft, key, value));
  const clearAll = () => onChange({ ...draft, copy: {} } satisfies ThemeConfig);

  return (
    <EditorSection
      title={t('platform.theme.section.texts')}
      description={t('platform.theme.texts.description')}
      aside={
        changedCount > 0 ? (
          <Button size="sm" variant="ghost" leftIcon={RotateCcw} onClick={clearAll}>
            {t('platform.theme.texts.clearAll')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          className="sm:flex-1"
          type="search"
          leftIcon={Search}
          aria-label={t('platform.theme.texts.search')}
          placeholder={t('platform.theme.texts.search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(PAGE);
          }}
        />
        <Switch
          label={t('platform.theme.texts.onlyChanged', { count: changedCount })}
          checked={onlyChanged}
          onCheckedChange={(checked) => {
            setOnlyChanged(checked);
            setLimit(PAGE);
          }}
        />
      </div>
      <p className="text-[0.8125rem] text-text-muted" aria-live="polite">
        {t.plural('platform.theme.texts.count', items.length)}
      </p>

      {items.length === 0 ? (
        <p className="rounded-input bg-surface-muted px-4 py-6 text-center text-sm text-text-muted">{t('platform.theme.texts.empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-input border border-border">
          {visible.map((item) => {
            const override = draft.copy[item.key];
            const vars = placeholders(item.defaultText);
            const long = item.defaultText.length > 70;
            const label = (
              <span className="flex flex-wrap items-center gap-2">
                <code className="break-all font-mono text-[0.75rem] font-semibold">{item.key}</code>
                {item.source !== 'core' && isModuleKey(item.source) ? (
                  <Badge size="sm" tone="neutral">
                    {MODULE_CATALOG[item.source].name}
                  </Badge>
                ) : null}
                {override !== undefined ? (
                  <Badge size="sm" tone="accent">
                    {t('platform.theme.texts.changed')}
                  </Badge>
                ) : null}
              </span>
            );
            const hint = (
              <>
                <span className="block">
                  {t('platform.theme.texts.default')}: {item.defaultText || t('platform.theme.texts.noDefault')}
                </span>
                {vars.length > 0 ? <span className="block">{t('platform.theme.texts.vars', { vars: vars.join(' ') })}</span> : null}
              </>
            );
            const error = errors[`copy.${item.key}`];
            return (
              <li key={item.key} className="flex items-start gap-2 px-4 py-3.5">
                {long ? (
                  <Textarea
                    className="min-w-0 flex-1"
                    label={label}
                    hint={hint}
                    rows={3}
                    placeholder={item.defaultText}
                    value={override ?? ''}
                    onChange={(e) => update(item.key, e.target.value)}
                    error={error}
                    maxLength={2000}
                  />
                ) : (
                  <Input
                    className="min-w-0 flex-1"
                    label={label}
                    hint={hint}
                    placeholder={item.defaultText}
                    value={override ?? ''}
                    onChange={(e) => update(item.key, e.target.value)}
                    error={error}
                    maxLength={2000}
                  />
                )}
                {override !== undefined ? (
                  <IconButton
                    icon={RotateCcw}
                    aria-label={t('platform.theme.texts.reset', { key: item.key })}
                    variant="ghost"
                    size="sm"
                    className="mt-7"
                    onClick={() => update(item.key, '')}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {items.length > limit ? (
        <Button variant="secondary" className="self-center" onClick={() => setLimit((l) => l + PAGE * 2)}>
          {t('platform.theme.texts.showMore', { count: items.length - limit })}
        </Button>
      ) : null}
    </EditorSection>
  );
}
