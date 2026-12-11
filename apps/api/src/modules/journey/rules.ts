/**
 * Pure journey rules (no I/O): phase badge, headline, "Para fazer agora", next step, pending label,
 * stage statuses and automatic case status. Every "per day" comparison uses the clinic time zone.
 */
import type {
  JourneyCaseStatusValue,
  JourneyExamStatus,
  JourneyExamsSummary,
  JourneyHeadline,
  JourneyPhase,
  JourneyProgress,
  JourneyStageKind,
  JourneyStageStatus,
  JourneyTaskKind,
  JourneyTaskPhase,
  JourneyTodoItem,
} from '@jornada/shared';
import { calendarDaysBetween, formatDayMonth, formatTime, localDayNumber } from './time.js';

export interface Clock {
  now: Date;
  timeZone: string;
}

export interface RuleCase {
  status: string;
  surgeryAt: Date | null;
  admissionTime: string | null;
  nextStepNote: string | null;
}

export interface RuleExam {
  id: string;
  order: number;
  name: string;
  instructions?: string | null;
  required: boolean;
  status: string;
}

export interface RuleTask {
  id: string;
  phase: string;
  order: number;
  kind: string;
  title: string;
  description: string | null;
  required: boolean;
  estimatedMinutes: number | null;
  dueAt: Date | null;
  completedAt: Date | null;
}

export interface RuleStage {
  id: string;
  order: number;
  kind: string;
  title: string;
  dueAt: Date | null;
  /** Date set by the team (its wall-clock time is meaningful, e.g. a return visit at 14:00). */
  manualDate?: boolean;
  status: string;
  statusLocked: boolean;
  completedAt: Date | null;
}

export const ACTIVE_STATUSES: readonly JourneyCaseStatusValue[] = ['evaluation', 'pre_op', 'surgery_scheduled', 'post_op'];
export const CLOSED_STATUSES: readonly JourneyCaseStatusValue[] = ['completed', 'cancelled'];

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

// ------------------------------------------------------------------------------------------------
// Text helpers (pt-BR)
// ------------------------------------------------------------------------------------------------

/** "a" · "a e b" · "a, b e c" */
export function joinNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** Lowercases the first letter unless the word looks like an acronym ("ECG" stays). */
export function lowerFirst(text: string): string {
  if (text.length === 0) return text;
  const second = text.charAt(1);
  if (second && second === second.toUpperCase() && second !== second.toLowerCase()) return text;
  return text.charAt(0).toLocaleLowerCase('pt-BR') + text.slice(1);
}

export function upperFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
}

/** "Hemograma e coagulograma" from ["Hemograma", "Coagulograma"]. */
export function namesSentence(names: readonly string[]): string {
  return upperFirst(joinNames(names.map(lowerFirst)));
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

// ------------------------------------------------------------------------------------------------
// Exams and tasks
// ------------------------------------------------------------------------------------------------

export function isExamToSend(status: string): boolean {
  return status === 'pending' || status === 'rejected';
}

function byOrder<T extends { order: number }>(a: T, b: T): number {
  return a.order - b.order;
}

export function summarizeExams(exams: readonly RuleExam[]): JourneyExamsSummary {
  const count = (s: JourneyExamStatus) => exams.filter((e) => e.status === s).length;
  const submitted = count('submitted');
  const approved = count('approved');
  const rejected = count('rejected');
  return {
    total: exams.length,
    required: exams.filter((e) => e.required).length,
    sent: submitted + approved,
    approved,
    awaitingReview: submitted,
    rejected,
    toSend: count('pending') + rejected,
    missingRequired: [...exams]
      .sort(byOrder)
      .filter((e) => e.required && isExamToSend(e.status))
      .map((e) => e.name),
  };
}

export function isTaskOverdue(task: Pick<RuleTask, 'dueAt' | 'completedAt'>, clock: Clock): boolean {
  if (task.completedAt || !task.dueAt) return false;
  return localDayNumber(task.dueAt, clock.timeZone) < localDayNumber(clock.now, clock.timeZone);
}

export function taskProgress(tasks: readonly RuleTask[], phase: JourneyTaskPhase): JourneyProgress {
  const list = tasks.filter((t) => t.phase === phase);
  return { done: list.filter((t) => t.completedAt).length, total: list.length };
}

function hasPrePending(exams: readonly RuleExam[], tasks: readonly RuleTask[], clock: Clock): boolean {
  return (
    exams.some((e) => e.required && isExamToSend(e.status)) ||
    tasks.some((t) => t.phase === 'pre' && t.required && isTaskOverdue(t, clock))
  );
}

// ------------------------------------------------------------------------------------------------
// Phase, headline and countdown
// ------------------------------------------------------------------------------------------------

/** Calendar days until the surgery (0 = today, negative after), or null without a date. */
export function daysUntilSurgery(c: Pick<RuleCase, 'surgeryAt'>, clock: Clock): number | null {
  return c.surgeryAt ? calendarDaysBetween(clock.now, c.surgeryAt, clock.timeZone) : null;
}

/** `getCasePhase` (docs/MODULES.md → Regras). */
export function computePhase(c: RuleCase, exams: readonly RuleExam[], tasks: readonly RuleTask[], clock: Clock): JourneyPhase {
  if (c.status === 'cancelled') return { key: 'cancelled', label: 'Cancelado', tone: 'neutral', postOpDay: null };
  if (c.status === 'completed') return { key: 'completed', label: 'Alta', tone: 'success', postOpDay: null };
  const pending = hasPrePending(exams, tasks, clock);
  if (!c.surgeryAt) {
    if (c.status === 'evaluation') return { key: 'evaluation', label: 'Avaliação feita', tone: 'info', postOpDay: null };
    if (c.status === 'post_op') return { key: 'post', label: 'Pós-operatório', tone: 'neutral', postOpDay: null };
    return pending
      ? { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null }
      : { key: 'pre_no_date', label: 'Pré · aguardando data', tone: 'info', postOpDay: null };
  }
  const days = calendarDaysBetween(clock.now, c.surgeryAt, clock.timeZone);
  if (days > 0) {
    return pending
      ? { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null }
      : { key: 'pre_ready', label: 'Pré · tudo pronto', tone: 'success', postOpDay: null };
  }
  if (days === 0) return { key: 'surgery_day', label: 'Cirurgia hoje', tone: 'warning', postOpDay: null };
  const n = -days;
  return { key: 'post', label: `Pós · ${n}º dia`, tone: 'neutral', postOpDay: n };
}

export function computeHeadline(c: RuleCase, phase: JourneyPhase): JourneyHeadline {
  if (c.status === 'cancelled') return 'cancelled';
  if (c.status === 'completed') return 'completed';
  if (phase.key === 'surgery_day') return 'surgery_day';
  if (phase.key === 'post') return 'post';
  if (!c.surgeryAt) return 'evaluation';
  return 'pre';
}

/** Which task phase matters now: post once the surgery started (or the team set post_op). */
export function currentTaskPhase(c: Pick<RuleCase, 'status' | 'surgeryAt'>, clock: Clock): JourneyTaskPhase {
  if (c.status === 'post_op' || c.status === 'completed') return 'post';
  if (c.surgeryAt && clock.now.getTime() >= c.surgeryAt.getTime()) return 'post';
  return 'pre';
}

/** Automatic status transition (job + on read), or null when nothing changes. */
export function nextAutoStatus(c: Pick<RuleCase, 'status' | 'surgeryAt'>, clock: Clock): JourneyCaseStatusValue | null {
  if (!c.surgeryAt) return null;
  const started = clock.now.getTime() >= c.surgeryAt.getTime();
  if (started && (c.status === 'evaluation' || c.status === 'pre_op' || c.status === 'surgery_scheduled')) return 'post_op';
  if (!started && c.status === 'evaluation') return 'pre_op';
  return null;
}

// ------------------------------------------------------------------------------------------------
// Stages
// ------------------------------------------------------------------------------------------------

export interface StageState {
  id: string;
  status: JourneyStageStatus;
  completedAt: Date | null;
}

function stageAutoDone(stage: RuleStage, c: RuleCase, exams: readonly RuleExam[], clock: Clock, beforeSurgery: boolean): boolean {
  const kind = stage.kind as JourneyStageKind;
  if (kind === 'exams') {
    const required = exams.filter((e) => e.required);
    const pool = required.length > 0 ? required : exams;
    if (pool.length > 0) return pool.every((e) => e.status === 'approved');
    return Boolean(stage.dueAt) && localDayNumber(stage.dueAt!, clock.timeZone) < localDayNumber(clock.now, clock.timeZone);
  }
  if (kind === 'surgery') {
    const at = c.surgeryAt ?? stage.dueAt;
    return Boolean(at) && clock.now.getTime() >= at!.getTime();
  }
  // Undated steps before the surgery (e.g. the evaluation visit) are behind once the case left evaluation.
  if (!stage.dueAt) return beforeSurgery && c.status !== 'evaluation';
  return localDayNumber(stage.dueAt, clock.timeZone) < localDayNumber(clock.now, clock.timeZone);
}

/**
 * Display status of every stage (by order): locked stages keep the team's status; the others are
 * done by rule (exams approved, surgery started, date passed). The first stage that is neither
 * done nor skipped is `current`.
 */
export function computeStageStates(
  c: RuleCase,
  stages: readonly RuleStage[],
  exams: readonly RuleExam[],
  clock: Clock,
): StageState[] {
  let currentFound = false;
  const sorted = [...stages].sort(byOrder);
  const surgeryIndex = sorted.findIndex((s) => s.kind === 'surgery');
  return sorted.map((stage, index) => {
    let status: JourneyStageStatus;
    const beforeSurgery = surgeryIndex !== -1 && index < surgeryIndex;
    if (stage.statusLocked && (stage.status === 'done' || stage.status === 'skipped')) {
      status = stage.status;
    } else if (!stage.statusLocked && stageAutoDone(stage, c, exams, clock, beforeSurgery)) {
      status = 'done';
    } else {
      status = currentFound ? 'upcoming' : 'current';
      currentFound = true;
    }
    const completedAt = status === 'done' ? (stage.completedAt ?? clock.now) : null;
    return { id: stage.id, status, completedAt };
  });
}

/** "2 de 4 enviados" */
export function examsProgressLabel(summary: JourneyExamsSummary): string {
  return `${summary.sent} de ${summary.total} ${plural(summary.total, 'enviado', 'enviados')}`;
}

// ------------------------------------------------------------------------------------------------
// "Para fazer agora"
// ------------------------------------------------------------------------------------------------

export interface TodoOptions {
  /** Readings/uploads due within N days show up. */
  todoWindowDays: number;
}

function taskAction(kind: string): JourneyTodoItem['action'] {
  if (kind === 'reading') return 'read';
  if (kind === 'upload') return 'upload';
  return 'check';
}

/**
 * Pending items for the patient Home: exams to send (pre-op, once the case left evaluation or has
 * a date), readings/uploads due within the window (or overdue) and check tasks overdue or due by
 * tomorrow — of the current task phase. Exams first, then overdue, then by due date.
 */
export function computeTodo(
  c: RuleCase,
  exams: readonly RuleExam[],
  tasks: readonly RuleTask[],
  stages: readonly RuleStage[],
  clock: Clock,
  opts: TodoOptions,
): JourneyTodoItem[] {
  if (!isActiveStatus(c.status)) return [];
  const today = localDayNumber(clock.now, clock.timeZone);
  const phase = currentTaskPhase(c, clock);
  const items: JourneyTodoItem[] = [];

  if (phase === 'pre' && (c.surgeryAt || c.status !== 'evaluation')) {
    const toSend = [...exams].sort(byOrder).filter((e) => isExamToSend(e.status));
    if (toSend.length > 0) {
      const examStage = [...stages].sort(byOrder).find((s) => s.kind === 'exams' && s.dueAt);
      const dueAt = examStage?.dueAt ?? null;
      items.push({
        id: 'exams',
        type: 'exams',
        action: 'send_exams',
        title: `Enviar ${toSend.length} ${plural(toSend.length, 'exame', 'exames')}`,
        description: namesSentence(toSend.map((e) => e.name)),
        taskId: null,
        taskKind: null,
        examIds: toSend.map((e) => e.id),
        examNames: toSend.map((e) => e.name),
        estimatedMinutes: null,
        dueAt: dueAt ? dueAt.toISOString() : null,
        overdue: dueAt ? localDayNumber(dueAt, clock.timeZone) < today : false,
      });
    }
  }

  const candidates = tasks
    .filter((t) => t.phase === phase && !t.completedAt && t.dueAt)
    .filter((t) => {
      const due = localDayNumber(t.dueAt!, clock.timeZone);
      return t.kind === 'check' ? due <= today + 1 : due <= today + opts.todoWindowDays;
    })
    .sort((a, b) => {
      const ao = isTaskOverdue(a, clock) ? 0 : 1;
      const bo = isTaskOverdue(b, clock) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      const diff = a.dueAt!.getTime() - b.dueAt!.getTime();
      return diff !== 0 ? diff : a.order - b.order;
    });

  for (const t of candidates) {
    const minutes = t.estimatedMinutes;
    items.push({
      id: `task:${t.id}`,
      type: 'task',
      action: taskAction(t.kind),
      title: t.title,
      description:
        t.kind === 'reading' && minutes ? `Leva ${minutes} ${plural(minutes, 'minuto', 'minutos')}` : t.description,
      taskId: t.id,
      taskKind: t.kind as JourneyTaskKind,
      examIds: [],
      examNames: [],
      estimatedMinutes: minutes,
      dueAt: t.dueAt!.toISOString(),
      overdue: isTaskOverdue(t, clock),
    });
  }
  return items;
}

// ------------------------------------------------------------------------------------------------
// Next step (staff) and pending label (patient summary)
// ------------------------------------------------------------------------------------------------

export interface NextStep {
  text: string;
  source: 'note' | 'computed';
}

function relativeDay(date: Date, clock: Clock): string {
  const diff = calendarDaysBetween(clock.now, date, clock.timeZone);
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'amanhã';
  return `em ${formatDayMonth(date, clock.timeZone)}`;
}

/**
 * "Próximo passo": the team's note when filled; otherwise computed — e.g. "Agendar data da
 * cirurgia", "Cobrar hemograma e coagulograma", "Revisar 2 exames enviados", "Aguardando foto do
 * 3º curativo", "Retorno de 7 dias amanhã".
 */
export function computeNextStep(
  c: RuleCase,
  exams: readonly RuleExam[],
  tasks: readonly RuleTask[],
  stages: readonly RuleStage[],
  clock: Clock,
): NextStep | null {
  const note = c.nextStepNote?.trim();
  if (note) return { text: note, source: 'note' };
  if (!isActiveStatus(c.status)) return null;
  const computed = (text: string): NextStep => ({ text, source: 'computed' });

  const summary = summarizeExams(exams);
  const missing = summary.missingRequired;
  const awaiting = summary.awaitingReview;
  const reviewText = `Revisar ${awaiting} ${plural(awaiting, 'exame enviado', 'exames enviados')}`;
  const today = localDayNumber(clock.now, clock.timeZone);
  const days = daysUntilSurgery(c, clock);
  const isPost = c.status === 'post_op' || (days !== null && days < 0);

  if (!isPost && days !== 0) {
    if (c.status === 'evaluation' && !c.surgeryAt) return computed('Agendar data da cirurgia');
    if (missing.length > 0) return computed(`Cobrar ${joinNames(missing.map(lowerFirst))}`);
    if (awaiting > 0) return computed(reviewText);
    const preTasks = tasks.filter((t) => t.phase === 'pre' && !t.completedAt);
    const overdue = preTasks
      .filter((t) => t.required && isTaskOverdue(t, clock))
      .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
    if (overdue[0]) return computed(`Lembrar paciente: ${lowerFirst(overdue[0].title)}`);
    if (!c.surgeryAt) return computed('Agendar data da cirurgia');
    const soon = preTasks
      .filter((t) => t.dueAt && localDayNumber(t.dueAt, clock.timeZone) <= today + 2)
      .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
    if (soon[0]) {
      return computed(`Lembrar paciente: ${lowerFirst(soon[0].title)} (${formatDayMonth(soon[0].dueAt!, clock.timeZone)})`);
    }
    if (!c.admissionTime) return computed('Confirmar horário de internação');
    return null;
  }

  if (days === 0) return computed('Acompanhar a cirurgia de hoje');

  if (awaiting > 0) return computed(reviewText);
  const postTasks = tasks.filter((t) => t.phase === 'post' && !t.completedAt && t.dueAt);
  const waitingUpload = postTasks
    .filter((t) => t.kind === 'upload' && localDayNumber(t.dueAt!, clock.timeZone) <= today)
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
  if (waitingUpload[0]) return computed(`Aguardando ${lowerFirst(waitingUpload[0].title)}`);
  const overduePost = postTasks
    .filter((t) => t.required && isTaskOverdue(t, clock))
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
  if (overduePost[0]) return computed(`Lembrar paciente: ${lowerFirst(overduePost[0].title)}`);
  const states = new Map(computeStageStates(c, stages, exams, clock).map((s) => [s.id, s.status]));
  const nextStage = [...stages]
    .sort(byOrder)
    .find(
      (s) =>
        s.dueAt &&
        localDayNumber(s.dueAt, clock.timeZone) >= today &&
        states.get(s.id) !== 'done' &&
        states.get(s.id) !== 'skipped',
    );
  if (nextStage) {
    const when = relativeDay(nextStage.dueAt!, clock);
    const time = nextStage.manualDate ? `, ${formatTime(nextStage.dueAt!, clock.timeZone)}` : '';
    return computed(`${nextStage.title} ${when}${time}`);
  }
  return null;
}

/**
 * Patient summary "Pendência", consistent with the phase pill: required exams to send (only before
 * the surgery and once past the evaluation — the exams are copied from the template at creation but
 * are not due while the surgery is not even booked, and are moot afterwards), else overdue required
 * tasks of the current task phase (a pre-op task never ticked must not haunt the post-op); null
 * when nothing is pending.
 */
export function computePendingLabel(
  c: Pick<RuleCase, 'status' | 'surgeryAt'>,
  exams: readonly RuleExam[],
  tasks: readonly RuleTask[],
  clock: Clock,
): string | null {
  if (c.status === 'cancelled' || c.status === 'completed') return null;
  const taskPhase = currentTaskPhase(c, clock);
  if (taskPhase === 'pre' && c.status !== 'evaluation') {
    const missing = summarizeExams(exams).missingRequired;
    if (missing.length > 0) return namesSentence(missing);
  }
  const overdue = [...tasks]
    .filter((t) => t.phase === taskPhase && t.required && isTaskOverdue(t, clock))
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime() || a.order - b.order)
    .map((t) => t.title);
  return overdue.length > 0 ? namesSentence(overdue) : null;
}
