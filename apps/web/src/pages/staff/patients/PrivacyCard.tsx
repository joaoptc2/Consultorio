import { ANONYMIZE_CONFIRMATION_WORD, type LegalDocumentKind, type PatientDto } from '@jornada/shared';
import { Download, ShieldCheck, UserX } from 'lucide-react';
import { useState } from 'react';
import { endpoints, errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { downloadJsonExport, useAnonymizePatient, usePatientConsents } from '@/core/privacy';
import { useTimezone } from '@/core/tenant';
import { Button, Card, CardHeader, Dialog, Input, Notice, useToast } from '@/core/ui';

const docLabel = (kind: LegalDocumentKind) => (kind === 'terms' ? 'legal.terms' : 'legal.privacy');

function AnonymizeDialog({ patient, onClose }: { patient: PatientDto; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const anonymize = useAnonymizePatient(patient.id);
  const [name, setName] = useState('');
  const [word, setWord] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim().length > 0 && word.trim() === ANONYMIZE_CONFIRMATION_WORD;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('patient.anonymize.title')}
      description={t('patient.anonymize.description')}
      footer={
        <Button
          variant="danger"
          disabled={!ready}
          loading={anonymize.isPending}
          onClick={async () => {
            setError(null);
            try {
              await anonymize.mutateAsync({ confirmName: name, confirmation: ANONYMIZE_CONFIRMATION_WORD });
              toast.success(t('patient.anonymize.done'));
              onClose();
            } catch (err) {
              setError(isApiError(err) && err.fieldErrors.confirmName ? err.fieldErrors.confirmName : errorMessage(err));
            }
          }}
        >
          {t('patient.anonymize.submit')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Input label={t('patient.anonymize.name', { name: patient.name })} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <Input label={t('patient.anonymize.word', { word: ANONYMIZE_CONFIRMATION_WORD })} value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
      </div>
    </Dialog>
  );
}

/** Patient record aside: consent evidence (LGPD) and, for the clinic admin, export / anonymization. */
export function PrivacyCard({ patient }: { patient: PatientDto }) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const { can } = useAuth();
  const consents = usePatientConsents(patient.id);
  const [exporting, setExporting] = useState(false);
  const [anonymizing, setAnonymizing] = useState(false);
  const state = consents.data;

  return (
    <Card padding="lg">
      <CardHeader title={t('patient.privacy.title')} />
      {patient.anonymizedAt ? (
        <Notice tone="neutral">{t('patient.privacy.anonymized', { date: formatDateTime(patient.anonymizedAt, tz) })}</Notice>
      ) : null}
      <p className="text-sm font-semibold">{t('patient.privacy.consents')}</p>
      {state && state.consents.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1.5 text-[0.8125rem] text-text-muted">
          {state.consents.map((c) => (
            <li key={c.id} className="flex items-start gap-1.5">
              <ShieldCheck className={c.revokedAt ? 'mt-0.5 size-4 shrink-0 text-text-muted' : 'mt-0.5 size-4 shrink-0 text-success-ink'} aria-hidden="true" />
              <span>
                {t('patient.privacy.consentLine', {
                  document: t(docLabel(c.documentKind)),
                  version: c.documentVersion,
                  date: formatDateTime(c.acceptedAt, tz),
                  channel: t(`patient.privacy.channel.${c.channel}`),
                })}
                {c.revokedAt ? ` · ${t('privacy.revokedAt', { date: formatDateTime(c.revokedAt, tz) })}` : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[0.8125rem] text-text-muted">{t('patient.privacy.noConsents')}</p>
      )}
      {state && state.pending.length > 0 && patient.status === 'active' ? (
        <p className="mt-2 text-[0.8125rem] text-warning-ink">
          {t('patient.privacy.pending', { documents: state.pending.map((k) => t(docLabel(k))).join(', ') })}
        </p>
      ) : null}
      {can('patients.privacy') ? (
        <div className="mt-5 flex flex-col gap-2.5 border-t border-border pt-5">
          <Button
            variant="secondary"
            leftIcon={Download}
            fullWidth
            loading={exporting}
            onClick={async () => {
              setExporting(true);
              try {
                await downloadJsonExport(endpoints.patients.export(patient.id));
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setExporting(false);
              }
            }}
          >
            {t('patient.privacy.export')}
          </Button>
          {patient.anonymizedAt ? null : (
            <Button variant="ghost" leftIcon={UserX} fullWidth className="text-danger-ink" onClick={() => setAnonymizing(true)}>
              {t('patient.privacy.anonymize')}
            </Button>
          )}
        </div>
      ) : null}
      {anonymizing ? <AnonymizeDialog patient={patient} onClose={() => setAnonymizing(false)} /> : null}
    </Card>
  );
}
