/** `request.tenant` */
export interface TenantContext {
  id: string;
  slug: string;
  name: string;
  timezone: string;
}

export interface ResolvedTenant extends TenantContext {
  status: 'active' | 'suspended';
}
