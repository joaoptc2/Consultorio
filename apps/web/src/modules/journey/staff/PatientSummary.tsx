/**
 * Slot `patient.summary` (prototype 7, right column “PACIENTE”): Procedimento · Cirurgião /
 * Cirurgia / Fase / Pendência (accent). `compact` renders one line (“Mastopexia com prótese ·
 * Dr. Samir”) for headers. Also the `patient.header.badges` phase pill.
 * Rendered by the core and by other modules (chat, agenda): it fetches its own data, renders
 * nothing for users without `journey.cases.read`, and never throws.
 */
import type { JourneyPatientSummaryDto } from '@jornada/shared';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useTimezone } from '@/core/tenant';
import { Skeleton } from '@/core/ui';
import { staffPatientJourneyPath } from '../api';
import { PhaseBadge } from '../components/PhaseBadge';
import { usePatientSummary } from '../hooks/staff';
import { formatSurgeryDateTime, shortDoctorName } from '../lib/format';
import { summaryPhaseText } from '../lib/tones';

export interface PatientSummaryProps {
  patientId: string;
  compact?: boolean;
}

/** “Mastopexia com prótese · Dr. Samir” */
export function procedureLine(summary: Pick<JourneyPatientSummaryDto, 'procedureName' | 'surgeonName'>): string {
  const surgeon = shortDoctorName(summary.surgeonName);
  return surgeon ? `${summary.procedureName} · ${surgeon}` : summary.procedureName;
}

export function PatientSummarySlot({ patientId, compact = false }: PatientSummaryProps) {
  const { can } = useAuth();
  if (!patientId || !can('journey.cases.read')) return null;
  return compact ? <CompactSummary patientId={patientId} /> : <FullSummary patientId={patientId} />;
}

function CompactSummary({ patientId }: { patientId: string }) {
  const query = usePatientSummary(patientId);
  if (query.isPending) return <Skeleton className="inline-block h-4 w-48 align-middle" />;
  const summary = query.data?.summary;
  if (!summary) return null;
  return <span className="text-[0.875rem] text-text-muted">{procedureLine(summary)}</span>;
}

type RowTone = 'default' | 'muted' | 'accent';

/** One text colour per tone: `cn` does not merge Tailwind classes, so colours must never be stacked. */
const ROW_TONE: Record<RowTone, string> = {
  default: 'text-text',
  muted: 'text-text-muted',
  accent: 'text-accent-ink',
};

function Row({ label, children, tone = 'default' }: { label: string; children: ReactNode; tone?: RowTone }) {
  return (
    <div>
      <dt className="text-[0.875rem] text-text-muted">{label}</dt>
      <dd data-tone={tone} className={cn('mt-0.5 text-[0.9375rem] font-semibold leading-snug', ROW_TONE[tone])}>
        {children}
      </dd>
    </div>
  );
}

function FullSummary({ patientId }: { patientId: string }) {
  const t = useT();
  const tz = useTimezone();
  const { can } = useAuth();
  const query = usePatientSummary(patientId);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3.5" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-4 w-48" />
          </div>
        ))}
      </div>
    );
  }
  if (query.isError) return <p className="text-sm text-text-muted">{t('journey.summary.error')}</p>;

  const summary = query.data.summary;
  if (!summary) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[0.9375rem] text-text-muted">{t('journey.summary.none')}</p>
        {can('journey.cases.manage') ? (
          <Link to={staffPatientJourneyPath(patientId)} className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-text underline-offset-2 hover:underline">
            {t('journey.summary.create')}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    );
  }

  const phase = summaryPhaseText(summary.phase);
  return (
    <dl className="flex flex-col gap-3">
      <Row label={t('journey.summary.procedure')}>{procedureLine(summary)}</Row>
      <Row label={t('journey.summary.surgery')} tone={summary.surgeryAt ? 'default' : 'muted'}>
        {summary.surgeryAt ? formatSurgeryDateTime(summary.surgeryAt, tz) : t('journey.toBeDefined')}
      </Row>
      <Row label={t('journey.summary.phase')}>{t(phase.key, phase.vars)}</Row>
      {summary.pendingLabel ? (
        <Row label={t('journey.summary.pending')} tone="accent">
          {summary.pendingLabel}
        </Row>
      ) : null}
    </dl>
  );
}

/** Slot `patient.header.badges`: current phase pill next to the patient name. */
export function PatientPhaseBadgeSlot({ patientId }: { patientId: string }) {
  const { can } = useAuth();
  if (!patientId || !can('journey.cases.read')) return null;
  return <PhaseBadgeInner patientId={patientId} />;
}

function PhaseBadgeInner({ patientId }: { patientId: string }) {
  const query = usePatientSummary(patientId);
  const summary = query.data?.summary;
  if (!summary) return null;
  return <PhaseBadge phase={summary.phase} size="sm" />;
}
