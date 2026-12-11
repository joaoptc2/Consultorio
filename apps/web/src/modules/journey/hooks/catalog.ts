/**
 * Clinic catalog: procedures and journey templates. Reads need `journey.cases.read` (the team
 * picks them when creating a case); writes need `journey.templates.manage` (admin).
 */
import type {
  JourneyProcedureBody,
  JourneyProcedureDto,
  JourneyProcedureListResponse,
  JourneyProcedureUpdateBody,
  JourneyTemplateBody,
  JourneyTemplateDetailDto,
  JourneyTemplateListResponse,
  JourneyTemplateUpdateBody,
} from '@jornada/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api';
import { type TemplateItemKind, journeyKeys, journeyPaths } from '../api';

export function useProcedures(includeInactive = false, enabled = true) {
  return useQuery({
    queryKey: journeyKeys.procedures(includeInactive),
    queryFn: ({ signal }) => api.get<JourneyProcedureListResponse>(journeyPaths.procedures, { signal, query: { includeInactive } }),
    enabled,
    staleTime: 60_000,
  });
}

export function useTemplates(includeInactive = false, enabled = true) {
  return useQuery({
    queryKey: journeyKeys.templates(includeInactive),
    queryFn: ({ signal }) => api.get<JourneyTemplateListResponse>(journeyPaths.templates, { signal, query: { includeInactive } }),
    enabled,
    staleTime: 60_000,
  });
}

export function useTemplate(id: string | null) {
  return useQuery({
    queryKey: journeyKeys.template(id ?? ''),
    queryFn: ({ signal }) => api.get<JourneyTemplateDetailDto>(journeyPaths.template(id!), { signal }),
    enabled: Boolean(id),
  });
}

function invalidateCatalog(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: journeyKeys.proceduresAll });
  void qc.invalidateQueries({ queryKey: journeyKeys.templatesAll });
}

export function useProcedureMutations() {
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (body: JourneyProcedureBody) => api.post<JourneyProcedureDto>(journeyPaths.procedures, body),
    onSuccess: () => invalidateCatalog(qc),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: JourneyProcedureUpdateBody }) => api.patch<JourneyProcedureDto>(journeyPaths.procedure(id), body),
    onSuccess: () => invalidateCatalog(qc),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(journeyPaths.procedure(id)),
    onSuccess: () => invalidateCatalog(qc),
  });
  return { create, update, remove };
}

function storeTemplate(qc: QueryClient, detail: JourneyTemplateDetailDto) {
  qc.setQueryData(journeyKeys.template(detail.id), detail);
  invalidateCatalog(qc);
}

export function useTemplateMutations() {
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (body: JourneyTemplateBody) => api.post<JourneyTemplateDetailDto>(journeyPaths.templates, body),
    onSuccess: (detail) => storeTemplate(qc, detail),
  });
  const updateMeta = useMutation({
    mutationFn: ({ id, body }: { id: string; body: JourneyTemplateUpdateBody }) => api.patch<JourneyTemplateDetailDto>(journeyPaths.template(id), body),
    onSuccess: (detail) => storeTemplate(qc, detail),
  });
  const duplicate = useMutation({
    mutationFn: ({ id, name }: { id: string; name?: string }) =>
      api.post<JourneyTemplateDetailDto>(journeyPaths.templateDuplicate(id), name ? { name } : {}),
    onSuccess: (detail) => storeTemplate(qc, detail),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(journeyPaths.template(id)),
    onSuccess: (_res, id) => {
      qc.removeQueries({ queryKey: journeyKeys.template(id) });
      invalidateCatalog(qc);
    },
  });
  return { create, updateMeta, duplicate, remove };
}

export type TemplateItemRequest =
  | { op: 'create'; kind: TemplateItemKind; body: unknown }
  | { op: 'update'; kind: TemplateItemKind; itemId: string; body: unknown }
  | { op: 'delete'; kind: TemplateItemKind; itemId: string }
  | { op: 'reorder'; kind: TemplateItemKind; body: { ids: string[]; phase?: 'pre' | 'post' } };

/** Stage/task/exam edits of one template (each answers with the full template detail). */
export function useTemplateItemEdit(templateId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: TemplateItemRequest) => {
      switch (req.op) {
        case 'create':
          return api.post<JourneyTemplateDetailDto>(journeyPaths.templateItems(templateId, req.kind), req.body);
        case 'update':
          return api.patch<JourneyTemplateDetailDto>(journeyPaths.templateItem(templateId, req.kind, req.itemId), req.body);
        case 'delete':
          return api.del<JourneyTemplateDetailDto>(journeyPaths.templateItem(templateId, req.kind, req.itemId));
        case 'reorder':
          return api.put<JourneyTemplateDetailDto>(journeyPaths.templateItemsOrder(templateId, req.kind), req.body);
      }
    },
    onSuccess: (detail) => storeTemplate(qc, detail),
  });
}
