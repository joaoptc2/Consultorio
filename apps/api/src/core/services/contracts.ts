/**
 * Cross-module contracts: the services modules expose to each other and the domain events they
 * emit. They live in the core so that modules never import each other's code (ARCHITECTURE §6.4–6.5).
 *
 * Providers implement these exactly (`ctx.services.provide('journey', impl)` in `onReady`).
 * Consumers call `ctx.services.get('<key>')` (undefined when the module is not installed) and MUST
 * check `ctx.modules.isEnabled(tenantId, '<key>')` before using it for a tenant.
 * All dates are ISO-8601 strings (UTC).
 */

import type { ChatChannel, ChatDeliveryStatus, ChatMessage } from '@jornada/shared';

/** Visual tone of a badge/label, mapped to theme tokens by the web. */
export type Tone = 'neutral' | 'accent' | 'success' | 'info' | 'warning' | 'danger';

// ---------------------------------------------------------------------------------------------
// journey
// ---------------------------------------------------------------------------------------------

export type JourneyCaseStatus = 'evaluation' | 'pre_op' | 'surgery_scheduled' | 'post_op' | 'completed' | 'cancelled';

/** Clinical summary of a patient's current case (slot `patient.summary`, chat sidebar, agenda detail). */
export interface JourneyPatientSummary {
  caseId: string;
  procedureName: string;
  surgeonId: string | null;
  surgeonName: string | null;
  surgeryAt: string | null;
  /** Free text such as "06:00" (admission time), when known. */
  admissionTime: string | null;
  location: string | null;
  status: JourneyCaseStatus;
  /** e.g. "Pré · exames pendentes", "Pós · 6º dia", "Avaliação feita". */
  phaseLabel: string;
  phaseTone: Tone;
  /** e.g. "Hemograma e coagulograma" — null when nothing is pending. */
  pendingLabel: string | null;
  /** Staff note or computed next step, e.g. "Cobrar hemograma e coagulograma". */
  nextStep: string | null;
}

export interface JourneyService {
  /** Summary of the patient's current (active) case, or null when there is none. */
  getPatientSummary(tenantId: string, patientId: string): Promise<JourneyPatientSummary | null>;
  /** Batch version for lists (avoid N+1). Patients without a current case are absent from the map. */
  getPatientSummaries(tenantId: string, patientIds: string[]): Promise<Map<string, JourneyPatientSummary>>;
  /** True when `caseId` is a case of this tenant that belongs to `patientId` (any status). */
  caseBelongsToPatient(tenantId: string, caseId: string, patientId: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------------------------
// chat
// ---------------------------------------------------------------------------------------------

export interface ChatPostMessageInput {
  patientId: string;
  body: string;
  /** `staff` requires `senderId` (a staff user of the tenant); `system` messages have no sender. */
  senderType: 'staff' | 'system';
  senderId?: string | null;
  /**
   * Bell + push for the patient (default true). Modules that already send their own notification
   * for the same event (agenda reminders, reschedule requests) pass `false`: one event, one alert.
   */
  notify?: boolean;
  /**
   * Also deliver through the conversation's external channel (WhatsApp free text) when it is not
   * `app`. Default: same as `notify`. A message that is not delivered externally is stored with
   * `channel: 'app'` (a module that sends its own external copy — e.g. a WhatsApp template — links
   * it later with `setDeliveryStatus({ messageId, externalId, ... })`).
   */
  external?: boolean;
  /**
   * The message echoes something the patient just did herself (e.g. her reschedule request): it is
   * marked as read by the patient, so it creates no unread badge.
   */
  readByPatient?: boolean;
}

/** Message handed to an external channel adapter (`ChannelAdapter.send`). */
export interface ChannelOutboundMessage {
  tenantId: string;
  conversationId: string;
  patient: { id: string; name: string; phone: string | null; phoneE164: string | null };
  message: ChatMessage;
  /** Notification title: the sender label (“Ana · Atendimento”) or the team name. */
  title: string;
  /** One-line preview of the message. */
  preview: string;
  /**
   * The patient already read the message in the app when the delivery job ran (e.g. the chat was
   * open). The `app` adapter then skips the bell/push; external channels deliver anyway.
   */
  readByPatient: boolean;
}

/** Provider error of a failed delivery (never message content). */
export interface ChatDeliveryErrorInput {
  code?: string | number | null;
  title?: string | null;
  detail?: string | null;
}

export interface ChannelSendResult {
  /**
   * Delivery status right after `send`: usually `queued` (accepted; the adapter reports `sent` /
   * `delivered` / `read` / `failed` later with `ChatService.setDeliveryStatus`), or `skipped` /
   * `failed` with a `reason`. Null/omitted = nothing to record (the `app` adapter).
   */
  status?: ChatDeliveryStatus | null;
  /** Provider message id, when already known (stored in `chat_messages.external_id`). */
  externalId?: string | null;
  /** Machine-readable reason of `skipped` / `failed` (`window_closed`, `not_connected`, `opted_out`…). */
  reason?: string | null;
  error?: ChatDeliveryErrorInput | null;
  /** Skip the in-app bell + push for this message (e.g. the clinic chose WhatsApp only). Default false. */
  suppressAppNotification?: boolean;
}

/**
 * External leg of a chat channel (e.g. `whatsapp`). Every message is stored in `chat_messages` and
 * shown in the app regardless of channel; the chat module ALWAYS notifies the patient in the app and,
 * when the message channel is not `app`, also calls the adapter registered for it (once per message:
 * a retry of the delivery job does not call `send` again after a status was recorded).
 *
 * Adapters are registered per process (`chat.registerChannel` in the provider's `onReady`), so they
 * must check `ctx.modules.isEnabled(tenantId, '<module>')` themselves and return
 * `{ status: 'skipped', reason: 'not_connected' }` when they cannot deliver for that tenant.
 * `send` should be fast (enqueue a job) and must not throw for failures it can report later.
 */
export interface ChannelAdapter {
  readonly channel: ChatChannel;
  send(message: ChannelOutboundMessage): Promise<ChannelSendResult>;
}

/** Inbound message from an external channel (`ChatService.receiveInbound`). */
export interface ChatInboundInput {
  patientId: string;
  body: string;
  /** Files already stored with `ctx.files.save` (purpose `chat.attachment`, patientId = uploadedBy = patient). */
  fileIds?: string[];
  /** Provider message id (unique per tenant + channel): a repeated id returns the existing message. */
  externalId?: string | null;
  /** Idempotency key (unique per conversation), e.g. `'wa:' + wamid`. */
  clientId?: string | null;
  channel: ChatChannel;
}

export interface ChatInboundResult {
  conversationId: string;
  messageId: string;
  /** False when `externalId` / `clientId` matched an existing message (webhook retry). */
  created: boolean;
}

export interface ChatDeliveryStatusInput {
  /** External channel of the delivery (not `app`). The message's `channel` is set to it. */
  channel: ChatChannel;
  /** Our message id (preferred), or the provider id stored before (`externalId`). */
  messageId?: string | null;
  /** Provider message id. With `messageId`, it is stored on the message (links a template copy to its wamid). */
  externalId?: string | null;
  status: ChatDeliveryStatus;
  /** When the provider reported the status (default now). */
  at?: string | Date | null;
  reason?: string | null;
  error?: ChatDeliveryErrorInput | null;
}

export interface ChatDeliveryStatusResult {
  messageId: string;
  conversationId: string;
  /** Status stored after the call (unchanged when the update would go backwards). */
  status: ChatDeliveryStatus;
  changed: boolean;
}

export interface ChatService {
  /** Posts into the patient's conversation (created if missing), with realtime and — unless `notify: false` — bell + push. */
  postMessage(tenantId: string, input: ChatPostMessageInput): Promise<{ conversationId: string; messageId: string }>;
  getUnreadForPatient(tenantId: string, patientId: string): Promise<number>;
  getConversationIdForPatient(tenantId: string, patientId: string): Promise<string | null>;
  /** Registers the adapter of an external channel (process-wide; call once in `onReady`). `app` cannot be replaced. */
  registerChannel(adapter: ChannelAdapter): void;
  /**
   * Stores a message from the patient received through an external channel: marks the conversation
   * channel, reopens it, emits `chat:message` / `chat.message.created`, notifies the team and
   * schedules the out-of-hours reply. Throws 404 for unknown patients, 409 `PATIENT_DISABLED` for
   * disabled ones and `MODULE_DISABLED` when chat is off for the tenant.
   */
  receiveInbound(tenantId: string, input: ChatInboundInput): Promise<ChatInboundResult>;
  /**
   * Records the external delivery status of a staff/system message. Only advances
   * (queued < skipped < sent < delivered < read; `failed` is terminal) and emits
   * `chat:message:updated` (patient + staff rooms) when it changed. Null when the message is unknown.
   */
  setDeliveryStatus(tenantId: string, input: ChatDeliveryStatusInput): Promise<ChatDeliveryStatusResult | null>;
}

// ---------------------------------------------------------------------------------------------
// agenda
// ---------------------------------------------------------------------------------------------

export type AppointmentKind = 'surgery' | 'consultation' | 'return' | 'exam' | 'other';
export type AppointmentStatus =
  | 'pending_confirmation'
  | 'confirmed'
  | 'reschedule_requested'
  | 'cancelled'
  | 'completed'
  | 'no_show';

export interface AgendaAppointmentSummary {
  id: string;
  kind: AppointmentKind;
  title: string;
  startsAt: string;
  endsAt: string;
  admissionAt: string | null;
  status: AppointmentStatus;
  professionalId: string | null;
  professionalName: string | null;
  locationName: string | null;
}

export interface AgendaService {
  /** Future (not cancelled) appointments of the patient, soonest first. */
  getUpcomingForPatient(tenantId: string, patientId: string, limit?: number): Promise<AgendaAppointmentSummary[]>;
  /** Next surgery of the patient (not cancelled), or null. */
  getNextSurgeryForPatient(tenantId: string, patientId: string): Promise<AgendaAppointmentSummary | null>;
}

// ---------------------------------------------------------------------------------------------
// Registration (declaration merging)
// ---------------------------------------------------------------------------------------------

declare module './types.js' {
  interface ModuleServices {
    journey: JourneyService;
    chat: ChatService;
    agenda: AgendaService;
  }
}

declare module '../events/types.js' {
  interface DomainEvents {
    'agenda.appointment.changed': {
      tenantId: string;
      appointmentId: string;
      change: 'created' | 'updated' | 'cancelled';
      /** True when the change came from Google Calendar (inbound sync). */
      fromGoogle: boolean;
      patientId: string | null;
      kind: AppointmentKind;
      status: AppointmentStatus;
      startsAt: string;
      endsAt: string;
      admissionAt: string | null;
      locationName: string | null;
      professionalId: string | null;
      caseId: string | null;
    };
    'journey.case.updated': {
      tenantId: string;
      caseId: string;
      patientId: string;
      status: JourneyCaseStatus;
      surgeryAt: string | null;
    };
    'journey.exam.submitted': {
      tenantId: string;
      caseId: string;
      patientId: string;
      examId: string;
      examName: string;
    };
    'chat.message.created': {
      tenantId: string;
      conversationId: string;
      messageId: string;
      patientId: string;
      senderType: 'patient' | 'staff' | 'system';
    };
    /** A staff member read the conversation up to its latest message (the read marker moved). */
    'chat.conversation.read': {
      tenantId: string;
      conversationId: string;
      patientId: string;
      /** Staff user id. */
      readBy: string;
      /** New staff read marker (ISO). */
      at: string;
    };
    /**
     * Appointment reminder sent by the agenda (automatic job or the staff “Enviar lembrete” in the app),
     * after the in-app notification and the chat copy. External channels (WhatsApp templates) listen.
     */
    'agenda.reminder.sent': {
      tenantId: string;
      appointmentId: string;
      patientId: string;
      startsAt: string;
      endsAt: string;
      locationName: string | null;
      /** The appointment awaits the patient's confirmation (offer “Confirmar presença”). */
      needsConfirmation: boolean;
      /** True when a staff member sent it (`remind`), false for the automatic reminder. */
      manual: boolean;
      /** Chat copy of the reminder (null when chat is off or posting failed) — link the external send to it. */
      chatMessageId: string | null;
    };
    /** The journey reminded a patient of tasks due tomorrow (one event per patient and run). */
    'journey.task.reminder.sent': {
      tenantId: string;
      patientId: string;
      caseId: string;
      /** Number of tasks due. */
      count: number;
      /** Earliest due date of those tasks (ISO). */
      dueAt: string;
    };
    /**
     * The patient tapped a quick-reply button of a WhatsApp template. Emitted by the whatsapp module
     * (already resolved to the tenant's patient); payloads are owned by the module that created the
     * template, e.g. `agenda.confirm:<appointmentId>` / `agenda.reschedule:<appointmentId>` (agenda).
     */
    'whatsapp.button.reply': {
      tenantId: string;
      patientId: string;
      payload: string;
      /** ISO time of the reply. */
      at: string;
    };
  }
}
