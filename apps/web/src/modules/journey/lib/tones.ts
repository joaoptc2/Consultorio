/**
 * Maps journey tones and statuses (API values) to UI-kit tones (theme tokens) and i18n keys.
 */
import type { JourneyExamStatus, JourneyPhase, JourneyStageStatus, JourneyTone } from '@jornada/shared';
import type { BadgeTone } from '@/core/ui';
import type { TimelineStatus } from '@/core/ui';

const BADGE_TONES: Record<JourneyTone, BadgeTone> = {
  neutral: 'neutral',
  accent: 'accent',
  success: 'success',
  info: 'info',
  warning: 'warning',
  danger: 'danger',
};

/** Phase tone → Badge tone (unknown values fall back to neutral). */
export function badgeTone(tone: JourneyTone | string | null | undefined): BadgeTone {
  return (tone && BADGE_TONES[tone as JourneyTone]) || 'neutral';
}

const EXAM_TONES: Record<JourneyExamStatus, BadgeTone> = {
  pending: 'neutral',
  submitted: 'info',
  approved: 'success',
  rejected: 'danger',
};

export function examStatusTone(status: JourneyExamStatus): BadgeTone {
  return EXAM_TONES[status] ?? 'neutral';
}

/** Stage status → core Timeline status (skipped stages look like upcoming ones). */
export function timelineStatus(status: JourneyStageStatus): TimelineStatus {
  if (status === 'done') return 'done';
  if (status === 'current') return 'current';
  return 'upcoming';
}

/**
 * i18n key + vars of the “Fase” line of the `patient.summary` slot (prototype “Pré-operatório”):
 * the broad phase, since the pending item has its own line.
 */
export function summaryPhaseText(phase: Pick<JourneyPhase, 'key' | 'postOpDay'>): { key: string; vars?: Record<string, number> } {
  switch (phase.key) {
    case 'evaluation':
      return { key: 'journey.summary.phase.evaluation' };
    case 'pre_pending':
    case 'pre_ready':
    case 'pre_no_date':
      return { key: 'journey.summary.phase.pre' };
    case 'surgery_day':
      return { key: 'journey.summary.phase.surgeryDay' };
    case 'post':
      return phase.postOpDay && phase.postOpDay > 0
        ? { key: 'journey.summary.phase.postDay', vars: { day: phase.postOpDay } }
        : { key: 'journey.summary.phase.post' };
    case 'completed':
      return { key: 'journey.summary.phase.completed' };
    case 'cancelled':
      return { key: 'journey.summary.phase.cancelled' };
    default:
      return { key: 'journey.summary.phase.pre' };
  }
}
