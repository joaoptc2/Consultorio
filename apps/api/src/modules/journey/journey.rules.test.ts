import { describe, expect, it } from 'vitest';
import {
  type Clock,
  type RuleCase,
  type RuleExam,
  type RuleStage,
  type RuleTask,
  computeNextStep,
  computePendingLabel,
  computePhase,
  computeStageStates,
  computeTodo,
  currentTaskPhase,
  daysUntilSurgery,
  joinNames,
  lowerFirst,
  nextAutoStatus,
  summarizeExams,
} from './rules.js';
import { addLocalDays, calendarDaysBetween, formatDayMonth, formatLongDate, formatTime, localDateAt, startOfLocalDay, zonedToUtc } from './time.js';

const TZ = 'America/Sao_Paulo';
// Wednesday, 9 Dec 2026, 10:00 in São Paulo (the prototype's "today").
const NOW = zonedToUtc(2026, 12, 9, 10, 0, 0, TZ);
const clock: Clock = { now: NOW, timeZone: TZ };
const at = (days: number, hour = 7, minute = 0) => localDateAt(NOW, days, hour, minute, TZ);

let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function kase(over: Partial<RuleCase> = {}): RuleCase {
  return { status: 'pre_op', surgeryAt: at(8), admissionTime: '06:00', nextStepNote: null, ...over } as RuleCase;
}
function exam(name: string, status = 'pending', over: Partial<RuleExam> = {}): RuleExam {
  return { id: id(), order: seq, name, status, required: true, ...over } as RuleExam;
}
function task(title: string, over: Partial<RuleTask> = {}): RuleTask {
  return {
    id: id(),
    order: seq,
    phase: 'pre',
    kind: 'check',
    title,
    description: null,
    estimatedMinutes: null,
    dueAt: null,
    required: true,
    completedAt: null,
    ...over,
  } as RuleTask;
}
function stage(title: string, kind: string, dueAt: Date | null, over: Partial<RuleStage> = {}): RuleStage {
  return { id: id(), order: seq, kind, title, dueAt, status: 'upcoming', statusLocked: false, completedAt: null, ...over };
}

const examsMariana = () => [exam('Hemograma'), exam('Coagulograma'), exam('Glicemia', 'submitted'), exam('ECG', 'submitted')];

describe('journey rules — time helpers', () => {
  it('formats pt-BR dates in the clinic time zone', () => {
    expect(formatDayMonth(at(8), TZ)).toBe('17 dez');
    expect(formatTime(at(8, 6, 0), TZ)).toBe('06:00');
    expect(formatLongDate(at(8), TZ)).toBe('quinta, 17 de dezembro');
    expect(calendarDaysBetween(NOW, at(8), TZ)).toBe(8);
    expect(calendarDaysBetween(NOW, at(0, 23, 59), TZ)).toBe(0);
    expect(startOfLocalDay(NOW, TZ).toISOString()).toBe('2026-12-09T03:00:00.000Z');
  });

  it('adds local days keeping the wall clock across DST changes', () => {
    const tz = 'America/New_York';
    const before = zonedToUtc(2026, 3, 7, 7, 0, 0, tz); // EST
    const after = addLocalDays(before, 2, tz); // EDT (DST starts 8 Mar)
    expect(formatTime(after, tz)).toBe('07:00');
    expect(after.getTime() - before.getTime()).toBe(47 * 3_600_000);
  });
});

describe('journey rules — phase, status, next step', () => {
  it('names and joins exams like the prototype', () => {
    expect(joinNames(['hemograma', 'coagulograma'])).toBe('hemograma e coagulograma');
    expect(joinNames(['a', 'b', 'c'])).toBe('a, b e c');
    expect(lowerFirst('ECG')).toBe('ECG');
    expect(lowerFirst('Hemograma')).toBe('hemograma');
  });

  it('summarizes exams', () => {
    const s = summarizeExams([...examsMariana(), exam('Raio-X', 'rejected', { required: false }), exam('US', 'approved')]);
    expect(s).toEqual({
      total: 6,
      required: 5,
      sent: 3,
      approved: 1,
      awaitingReview: 2,
      rejected: 1,
      toSend: 3,
      missingRequired: ['Hemograma', 'Coagulograma'],
    });
  });

  it('computes the phase label/tone per situation', () => {
    expect(computePhase(kase(), examsMariana(), [], clock)).toMatchObject({ key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent' });
    const approved = examsMariana().map((e) => ({ ...e, status: 'approved' }));
    expect(computePhase(kase(), approved, [], clock)).toMatchObject({ key: 'pre_ready', label: 'Pré · tudo pronto', tone: 'success' });
    expect(computePhase(kase({ surgeryAt: at(0) }), approved, [], clock)).toMatchObject({ key: 'surgery_day', label: 'Cirurgia hoje' });
    expect(computePhase(kase({ status: 'post_op', surgeryAt: at(-6) }), approved, [], clock)).toMatchObject({ label: 'Pós · 6º dia', postOpDay: 6 });
    expect(computePhase(kase({ status: 'evaluation', surgeryAt: null }), [], [], clock)).toMatchObject({ label: 'Avaliação feita', tone: 'info' });
    expect(computePhase(kase({ surgeryAt: null }), approved, [], clock)).toMatchObject({ key: 'pre_no_date', label: 'Pré · aguardando data' });
    expect(computePhase(kase({ status: 'completed' }), [], [], clock)).toMatchObject({ label: 'Alta', tone: 'success' });
    expect(computePhase(kase({ status: 'cancelled' }), [], [], clock)).toMatchObject({ label: 'Cancelado' });
    // An overdue required pre task also counts as pending.
    const overdue = task('Parar de fumar', { dueAt: at(-1) });
    expect(computePhase(kase(), approved, [overdue], clock).key).toBe('pre_pending');
  });

  it('advances status automatically', () => {
    expect(nextAutoStatus(kase({ surgeryAt: at(-1) }), clock)).toBe('post_op');
    expect(nextAutoStatus(kase({ status: 'surgery_scheduled', surgeryAt: at(0, 7) }), clock)).toBe('post_op');
    expect(nextAutoStatus(kase({ status: 'evaluation', surgeryAt: at(3) }), clock)).toBe('pre_op');
    expect(nextAutoStatus(kase({ surgeryAt: at(3) }), clock)).toBeNull();
    expect(nextAutoStatus(kase({ status: 'completed', surgeryAt: at(-100) }), clock)).toBeNull();
    expect(currentTaskPhase(kase({ surgeryAt: at(0, 7) }), clock)).toBe('post');
    expect(currentTaskPhase(kase({ surgeryAt: at(0, 12) }), clock)).toBe('pre');
    expect(daysUntilSurgery(kase({ surgeryAt: null }), clock)).toBeNull();
  });

  it('computes the next step (note first, then rules)', () => {
    expect(computeNextStep(kase({ nextStepNote: 'Ligar para a paciente' }), [], [], [], clock)).toEqual({ text: 'Ligar para a paciente', source: 'note' });
    expect(computeNextStep(kase(), examsMariana(), [], [], clock)?.text).toBe('Cobrar hemograma e coagulograma');
    const sent = examsMariana().map((e) => ({ ...e, status: 'submitted' }));
    expect(computeNextStep(kase(), sent, [], [], clock)?.text).toBe('Revisar 4 exames enviados');
    expect(computeNextStep(kase({ status: 'evaluation', surgeryAt: null }), [], [], [], clock)?.text).toBe('Agendar data da cirurgia');
    const approved = examsMariana().map((e) => ({ ...e, status: 'approved' }));
    const soon = task('Combinar um acompanhante', { dueAt: at(1) });
    expect(computeNextStep(kase({ surgeryAt: at(3) }), approved, [soon], [], clock)?.text).toBe('Lembrar paciente: combinar um acompanhante (10 dez)');
    expect(computeNextStep(kase({ admissionTime: null }), approved, [], [], clock)?.text).toBe('Confirmar horário de internação');
    expect(computeNextStep(kase({ surgeryAt: at(0, 12) }), approved, [], [], clock)?.text).toBe('Acompanhar a cirurgia de hoje');
    const photo = task('Foto do 3º curativo', { phase: 'post', kind: 'upload', dueAt: at(-2) });
    expect(computeNextStep(kase({ status: 'post_op', surgeryAt: at(-19) }), approved, [photo], [], clock)?.text).toBe('Aguardando foto do 3º curativo');
    const retorno = stage('Retorno de 7 dias', 'appointment', at(1, 14, 0), { manualDate: true });
    expect(computeNextStep(kase({ status: 'post_op', surgeryAt: at(-6) }), approved, [], [retorno], clock)?.text).toBe('Retorno de 7 dias amanhã, 14:00');
    expect(computeNextStep(kase({ status: 'completed' }), [], [], [], clock)).toBeNull();
  });

  it('computes the pending label of the patient summary', () => {
    expect(computePendingLabel(kase(), examsMariana(), [], clock)).toBe('Hemograma e coagulograma');
    expect(computePendingLabel(kase(), [], [task('Parar de fumar', { dueAt: at(-2) })], clock)).toBe('Parar de fumar');
    expect(computePendingLabel(kase(), [], [], clock)).toBeNull();
    // Pre-op without a date still asks for the exams (the phase pill says "exames pendentes" too).
    expect(computePendingLabel(kase({ surgeryAt: null }), examsMariana(), [], clock)).toBe('Hemograma e coagulograma');
  });

  it('keeps the pending label consistent with the phase (regression: exams pending in evaluation and post-op)', () => {
    // Evaluation (surgery not booked): template exams are not due yet — the pill says "Avaliação feita".
    expect(computePendingLabel(kase({ status: 'evaluation', surgeryAt: null }), examsMariana(), [], clock)).toBeNull();
    // Post-op: missing pre-op exams and never-ticked pre-op tasks are moot; overdue post-op tasks count.
    const preTask = task('Comprar o sutiã cirúrgico', { dueAt: at(-10) });
    const curativo = task('Foto do 3º curativo', { phase: 'post', kind: 'upload', dueAt: at(-1) });
    const post = kase({ status: 'post_op', surgeryAt: at(-19) });
    expect(computePendingLabel(post, examsMariana(), [preTask], clock)).toBeNull();
    expect(computePendingLabel(post, examsMariana(), [preTask, curativo], clock)).toBe('Foto do 3º curativo');
    // Surgery already started today (status not advanced yet): post-op rules apply.
    expect(computePendingLabel(kase({ surgeryAt: new Date(NOW.getTime() - 3_600_000) }), examsMariana(), [], clock)).toBeNull();
    expect(computePendingLabel(kase({ status: 'completed' }), examsMariana(), [], clock)).toBeNull();
  });
});

describe('journey rules — stages and to-dos', () => {
  it('computes stage states: done by rule, first pending is current, locked statuses win', () => {
    const stages = [
      stage('Consulta de avaliação', 'appointment', null),
      stage('Exames pré-operatórios', 'exams', at(2)),
      stage('Cirurgia', 'surgery', at(8)),
      stage('Alta', 'milestone', at(98), { status: 'skipped', statusLocked: true }),
    ];
    const states = computeStageStates(kase(), stages, examsMariana(), clock).map((s) => s.status);
    expect(states).toEqual(['done', 'current', 'upcoming', 'skipped']);
    // In evaluation, the undated evaluation visit is still current.
    const evalStates = computeStageStates(kase({ status: 'evaluation', surgeryAt: null }), stages, [], clock).map((s) => s.status);
    expect(evalStates[0]).toBe('current');
    // All exams approved → exams stage done.
    const approved = examsMariana().map((e) => ({ ...e, status: 'approved' }));
    expect(computeStageStates(kase(), stages, approved, clock)[1]!.status).toBe('done');
  });

  it('builds "Para fazer agora" (exams first, readings within the window, checks due by tomorrow)', () => {
    const tasks = [
      task('Parar de fumar', { dueAt: at(-22), completedAt: at(-30) }),
      task('Comprar o sutiã cirúrgico', { dueAt: at(5) }),
      task('Jejum de 8 horas', { kind: 'reading', estimatedMinutes: 3, dueAt: at(7) }),
      task('Combinar um acompanhante', { dueAt: at(1) }),
      task('Suspender anti-inflamatórios', { dueAt: at(-1) }),
      task('Usar a cinta', { phase: 'post', dueAt: at(9) }),
    ];
    const stages = [stage('Exames pré-operatórios', 'exams', at(2))];
    const todo = computeTodo(kase(), examsMariana(), tasks, stages, clock, { todoWindowDays: 10 });
    expect(todo.map((x) => x.title)).toEqual(['Enviar 2 exames', 'Suspender anti-inflamatórios', 'Combinar um acompanhante', 'Jejum de 8 horas']);
    expect(todo[0]).toMatchObject({ description: 'Hemograma e coagulograma', dueAt: at(2).toISOString(), overdue: false });
    expect(todo[1]!.overdue).toBe(true);
    expect(todo[3]).toMatchObject({ action: 'read', description: 'Leva 3 minutos' });
    // Window shorter than the reading's due date → not listed.
    expect(computeTodo(kase(), [], tasks, stages, clock, { todoWindowDays: 3 }).map((x) => x.title)).not.toContain('Jejum de 8 horas');
    // Evaluation without date: no exams item.
    expect(computeTodo(kase({ status: 'evaluation', surgeryAt: null }), examsMariana(), [], [], clock, { todoWindowDays: 10 })).toEqual([]);
    // Closed case: nothing to do.
    expect(computeTodo(kase({ status: 'completed' }), examsMariana(), tasks, stages, clock, { todoWindowDays: 10 })).toEqual([]);
  });
});
