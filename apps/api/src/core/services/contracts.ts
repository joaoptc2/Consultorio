/**
 * Cross-module contracts: the services modules expose to each other and the domain events they
 * emit. They live in the core so that modules never import each other's code (ARCHITECTURE §6.4–6.5).
 *
 * Providers implement these exactly (`ctx.services.provide('journey', impl)` in `onReady`).
 * Consumers call `ctx.services.get('<key>')` (undefined when the module is not installed) and MUST
 * check `ctx.modules.isEnabled(tenantId, '<key>')` before using it for a tenant.
 * All dates are ISO-8601 strings (UTC).
 */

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
}

export interface ChatService {
  /** Posts into the patient's conversation (created if missing), with realtime + push like any message. */
  postMessage(tenantId: string, input: ChatPostMessageInput): Promise<{ conversationId: string; messageId: string }>;
  getUnreadForPatient(tenantId: string, patientId: string): Promise<number>;
  getConversationIdForPatient(tenantId: string, patientId: string): Promise<string | null>;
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
  }
}
