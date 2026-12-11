import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { CHAT_PREVIEW_MAX_LENGTH, type ChatSenderType } from '@jornada/shared';
import { notifications, tenants, users } from '../../core/db/schema.js';
import { demoActivityShift, demoMarianaAnesthesiaOffset } from '../../core/demo/dates.js';
import type { ModuleContext } from '../../core/modules/types.js';
import { zonedParts, zonedTimeToUtc } from './hours.js';
import { previewOf } from './labels.js';
import { chatConversations, chatMessages, chatQuickReplies } from './schema.js';

interface SeedUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

/** A message of the script: `day` relative to today (tenant time zone) + wall-clock time. */
interface ScriptMessage {
  day: number;
  time: string;
  from: 'patient' | 'staff' | 'doctor';
  body: string;
}

interface ScriptConversation {
  /** Local part of the patient e-mail (`mariana` → mariana@<slug>.demo). */
  patient: string;
  messages: ScriptMessage[];
  /** Index (in `messages`) of the last message the team read (-1 = none). */
  staffReadUntil: number;
  /** Index of the last message the patient read (-1 = none). */
  patientReadUntil: number;
  /** Bell notification for the patient's unread team messages (as the live app would have sent). */
  notifyPatient?: boolean;
}

export const DEMO_QUICK_REPLIES: { title: string; body: string }[] = [
  {
    title: 'Lembrete de exames',
    body: 'Olá! Passando para lembrar de enviar os exames pendentes pelo app, em Orientações → Exames. Qualquer dúvida, estamos por aqui.',
  },
  {
    title: 'Confirmar horário',
    body: 'Pode confirmar o horário do seu próximo compromisso? É só tocar em “Confirmar” na aba Agenda do app.',
  },
  {
    title: 'Orientações de jejum',
    body: 'Lembre-se: jejum absoluto de 8 horas antes da cirurgia, inclusive de água. Remédios de uso contínuo só com a orientação do anestesista.',
  },
  {
    title: 'Cuidados com o curativo',
    body: 'Mantenha o curativo limpo e seco. Se notar vermelhidão, secreção ou inchaço fora do normal, envie uma foto por aqui.',
  },
  {
    title: 'Boas-vindas',
    body: 'Seja bem-vinda! Por aqui você fala direto com a nossa equipe. Respondemos em dias úteis, no horário de atendimento.',
  },
];

const WEEKDAY_PT = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Prototype conversations (docs/prototype/3-paciente-mensagens.png and 7-equipe-mensagens.png). */
function demoScript(opts: { examDate: string; julianaSurgeryWeekday: string }): ScriptConversation[] {
  return [
    {
      patient: 'mariana',
      messages: [
        { day: 0, time: '09:12', from: 'staff', body: 'Bom dia, Mariana! Recebemos seu ECG e a glicemia. Faltam só o hemograma e o coagulograma.' },
        { day: 0, time: '09:20', from: 'patient', body: 'Bom dia! Faço o hemograma amanhã cedo e já envio por aqui.' },
        { day: 0, time: '09:22', from: 'staff', body: `Perfeito. Sua avaliação anestésica ficou para ${opts.examDate} às 10:00.` },
        {
          day: 0,
          time: '11:05',
          from: 'doctor',
          body: 'Mariana, lembre de suspender o anti-inflamatório a partir de hoje. Qualquer dúvida, estou à disposição.',
        },
      ],
      // Prototype screens 1 and 3: the doctor's message is still unread (badge "1" + bell dot). Screen 7
      // (team inbox) showed a later reply of hers; the patient screens win (E2E-11).
      staffReadUntil: 3,
      patientReadUntil: 2,
      notifyPatient: true,
    },
    {
      patient: 'carla',
      messages: [
        { day: -1, time: '17:30', from: 'staff', body: 'Oi, Carla! Como você está se sentindo hoje? Lembre de manter a cinta e caminhar um pouco pela casa.' },
        { day: -1, time: '17:42', from: 'patient', body: 'Estou bem, um pouco inchada ainda, mas tranquila.' },
        { day: -1, time: '17:50', from: 'staff', body: 'É normal nessa fase. Qualquer coisa, estamos por aqui.' },
        { day: 0, time: '08:47', from: 'patient', body: 'Oi! Posso tomar banho normalmente ou preciso proteger os curativos?' },
      ],
      staffReadUntil: 2,
      patientReadUntil: 2,
    },
    {
      patient: 'juliana',
      messages: [
        { day: -2, time: '10:15', from: 'staff', body: 'Juliana, todos os seus exames foram aprovados. Está tudo pronto para a cirurgia!' },
        { day: -2, time: '10:40', from: 'patient', body: 'Que ótimo, obrigada!' },
        { day: -1, time: '16:25', from: 'patient', body: `Que horas preciso chegar ${opts.julianaSurgeryWeekday}? E posso levar acompanhante?` },
      ],
      staffReadUntil: 1,
      patientReadUntil: 0,
    },
    {
      patient: 'beatriz',
      messages: [
        { day: -1, time: '09:00', from: 'staff', body: 'Bom dia, Beatriz! Pode nos enviar a foto do 3º curativo quando puder?' },
        { day: -1, time: '15:48', from: 'patient', body: 'Enviei a foto do curativo, está tudo bem?' },
      ],
      staffReadUntil: 0,
      patientReadUntil: 0,
    },
    {
      patient: 'fernanda',
      messages: [
        {
          day: -3,
          time: '15:00',
          from: 'staff',
          body: 'Olá, Fernanda! Foi um prazer receber você na avaliação. Qualquer dúvida, é só chamar por aqui.',
        },
        { day: -2, time: '10:32', from: 'patient', body: 'Gostaria de receber o orçamento e as datas disponíveis para a cirurgia.' },
      ],
      staffReadUntil: 1,
      patientReadUntil: 0,
    },
  ];
}

/**
 * Demo data: quick replies + the prototype conversations (Mariana, Carla, Juliana, Beatriz,
 * Fernanda) with business-hours wall-clock times relative to the seed day in the tenant time zone.
 * A conversation whose last message has not happened yet today (seed run at night or early in the
 * morning) keeps its times on the previous day (`demoActivityShift`): nothing in the future, no
 * messages at 03:00. Messages are inserted directly (no jobs or realtime); the patient bell of the
 * unread team messages gets the message time.
 */
export async function seedChatDemo(ctx: ModuleContext, tenant: { id: string; slug: string }): Promise<void> {
  const { db } = ctx;
  const [existing] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(chatConversations)
    .where(eq(chatConversations.tenantId, tenant.id));
  if ((existing?.n ?? 0) > 0) return;

  const [tenantRow] = await db.select({ timezone: tenants.timezone }).from(tenants).where(eq(tenants.id, tenant.id)).limit(1);
  const tz = tenantRow?.timezone ?? 'America/Sao_Paulo';

  await db.insert(chatQuickReplies).values(DEMO_QUICK_REPLIES.map((q, order) => ({ tenantId: tenant.id, title: q.title, body: q.body, order })));

  const people: SeedUser[] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.tenantId, tenant.id), inArray(users.status, ['active', 'invited'])))
    .orderBy(asc(users.createdAt));
  const byLocal = new Map(people.map((p) => [p.email.split('@')[0]!, p]));
  const staffUser = byLocal.get('ana') ?? people.find((p) => p.role === 'staff') ?? people.find((p) => p.role === 'admin');
  const doctor = byLocal.get('samir') ?? people.find((p) => p.role === 'doctor') ?? staffUser;
  if (!staffUser || !doctor) return;

  const now = new Date();
  const today = zonedParts(now, tz);
  const at = (day: number, time: string): Date => {
    const [h, m] = time.split(':').map(Number) as [number, number];
    return zonedTimeToUtc(today.year, today.month, today.day + day, h, m, tz);
  };

  // Juliana's surgery date from the journey module when available (falls back to 6 days ahead).
  let julianaSurgery = at(6, '07:00');
  const juliana = byLocal.get('juliana');
  const journey = ctx.services.get('journey');
  if (juliana && journey && (await ctx.modules.isEnabled(tenant.id, 'journey'))) {
    try {
      const summary = await journey.getPatientSummary(tenant.id, juliana.id);
      if (summary?.surgeryAt) julianaSurgery = new Date(summary.surgeryAt);
    } catch (err) {
      ctx.logger.warn({ err }, 'journey summary unavailable while seeding chat');
    }
  }
  const surgeryLocal = zonedParts(julianaSurgery, tz);
  const weekdayIndex = new Date(Date.UTC(surgeryLocal.year, surgeryLocal.month - 1, surgeryLocal.day)).getUTCDay();
  const weekday = WEEKDAY_PT[weekdayIndex]!;
  // Same day as the journey stage and the agenda appointment (core/demo/dates.ts).
  const examDay = zonedParts(at(demoMarianaAnesthesiaOffset(now, tz), '10:00'), tz);

  const script = demoScript({
    examDate: `${pad(examDay.day)}/${pad(examDay.month)}`,
    julianaSurgeryWeekday: `${weekdayIndex === 0 || weekdayIndex === 6 ? 'no' : 'na'} ${weekday}`,
  });

  for (const conv of script) {
    const patient = byLocal.get(conv.patient);
    if (!patient || patient.role !== 'patient') continue;
    // Today when the conversation's last scripted time has passed, else the same times one day
    // earlier (core/demo/dates.ts): business hours, never in the future, last message < 24 h ago.
    const shift = demoActivityShift(now, tz, conv.messages[conv.messages.length - 1]!);
    const times = conv.messages.map((m) => at(m.day + shift, m.time));
    const rows = conv.messages.map((m, i) => {
      const senderType: ChatSenderType = m.from === 'patient' ? 'patient' : 'staff';
      const sender = m.from === 'patient' ? patient : m.from === 'doctor' ? doctor : staffUser;
      return { tenantId: tenant.id, senderType, senderId: sender.id, body: m.body, createdAt: times[i]! };
    });
    const last = rows[rows.length - 1]!;
    const lastOf = (type: ChatSenderType) => [...rows].reverse().find((r) => r.senderType === type)?.createdAt ?? null;
    const [conversation] = await db
      .insert(chatConversations)
      .values({
        tenantId: tenant.id,
        patientId: patient.id,
        lastMessageAt: last.createdAt,
        lastMessagePreview: previewOf(last.body, 0, CHAT_PREVIEW_MAX_LENGTH),
        lastMessageSenderType: last.senderType,
        lastPatientMessageAt: lastOf('patient'),
        lastStaffMessageAt: lastOf('staff'),
        staffLastReadAt: conv.staffReadUntil >= 0 ? times[conv.staffReadUntil]! : null,
        patientLastReadAt: conv.patientReadUntil >= 0 ? times[conv.patientReadUntil]! : null,
        createdAt: new Date(times[0]!.getTime() - 60_000),
      })
      .returning({ id: chatConversations.id });
    const inserted = await db
      .insert(chatMessages)
      .values(rows.map((r) => ({ ...r, conversationId: conversation!.id })))
      .returning({ id: chatMessages.id });
    if (conv.notifyPatient) {
      for (let i = conv.patientReadUntil + 1; i < conv.messages.length; i++) {
        const m = conv.messages[i]!;
        if (m.from === 'patient') continue;
        const sent = await ctx.notify.notify({
          tenantId: tenant.id,
          userIds: [patient.id],
          type: 'chat.message',
          title: m.from === 'doctor' ? doctor.name : staffUser.name,
          body: previewOf(m.body, 0, CHAT_PREVIEW_MAX_LENGTH),
          url: '/mensagens',
          tag: `chat-${conversation!.id}`,
          data: { conversationId: conversation!.id, messageId: inserted[i]!.id },
          push: false,
        });
        // The bell shows the moment of the message, not the moment the seed ran.
        const ids = sent.notifications.map((n) => n.id);
        if (ids.length > 0) {
          await db
            .update(notifications)
            .set({ createdAt: times[i]! })
            .where(and(eq(notifications.tenantId, tenant.id), inArray(notifications.id, ids)));
        }
      }
    }
  }
}
