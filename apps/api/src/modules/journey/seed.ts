/**
 * Demo data of the journey module (`pnpm db:seed`), reproducing the prototype with dates relative
 * to "now" in the clinic time zone: templates, procedures and the cases of Mariana (pre · exams
 * pending), Juliana (pre · all set), Carla (post · 6th day), Beatriz (post · 19th day, waiting
 * for the 3rd dressing photo), Fernanda (evaluation, no date), Paula (surgery today) and Lívia
 * (completed). Aurora gets a smaller set. Idempotent per tenant (skips when templates exist).
 */
import { and, eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import {
  JourneyTemplateBodySchema,
  type JourneyExamInput,
  type JourneyStageInput,
  type JourneyTaskInput,
  type JourneyTemplateBody,
} from '@jornada/shared';
import { notifications, users } from '../../core/db/schema.js';
import type { ModuleContext } from '../../core/modules/types.js';
import { JourneyDomain } from './domain.js';
import { messages, staffCaseUrl } from './messages.js';
import { loadCaseContent } from './repo.js';
import {
  type JourneyCaseRow,
  journeyCaseExamFiles,
  journeyCaseExams,
  journeyCaseStages,
  journeyCaseTaskFiles,
  journeyCaseTasks,
  journeyCases,
  journeyTemplates,
} from './schema.js';
import { JourneyTemplates } from './templates.js';
import {
  DEMO_MARIANA_SURGERY_DAYS,
  demoActivityShift,
  demoLocalAt,
  demoMarianaAnesthesiaOffset,
  demoNotFuture,
  demoRecentAt,
} from '../../core/demo/dates.js';
import { formatDayMonth, localDateAt } from './time.js';

// ------------------------------------------------------------------------------------------------
// Demo files (tiny but valid PDF / PNG, so previews and downloads work)
// ------------------------------------------------------------------------------------------------

function demoPdf(title: string): Buffer {
  const text = title.replace(/[()\\]/g, '');
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** Stand-in for a dressing photo (generated once per seed run). */
let demoPng: Promise<Buffer> | null = null;
function demoPhoto(): Promise<Buffer> {
  demoPng ??= sharp({ create: { width: 480, height: 360, channels: 3, background: { r: 226, g: 211, b: 200 } } })
    .png()
    .toBuffer();
  return demoPng;
}

// ------------------------------------------------------------------------------------------------
// Catalog
// ------------------------------------------------------------------------------------------------

const PRE_TASKS_BREAST: JourneyTaskInput[] = [
  {
    phase: 'pre',
    kind: 'check',
    title: 'Enviar todos os exames',
    description: 'Envie as fotos ou PDFs dos exames pelo app, em Orientações → Exames.',
    dueOffsetDays: -6,
    required: true,
  },
  {
    phase: 'pre',
    kind: 'check',
    title: 'Suspender anti-inflamatórios',
    description: '7 dias antes. Confirme com o médico qualquer remédio de uso contínuo.',
    dueOffsetDays: -7,
    required: true,
  },
  {
    phase: 'pre',
    kind: 'check',
    title: 'Parar de fumar',
    description: 'Pelo menos 30 dias antes e depois: melhora a cicatrização.',
    dueOffsetDays: -30,
    required: true,
  },
  {
    phase: 'pre',
    kind: 'check',
    title: 'Comprar o sutiã cirúrgico',
    description: 'Modelo indicado pela equipe, no tamanho informado na consulta.',
    dueOffsetDays: -3,
    required: true,
  },
  {
    phase: 'pre',
    kind: 'reading',
    title: 'Jejum de 8 horas',
    description: 'Sem comida nem água nas 8 horas antes da internação.',
    content:
      'Jejum absoluto de 8 horas antes do horário de internação — inclusive de água, chá, café, bala e chiclete.\n\n' +
      'Na véspera, faça uma refeição leve no jantar. Remédios de uso contínuo só com a orientação do anestesista; se precisar tomar algum, use apenas um gole de água.\n\n' +
      'Leve seus exames, documento com foto e a cinta ou sutiã indicados pela equipe. Retire esmalte, maquiagem, brincos e piercings antes de sair de casa.',
    estimatedMinutes: 3,
    dueOffsetDays: -1,
    required: true,
  },
  {
    phase: 'pre',
    kind: 'check',
    title: 'Combinar um acompanhante',
    description: 'Um adulto precisa estar com você na alta e nas primeiras 24 horas.',
    dueOffsetDays: -2,
    required: true,
  },
];

const POST_TASKS_BREAST: JourneyTaskInput[] = [
  {
    phase: 'post',
    kind: 'reading',
    title: 'Cuidados nos primeiros dias',
    description: 'Repouso, posição para dormir e sinais de alerta.',
    content:
      'Durma de barriga para cima, com a cabeceira elevada, nos primeiros 15 dias.\n\n' +
      'Evite levantar os braços acima da altura dos ombros e carregar peso. Caminhe dentro de casa várias vezes ao dia.\n\n' +
      'Procure a equipe se tiver febre acima de 38 °C, dor que não melhora com a medicação, vermelhidão ou secreção no curativo.',
    estimatedMinutes: 4,
    dueOffsetDays: 1,
    required: true,
  },
  {
    phase: 'post',
    kind: 'check',
    title: 'Usar o sutiã cirúrgico dia e noite',
    description: 'Por 30 dias, tirando só para o banho.',
    dueOffsetDays: 1,
    required: true,
  },
  {
    phase: 'post',
    kind: 'upload',
    title: 'Enviar foto do curativo',
    description: 'Uma foto de frente, com boa luz, para a equipe acompanhar a cicatrização.',
    dueOffsetDays: 3,
    required: true,
    uploadCategory: 'curativo',
  },
  {
    phase: 'post',
    kind: 'check',
    title: 'Agendar a drenagem linfática',
    description: 'Comece as sessões a partir do 7º dia, com profissional indicado pela clínica.',
    dueOffsetDays: 7,
    required: false,
  },
];

const PRE_TASKS_LIPO: JourneyTaskInput[] = PRE_TASKS_BREAST.map((t) =>
  t.title === 'Comprar o sutiã cirúrgico'
    ? { ...t, title: 'Comprar a cinta modeladora', description: 'Modelo e tamanho indicados pela equipe na consulta.' }
    : t,
);

const POST_TASKS_LIPO: JourneyTaskInput[] = [
  {
    phase: 'post',
    kind: 'check',
    title: 'Usar a cinta modeladora',
    description: 'Dia e noite por 30 dias, tirando só para o banho.',
    dueOffsetDays: 1,
    required: true,
  },
  {
    phase: 'post',
    kind: 'upload',
    title: 'Foto do 1º curativo',
    description: 'Uma foto de cada região tratada, com boa luz.',
    dueOffsetDays: 3,
    required: true,
    uploadCategory: 'curativo',
  },
  {
    phase: 'post',
    kind: 'check',
    title: 'Iniciar a drenagem linfática',
    description: 'A partir do 7º dia, 10 sessões.',
    dueOffsetDays: 7,
    required: false,
  },
  {
    phase: 'post',
    kind: 'upload',
    title: 'Foto do 2º curativo',
    description: 'Uma foto de cada região tratada, com boa luz.',
    dueOffsetDays: 10,
    required: true,
    uploadCategory: 'curativo',
  },
  {
    phase: 'post',
    kind: 'upload',
    title: 'Foto do 3º curativo',
    description: 'Uma foto de cada região tratada, com boa luz.',
    dueOffsetDays: 17,
    required: true,
    uploadCategory: 'curativo',
  },
];

const EXAMS: JourneyExamInput[] = [
  { name: 'Hemograma', instructions: 'Hemograma completo, feito há no máximo 30 dias.', required: true },
  { name: 'Coagulograma', instructions: 'TP, TTPA e plaquetas.', required: true },
  { name: 'Glicemia', instructions: 'Glicemia de jejum.', required: true },
  { name: 'ECG', instructions: 'Eletrocardiograma com laudo.', required: true },
];

function stages(surgeonLabel: string, examOffset: number, withAnesthesia: boolean): JourneyStageInput[] {
  return [
    { title: 'Consulta de avaliação', description: `Planejamento com ${surgeonLabel}`, kind: 'appointment', offsetDays: null },
    { title: 'Exames pré-operatórios', description: 'Hemograma, coagulograma, glicemia e ECG', kind: 'exams', offsetDays: examOffset },
    ...(withAnesthesia
      ? [{ title: 'Avaliação anestésica', description: 'Consulta com a anestesista', kind: 'appointment' as const, offsetDays: -5 }]
      : []),
    { title: 'Cirurgia', description: null, kind: 'surgery', offsetDays: 0 },
    { title: 'Recuperação inicial', description: 'Repouso e primeiros cuidados em casa', kind: 'post_op', offsetDays: 1 },
    { title: 'Retorno de 7 dias', description: 'Troca de curativo e avaliação', kind: 'appointment', offsetDays: 7 },
    { title: 'Retorno de 30 dias', description: 'Avaliação da cicatrização', kind: 'appointment', offsetDays: 30 },
    { title: 'Alta', description: 'Fim do acompanhamento pós-operatório', kind: 'milestone', offsetDays: 90 },
  ];
}

interface CatalogSpec {
  templates: { key: string; body: JourneyTemplateBody }[];
  procedures: { name: string; description?: string; template: string }[];
}

function fadelCatalog(): CatalogSpec {
  return {
    templates: [
      {
        key: 'breast',
        body: {
          // MODULES.md: seed template “Mastopexia com prótese” (also the default of the other breast procedures).
          name: 'Mastopexia com prótese',
          description: 'Mastopexia com prótese; serve também para prótese de mama e mom makeover.',
          stages: stages('a equipe médica', -6, true),
          tasks: [...PRE_TASKS_BREAST, ...POST_TASKS_BREAST],
          exams: EXAMS,
        },
      },
      {
        key: 'lipo',
        body: {
          name: 'Lipoaspiração',
          description: 'Lipo tecnológica, lipo HD e combinadas com abdominoplastia.',
          stages: stages('a equipe médica', -7, false),
          tasks: [...PRE_TASKS_LIPO, ...POST_TASKS_LIPO],
          exams: EXAMS,
        },
      },
    ],
    procedures: [
      { name: 'Mastopexia com prótese', template: 'breast' },
      { name: 'Prótese de mama', template: 'breast' },
      { name: 'Mom makeover', description: 'Mama + abdome no mesmo tempo cirúrgico.', template: 'breast' },
      { name: 'Lipo tecnológica', template: 'lipo' },
      { name: 'Lipo U-Graft + miniabdômen', template: 'lipo' },
    ],
  };
}

function auroraCatalog(): CatalogSpec {
  return {
    templates: [
      {
        key: 'standard',
        body: {
          name: 'Protocolo padrão',
          description: 'Jornada base para cirurgias eletivas.',
          stages: stages('o cirurgião', -7, false),
          tasks: [...PRE_TASKS_LIPO, ...POST_TASKS_LIPO],
          exams: EXAMS,
        },
      },
    ],
    procedures: [
      { name: 'Rinoplastia', template: 'standard' },
      { name: 'Lipoaspiração', template: 'standard' },
      { name: 'Abdominoplastia', template: 'standard' },
    ],
  };
}

// ------------------------------------------------------------------------------------------------
// Cases
// ------------------------------------------------------------------------------------------------

type ExamState = 'pending' | 'submitted' | 'approved';

interface CaseSpec {
  patient: string;
  surgeon: string;
  procedure: string;
  /** Days from today (clinic time zone) at 07:00; null = "A definir". */
  surgeryDay: number | null;
  status: 'evaluation' | 'pre_op' | 'surgery_scheduled' | 'post_op' | 'completed';
  admissionTime?: string;
  location?: string;
  note?: (ctx: { surgeryAt: Date | null; tz: string }) => string;
  /** Exam name → state (missing = pending). */
  exams?: Record<string, ExamState>;
  /** Titles of completed tasks; `'*pre'` / `'*post-due'` = every pre task / every post task due so far. */
  doneTasks?: string[];
  /** Upload tasks completed with a demo photo. */
  photoTasks?: string[];
  /** Evaluation visit: days from today (local 10:00). */
  consultDay?: number;
  /** Stages with a team-set date: title → [days from today, hour, minute]. */
  manualStages?: Record<string, [number, number, number]>;
  completedDaysAgo?: number;
  /** Staff notifications for submitted exams (bell demo). */
  notifySubmitted?: boolean;
}

const HOSPITAL = 'Hospital Vila Serena · Av. Brigadeiro, 1200';

function fadelCases(now: Date, tz: string): CaseSpec[] {
  return [
    {
      patient: 'mariana',
      surgeon: 'samir',
      procedure: 'Mastopexia com prótese',
      surgeryDay: DEMO_MARIANA_SURGERY_DAYS,
      // Same day as the agenda appointment and the chat message (core/demo/dates.ts).
      manualStages: { 'Avaliação anestésica': [demoMarianaAnesthesiaOffset(now, tz), 10, 0] },
      status: 'pre_op',
      admissionTime: '06:00',
      location: HOSPITAL,
      exams: { Glicemia: 'submitted', ECG: 'submitted' },
      doneTasks: ['Enviar todos os exames', 'Suspender anti-inflamatórios', 'Parar de fumar'],
      consultDay: -25,
      notifySubmitted: true,
    },
    {
      patient: 'juliana',
      surgeon: 'samuel',
      procedure: 'Lipo U-Graft + miniabdômen',
      surgeryDay: 6,
      status: 'pre_op',
      admissionTime: '06:00',
      location: HOSPITAL,
      note: ({ surgeryAt, tz }) => `Enviar lembrete de jejum (${formatDayMonth(new Date(surgeryAt!.getTime() - 86_400_000), tz)})`,
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['Enviar todos os exames', 'Suspender anti-inflamatórios', 'Parar de fumar', 'Comprar a cinta modeladora'],
      consultDay: -30,
    },
    {
      patient: 'carla',
      surgeon: 'samir',
      procedure: 'Mom makeover',
      surgeryDay: -6,
      status: 'post_op',
      admissionTime: '06:00',
      location: HOSPITAL,
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['*pre', 'Cuidados nos primeiros dias', 'Usar o sutiã cirúrgico dia e noite'],
      photoTasks: ['Enviar foto do curativo'],
      consultDay: -45,
      manualStages: { 'Retorno de 7 dias': [1, 14, 0] },
    },
    {
      patient: 'beatriz',
      surgeon: 'samuel',
      procedure: 'Lipo tecnológica',
      surgeryDay: -19,
      status: 'post_op',
      admissionTime: '06:30',
      location: HOSPITAL,
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['*pre', 'Usar a cinta modeladora', 'Iniciar a drenagem linfática'],
      photoTasks: ['Foto do 1º curativo', 'Foto do 2º curativo'],
      consultDay: -50,
    },
    {
      patient: 'fernanda',
      surgeon: 'samir',
      procedure: 'Mastopexia com prótese',
      surgeryDay: null,
      status: 'evaluation',
      note: () => 'Enviar orçamento e datas livres',
      consultDay: -1,
    },
    {
      patient: 'paula',
      surgeon: 'samuel',
      procedure: 'Prótese de mama',
      surgeryDay: 0,
      status: 'surgery_scheduled',
      admissionTime: '06:00',
      location: HOSPITAL,
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['*pre'],
      consultDay: -40,
    },
    {
      patient: 'livia',
      surgeon: 'samuel',
      procedure: 'Lipo tecnológica',
      surgeryDay: -120,
      status: 'completed',
      admissionTime: '06:00',
      location: HOSPITAL,
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['*pre', '*post-due'],
      photoTasks: ['Foto do 1º curativo', 'Foto do 2º curativo', 'Foto do 3º curativo'],
      consultDay: -160,
      completedDaysAgo: 30,
    },
  ];
}

function auroraCases(): CaseSpec[] {
  return [
    {
      patient: 'luisa',
      surgeon: 'rafael',
      procedure: 'Rinoplastia',
      surgeryDay: 12,
      status: 'pre_op',
      admissionTime: '07:00',
      location: 'Clínica Aurora · Centro cirúrgico',
      exams: { Hemograma: 'approved', Glicemia: 'submitted' },
      doneTasks: ['Parar de fumar'],
      consultDay: -20,
    },
    {
      patient: 'camila',
      surgeon: 'rafael',
      procedure: 'Lipoaspiração',
      surgeryDay: -10,
      status: 'post_op',
      admissionTime: '07:00',
      location: 'Clínica Aurora · Centro cirúrgico',
      exams: { Hemograma: 'approved', Coagulograma: 'approved', Glicemia: 'approved', ECG: 'approved' },
      doneTasks: ['*pre', 'Usar a cinta modeladora'],
      photoTasks: ['Foto do 1º curativo'],
      consultDay: -40,
    },
    {
      patient: 'isabela',
      surgeon: 'rafael',
      procedure: 'Rinoplastia',
      surgeryDay: null,
      status: 'evaluation',
      note: () => 'Aguardando decisão da paciente',
      consultDay: -3,
    },
  ];
}

// ------------------------------------------------------------------------------------------------
// Runner
// ------------------------------------------------------------------------------------------------

export async function seedJourneyDemo(ctx: ModuleContext, tenant: { id: string; slug: string }): Promise<void> {
  const tenantId = tenant.id;
  const [existing] = await ctx.db
    .select({ id: journeyTemplates.id })
    .from(journeyTemplates)
    .where(eq(journeyTemplates.tenantId, tenantId))
    .limit(1);
  if (existing) return;

  const domain = new JourneyDomain(ctx);
  const catalog = new JourneyTemplates(ctx.db);
  const spec = tenant.slug === 'aurora' ? auroraCatalog() : fadelCatalog();

  const templateIds = new Map<string, string>();
  for (const t of spec.templates) {
    templateIds.set(t.key, await catalog.createTemplate(tenantId, JourneyTemplateBodySchema.parse(t.body)));
  }
  const procedureIds = new Map<string, string>();
  for (const p of spec.procedures) {
    const id = await catalog.createProcedure(tenantId, {
      name: p.name,
      description: p.description ?? null,
      defaultTemplateId: templateIds.get(p.template) ?? null,
      active: true,
    });
    procedureIds.set(p.name, id);
  }

  const people = await ctx.db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const byLocal = new Map(people.map((u) => [u.email.split('@')[0]!, u]));
  const admin = people.find((u) => u.role === 'admin') ?? null;
  const tz = await domain.timezone(tenantId);
  const now = new Date();
  // Past activity in business hours, never in the future (core/demo/dates.ts): exams uploaded at
  // 08:40 and reviewed at 10:40 on the latest day both already happened (today or the day before).
  const examShift = demoActivityShift(now, tz, { day: 0, time: '10:40' });
  const recentUpload = demoLocalAt(now, tz, examShift, '08:40');
  const caseSpecs = tenant.slug === 'fadel' ? fadelCases(now, tz) : tenant.slug === 'aurora' ? auroraCases() : [];

  for (const spec of caseSpecs) {
    const patient = byLocal.get(spec.patient);
    const surgeon = byLocal.get(spec.surgeon);
    if (!patient || patient.role !== 'patient') continue;
    const surgeryAt = spec.surgeryDay === null ? null : localDateAt(now, spec.surgeryDay, 7, 0, tz);
    let row = await domain.createCase(tenantId, { id: admin?.id ?? null, role: admin ? 'admin' : 'system' }, {
      patientId: patient.id,
      procedureId: procedureIds.get(spec.procedure),
      surgeonId: surgeon?.id,
      surgeryAt: surgeryAt?.toISOString() ?? null,
      status: spec.status === 'completed' ? 'post_op' : spec.status,
      admissionTime: spec.admissionTime ?? null,
      location: spec.location ?? null,
      nextStepNote: spec.note ? spec.note({ surgeryAt, tz }) : null,
    });
    const startedAt = spec.consultDay !== undefined ? demoNotFuture(now, localDateAt(now, spec.consultDay, 10, 0, tz)) : demoRecentAt(now, tz, '10:00');
    await ctx.db
      .update(journeyCases)
      .set({ startedAt, createdAt: startedAt })
      .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)));

    const content = await loadCaseContent(ctx.db, tenantId, row.id);

    // Evaluation visit (team-set date) and other manual stage dates.
    const manual: Record<string, [number, number, number]> = { ...(spec.manualStages ?? {}) };
    if (spec.consultDay !== undefined) manual['Consulta de avaliação'] = [spec.consultDay, 10, 0];
    for (const stage of content.stages) {
      const m = manual[stage.title];
      if (!m) continue;
      await ctx.db
        .update(journeyCaseStages)
        .set({
          dueAt: localDateAt(now, m[0], m[1], m[2], tz),
          manualDate: true,
          ...(stage.title === 'Consulta de avaliação' && surgeon ? { description: `Planejamento com ${surgeon.name}` } : {}),
        })
        .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, stage.id)));
    }

    // Exams.
    const reviewer = surgeon?.id ?? admin?.id ?? null;
    for (const exam of content.exams) {
      const state = spec.exams?.[exam.name] ?? 'pending';
      if (state === 'pending') continue;
      const submittedAt = surgeryAt
        ? new Date(Math.min(recentUpload.getTime(), surgeryAt.getTime() - 9 * 86_400_000))
        : demoLocalAt(now, tz, examShift - 1, '08:40');
      const file = await ctx.files.save({
        tenantId,
        uploadedBy: patient.id,
        patientId: patient.id,
        purpose: 'journey.exam',
        originalName: `${exam.name.toLowerCase()}.pdf`,
        mime: 'application/pdf',
        data: demoPdf(`${exam.name} - ${patient.name}`),
      });
      await ctx.db
        .insert(journeyCaseExamFiles)
        .values({ tenantId, examId: exam.id, fileId: file.id, attachedBy: patient.id, createdAt: submittedAt });
      await ctx.db
        .update(journeyCaseExams)
        .set(
          state === 'approved'
            ? { status: 'approved', submittedAt, reviewedAt: demoNotFuture(now, new Date(submittedAt.getTime() + 2 * 3_600_000)), reviewedBy: reviewer }
            : { status: 'submitted', submittedAt },
        )
        .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, exam.id)));
      if (state === 'submitted' && spec.notifySubmitted) {
        const sent = await ctx.notify.notify({
          tenantId,
          roles: ['admin', 'staff'],
          userIds: surgeon ? [surgeon.id] : [],
          type: 'journey.exam.submitted',
          ...messages.examSubmitted(patient.name, exam.name),
          url: staffCaseUrl(patient.id),
          data: { caseId: row.id, examId: exam.id, patientId: patient.id },
          tag: `journey-exam-${exam.id}`,
          push: false,
        });
        // The bell shows the upload time, not the moment the seed ran.
        const ids = sent.notifications.map((n) => n.id);
        if (ids.length > 0) {
          await ctx.db
            .update(notifications)
            .set({ createdAt: submittedAt })
            .where(and(eq(notifications.tenantId, tenantId), inArray(notifications.id, ids)));
        }
      }
    }

    // Tasks.
    const done = new Set(spec.doneTasks ?? []);
    const photos = new Set(spec.photoTasks ?? []);
    for (const task of content.tasks) {
      const dueSoFar = task.dueAt !== null && task.dueAt.getTime() <= now.getTime();
      const complete =
        done.has(task.title) ||
        photos.has(task.title) ||
        (done.has('*pre') && task.phase === 'pre') ||
        (done.has('*post-due') && task.phase === 'post' && dueSoFar && task.kind !== 'upload');
      if (!complete) continue;
      const completedAt = task.dueAt && task.dueAt.getTime() < now.getTime() ? task.dueAt : demoRecentAt(now, tz, '08:15');
      if (task.kind === 'upload') {
        const file = await ctx.files.save({
          tenantId,
          uploadedBy: patient.id,
          patientId: patient.id,
          purpose: 'journey.task_upload',
          originalName: `${task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`,
          mime: 'image/png',
          data: await demoPhoto(),
        });
        await ctx.db
          .insert(journeyCaseTaskFiles)
          .values({ tenantId, taskId: task.id, fileId: file.id, attachedBy: patient.id, createdAt: completedAt });
      }
      await ctx.db
        .update(journeyCaseTasks)
        .set({ completedAt, completedBy: patient.id })
        .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, task.id)));
    }

    if (spec.status === 'completed') {
      const completedAt = demoNotFuture(now, localDateAt(now, -(spec.completedDaysAgo ?? 0), 11, 0, tz));
      await ctx.db
        .update(journeyCases)
        .set({ status: 'completed', completedAt })
        .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)));
    }

    const [fresh] = await ctx.db
      .select()
      .from(journeyCases)
      .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)))
      .limit(1);
    row = fresh as JourneyCaseRow;
    await domain.syncStages(tenantId, row, await domain.clock(tenantId));
  }

}
