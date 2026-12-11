/**
 * Texts of the notifications the server sends (in-app list + push) that a clinic may override in
 * the appearance editor ("Textos"), WL-7. The override keys are `notify.<type>.title` and
 * `notify.<type>.body` in `theme.copy`; `{placeholders}` are filled with the variables each
 * notification carries (plus `{clinic}`, the brand name). Without an override the module's own
 * pt-BR text is used (the defaults below are the same texts, written with the placeholders).
 */
import type { ModuleKey } from './modules.js';

export const NOTIFICATION_COPY_PREFIX = 'notify.';

export function notificationCopyKey(type: string, part: 'title' | 'body'): string {
  return `${NOTIFICATION_COPY_PREFIX}${type}.${part}`;
}

export interface NotificationCopyEntry {
  /** Notification `type` (prefixed by the module). */
  type: string;
  source: 'core' | ModuleKey;
  /** Default texts with placeholders (documentation of the module's own text). */
  title: string;
  body: string;
  /** Placeholders available in the override (besides `{clinic}`). */
  vars: readonly string[];
}

export const NOTIFICATION_COPY: readonly NotificationCopyEntry[] = [
  // ---- core (account security and LGPD)
  { type: 'auth.password_reset', source: 'core', title: 'Senha redefinida', body: 'Sua senha foi redefinida. Se não foi você, fale com a clínica.', vars: ['firstName'] },
  {
    type: 'auth.recovery_completed',
    source: 'core',
    title: 'Senha redefinida',
    body: 'Sua senha foi redefinida por um link de recuperação enviado pela equipe da {clinic}. Se não foi você, fale com a clínica.',
    vars: ['firstName'],
  },
  { type: 'privacy.request.created', source: 'core', title: 'Novo pedido LGPD', body: '{patient} pediu {request}.', vars: ['patient', 'request'] },
  { type: 'privacy.request.resolved', source: 'core', title: 'Seu pedido foi atendido', body: '{resolution}', vars: ['resolution'] },
  { type: 'privacy.consent.revoked', source: 'core', title: 'Consentimento revogado', body: '{patient} revogou o aceite {document}.', vars: ['patient', 'document'] },
  // ---- journey
  { type: 'journey.case.surgery_date', source: 'journey', title: 'Cirurgia marcada', body: 'Sua cirurgia está marcada para {when}.', vars: ['when'] },
  { type: 'journey.exam.submitted', source: 'journey', title: 'Exame enviado', body: '{patient} enviou {exam} para revisão.', vars: ['patient', 'exam'] },
  { type: 'journey.exam.approved', source: 'journey', title: 'Exame aprovado', body: 'Seu exame {exam} foi aprovado pela equipe.', vars: ['exam'] },
  { type: 'journey.exam.rejected', source: 'journey', title: 'Exame precisa ser reenviado', body: '{exam}: {reason}', vars: ['exam', 'reason'] },
  { type: 'journey.exam.resend', source: 'journey', title: 'Envie o exame novamente', body: 'A equipe pediu um novo envio de {exam}.', vars: ['exam'] },
  { type: 'journey.task.reminder', source: 'journey', title: 'Lembretes para amanhã', body: '{tasks}', vars: ['tasks', 'count'] },
  // ---- chat
  { type: 'chat.assigned', source: 'chat', title: 'Conversa encaminhada para você', body: '{actor} encaminhou a conversa com {patient}.', vars: ['actor', 'patient'] },
  // ---- agenda
  { type: 'agenda.appointment.created', source: 'agenda', title: 'Novo agendamento', body: '{appointment} — {when}.{hint}', vars: ['appointment', 'when', 'hint'] },
  { type: 'agenda.appointment.updated', source: 'agenda', title: 'Agendamento alterado', body: '{appointment} — {when}.{hint}', vars: ['appointment', 'when', 'hint'] },
  { type: 'agenda.appointment.cancelled', source: 'agenda', title: 'Agendamento cancelado', body: '{appointment} — {when}.{hint}', vars: ['appointment', 'when', 'hint'] },
  { type: 'agenda.reminder', source: 'agenda', title: 'Lembrete: {appointment}', body: '{day}{when}.{hint}', vars: ['appointment', 'day', 'when', 'hint'] },
  { type: 'agenda.reschedule.requested', source: 'agenda', title: 'Pedido de remarcação', body: '{patient} pediu para remarcar {appointment} ({when}).', vars: ['patient', 'appointment', 'when'] },
  { type: 'agenda.reschedule.kept', source: 'agenda', title: 'Horário mantido', body: '{appointment}: {when}.{note}', vars: ['appointment', 'when', 'note'] },
  {
    type: 'agenda.appointment.cancelled_in_google',
    source: 'agenda',
    title: 'Agendamento cancelado no Google Agenda',
    body: '{appointment} ({when}) foi removido do Google Agenda e cancelado no app.',
    vars: ['appointment', 'patient', 'when'],
  },
  // ---- whatsapp
  {
    type: 'whatsapp.unmatched',
    source: 'whatsapp',
    title: 'WhatsApp de número não identificado',
    body: '{contact} enviou uma mensagem pelo WhatsApp. Vincule a uma paciente ou ignore.',
    vars: ['contact', 'phone'],
  },
  {
    type: 'whatsapp.account.error',
    source: 'whatsapp',
    title: 'WhatsApp com problema na conexão',
    body: 'A Meta recusou o acesso ao número da clínica ({error}). Revise as credenciais em Configurações → WhatsApp.',
    vars: ['error'],
  },
  {
    type: 'whatsapp.account.restricted',
    source: 'whatsapp',
    title: 'WhatsApp restrito pela Meta',
    body: 'A Meta informou uma restrição na conta do WhatsApp da clínica ({event}). Veja o WhatsApp Manager.',
    vars: ['event'],
  },
  {
    type: 'whatsapp.account.quality',
    source: 'whatsapp',
    title: 'Qualidade do número do WhatsApp: {quality}',
    body: 'A Meta avaliou a qualidade do número da clínica como {quality}. Evite mensagens que as pacientes não esperam.',
    vars: ['quality'],
  },
  {
    type: 'whatsapp.template.rejected',
    source: 'whatsapp',
    title: 'Modelo do WhatsApp recusado',
    body: 'O modelo {template} foi recusado pela Meta{reason}.',
    vars: ['template', 'reason'],
  },
  {
    type: 'whatsapp.template.paused',
    source: 'whatsapp',
    title: 'Modelo do WhatsApp {status}',
    body: 'O modelo {template} foi {status} pela Meta e não será enviado até voltar a ser aprovado.',
    vars: ['template', 'status'],
  },
];
