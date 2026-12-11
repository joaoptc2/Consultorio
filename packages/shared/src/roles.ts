import { z } from 'zod';

export const ROLES = ['admin', 'doctor', 'staff', 'patient'] as const;
export type Role = (typeof ROLES)[number];
export const RoleSchema = z.enum(ROLES);

/** Roles that belong to the clinic team (everything except `patient`). */
export const STAFF_ROLES = ['admin', 'doctor', 'staff'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const StaffRoleSchema = z.enum(STAFF_ROLES);

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrador(a)',
  doctor: 'Médico(a) / Profissional',
  staff: 'Atendimento',
  patient: 'Paciente',
};

export function isStaffRole(role: Role | string): role is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Permission strings (`area.action`). Module permissions live here too so the web can hide
 * actions. Modules check them with `requirePermission(...)`.
 */
export const PERMISSIONS = [
  // --- core ---
  'patients.read',
  'patients.write',
  'patients.invite',
  'patients.disable',
  /** LGPD: export a patient's data, anonymize, answer data-subject requests (clinic admin). */
  'patients.privacy',
  'staff.read',
  'staff.write',
  'clinic.settings.manage',
  'audit.read',
  // --- journey ---
  'journey.self',
  'journey.cases.read',
  'journey.cases.manage',
  'journey.exams.review',
  'journey.templates.manage',
  // --- chat ---
  'chat.self',
  'chat.read',
  'chat.reply',
  'chat.assign',
  'chat.quick_replies.manage',
  // --- agenda ---
  'agenda.self',
  'agenda.read',
  'agenda.write',
  'agenda.manage',
  // --- whatsapp ---
  /** Patient: own WhatsApp consent. */
  'whatsapp.self',
  /** Team: WhatsApp state of a patient (24 h window, consent), template list, unmatched queue. */
  'whatsapp.read',
  /** Team: send approved templates (reminder, new message, pending tasks, invite). */
  'whatsapp.templates.send',
  /** Team: record verbal/paper consent or a revocation. */
  'whatsapp.consent.manage',
  /** Team: link or ignore messages from unknown numbers. */
  'whatsapp.unmatched.manage',
  /** Admin: account credentials, webhook, template catalog. */
  'whatsapp.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PermissionSchema = z.enum(PERMISSIONS);

const TEAM_COMMON: Permission[] = [
  'patients.read',
  'patients.write',
  'patients.invite',
  'staff.read',
  'journey.cases.read',
  'journey.cases.manage',
  'journey.exams.review',
  'chat.read',
  'chat.reply',
  'chat.assign',
  'agenda.read',
  'agenda.write',
  'whatsapp.read',
  'whatsapp.templates.send',
  'whatsapp.consent.manage',
  'whatsapp.unmatched.manage',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: [
    ...TEAM_COMMON,
    'patients.disable',
    'patients.privacy',
    'staff.write',
    'clinic.settings.manage',
    'audit.read',
    'journey.templates.manage',
    'chat.quick_replies.manage',
    'agenda.manage',
    'whatsapp.manage',
  ],
  doctor: [...TEAM_COMMON],
  staff: [...TEAM_COMMON, 'patients.disable'],
  patient: ['journey.self', 'chat.self', 'agenda.self', 'whatsapp.self'],
};

export function permissionsForRole(role: Role): Permission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}

export function hasPermission(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}
