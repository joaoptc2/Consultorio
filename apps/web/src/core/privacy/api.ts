import type {
  AcceptConsentsBody,
  AdminLegalResponse,
  AnonymizePatientBody,
  ConsentStateResponse,
  CreateDataRequestBody,
  DataRequestDto,
  DataRequestListResponse,
  DataRequestStatus,
  LegalDocumentDto,
  LegalDocumentKind,
  LegalDocumentsResponse,
  PatientDto,
  ResolveDataRequestBody,
} from '@jornada/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';

export const privacyKeys = {
  legal: ['privacy', 'legal'] as const,
  adminLegal: ['privacy', 'admin-legal'] as const,
  myConsents: ['privacy', 'me', 'consents'] as const,
  myRequests: ['privacy', 'me', 'requests'] as const,
  patientConsents: (id: string) => ['privacy', 'patient', id, 'consents'] as const,
  adminRequests: (status: DataRequestStatus | 'all') => ['privacy', 'admin-requests', status] as const,
};

/** Current terms/privacy documents of the clinic (public). */
export function useLegalDocuments() {
  return useQuery({
    queryKey: privacyKeys.legal,
    queryFn: ({ signal }) => api.get<LegalDocumentsResponse>(endpoints.legal.current, { signal, skipRefresh: true }),
    staleTime: 60_000,
  });
}

export function legalPath(kind: LegalDocumentKind): string {
  return kind === 'terms' ? '/termos' : '/privacidade';
}

export function useMyConsents(enabled = true) {
  return useQuery({
    queryKey: privacyKeys.myConsents,
    queryFn: ({ signal }) => api.get<ConsentStateResponse>(endpoints.me.consents, { signal }),
    enabled,
  });
}

export function useAcceptConsents() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AcceptConsentsBody) => api.post<ConsentStateResponse>(endpoints.me.consents, body),
    onSuccess: (state) => {
      qc.setQueryData(privacyKeys.myConsents, state);
      void qc.invalidateQueries({ queryKey: privacyKeys.legal });
    },
  });
}

export function useRevokeConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<ConsentStateResponse>(endpoints.me.revokeConsent(id)),
    onSuccess: (state) => qc.setQueryData(privacyKeys.myConsents, state),
  });
}

export function useMyDataRequests() {
  return useQuery({
    queryKey: privacyKeys.myRequests,
    queryFn: ({ signal }) => api.get<DataRequestListResponse>(endpoints.me.dataRequests, { signal }),
  });
}

export function useCreateDataRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDataRequestBody) => api.post<DataRequestDto>(endpoints.me.dataRequests, body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: privacyKeys.myRequests }),
  });
}

/** Downloads a JSON export (the API client handles the session refresh) as `dados-<date>.json`. */
export async function downloadJsonExport(path: string): Promise<void> {
  const data = await api.get<unknown>(path);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dados-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ------------------------------------------------------------------ team

export function usePatientConsents(id: string) {
  return useQuery({
    queryKey: privacyKeys.patientConsents(id),
    queryFn: ({ signal }) => api.get<ConsentStateResponse>(endpoints.patients.consents(id), { signal }),
  });
}

export function useAnonymizePatient(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AnonymizePatientBody) => api.post<PatientDto>(endpoints.patients.anonymize(id), body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patients'] });
      void qc.invalidateQueries({ queryKey: ['privacy'] });
    },
  });
}

export function useAdminLegal() {
  return useQuery({
    queryKey: privacyKeys.adminLegal,
    queryFn: ({ signal }) => api.get<AdminLegalResponse>(endpoints.legal.admin, { signal }),
  });
}

export function usePublishLegal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, contentMd }: { kind: LegalDocumentKind; contentMd: string }) =>
      api.post<LegalDocumentDto>(endpoints.legal.publish(kind), { contentMd }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: privacyKeys.adminLegal });
      void qc.invalidateQueries({ queryKey: privacyKeys.legal });
    },
  });
}

export function useAdminDataRequests(status: DataRequestStatus | 'all') {
  return useQuery({
    queryKey: privacyKeys.adminRequests(status),
    queryFn: ({ signal }) =>
      api.get<DataRequestListResponse>(endpoints.legal.dataRequests, { signal, query: status === 'all' ? {} : { status } }),
  });
}

export function useResolveDataRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ResolveDataRequestBody }) => api.post<DataRequestDto>(endpoints.legal.resolveRequest(id), body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['privacy', 'admin-requests'] }),
  });
}
