/**
 * Core API paths used by the web app (docs/ARCHITECTURE.md §4.1). Kept in one place so a path
 * change in the API is a one-line fix here. Module endpoints live in each module (`/api/m/<key>/...`).
 */
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'jornada';

export const endpoints = {
  bootstrap: '/api/public/bootstrap',
  auth: {
    login: '/api/auth/login',
    refresh: '/api/auth/refresh',
    logout: '/api/auth/logout',
    me: '/api/auth/me',
    invite: (token: string) => `/api/auth/invite/${encodeURIComponent(token)}`,
    acceptInvite: (token: string) => `/api/auth/invite/${encodeURIComponent(token)}/accept`,
    forgotPassword: '/api/auth/forgot-password',
    resetToken: (token: string) => `/api/auth/reset-password/${encodeURIComponent(token)}`,
    resetPassword: '/api/auth/reset-password',
  },
  platformAuth: {
    login: '/api/platform/auth/login',
    refresh: '/api/platform/auth/refresh',
    logout: '/api/platform/auth/logout',
    me: '/api/platform/auth/me',
  },
  me: {
    profile: '/api/me',
    password: '/api/me/password',
    consents: '/api/me/consents',
    revokeConsent: (id: string) => `/api/me/consents/${encodeURIComponent(id)}/revoke`,
    export: '/api/me/export',
    dataRequests: '/api/me/data-requests',
  },
  legal: {
    current: '/api/public/legal',
    admin: '/api/admin/legal',
    publish: (kind: string) => `/api/admin/legal/${encodeURIComponent(kind)}`,
    dataRequests: '/api/admin/data-requests',
    resolveRequest: (id: string) => `/api/admin/data-requests/${encodeURIComponent(id)}/resolve`,
  },
  notifications: {
    list: '/api/notifications',
    unreadCount: '/api/notifications/unread-count',
    read: (id: string) => `/api/notifications/${encodeURIComponent(id)}/read`,
    readAll: '/api/notifications/read-all',
  },
  push: {
    publicKey: '/api/push/public-key',
    subscriptions: '/api/push/subscriptions',
  },
  files: {
    upload: '/api/files',
    byId: (id: string) => `/api/files/${encodeURIComponent(id)}`,
    meta: (id: string) => `/api/files/${encodeURIComponent(id)}/meta`,
  },
  patients: {
    list: '/api/patients',
    phoneLookup: '/api/patients/phone-lookup',
    byId: (id: string) => `/api/patients/${encodeURIComponent(id)}`,
    invite: (id: string) => `/api/patients/${encodeURIComponent(id)}/invite`,
    disable: (id: string) => `/api/patients/${encodeURIComponent(id)}/disable`,
    enable: (id: string) => `/api/patients/${encodeURIComponent(id)}/enable`,
    consents: (id: string) => `/api/patients/${encodeURIComponent(id)}/consents`,
    export: (id: string) => `/api/patients/${encodeURIComponent(id)}/export`,
    anonymize: (id: string) => `/api/patients/${encodeURIComponent(id)}/anonymize`,
  },
  staff: {
    list: '/api/staff',
    byId: (id: string) => `/api/staff/${encodeURIComponent(id)}`,
    invite: (id: string) => `/api/staff/${encodeURIComponent(id)}/invite`,
    disable: (id: string) => `/api/staff/${encodeURIComponent(id)}/disable`,
    enable: (id: string) => `/api/staff/${encodeURIComponent(id)}/enable`,
  },
  admin: {
    clinic: '/api/admin/clinic',
    modules: '/api/admin/modules',
    moduleSettings: (key: string) => `/api/admin/modules/${encodeURIComponent(key)}/settings`,
    auditLogs: '/api/admin/audit-logs',
  },
  platform: {
    tenants: '/api/platform/tenants',
    tenant: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}`,
    domains: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}/domains`,
    domain: (id: string, domainId: string) => `/api/platform/tenants/${encodeURIComponent(id)}/domains/${encodeURIComponent(domainId)}`,
    domainPrimary: (id: string, domainId: string) =>
      `/api/platform/tenants/${encodeURIComponent(id)}/domains/${encodeURIComponent(domainId)}/primary`,
    theme: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}/theme`,
    assets: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}/assets`,
    asset: (id: string, kind: string) => `/api/platform/tenants/${encodeURIComponent(id)}/assets/${encodeURIComponent(kind)}`,
    modules: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}/modules`,
    module: (id: string, key: string) => `/api/platform/tenants/${encodeURIComponent(id)}/modules/${encodeURIComponent(key)}`,
    clinicAdmins: (id: string) => `/api/platform/tenants/${encodeURIComponent(id)}/admins`,
    admins: '/api/platform/admins',
  },
} as const;

/** Base path of a module's API (`/api/m/<key>`). */
export function moduleApi(key: string, path = ''): string {
  return `/api/m/${key}${path ? (path.startsWith('/') ? path : `/${path}`) : ''}`;
}
