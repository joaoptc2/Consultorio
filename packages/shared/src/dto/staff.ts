import { z } from 'zod';
import { StaffRoleSchema } from '../roles.js';
import { EmailSchema, HexColorSchema, IsoDateTime, PersonNameSchema, PhoneSchema, QueryBoolean } from './common.js';
import { UserStatusSchema } from './patient.js';

export const StaffDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: StaffRoleSchema,
  jobTitle: z.string().nullable(),
  phone: z.string().nullable(),
  isProfessional: z.boolean(),
  color: z.string().nullable(),
  status: UserStatusSchema,
  avatarUrl: z.string().nullable(),
  lastLoginAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type StaffDto = z.infer<typeof StaffDtoSchema>;

/** `GET /api/staff?professional=true&includeDisabled=true` */
export const StaffListQuerySchema = z.object({
  professional: QueryBoolean.optional(),
  includeDisabled: QueryBoolean.optional(),
});
export type StaffListQuery = z.input<typeof StaffListQuerySchema>;

export const StaffListResponseSchema = z.object({ items: z.array(StaffDtoSchema) });
export type StaffListResponse = z.infer<typeof StaffListResponseSchema>;

/** `POST /api/staff` (admin) */
export const CreateStaffBodySchema = z.object({
  name: PersonNameSchema,
  email: EmailSchema,
  role: StaffRoleSchema,
  jobTitle: z.string().trim().max(80).nullable().optional(),
  phone: PhoneSchema.nullable().optional(),
  isProfessional: z.boolean().default(false),
  color: HexColorSchema.nullable().optional(),
});
export type CreateStaffBody = z.input<typeof CreateStaffBodySchema>;

/** `PATCH /api/staff/:id` (admin) */
export const UpdateStaffBodySchema = z.object({
  name: PersonNameSchema.optional(),
  email: EmailSchema.optional(),
  role: StaffRoleSchema.optional(),
  jobTitle: z.string().trim().max(80).nullable().optional(),
  phone: PhoneSchema.nullable().optional(),
  isProfessional: z.boolean().optional(),
  color: HexColorSchema.nullable().optional(),
});
export type UpdateStaffBody = z.input<typeof UpdateStaffBodySchema>;
