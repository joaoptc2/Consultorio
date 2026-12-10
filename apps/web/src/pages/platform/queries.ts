import type {
  AddDomainBody,
  BrandingUploadKind,
  CreateClinicAdminBody,
  CreateClinicAdminResponse,
  CreatePlatformAdminBody,
  CreateTenantBody,
  CreateTenantResponse,
  PlatformAdminDetailDto,
  PlatformAdminListResponse,
  PlatformModuleDto,
  PlatformModuleListResponse,
  TenantAssetDto,
  TenantAssetListResponse,
  TenantDetailDto,
  TenantDomainListResponse,
  TenantListQuery,
  TenantListResponse,
  ThemeConfig,
  ThemeResponse,
  UpdateTenantBody,
  UpdateTenantModuleBody,
} from '@jornada/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';

/** Platform query keys (all under `['platform', …]`, dropped on platform logout). */
export const platformKeys = {
  tenants: ['platform', 'tenants'] as const,
  tenantList: (params: TenantListQuery) => ['platform', 'tenants', 'list', params] as const,
  tenant: (id: string) => ['platform', 'tenants', 'detail', id] as const,
  modules: (id: string) => ['platform', 'tenants', 'detail', id, 'modules'] as const,
  assets: (id: string) => ['platform', 'tenants', 'detail', id, 'assets'] as const,
  admins: ['platform', 'admins'] as const,
};

export function useTenants(params: TenantListQuery) {
  return useQuery({
    queryKey: platformKeys.tenantList(params),
    queryFn: ({ signal }) => api.get<TenantListResponse>(endpoints.platform.tenants, { signal, query: { q: params.q, status: params.status } }),
    placeholderData: keepPreviousData,
  });
}

export function useTenantDetail(id: string) {
  return useQuery({
    queryKey: platformKeys.tenant(id),
    queryFn: ({ signal }) => api.get<TenantDetailDto>(endpoints.platform.tenant(id), { signal }),
    enabled: id !== '',
  });
}

/** Patches the cached tenant detail and refreshes the list in the background. */
function useTenantCache(id: string) {
  const queryClient = useQueryClient();
  return {
    set: (updater: (current: TenantDetailDto) => TenantDetailDto) => {
      queryClient.setQueryData<TenantDetailDto>(platformKeys.tenant(id), (current) => (current ? updater(current) : current));
      void queryClient.invalidateQueries({ queryKey: [...platformKeys.tenants, 'list'] });
    },
    invalidate: () => void queryClient.invalidateQueries({ queryKey: platformKeys.tenant(id) }),
  };
}

export function useCreateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTenantBody) => api.post<CreateTenantResponse>(endpoints.platform.tenants, body),
    onSuccess: (result) => {
      queryClient.setQueryData(platformKeys.tenant(result.tenant.id), result.tenant);
      void queryClient.invalidateQueries({ queryKey: [...platformKeys.tenants, 'list'] });
    },
  });
}

export function useUpdateTenant(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (body: UpdateTenantBody) => api.patch<TenantDetailDto>(endpoints.platform.tenant(id), body),
    onSuccess: (tenant) => cache.set(() => tenant),
  });
}

function withDomains(tenant: TenantDetailDto, items: TenantDomainListResponse['items']): TenantDetailDto {
  return { ...tenant, domains: items, primaryDomain: items.find((d) => d.isPrimary)?.domain ?? null };
}

export function useAddDomain(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (body: AddDomainBody) => api.post<TenantDomainListResponse>(endpoints.platform.domains(id), body),
    onSuccess: ({ items }) => cache.set((t) => withDomains(t, items)),
  });
}

export function useRemoveDomain(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (domainId: string) => api.del<TenantDomainListResponse>(endpoints.platform.domain(id, domainId)),
    onSuccess: ({ items }) => cache.set((t) => withDomains(t, items)),
  });
}

export function useSetPrimaryDomain(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (domainId: string) => api.post<TenantDomainListResponse>(endpoints.platform.domainPrimary(id, domainId)),
    onSuccess: ({ items }) => cache.set((t) => withDomains(t, items)),
  });
}

export function useSaveTheme(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (theme: ThemeConfig) => api.put<ThemeResponse>(endpoints.platform.theme(id), theme),
    onSuccess: ({ theme }) => cache.set((t) => ({ ...t, theme })),
  });
}

export function useTenantAssets(id: string, initial?: TenantAssetDto[]) {
  return useQuery({
    queryKey: platformKeys.assets(id),
    queryFn: ({ signal }) => api.get<TenantAssetListResponse>(endpoints.platform.assets(id), { signal }),
    initialData: initial ? { items: initial } : undefined,
    staleTime: 30_000,
  });
}

function useAssetsCache(id: string) {
  const queryClient = useQueryClient();
  return (items: TenantAssetDto[]) => {
    queryClient.setQueryData<TenantAssetListResponse>(platformKeys.assets(id), { items });
    queryClient.setQueryData<TenantDetailDto>(platformKeys.tenant(id), (current) => (current ? { ...current, assets: items } : current));
  };
}

export function useUploadAsset(id: string) {
  const setAssets = useAssetsCache(id);
  return useMutation({
    mutationFn: ({ kind, file }: { kind: BrandingUploadKind; file: File }) => {
      const form = new FormData();
      form.append('file', file, file.name);
      return api.post<TenantAssetListResponse>(endpoints.platform.asset(id, kind), form);
    },
    onSuccess: ({ items }) => setAssets(items),
  });
}

export function useDeleteAsset(id: string) {
  const setAssets = useAssetsCache(id);
  return useMutation({
    mutationFn: (kind: BrandingUploadKind) => api.del<TenantAssetListResponse>(endpoints.platform.asset(id, kind)),
    onSuccess: ({ items }) => setAssets(items),
  });
}

export function usePlatformModules(id: string) {
  return useQuery({
    queryKey: platformKeys.modules(id),
    queryFn: ({ signal }) => api.get<PlatformModuleListResponse>(endpoints.platform.modules(id), { signal }),
  });
}

export function useUpdatePlatformModule(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, body }: { key: string; body: UpdateTenantModuleBody }) => api.put<PlatformModuleDto>(endpoints.platform.module(id, key), body),
    onSuccess: () => {
      // Dependents/dependencies of other modules may change: refetch the whole catalog + the detail.
      void queryClient.invalidateQueries({ queryKey: platformKeys.modules(id) });
      void queryClient.invalidateQueries({ queryKey: platformKeys.tenant(id), exact: true });
      void queryClient.invalidateQueries({ queryKey: [...platformKeys.tenants, 'list'] });
    },
  });
}

export function useInviteClinicAdmin(id: string) {
  const cache = useTenantCache(id);
  return useMutation({
    mutationFn: (body: CreateClinicAdminBody) => api.post<CreateClinicAdminResponse>(endpoints.platform.clinicAdmins(id), body),
    onSuccess: ({ user }) =>
      cache.set((t) => ({
        ...t,
        clinicAdmins: t.clinicAdmins.some((a) => a.id === user.id) ? t.clinicAdmins.map((a) => (a.id === user.id ? user : a)) : [...t.clinicAdmins, user],
      })),
  });
}

export function usePlatformAdmins() {
  return useQuery({ queryKey: platformKeys.admins, queryFn: ({ signal }) => api.get<PlatformAdminListResponse>(endpoints.platform.admins, { signal }) });
}

export function useCreatePlatformAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePlatformAdminBody) => api.post<PlatformAdminDetailDto>(endpoints.platform.admins, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: platformKeys.admins }),
  });
}
