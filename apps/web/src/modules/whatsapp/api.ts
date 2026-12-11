/**
 * Endpoints, in-app paths and TanStack Query keys of the whatsapp module. Every key starts with
 * `'whatsapp'` (core rule: module queries are namespaced and purged on logout/user switch).
 */
import { moduleApi } from '@/core/api';

const enc = encodeURIComponent;
const m = (path: string) => moduleApi('whatsapp', path);

export const whatsappPaths = {
  // ---- admin (whatsapp.manage)
  account: m('/account'),
  verifyToken: m('/account/verify-token'),
  test: m('/account/test'),
  templates: m('/templates'),
  templatesCreate: m('/templates/create'),
  templatesSync: m('/templates/sync'),
  // ---- staff
  patient: (id: string) => m(`/patients/${enc(id)}`),
  consents: (id: string) => m(`/patients/${enc(id)}/consents`),
  consent: (id: string) => m(`/patients/${enc(id)}/consent`),
  sendTemplate: (id: string) => m(`/patients/${enc(id)}/templates/send`),
  invite: (id: string) => m(`/patients/${enc(id)}/invite`),
  unmatched: m('/unmatched'),
  unmatchedCount: m('/unmatched/count'),
  link: (id: string) => m(`/unmatched/${enc(id)}/link`),
  ignore: (id: string) => m(`/unmatched/${enc(id)}/ignore`),
  demoInbound: m('/demo/inbound'),
  // ---- patient (whatsapp.self)
  myConsent: m('/me/consent'),
  // ---- public (invite page, tenant from Host)
  publicConsentText: m('/public/consent-text'),
} as const;

/** In-app routes (the notifications of the API link to these). */
export const WHATSAPP_SETTINGS_PATH = '/painel/configuracoes/whatsapp';
export const UNMATCHED_PATH = '/painel/whatsapp/nao-identificados';

export const whatsappKeys = {
  all: ['whatsapp'] as const,
  account: ['whatsapp', 'account'] as const,
  templates: ['whatsapp', 'templates'] as const,
  adminSettings: ['whatsapp', 'admin-settings'] as const,
  patient: (id: string) => ['whatsapp', 'patient', id] as const,
  patients: ['whatsapp', 'patient'] as const,
  consents: (id: string) => ['whatsapp', 'consents', id] as const,
  unmatched: (status: string) => ['whatsapp', 'unmatched', status] as const,
  unmatchedAll: ['whatsapp', 'unmatched'] as const,
  unmatchedCount: ['whatsapp', 'unmatched-count'] as const,
  myConsent: ['whatsapp', 'me', 'consent'] as const,
  publicConsentText: ['whatsapp', 'public', 'consent-text'] as const,
};
