/**
 * pt-BR texts of the notifications sent by the journey module (in-app + push) and their in-app
 * URLs. Each one also returns its `vars`: a clinic may override the texts with
 * `theme.copy['notify.<type>.title' | '.body']` (NOTIFICATION_COPY in @jornada/shared, WL-7).
 */
import { joinNames } from './rules.js';
import { formatLongDate, formatTime } from './time.js';

/** Staff patient record with the "Jornada" tab open (web tab id `journey.case`). */
export function staffCaseUrl(patientId: string): string {
  return `/painel/pacientes/${patientId}?aba=journey.case`;
}

export const PATIENT_URLS = {
  home: '/',
  guidance: '/orientacoes',
  exams: '/orientacoes/exames',
} as const;

export const messages = {
  examSubmitted(patientName: string, examName: string) {
    return { title: 'Exame enviado', body: `${patientName} enviou ${examName} para revisão.`, vars: { patient: patientName, exam: examName } };
  },
  examApproved(examName: string) {
    return { title: 'Exame aprovado', body: `Seu exame ${examName} foi aprovado pela equipe.`, vars: { exam: examName } };
  },
  examRejected(examName: string, reason: string) {
    return { title: 'Exame precisa ser reenviado', body: `${examName}: ${reason}`, vars: { exam: examName, reason } };
  },
  examResend(examName: string) {
    return { title: 'Envie o exame novamente', body: `A equipe pediu um novo envio de ${examName}.`, vars: { exam: examName } };
  },
  surgeryDateSet(surgeryAt: Date, timeZone: string, isChange: boolean) {
    const when = `${formatLongDate(surgeryAt, timeZone)}, às ${formatTime(surgeryAt, timeZone)}`;
    const vars = { when };
    return isChange
      ? { title: 'Data da cirurgia alterada', body: `Sua cirurgia agora está marcada para ${when}.`, vars }
      : { title: 'Cirurgia marcada', body: `Sua cirurgia está marcada para ${when}.`, vars };
  },
  taskReminder(titles: string[]) {
    const vars = { tasks: joinNames(titles), count: String(titles.length) };
    if (titles.length === 1) return { title: 'Lembrete para amanhã', body: titles[0]!, vars };
    return { title: 'Lembretes para amanhã', body: joinNames(titles), vars };
  },
};
