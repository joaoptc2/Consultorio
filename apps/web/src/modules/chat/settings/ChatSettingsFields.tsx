import { CHAT_DEFAULT_AUTO_REPLY, type ChatSettings } from '@jornada/shared';
import { ChevronLeft } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Card, Checkbox, Input, Switch, Textarea } from '@/core/ui';
import { businessHoursLabel, renderAutoReply, teamInitials } from '../lib/format';
import { BusinessHoursEditor } from './BusinessHoursEditor';
import { type ChatSettingsErrors, DEFAULT_WHATSAPP_NOTICE, NOTIFY_ROLE_OPTIONS, errorUnder, toggleRole } from './draft';

export interface ChatSettingsFieldsProps {
  value: ChatSettings;
  onChange: (value: ChatSettings) => void;
  errors?: ChatSettingsErrors;
  /** Clinic name for the automatic team name/initials (unknown in the platform panel). */
  clinicName?: string;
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

/** Mini patient header (prototype 3) previewing team name, initials and hours. */
function HeaderPreview({ name, initials, hours, notice }: { name: string; initials: string; hours: string; notice: string | null }) {
  const t = useT();
  return (
    <figure className="overflow-hidden rounded-input border border-border" aria-label={t('chat.settings.preview')}>
      <div className="flex items-center gap-3 bg-primary px-4 py-3.5 text-primary-fg">
        <ChevronLeft className="size-5 shrink-0 opacity-90" aria-hidden="true" />
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-bold text-text">{initials}</span>
        <span className="min-w-0">
          <span className="block truncate text-[0.9375rem] font-bold leading-snug">{name}</span>
          <span className="block truncate text-[0.8125rem] leading-snug text-primary-fg/70">{hours || t('chat.settings.hours.noLabel')}</span>
        </span>
      </div>
      {notice ? <p className="truncate bg-success-soft px-4 py-2 text-[0.8125rem] text-success-ink">{notice}</p> : null}
      <figcaption className="sr-only">{t('chat.settings.preview')}</figcaption>
    </figure>
  );
}

/**
 * Editable chat settings (team identity, opening hours, out-of-hours auto reply, WhatsApp notice,
 * attachments and who is notified). Controlled: the parent owns the draft and saving.
 */
export function ChatSettingsFields({ value, onChange, errors = {}, clinicName, disabled, plain }: ChatSettingsFieldsProps) {
  const t = useT();
  const lastAutoReply = useRef(value.outOfHoursAutoReply ?? CHAT_DEFAULT_AUTO_REPLY);
  const lastNotice = useRef(value.whatsappNotice ?? DEFAULT_WHATSAPP_NOTICE);
  if (value.outOfHoursAutoReply) lastAutoReply.current = value.outOfHoursAutoReply;
  if (value.whatsappNotice) lastNotice.current = value.whatsappNotice;

  const set = <K extends keyof ChatSettings>(key: K, v: ChatSettings[K]) => onChange({ ...value, [key]: v });

  const autoName = clinicName ? t('chat.team.fallbackName', { clinic: clinicName }) : t('chat.settings.team.autoName');
  const resolvedName = value.teamName.trim() || (clinicName ? autoName : t('chat.settings.team.previewName'));
  const resolvedInitials = value.teamInitials.trim() || teamInitials(clinicName ?? resolvedName) || '—';
  const generatedHours = businessHoursLabel(value.businessHours);
  const resolvedHours = value.businessHoursLabel.trim() || generatedHours;
  const autoReplyOn = value.outOfHoursAutoReply !== null;
  const noticeOn = value.whatsappNotice !== null;

  return (
    <div className={cn('flex flex-col', plain ? 'gap-5' : 'gap-5')}>
      <Section plain={plain} title={t('chat.settings.team.title')} description={t('chat.settings.team.description')}>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <Input
            label={t('chat.settings.team.name')}
            value={value.teamName}
            maxLength={60}
            placeholder={autoName}
            hint={t('chat.settings.team.nameHint')}
            error={errors.teamName}
            disabled={disabled}
            onChange={(e) => set('teamName', e.target.value)}
          />
          <Input
            label={t('chat.settings.team.initials')}
            value={value.teamInitials}
            maxLength={3}
            placeholder={clinicName ? teamInitials(clinicName) : 'FC'}
            error={errors.teamInitials}
            disabled={disabled}
            inputClassName="uppercase"
            onChange={(e) => set('teamInitials', e.target.value.toLocaleUpperCase('pt-BR'))}
          />
        </div>
        <HeaderPreview name={resolvedName} initials={resolvedInitials} hours={resolvedHours} notice={value.whatsappNotice} />
      </Section>

      <Section plain={plain} title={t('chat.settings.hours.title')} description={t('chat.settings.hours.description')}>
        <BusinessHoursEditor value={value.businessHours} onChange={(hours) => set('businessHours', hours)} errors={errors} disabled={disabled} />
        {errors.businessHours ? <p className="text-[0.8125rem] font-medium text-danger-ink">{errors.businessHours}</p> : null}
        <Input
          label={t('chat.settings.hours.label')}
          optional
          value={value.businessHoursLabel}
          maxLength={80}
          placeholder={generatedHours || t('chat.settings.hours.noLabel')}
          hint={t('chat.settings.hours.labelHint')}
          error={errors.businessHoursLabel}
          disabled={disabled}
          onChange={(e) => set('businessHoursLabel', e.target.value)}
        />
      </Section>

      <Section plain={plain} title={t('chat.settings.autoReply.title')} description={t('chat.settings.autoReply.description')}>
        <Switch
          label={t('chat.settings.autoReply.toggle')}
          description={t('chat.settings.autoReply.toggleHint')}
          checked={autoReplyOn}
          disabled={disabled}
          onCheckedChange={(on: boolean) => set('outOfHoursAutoReply', on ? lastAutoReply.current : null)}
        />
        {autoReplyOn ? (
          <>
            <Textarea
              label={t('chat.settings.autoReply.text')}
              value={value.outOfHoursAutoReply ?? ''}
              maxLength={1000}
              rows={4}
              hint={t('chat.settings.autoReply.textHint')}
              error={errors.outOfHoursAutoReply}
              disabled={disabled}
              onChange={(e) => set('outOfHoursAutoReply', e.target.value)}
            />
            {value.outOfHoursAutoReply?.trim() ? (
              <div className="rounded-input bg-bg p-4">
                <p className="mb-1.5 px-1 text-[0.8125rem] font-semibold text-text-muted">{resolvedName}</p>
                <p className="max-w-[85%] whitespace-pre-wrap rounded-[min(1.125rem,var(--jr-radius-card))] rounded-bl-[min(0.25rem,var(--jr-radius-card))] border border-border bg-surface px-[0.9375rem] py-3 text-[0.9375rem] leading-5">
                  {renderAutoReply(value.outOfHoursAutoReply, { hours: resolvedHours, team: resolvedName })}
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section plain={plain} title={t('chat.settings.misc.title')}>
        <Switch
          label={t('chat.settings.notice.toggle')}
          description={t('chat.settings.notice.toggleHint')}
          checked={noticeOn}
          disabled={disabled}
          onCheckedChange={(on: boolean) => set('whatsappNotice', on ? lastNotice.current : null)}
        />
        {noticeOn ? (
          <Input
            label={t('chat.settings.notice.text')}
            value={value.whatsappNotice ?? ''}
            maxLength={200}
            error={errors.whatsappNotice}
            disabled={disabled}
            onChange={(e) => set('whatsappNotice', e.target.value)}
          />
        ) : null}
        <div className="border-t border-border pt-4">
          <Switch
            label={t('chat.settings.attachments.toggle')}
            description={t('chat.settings.attachments.hint')}
            checked={value.allowAttachments}
            disabled={disabled}
            onCheckedChange={(on: boolean) => set('allowAttachments', on)}
          />
        </div>
        <fieldset className="min-w-0 border-t border-border pt-4">
          <legend className="text-sm font-semibold">{t('chat.settings.notify.title')}</legend>
          <p className="mt-0.5 text-sm text-text-muted">{t('chat.settings.notify.hint')}</p>
          <div className="mt-3 flex flex-col gap-2.5">
            {NOTIFY_ROLE_OPTIONS.map((role) => (
              <Checkbox
                key={role}
                label={t(`chat.settings.notify.role.${role}`)}
                checked={value.notifyRoles.includes(role)}
                disabled={disabled}
                onChange={(e) => set('notifyRoles', toggleRole(value.notifyRoles, role, e.target.checked))}
              />
            ))}
          </div>
          {errorUnder(errors, 'notifyRoles') ? <p className="mt-2 text-[0.8125rem] font-medium text-danger-ink">{errorUnder(errors, 'notifyRoles')}</p> : null}
        </fieldset>
      </Section>
    </div>
  );
}
