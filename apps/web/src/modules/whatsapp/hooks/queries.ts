/**
 * TanStack Query hooks of the whatsapp module (admin account/templates/settings, patient status
 * for the team, consent, unmatched queue, demo simulator, the patient's own consent).
 */
import type {
  ClinicModuleDto,
  ClinicModuleListResponse,
  WhatsAppAccountDto,
  WhatsAppAccountResponse,
  WhatsAppConnectResponse,
  WhatsAppConsentHistoryResponse,
  WhatsAppDemoInboundBody,
  WhatsAppInviteResponse,
  WhatsAppManualCredentialsBody,
  WhatsAppMyConsentBody,
  WhatsAppMyConsentResponse,
  WhatsAppPatientStatus,
  WhatsAppPublicConsentTextResponse,
  WhatsAppStaffConsentBody,
  WhatsAppTemplateActionResponse,
  WhatsAppTemplateListResponse,
  WhatsAppTemplateSendBody,
  WhatsAppTemplateSendResponse,
  WhatsAppTestResponse,
  WhatsAppUnmatchedDto,
  WhatsAppUnmatchedLinkResponse,
  WhatsAppUnmatchedListResponse,
  WhatsAppUnmatchedStatus,
  WhatsAppVerifyTokenResponse,
} from '@jornada/shared';
import { WHATSAPP_DISCONNECT_CONFIRM } from '@jornada/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';
import { whatsappKeys, whatsappPaths } from '../api';

// ---------------------------------------------------------------------------------------------
// Admin: account, templates, settings
// ---------------------------------------------------------------------------------------------

export function useWhatsAppAccount(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.account,
    queryFn: ({ signal }) => api.get<WhatsAppAccountResponse>(whatsappPaths.account, { signal }),
    enabled,
  });
}

function useSetAccount() {
  const qc = useQueryClient();
  return (account: WhatsAppAccountDto | null) =>
    qc.setQueryData<WhatsAppAccountResponse>(whatsappKeys.account, (current) => (current ? { ...current, account } : current));
}

export function useConnectWhatsApp() {
  const qc = useQueryClient();
  const setAccount = useSetAccount();
  return useMutation({
    mutationFn: (body: WhatsAppManualCredentialsBody) => api.put<WhatsAppConnectResponse>(whatsappPaths.account, body),
    onSuccess: (result) => {
      setAccount(result.account);
      void qc.invalidateQueries({ queryKey: whatsappKeys.account });
      // Templates are created/synced in the background after connecting.
      void qc.invalidateQueries({ queryKey: whatsappKeys.templates });
    },
  });
}

export function useRegenerateVerifyToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<WhatsAppVerifyTokenResponse>(whatsappPaths.verifyToken),
    onSuccess: () => void qc.invalidateQueries({ queryKey: whatsappKeys.account }),
  });
}

export function useTestWhatsApp() {
  const setAccount = useSetAccount();
  return useMutation({
    mutationFn: () => api.post<WhatsAppTestResponse>(whatsappPaths.test),
    onSuccess: (result) => setAccount(result.account),
  });
}

export function useDisconnectWhatsApp() {
  const qc = useQueryClient();
  const setAccount = useSetAccount();
  return useMutation({
    mutationFn: () => api.del<{ account: WhatsAppAccountDto | null }>(whatsappPaths.account, undefined, { query: { confirm: WHATSAPP_DISCONNECT_CONFIRM } }),
    onSuccess: (result) => {
      setAccount(result.account);
      void qc.invalidateQueries({ queryKey: whatsappKeys.all });
    },
  });
}

export function useWhatsAppTemplates(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.templates,
    queryFn: ({ signal }) => api.get<WhatsAppTemplateListResponse>(whatsappPaths.templates, { signal }),
    enabled,
  });
}

function useTemplateAction(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<WhatsAppTemplateActionResponse>(path),
    onSuccess: (result) => {
      qc.setQueryData<WhatsAppTemplateListResponse>(whatsappKeys.templates, { items: result.items });
      void qc.invalidateQueries({ queryKey: whatsappKeys.patients });
    },
  });
}

export function useCreateTemplates() {
  return useTemplateAction(whatsappPaths.templatesCreate);
}

export function useSyncTemplates() {
  return useTemplateAction(whatsappPaths.templatesSync);
}

/** Module settings as the clinic sees them (`GET /api/admin/modules`, `clinicEditableSettings`). */
export function useWhatsAppAdminSettings(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.adminSettings,
    queryFn: async ({ signal }) => {
      const { items } = await api.get<ClinicModuleListResponse>(endpoints.admin.modules, { signal });
      return items.find((m) => m.key === 'whatsapp') ?? null;
    },
    enabled,
  });
}

export function useSaveWhatsAppAdminSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.put<ClinicModuleDto>(endpoints.admin.moduleSettings('whatsapp'), patch),
    onSuccess: (module) => {
      qc.setQueryData(whatsappKeys.adminSettings, module);
      // Keep the core “Módulos” page in sync.
      qc.setQueryData<ClinicModuleListResponse>(['admin', 'modules'], (current) =>
        current ? { items: current.items.map((m) => (m.key === module.key ? module : m)) } : current,
      );
      void qc.invalidateQueries({ queryKey: whatsappKeys.patients });
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Team: patient status, consent, templates
// ---------------------------------------------------------------------------------------------

export function useWhatsAppPatient(patientId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.patient(patientId ?? ''),
    queryFn: ({ signal }) => api.get<WhatsAppPatientStatus>(whatsappPaths.patient(patientId!), { signal }),
    enabled: enabled && !!patientId,
    staleTime: 30_000,
  });
}

export function useConsentHistory(patientId: string, enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.consents(patientId),
    queryFn: ({ signal }) => api.get<WhatsAppConsentHistoryResponse>(whatsappPaths.consents(patientId), { signal }),
    enabled,
  });
}

export function useRecordConsent(patientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppStaffConsentBody) => api.post<WhatsAppConsentHistoryResponse>(whatsappPaths.consent(patientId), body),
    onSuccess: (result) => {
      qc.setQueryData(whatsappKeys.consents(patientId), result);
      void qc.invalidateQueries({ queryKey: whatsappKeys.patient(patientId) });
    },
  });
}

export function useSendTemplate(patientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppTemplateSendBody) => api.post<WhatsAppTemplateSendResponse>(whatsappPaths.sendTemplate(patientId), body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: whatsappKeys.patient(patientId) });
      // The chat copy arrives by socket; refresh the conversation lists anyway.
      void qc.invalidateQueries({ queryKey: ['chat'] });
    },
  });
}

/** App invite as the `jr_convite` template (needs `inviteViaWhatsapp`, opt-in and the template approved). */
export function useSendWhatsAppInvite(patientId: string) {
  return useMutation({
    mutationFn: () => api.post<WhatsAppInviteResponse>(whatsappPaths.invite(patientId)),
  });
}

// ---------------------------------------------------------------------------------------------
// Team: unmatched queue
// ---------------------------------------------------------------------------------------------

export function useUnmatched(status: WhatsAppUnmatchedStatus) {
  return useQuery({
    queryKey: whatsappKeys.unmatched(status),
    queryFn: ({ signal }) => api.get<WhatsAppUnmatchedListResponse>(whatsappPaths.unmatched, { signal, query: { status, limit: 100 } }),
  });
}

export function useUnmatchedCount(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.unmatchedCount,
    queryFn: async ({ signal }) => (await api.get<{ count: number }>(whatsappPaths.unmatchedCount, { signal })).count,
    enabled,
    staleTime: 60_000,
  });
}

function useAfterUnmatched() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: whatsappKeys.unmatchedAll });
    void qc.invalidateQueries({ queryKey: whatsappKeys.unmatchedCount });
  };
}

export function useLinkUnmatched() {
  const after = useAfterUnmatched();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patientId }: { id: string; patientId: string }) => api.post<WhatsAppUnmatchedLinkResponse>(whatsappPaths.link(id), { patientId }),
    onSuccess: (_result, { patientId }) => {
      after();
      void qc.invalidateQueries({ queryKey: whatsappKeys.patient(patientId) });
      void qc.invalidateQueries({ queryKey: ['chat'] });
    },
  });
}

export function useIgnoreUnmatched() {
  const after = useAfterUnmatched();
  return useMutation({
    mutationFn: (id: string) => api.post<{ item: WhatsAppUnmatchedDto }>(whatsappPaths.ignore(id)),
    onSuccess: after,
  });
}

export function useDemoInbound() {
  return useMutation({
    mutationFn: (body: WhatsAppDemoInboundBody) => api.post<{ wamid: string; queued: true }>(whatsappPaths.demoInbound, body),
  });
}

// ---------------------------------------------------------------------------------------------
// Patient: own consent; invite page: public consent text
// ---------------------------------------------------------------------------------------------

export function useMyWhatsAppConsent(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.myConsent,
    queryFn: ({ signal }) => api.get<WhatsAppMyConsentResponse>(whatsappPaths.myConsent, { signal }),
    enabled,
  });
}

export function useSaveMyWhatsAppConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: WhatsAppMyConsentBody) => api.put<WhatsAppMyConsentResponse>(whatsappPaths.myConsent, body),
    onSuccess: (result) => qc.setQueryData(whatsappKeys.myConsent, result),
  });
}

export function usePublicConsentText(enabled = true) {
  return useQuery({
    queryKey: whatsappKeys.publicConsentText,
    queryFn: ({ signal }) => api.get<WhatsAppPublicConsentTextResponse>(whatsappPaths.publicConsentText, { signal, skipRefresh: true }),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
