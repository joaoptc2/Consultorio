/**
 * TanStack Query hooks of the agenda module (patient + team + catalog + Google + clinic settings).
 * Keys come from `agendaKeys` (all under `['agenda', …]`).
 */
import type {
  AgendaAppointmentDetail,
  AgendaAppointmentDto,
  AgendaAppointmentListResponse,
  AgendaAvailabilityResponse,
  AgendaCancelBody,
  AgendaCreateAppointmentBody,
  AgendaDeleteResponse,
  AgendaExternalEventListResponse,
  AgendaGoogleCalendarListResponse,
  AgendaGoogleConnectResponse,
  AgendaGoogleFinishBody,
  AgendaGoogleFinishResponse,
  AgendaGoogleLinksBody,
  AgendaGooglePrivacyBody,
  AgendaGoogleStatusDto,
  AgendaGoogleSyncNowResponse,
  AgendaLocationCreateBody,
  AgendaLocationDto,
  AgendaLocationListResponse,
  AgendaLocationUpdateBody,
  AgendaPatientAppointmentDto,
  AgendaPatientAppointmentsResponse,
  AgendaPatientAppointmentsStaffResponse,
  AgendaPatientRescheduleBody,
  AgendaProfessionalListResponse,
  AgendaRemindResponse,
  AgendaRescheduleListResponse,
  AgendaRescheduleRequestDto,
  AgendaResolveRescheduleBody,
  AgendaStatsDto,
  AgendaTodayResponse,
  AgendaTypeCreateBody,
  AgendaTypeListResponse,
  AgendaAppointmentTypeDto,
  AgendaTypeUpdateBody,
  AgendaUpdateAppointmentBody,
  ClinicModuleDto,
  ClinicModuleListResponse,
  PatientDto,
  PatientListResponse,
} from '@jornada/shared';
import { type QueryClient, type QueryKey, keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';
import { type AppointmentRangeParams, agendaKeys, agendaPaths } from '../api';

const opts = { cancelRefetch: false } as const;

/** Everything that shows appointments to the team (grid, today, stats, patient tabs, requests). */
export function invalidateStaffAgenda(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: agendaKeys.appointmentsAll }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.appointmentAll }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.today }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.stats }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.rescheduleAll }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.patientRecordAll }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.patientNextAll }, opts);
  void qc.invalidateQueries({ queryKey: agendaKeys.availabilityAll }, opts);
}

/** Cache entries captured before an optimistic change (restored as they were on error). */
type CacheSnapshot = Array<[QueryKey, unknown]>;

function restoreSnapshot(qc: QueryClient, snapshot: CacheSnapshot | undefined): void {
  for (const [key, data] of snapshot ?? []) qc.setQueryData(key, data);
}

/**
 * Optimistic change of one appointment in every team cache that lists it (week grid, "Hoje") and
 * in its detail. `patch` returning null removes it from the lists (e.g. cancelled, which the
 * list endpoints hide). Returns the previous data for rollback.
 */
async function patchStaffAppointment(
  qc: QueryClient,
  id: string,
  patch: (appointment: AgendaAppointmentDto) => AgendaAppointmentDto | null,
  detailPatch: (detail: AgendaAppointmentDetail) => AgendaAppointmentDetail,
): Promise<CacheSnapshot> {
  const lists = [agendaKeys.appointmentsAll, agendaKeys.today] as const;
  await Promise.all([...lists, agendaKeys.appointment(id)].map((queryKey) => qc.cancelQueries({ queryKey })));
  const snapshot: CacheSnapshot = [...lists.flatMap((queryKey) => qc.getQueriesData({ queryKey })), ...qc.getQueriesData({ queryKey: agendaKeys.appointment(id) })];
  const patchItems = <T extends { items: AgendaAppointmentDto[] }>(current: T | undefined): T | undefined =>
    current ? { ...current, items: current.items.flatMap((a) => (a.id === id ? (patch(a) ?? []) : [a])) } : current;
  qc.setQueriesData<AgendaAppointmentListResponse>({ queryKey: agendaKeys.appointmentsAll }, patchItems);
  qc.setQueriesData<AgendaTodayResponse>({ queryKey: agendaKeys.today }, patchItems);
  qc.setQueryData<AgendaAppointmentDetail>(agendaKeys.appointment(id), (current) => (current ? detailPatch(current) : current));
  return snapshot;
}

// ================================================================= patient

export function usePatientAppointments() {
  return useQuery({
    queryKey: agendaKeys.patientAppointments,
    queryFn: ({ signal }) => api.get<AgendaPatientAppointmentsResponse>(agendaPaths.meAppointments, { signal }),
  });
}

/** Replaces one appointment in the patient list cache (optimistic or from the server answer). */
function patchPatientAppointment(qc: QueryClient, id: string, patch: (a: AgendaPatientAppointmentDto) => AgendaPatientAppointmentDto) {
  qc.setQueryData<AgendaPatientAppointmentsResponse>(agendaKeys.patientAppointments, (current) =>
    current
      ? {
          upcoming: current.upcoming.map((a) => (a.id === id ? patch(a) : a)),
          recent: current.recent.map((a) => (a.id === id ? patch(a) : a)),
        }
      : current,
  );
}

/** "Confirmar" (optimistic: the badge turns "Confirmado" immediately, rolled back on error). */
export function useConfirmAppointment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<AgendaPatientAppointmentDto>(agendaPaths.meConfirm(id), {}),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: agendaKeys.patientAppointments });
      const previous = qc.getQueryData<AgendaPatientAppointmentsResponse>(agendaKeys.patientAppointments);
      patchPatientAppointment(qc, id, (a) => ({ ...a, status: 'confirmed', canConfirm: false, confirmedAt: new Date().toISOString() }));
      return { previous };
    },
    onError: (_error, _id, context) => {
      if (context?.previous) qc.setQueryData(agendaKeys.patientAppointments, context.previous);
    },
    onSuccess: (dto) => patchPatientAppointment(qc, dto.id, () => dto),
    onSettled: () => void qc.invalidateQueries({ queryKey: agendaKeys.patient }, opts),
  });
}

export function useRequestReschedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AgendaPatientRescheduleBody }) =>
      api.post<AgendaPatientAppointmentDto>(agendaPaths.meReschedule(id), body),
    onSuccess: (dto) => {
      patchPatientAppointment(qc, dto.id, () => dto);
      void qc.invalidateQueries({ queryKey: agendaKeys.patient }, opts);
    },
  });
}

// ================================================================= team: reads

export function useAppointments(params: AppointmentRangeParams, enabled = true) {
  return useQuery({
    queryKey: agendaKeys.appointments(params),
    queryFn: ({ signal }) =>
      api.get<AgendaAppointmentListResponse>(agendaPaths.appointments, {
        signal,
        query: { from: params.from, to: params.to, professionalId: params.professionalId ?? undefined },
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useExternalEvents(params: AppointmentRangeParams, enabled = true) {
  return useQuery({
    queryKey: agendaKeys.external(params),
    queryFn: ({ signal }) =>
      api.get<AgendaExternalEventListResponse>(agendaPaths.externalEvents, {
        signal,
        query: { from: params.from, to: params.to, professionalId: params.professionalId ?? undefined },
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Appointment detail (journey context, conversation, reminder text + wa.me link). Every GET is
 * audited (LGPD), so it is not refetched on focus.
 */
export function useAppointment(id: string | null) {
  return useQuery({
    queryKey: agendaKeys.appointment(id ?? ''),
    queryFn: ({ signal }) => api.get<AgendaAppointmentDetail>(agendaPaths.appointment(id ?? ''), { signal }),
    enabled: Boolean(id),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useProfessionals() {
  return useQuery({
    queryKey: agendaKeys.professionals,
    queryFn: ({ signal }) => api.get<AgendaProfessionalListResponse>(agendaPaths.professionals, { signal }),
    staleTime: 5 * 60_000,
  });
}

export function useAppointmentTypes(includeInactive = false) {
  return useQuery({
    queryKey: agendaKeys.types(includeInactive),
    queryFn: ({ signal }) => api.get<AgendaTypeListResponse>(agendaPaths.types, { signal, query: { includeInactive: includeInactive || undefined } }),
    staleTime: 5 * 60_000,
  });
}

export function useLocations(includeInactive = false) {
  return useQuery({
    queryKey: agendaKeys.locations(includeInactive),
    queryFn: ({ signal }) => api.get<AgendaLocationListResponse>(agendaPaths.locations, { signal, query: { includeInactive: includeInactive || undefined } }),
    staleTime: 5 * 60_000,
  });
}

export function useToday(enabled = true) {
  return useQuery({
    queryKey: agendaKeys.today,
    queryFn: ({ signal }) => api.get<AgendaTodayResponse>(agendaPaths.today, { signal }),
    enabled,
    refetchInterval: 5 * 60_000,
  });
}

export function useAgendaStats(enabled = true) {
  return useQuery({
    queryKey: agendaKeys.stats,
    queryFn: ({ signal }) => api.get<AgendaStatsDto>(agendaPaths.stats, { signal }),
    enabled,
  });
}

export function useRescheduleRequests(status: 'open' | 'resolved' | 'all' = 'open', enabled = true) {
  return useQuery({
    queryKey: agendaKeys.reschedule(status),
    queryFn: ({ signal }) => api.get<AgendaRescheduleListResponse>(agendaPaths.rescheduleRequests, { signal, query: { status } }),
    enabled,
  });
}

/** Patient record → tab "Agenda" (audited on the server; not refetched on focus). */
export function usePatientRecordAppointments(patientId: string) {
  return useQuery({
    queryKey: agendaKeys.patientRecord(patientId),
    queryFn: ({ signal }) => api.get<AgendaPatientAppointmentsStaffResponse>(agendaPaths.patientAppointments(patientId), { signal }),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** Next appointment of a patient (not audited list route), for “Ver na agenda”. */
export function usePatientNextAppointment(patientId: string, enabled = true) {
  return useQuery({
    queryKey: agendaKeys.patientNext(patientId),
    queryFn: async ({ signal }) => {
      const now = Date.now();
      const { items } = await api.get<AgendaAppointmentListResponse>(agendaPaths.appointments, {
        signal,
        query: { patientId, from: new Date(now).toISOString(), to: new Date(now + 60 * 86_400_000).toISOString() },
      });
      return items.filter((a) => a.status !== 'cancelled').sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0] ?? null;
    },
    enabled: enabled && Boolean(patientId),
    staleTime: 60_000,
  });
}

export function useAvailability(params: { professionalId: string; date: string; durationMin: number; excludeId: string | null }, enabled = true) {
  return useQuery({
    queryKey: agendaKeys.availability(params.professionalId, params.date, params.durationMin, params.excludeId),
    queryFn: ({ signal }) =>
      api.get<AgendaAvailabilityResponse>(agendaPaths.availability, {
        signal,
        query: {
          professionalId: params.professionalId,
          date: params.date,
          durationMin: params.durationMin,
          excludeAppointmentId: params.excludeId ?? undefined,
        },
      }),
    enabled: enabled && Boolean(params.professionalId) && /^\d{4}-\d{2}-\d{2}$/.test(params.date) && params.durationMin >= 5,
    staleTime: 15_000,
  });
}

/** Patient search of the appointment dialog (core patients list, active + invited). */
export function usePatientSearch(q: string, enabled = true) {
  return useQuery({
    queryKey: agendaKeys.patientSearch(q),
    queryFn: ({ signal }) => api.get<PatientListResponse>(endpoints.patients.list, { signal, query: { q: q || undefined, pageSize: 8, page: 1 } }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

/**
 * Name of a preselected patient (slot “Novo agendamento” only knows the id). Reuses the core
 * patient record cache when present (no second audited read).
 */
export function usePatientRef(patientId: string | null, enabled = true) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: agendaKeys.patientRef(patientId ?? ''),
    queryFn: async ({ signal }) => {
      const cached = qc.getQueryData<PatientDto>(['patients', 'detail', patientId]);
      if (cached) return { id: cached.id, name: cached.name };
      const patient = await api.get<PatientDto>(endpoints.patients.byId(patientId ?? ''), { signal });
      return { id: patient.id, name: patient.name };
    },
    enabled: enabled && Boolean(patientId),
    staleTime: 10 * 60_000,
  });
}

// ================================================================= team: writes

export function useCreateAppointment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AgendaCreateAppointmentBody) => api.post<AgendaAppointmentDto>(agendaPaths.appointments, body),
    onSuccess: () => invalidateStaffAgenda(qc),
  });
}

/** True when the PATCH only changes the status (marked as done / no-show): safe to apply optimistically. */
function isStatusOnly(body: AgendaUpdateAppointmentBody): body is AgendaUpdateAppointmentBody & { status: NonNullable<AgendaUpdateAppointmentBody['status']> } {
  const keys = Object.keys(body).filter((key) => body[key as keyof AgendaUpdateAppointmentBody] !== undefined);
  return keys.length === 1 && keys[0] === 'status' && Boolean(body.status);
}

/**
 * Edits go to the server first (it answers 409 with the conflicts); a status-only change ("Marcar
 * como realizado" / "Não compareceu") is applied optimistically and rolled back on error.
 */
export function useUpdateAppointment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AgendaUpdateAppointmentBody }) => api.patch<AgendaAppointmentDto>(agendaPaths.appointment(id), body),
    onMutate: async ({ id, body }) => {
      if (!isStatusOnly(body)) return undefined;
      const status = body.status;
      return { snapshot: await patchStaffAppointment(qc, id, (a) => ({ ...a, status }), (d) => ({ ...d, status })) };
    },
    onError: (_error, _variables, context) => restoreSnapshot(qc, context?.snapshot),
    onSettled: () => invalidateStaffAgenda(qc),
  });
}

/** Cancel: the appointment leaves the grid and "Hoje" at once (restored if the server refuses). */
export function useCancelAppointment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AgendaCancelBody }) => api.post<AgendaAppointmentDto>(agendaPaths.cancel(id), body),
    onMutate: async ({ id, body }) => ({
      snapshot: await patchStaffAppointment(
        qc,
        id,
        () => null,
        (d) => ({ ...d, status: 'cancelled', cancelledAt: new Date().toISOString(), cancelReason: body.reason ?? null }),
      ),
    }),
    onError: (_error, _variables, context) => restoreSnapshot(qc, context?.snapshot),
    onSettled: () => invalidateStaffAgenda(qc),
  });
}

export function useRemind() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, via }: { id: string; via: 'app' | 'whatsapp' }) => api.post<AgendaRemindResponse>(agendaPaths.remind(id), { via }),
    onSuccess: (result, { id }) => {
      qc.setQueryData<AgendaAppointmentDetail>(agendaKeys.appointment(id), (current) => (current ? { ...current, lastReminderAt: result.remindedAt } : current));
    },
  });
}

/** Resolving a request removes it from the open lists right away (restored on error). */
export function useResolveReschedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: AgendaResolveRescheduleBody }) =>
      api.post<AgendaRescheduleRequestDto>(agendaPaths.resolveReschedule(id), body),
    onMutate: async ({ id }) => {
      const queryKey = agendaKeys.reschedule('open');
      await qc.cancelQueries({ queryKey });
      const snapshot: CacheSnapshot = qc.getQueriesData({ queryKey });
      qc.setQueriesData<AgendaRescheduleListResponse>({ queryKey }, (current) =>
        current ? { ...current, items: current.items.filter((request) => request.id !== id) } : current,
      );
      return { snapshot };
    },
    onError: (_error, _variables, context) => restoreSnapshot(qc, context?.snapshot),
    onSettled: () => invalidateStaffAgenda(qc),
  });
}

// ================================================================= catalog admin (agenda.manage)

function invalidateCatalog(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: agendaKeys.catalog });
}

export function useSaveType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: AgendaTypeCreateBody | AgendaTypeUpdateBody }) =>
      id ? api.patch<AgendaAppointmentTypeDto>(agendaPaths.type(id), body) : api.post<AgendaAppointmentTypeDto>(agendaPaths.types, body),
    onSuccess: () => invalidateCatalog(qc),
  });
}

export function useDeleteType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<AgendaDeleteResponse>(agendaPaths.type(id)),
    onSuccess: () => invalidateCatalog(qc),
  });
}

export function useSaveLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: AgendaLocationCreateBody | AgendaLocationUpdateBody }) =>
      id ? api.patch<AgendaLocationDto>(agendaPaths.location(id), body) : api.post<AgendaLocationDto>(agendaPaths.locations, body),
    onSuccess: () => invalidateCatalog(qc),
  });
}

export function useDeleteLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<AgendaDeleteResponse>(agendaPaths.location(id)),
    onSuccess: () => invalidateCatalog(qc),
  });
}

// ================================================================= Google Calendar

export function useGoogleStatus(enabled = true) {
  return useQuery({
    queryKey: agendaKeys.googleStatus,
    queryFn: ({ signal }) => api.get<AgendaGoogleStatusDto>(agendaPaths.googleStatus, { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useGoogleCalendars(connectionId: string | null) {
  return useQuery({
    queryKey: agendaKeys.googleCalendars(connectionId ?? ''),
    queryFn: ({ signal }) => api.get<AgendaGoogleCalendarListResponse>(agendaPaths.googleCalendars(connectionId ?? ''), { signal }),
    enabled: Boolean(connectionId),
    staleTime: 60_000,
    retry: false,
  });
}

/** Calendars of several connections at once (mapping table of the settings / Google sheet). */
export function useGoogleCalendarsFor(connectionIds: readonly string[]) {
  return useQueries({
    queries: connectionIds.map((connectionId) => ({
      queryKey: agendaKeys.googleCalendars(connectionId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<AgendaGoogleCalendarListResponse>(agendaPaths.googleCalendars(connectionId), { signal }),
      staleTime: 60_000,
      retry: false,
    })),
  });
}

export function useGoogleConnect() {
  return useMutation({
    mutationFn: () => api.post<AgendaGoogleConnectResponse>(agendaPaths.googleConnect, {}),
  });
}

/** Google event privacy (modes with patient data need `acknowledged: true`). */
export function useSetGooglePrivacy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AgendaGooglePrivacyBody) => api.put<AgendaGoogleStatusDto>(agendaPaths.googlePrivacy, body),
    onSuccess: (status) => {
      qc.setQueryData(agendaKeys.googleStatus, status);
      void qc.invalidateQueries({ queryKey: agendaKeys.adminSettings });
    },
  });
}

/** Last step of the OAuth flow, posted by the page the callback sent the browser back to. */
export function useGoogleFinish() {
  return useMutation({
    mutationFn: (body: AgendaGoogleFinishBody) => api.post<AgendaGoogleFinishResponse>(agendaPaths.googleFinish, body),
  });
}

export function useSaveGoogleLinks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AgendaGoogleLinksBody) => api.put<AgendaGoogleStatusDto>(agendaPaths.googleLinks, body),
    onSuccess: (status) => {
      qc.setQueryData(agendaKeys.googleStatus, status);
      void qc.invalidateQueries({ queryKey: agendaKeys.google });
      void qc.invalidateQueries({ queryKey: agendaKeys.professionals });
    },
  });
}

export function useDisconnectGoogle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) => api.del<{ ok: true }>(agendaPaths.googleConnection(connectionId)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: agendaKeys.google });
      void qc.invalidateQueries({ queryKey: agendaKeys.professionals });
    },
  });
}

export function useGoogleSyncNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<AgendaGoogleSyncNowResponse>(agendaPaths.googleSyncNow, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: agendaKeys.googleStatus }),
  });
}

// ================================================================= clinic settings (clinic.settings.manage)

export function useAgendaAdminSettings(enabled = true) {
  return useQuery({
    queryKey: agendaKeys.adminSettings,
    queryFn: async ({ signal }) => {
      const { items } = await api.get<ClinicModuleListResponse>(endpoints.admin.modules, { signal });
      return items.find((m) => m.key === 'agenda') ?? null;
    },
    enabled,
  });
}

export function useSaveAgendaAdminSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.put<ClinicModuleDto>(endpoints.admin.moduleSettings('agenda'), patch),
    onSuccess: (module) => {
      qc.setQueryData(agendaKeys.adminSettings, module);
      // Keep the core “Módulos” settings page in sync.
      qc.setQueryData<ClinicModuleListResponse>(['admin', 'modules'], (current) =>
        current ? { items: current.items.map((m) => (m.key === module.key ? module : m)) } : current,
      );
      void qc.invalidateQueries({ queryKey: agendaKeys.googleStatus });
    },
  });
}
