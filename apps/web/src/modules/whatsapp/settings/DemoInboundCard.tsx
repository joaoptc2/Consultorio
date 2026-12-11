import { MessageSquarePlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, Card, Input, SegmentedControl, Textarea, buttonClasses, useToast } from '@/core/ui';
import { PatientSearch, type PickedPatient } from '../components/PatientSearch';
import { useDemoInbound } from '../hooks/queries';
import { UNMATCHED_PATH } from '../api';

type Target = 'patient' | 'unknown';

/**
 * “Simular mensagem recebida” (demo accounts only): queues a fake inbound WhatsApp message from a
 * patient (→ her conversation) or from any number (→ unmatched queue), processed like a real
 * webhook delivery.
 */
export function DemoInboundCard() {
  const t = useT();
  const toast = useToast();
  const simulate = useDemoInbound();
  const [target, setTarget] = useState<Target>('patient');
  const [patient, setPatient] = useState<PickedPatient | null>(null);
  const [phone, setPhone] = useState('');
  const [profileName, setProfileName] = useState('');
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<{ patient?: string; phone?: string; text?: string }>({});
  const [last, setLast] = useState<Target | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (target === 'patient' && !patient) next.patient = t('whatsapp.demo.pickPatient');
    if (target === 'unknown' && phone.replace(/\D/g, '').length < 10) next.phone = t('whatsapp.demo.phoneInvalid');
    if (!text.trim()) next.text = t('whatsapp.demo.textRequired');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    try {
      await simulate.mutateAsync(
        target === 'patient'
          ? { patientId: patient!.id, text: text.trim() }
          : { phone: phone.trim(), text: text.trim(), ...(profileName.trim() ? { profileName: profileName.trim() } : {}) },
      );
      setText('');
      setLast(target);
      toast.success(t('whatsapp.demo.sent'), target === 'patient' ? t('whatsapp.demo.sentPatient') : t('whatsapp.demo.sentUnknown'));
    } catch (error) {
      toast.error(t('whatsapp.demo.error'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-4" aria-labelledby="wa-demo-title">
      <div>
        <h3 id="wa-demo-title" className="flex items-center gap-2 text-base font-bold leading-snug">
          <MessageSquarePlus className="size-[1.125rem] text-text-muted" aria-hidden="true" />
          {t('whatsapp.demo.title')}
        </h3>
        <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{t('whatsapp.demo.description')}</p>
      </div>
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <SegmentedControl
          aria-label={t('whatsapp.demo.from')}
          size="md"
          className="self-start [&>button]:whitespace-nowrap"
          value={target}
          onChange={(v) => {
            setTarget(v);
            setErrors({});
          }}
          options={[
            { value: 'patient', label: t('whatsapp.demo.fromPatient') },
            { value: 'unknown', label: t('whatsapp.demo.fromUnknown') },
          ]}
        />
        {target === 'patient' ? (
          <div className="flex flex-col gap-1">
            <PatientSearch value={patient} onChange={setPatient} disabled={simulate.isPending} />
            {patient ? <p className="text-[0.8125rem] text-text-muted">{t('whatsapp.demo.selected', { name: patient.name })}</p> : null}
            {errors.patient ? <p className="text-[0.8125rem] font-medium text-danger-ink">{errors.patient}</p> : null}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('whatsapp.demo.phone')}
              placeholder="+55 11 98888-7777"
              inputMode="tel"
              value={phone}
              error={errors.phone}
              disabled={simulate.isPending}
              onChange={(e) => setPhone(e.target.value)}
            />
            <Input
              label={t('whatsapp.demo.profileName')}
              optional
              value={profileName}
              maxLength={80}
              disabled={simulate.isPending}
              onChange={(e) => setProfileName(e.target.value)}
            />
          </div>
        )}
        <Textarea
          label={t('whatsapp.demo.text')}
          placeholder={t('whatsapp.demo.textPlaceholder')}
          value={text}
          rows={2}
          maxLength={1000}
          error={errors.text}
          disabled={simulate.isPending}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {last ? (
            <Link to={last === 'patient' ? '/painel/mensagens' : UNMATCHED_PATH} className={buttonClasses({ variant: 'ghost', size: 'md' })}>
              {last === 'patient' ? t('whatsapp.demo.openInbox') : t('whatsapp.demo.openUnmatched')}
            </Link>
          ) : null}
          <Button type="submit" loading={simulate.isPending}>
            {t('whatsapp.demo.submit')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
