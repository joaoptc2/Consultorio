/**
 * Team-side queries and mutations. Every case edit endpoint returns the full
 * `JourneyCaseDetailDto`, so mutations replace the cached detail in one step; lists, stats and
 * summaries are invalidated (they are cheap and not audited). The case detail itself is audited
 * on the API (`journey.case.view`), so it is never refetched just because of our own edit.
 */
import type {
  JourneyCaseDetailDto,
  JourneyCaseListQuery,
  JourneyCaseListResponse,
  JourneyCreateCaseBody,
  JourneyPatientCasesResponse,
  JourneyPatientSummaryResponse,
  JourneyStatsDto,
  StaffDto,
  StaffListResponse,
} from '@jornada/shared';
import { type QueryClient, keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';
import { journeyKeys, journeyPaths } from '../api';

// ------------------------------------------------------------------------------------------------
// Local edits registry: socket echoes of our own edits must not refetch (and re-audit) the detail.
// ------------------------------------------------------------------------------------------------

const localEdits = new Map<string, number>();
const ECHO_WINDOW_MS = 4000;

export function markLocalCaseEdit(caseId: string, at = Date.now()): void {
  localEdits.set(caseId, at);
}

export function isRecentLocalCaseEdit(caseId: string, now = Date.now()): boolean {
  const at = localEdits.get(caseId);
  if (at === undefined) return false;
  if (now - at > ECHO_WINDOW_MS) {
    localEdits.delete(caseId);
    return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------
// Queries
// ------------------------------------------------------------------------------------------------

export function useJourneyStats(enabled = true) {
  return useQuery({
    queryKey: journeyKeys.stats,
    queryFn: ({ signal }) => api.get<JourneyStatsDto>(journeyPaths.stats, { signal }),
    enabled,
  });
}

/** List query with numeric paging (the shared schema input types them as `unknown`, coerced). */
export type CasesQuery = { page: number; pageSize: number } & Omit<JourneyCaseListQuery, 'page' | 'pageSize'>;

export function useCases(query: CasesQuery) {
  return useQuery({
    queryKey: journeyKeys.cases(query),
    queryFn: ({ signal }) =>
      api.get<JourneyCaseListResponse>(journeyPaths.cases, {
        signal,
        query: {
          page: query.page,
          pageSize: query.pageSize,
          status: query.status,
          q: query.q,
          surgeonId: query.surgeonId,
          sort: query.sort,
          order: query.order,
        },
      }),
    placeholderData: keepPreviousData,
  });
}

export function usePatientCases(patientId: string) {
  return useQuery({
    queryKey: journeyKeys.patientCases(patientId),
    queryFn: ({ signal }) => api.get<JourneyPatientCasesResponse>(journeyPaths.patientCases(patientId), { signal }),
    enabled: Boolean(patientId),
  });
}

export function usePatientSummary(patientId: string) {
  return useQuery({
    queryKey: journeyKeys.patientSummary(patientId),
    queryFn: ({ signal }) => api.get<JourneyPatientSummaryResponse>(journeyPaths.patientSummary(patientId), { signal }),
    enabled: Boolean(patientId),
    staleTime: 60_000,
  });
}

/** Full case detail (audited by the API — fetched once per screen, then kept in sync by edits). */
export function useCaseDetail(caseId: string | null) {
  return useQuery({
    queryKey: journeyKeys.case(caseId ?? ''),
    queryFn: ({ signal }) => api.get<JourneyCaseDetailDto>(journeyPaths.case(caseId!), { signal }),
    enabled: Boolean(caseId),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

/** Active professionals (surgeon picker). */
export function useProfessionals(enabled = true) {
  return useQuery({
    queryKey: journeyKeys.professionals,
    queryFn: async ({ signal }) => {
      const res = await api.get<StaffListResponse>(endpoints.staff.list, { signal, query: { professional: true } });
      return res.items.filter((s: StaffDto) => s.status !== 'disabled');
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

// ------------------------------------------------------------------------------------------------
// Mutations
// ------------------------------------------------------------------------------------------------

function invalidateCaseLists(qc: QueryClient, patientId: string) {
  void qc.invalidateQueries({ queryKey: journeyKeys.casesAll });
  void qc.invalidateQueries({ queryKey: journeyKeys.stats });
  void qc.invalidateQueries({ queryKey: journeyKeys.patient(patientId) });
}

/** Stores a fresh detail returned by an edit endpoint. */
export function storeCaseDetail(qc: QueryClient, detail: JourneyCaseDetailDto) {
  markLocalCaseEdit(detail.id);
  qc.setQueryData(journeyKeys.case(detail.id), detail);
  invalidateCaseLists(qc, detail.patient.id);
}

export function useCreateCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: JourneyCreateCaseBody) => api.post<JourneyCaseDetailDto>(journeyPaths.cases, body),
    onSuccess: (detail) => storeCaseDetail(qc, detail),
  });
}

export type CaseRequest =
  | { method: 'post' | 'patch' | 'put'; path: string; body?: unknown; optimistic?: (detail: JourneyCaseDetailDto) => JourneyCaseDetailDto }
  | { method: 'del'; path: string; body?: undefined; optimistic?: (detail: JourneyCaseDetailDto) => JourneyCaseDetailDto };

/**
 * One mutation for every case edit endpoint (they all answer with the full detail). Pass
 * `optimistic` to update the cached detail before the request (rolled back on error).
 */
export function useCaseEdit(caseId: string) {
  const qc = useQueryClient();
  const key = journeyKeys.case(caseId);
  return useMutation({
    mutationFn: (req: CaseRequest) => {
      switch (req.method) {
        case 'post':
          return api.post<JourneyCaseDetailDto>(req.path, req.body ?? {});
        case 'patch':
          return api.patch<JourneyCaseDetailDto>(req.path, req.body ?? {});
        case 'put':
          return api.put<JourneyCaseDetailDto>(req.path, req.body ?? {});
        case 'del':
          return api.del<JourneyCaseDetailDto>(req.path);
      }
    },
    onMutate: async (req) => {
      markLocalCaseEdit(caseId);
      if (!req.optimistic) return { previous: undefined };
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<JourneyCaseDetailDto>(key);
      if (previous) qc.setQueryData(key, req.optimistic(previous));
      return { previous };
    },
    onError: (_error, _req, context) => {
      if (context?.previous) qc.setQueryData(key, context.previous);
    },
    onSuccess: (detail) => storeCaseDetail(qc, detail),
  });
}
