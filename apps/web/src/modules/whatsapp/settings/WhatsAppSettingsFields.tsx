import type { WhatsAppSettings } from '@jornada/shared';
import { type ReactNode, useRef, useState } from 'react';
import { useT } from '@/core/i18n';
import { Card, Input, SegmentedControl, Switch, Textarea } from '@/core/ui';
import { parseKeywords } from '../lib/format';
import { DEFAULT_UNKNOWN_AUTO_REPLY, type WhatsAppSettingsErrors, errorUnder } from './draft';

export interface WhatsAppSettingsFieldsProps {
  value: WhatsAppSettings;
  onChange: (value: WhatsAppSettings) => void;
  errors?: WhatsAppSettingsErrors;
  disabled?: boolean;
  /** Platform panel: plain sections instead of cards. */
  plain?: boolean;
}

function Section({ title, description, children, plain }: { title: string; description?: string; children: ReactNode; plain?: boolean }) {
  const body = (
    <>
      <h3 className="text-base font-bold leading-snug">{title}</h3>
      {description ? <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{description}</p> : null}
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </>
  );
  if (plain) return <section className="border-t border-border pt-5 first:border-t-0 first:pt-0">{body}</section>;
  return (
    <Card as="section" padding="lg">
      {body}
    </Card>
  );
}

type BooleanKey = {
  [K in keyof WhatsAppSettings]: WhatsAppSettings[K] extends boolean ? K : never;
}[keyof WhatsAppSettings];

/**
 * Comma-separated keywords with a local text state (so typing “PARAR, ” is not reformatted while
 * the admin types); the parsed list is sent up on every change.
 */
function KeywordsInput({ value, onChange, error, disabled }: { value: string[]; onChange(v: string[]): void; error?: string; disabled?: boolean }) {
  const t = useT();
  const [text, setText] = useState(() => value.join(', '));
  const lastSent = useRef(value);
  // External change (discard, reload): show the new list.
  if (lastSent.current !== value && JSON.stringify(parseKeywords(text)) !== JSON.stringify(value)) {
    lastSent.current = value;
    setText(value.join(', '));
  }
  return (
    <Input
      label={t('whatsapp.settings.optOutKeywords')}
      hint={t('whatsapp.settings.optOutKeywords.hint')}
      value={text}
      maxLength={330}
      error={error}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const next = parseKeywords(e.target.value);
        lastSent.current = next;
        onChange(next);
      }}
      onBlur={() => setText(parseKeywords(text).join(', '))}
    />
  );
}

/**
 * Clinic-editable WhatsApp settings (`whatsapp.settings.<key>` labels): how replies and notices go
 * out, reminders by approved template, consent/opt-out words and unknown numbers. Controlled: the
 * parent owns the draft and saving.
 */
export function WhatsAppSettingsFields({ value, onChange, errors = {}, disabled, plain }: WhatsAppSettingsFieldsProps) {
  const t = useT();
  const lastAutoReply = useRef(value.unknownContactAutoReply ?? DEFAULT_UNKNOWN_AUTO_REPLY);
  if (value.unknownContactAutoReply) lastAutoReply.current = value.unknownContactAutoReply;

  const set = <K extends keyof WhatsAppSettings>(key: K, v: WhatsAppSettings[K]) => onChange({ ...value, [key]: v });

  const toggle = (key: BooleanKey) => (
    <Switch
      key={key}
      checked={value[key]}
      disabled={disabled}
      onCheckedChange={(checked) => set(key, checked)}
      label={t(`whatsapp.settings.${key}`)}
      description={t(`whatsapp.settings.${key}.hint`)}
    />
  );

  const autoReplyOn = value.unknownContactAutoReply !== null;

  return (
    <div className="flex flex-col gap-5">
      <Section plain={plain} title={t('whatsapp.settings.section.replies')} description={t('whatsapp.settings.section.repliesHint')}>
        {toggle('staffRepliesViaWhatsapp')}
        {toggle('alsoPushInApp')}
        {toggle('inboundMedia')}
      </Section>

      <Section plain={plain} title={t('whatsapp.settings.section.templates')} description={t('whatsapp.settings.section.templatesHint')}>
        {toggle('appointmentReminders')}
        {toggle('journeyReminders')}
        {toggle('inviteViaWhatsapp')}
      </Section>

      <Section plain={plain} title={t('whatsapp.settings.section.consent')} description={t('whatsapp.settings.section.consentHint')}>
        <KeywordsInput value={value.optOutKeywords} onChange={(v) => set('optOutKeywords', v)} error={errorUnder(errors, 'optOutKeywords')} disabled={disabled} />
        <Input
          label={t('whatsapp.settings.optInTextVersion')}
          hint={t('whatsapp.settings.optInTextVersion.hint')}
          value={value.optInTextVersion}
          maxLength={20}
          error={errors.optInTextVersion}
          disabled={disabled}
          className="sm:max-w-xs"
          onChange={(e) => set('optInTextVersion', e.target.value)}
        />
      </Section>

      <Section plain={plain} title={t('whatsapp.settings.section.unknown')} description={t('whatsapp.settings.section.unknownHint')}>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">
            {t('whatsapp.settings.unknownContactPolicy')}
          </span>
          <SegmentedControl
            aria-label={t('whatsapp.settings.unknownContactPolicy')}
            size="md"
            className="self-start [&>button]:whitespace-nowrap"
            value={value.unknownContactPolicy}
            onChange={(v) => !disabled && set('unknownContactPolicy', v)}
            options={[
              { value: 'queue', label: t('whatsapp.settings.unknownContactPolicy.queue') },
              { value: 'ignore', label: t('whatsapp.settings.unknownContactPolicy.ignore') },
            ]}
          />
          <p className="text-[0.8125rem] leading-relaxed text-text-muted">
            {value.unknownContactPolicy === 'queue'
              ? t('whatsapp.settings.unknownContactPolicy.queueHint')
              : t('whatsapp.settings.unknownContactPolicy.ignoreHint')}
          </p>
        </div>
        <Switch
          checked={autoReplyOn}
          disabled={disabled}
          onCheckedChange={(checked) => set('unknownContactAutoReply', checked ? lastAutoReply.current : null)}
          label={t('whatsapp.settings.unknownContactAutoReply')}
          description={t('whatsapp.settings.unknownContactAutoReply.hint')}
        />
        {autoReplyOn ? (
          <Textarea
            label={t('whatsapp.settings.unknownContactAutoReply.text')}
            value={value.unknownContactAutoReply ?? ''}
            rows={3}
            maxLength={500}
            error={errors.unknownContactAutoReply}
            disabled={disabled}
            onChange={(e) => set('unknownContactAutoReply', e.target.value)}
          />
        ) : null}
      </Section>
    </div>
  );
}
