/**
 * Meta pages the settings page links to (official, public). Kept out of the i18n dictionary: they
 * are not copy. The operator guide of the platform is docs/WHATSAPP.md (repository).
 */
export const META_LINKS = {
  /** Meta Business Suite → business settings (system users, payment method, verification). */
  businessSettings: 'https://business.facebook.com/settings',
  /** Meta for Developers → apps (WhatsApp product, API setup, webhook, app secret). */
  developerApps: 'https://developers.facebook.com/apps',
  /** Official Cloud API getting-started guide. */
  guide: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
  /** Official pricing page (prices change: never hardcode them). */
  pricing: 'https://developers.facebook.com/docs/whatsapp/pricing',
} as const;
