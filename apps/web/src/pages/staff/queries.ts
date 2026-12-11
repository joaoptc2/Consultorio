import type {
  AuditLogListQuery,
  AuditLogListResponse,
  ClinicInfoDto,
  ClinicModuleDto,
  ClinicModuleListResponse,
  CreatePatientBody,
  CreateStaffBody,
  InviteResponse,
  PatientDto,
  PatientListQuery,
  PatientListResponse,
  PatientPhoneLookupResponse,
  StaffDto,
  StaffListResponse,
  UpdatePatientBody,
  UpdateStaffBody,
} from '@jornada/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';

/** Core query keys of the team area (modules use their own prefixes). */
export const staffKeys = {
  patients: ['patients'] as const,
  patientList: (params: PatientListQuery) => ['patients', 'list', params] as const,
  patient: (id: string) => ['patients', 'detail', id] as const,
  phoneLookup: (phoneE164: string, excludeId: string | undefined) => ['patients', 'phone-lookup', phoneE164, excludeId ?? null] as const,
  team: ['staff'] as const,
  teamList: (includeDisabled: boolean) => ['staff', 'list', { includeDisabled }] as const,
  clinic: ['admin', 'clinic'] as const,
  adminModules: ['admin', 'modules'] as const,
  audit: (params: AuditLogListQuery) => ['admin', 'audit', params] as const,
};

/** Pagination params are `z.coerce` inputs (typed `unknown`): keep only real numbers. */
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

// ------------------------------------------------------------------ patients

export function usePatients(params: PatientListQuery) {
  return useQuery({
    queryKey: staffKeys.patientList(params),
    queryFn: ({ signal }) =>
      api.get<PatientListResponse>(endpoints.patients.list, {
        signal,
        query: { page: num(params.page), pageSize: num(params.pageSize), q: params.q, status: params.status },
      }),
    placeholderData: keepPreviousData,
  });
}

export function usePatient(id: string) {
  return useQuery({
    queryKey: staffKeys.patient(id),
    queryFn: ({ signal }) => api.get<PatientDto>(endpoints.patients.byId(id), { signal }),
    enabled: id !== '',
    // Every GET is audited (LGPD): avoid refetching on every focus.
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * Other patients of the clinic with the same phone (with or without the 9th digit). Pass the
 * already-normalized E.164 number (null = no lookup). Lookups with matches are audited (LGPD).
 */
export function usePatientPhoneLookup(phoneE164: string | null, excludeId?: string) {
  return useQuery({
    queryKey: staffKeys.phoneLookup(phoneE164 ?? '', excludeId),
    queryFn: ({ signal }) =>
      api.get<PatientPhoneLookupResponse>(endpoints.patients.phoneLookup, { signal, query: { phone: phoneE164, excludeId } }),
    enabled: phoneE164 !== null,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

function usePatientCacheUpdate() {
  const queryClient = useQueryClient();
  return (patient: PatientDto) => {
    queryClient.setQueryData(staffKeys.patient(patient.id), patient);
    void queryClient.invalidateQueries({ queryKey: [...staffKeys.patients, 'list'] });
  };
}

export function useCreatePatient() {
  const update = usePatientCacheUpdate();
  return useMutation({
    mutationFn: (body: CreatePatientBody) => api.post<PatientDto>(endpoints.patients.list, body),
    onSuccess: update,
  });
}

export function useUpdatePatient(id: string) {
  const update = usePatientCacheUpdate();
  return useMutation({
    mutationFn: (body: UpdatePatientBody) => api.patch<PatientDto>(endpoints.patients.byId(id), body),
    onSuccess: update,
  });
}

export function useInvitePatient() {
  return useMutation({ mutationFn: (id: string) => api.post<InviteResponse>(endpoints.patients.invite(id)) });
}

export function useSetPatientEnabled(id: string) {
  const update = usePatientCacheUpdate();
  return useMutation({
    mutationFn: (enabled: boolean) => api.post<PatientDto>(enabled ? endpoints.patients.enable(id) : endpoints.patients.disable(id)),
    onSuccess: update,
  });
}

// ------------------------------------------------------------------ team

export function useTeam(includeDisabled: boolean) {
  return useQuery({
    queryKey: staffKeys.teamList(includeDisabled),
    queryFn: ({ signal }) => api.get<StaffListResponse>(endpoints.staff.list, { signal, query: { includeDisabled: includeDisabled || undefined } }),
    placeholderData: keepPreviousData,
  });
}

function useInvalidateTeam() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: staffKeys.team });
}

export function useCreateStaff() {
  const invalidate = useInvalidateTeam();
  return useMutation({ mutationFn: (body: CreateStaffBody) => api.post<StaffDto>(endpoints.staff.list, body), onSuccess: invalidate });
}

export function useUpdateStaff() {
  const invalidate = useInvalidateTeam();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateStaffBody }) => api.patch<StaffDto>(endpoints.staff.byId(id), body),
    onSuccess: invalidate,
  });
}

export function useInviteStaff() {
  const invalidate = useInvalidateTeam();
  return useMutation({ mutationFn: (id: string) => api.post<InviteResponse>(endpoints.staff.invite(id)), onSuccess: invalidate });
}

export function useSetStaffEnabled() {
  const invalidate = useInvalidateTeam();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.post<StaffDto>(enabled ? endpoints.staff.enable(id) : endpoints.staff.disable(id)),
    onSuccess: invalidate,
  });
}

// ------------------------------------------------------------------ clinic admin

export function useClinicInfo() {
  return useQuery({ queryKey: staffKeys.clinic, queryFn: ({ signal }) => api.get<ClinicInfoDto>(endpoints.admin.clinic, { signal }) });
}

export function useAdminModules() {
  return useQuery({
    queryKey: staffKeys.adminModules,
    queryFn: ({ signal }) => api.get<ClinicModuleListResponse>(endpoints.admin.modules, { signal }),
  });
}

export function useUpdateAdminModuleSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, patch }: { key: string; patch: Record<string, unknown> }) =>
      api.put<ClinicModuleDto>(endpoints.admin.moduleSettings(key), patch),
    onSuccess: (module) => {
      queryClient.setQueryData<ClinicModuleListResponse>(staffKeys.adminModules, (current) =>
        current ? { items: current.items.map((m) => (m.key === module.key ? module : m)) } : current,
      );
    },
  });
}

export function useAuditLogs(params: AuditLogListQuery) {
  return useQuery({
    queryKey: staffKeys.audit(params),
    queryFn: ({ signal }) =>
      api.get<AuditLogListResponse>(endpoints.admin.auditLogs, {
        signal,
        query: {
          page: num(params.page),
          pageSize: num(params.pageSize),
          action: params.action,
          actorType: params.actorType,
          actorId: params.actorId,
          entity: params.entity,
          entityId: params.entityId,
          from: params.from,
          to: params.to,
        },
      }),
    placeholderData: keepPreviousData,
  });
}
