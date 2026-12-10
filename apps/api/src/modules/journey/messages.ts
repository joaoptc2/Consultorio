/**
 * pt-BR texts of the notifications sent by the journey module (in-app + push) and their in-app
 * URLs. Kept together so a future `theme.copy` override has a single place to hook into.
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
    return { title: 'Exame enviado', body: `${patientName} enviou ${examName} para revisão.` };
  },
  examApproved(examName: string) {
    return { title: 'Exame aprovado', body: `Seu exame ${examName} foi aprovado pela equipe.` };
  },
  examRejected(examName: string, reason: string) {
    return { title: 'Exame precisa ser reenviado', body: `${examName}: ${reason}` };
  },
  examResend(examName: string) {
    return { title: 'Envie o exame novamente', body: `A equipe pediu um novo envio de ${examName}.` };
  },
  surgeryDateSet(surgeryAt: Date, timeZone: string, isChange: boolean) {
    const when = `${formatLongDate(surgeryAt, timeZone)}, às ${formatTime(surgeryAt, timeZone)}`;
    return isChange
      ? { title: 'Data da cirurgia alterada', body: `Sua cirurgia agora está marcada para ${when}.` }
      : { title: 'Cirurgia marcada', body: `Sua cirurgia está marcada para ${when}.` };
  },
  taskReminder(titles: string[]) {
    if (titles.length === 1) return { title: 'Lembrete para amanhã', body: titles[0]! };
    return { title: 'Lembretes para amanhã', body: joinNames(titles) };
  },
};
