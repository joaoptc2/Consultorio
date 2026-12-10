import { eq } from 'drizzle-orm';
import { type ThemeConfig, parseThemeSafe } from '@jornada/shared';
import type { Db } from '../db/client.js';
import { tenantDomains, tenants } from '../db/schema.js';

/** Parsed theme of the tenant (defaults applied, invalid stored values repaired). */
export async function loadTenantTheme(db: Db, tenantId: string): Promise<ThemeConfig> {
  const [row] = await db.select({ theme: tenants.theme }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return parseThemeSafe(row?.theme ?? {});
}

/** Fills `{placeholders}` in a copy template. */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in vars ? vars[key]! : m));
}

/** Copy text from the tenant theme (`theme.copy[key]`) or the given pt-BR default. */
export function themeCopy(theme: ThemeConfig, key: string, fallback: string, vars: Record<string, string> = {}): string {
  return fillTemplate(theme.copy[key] ?? fallback, vars);
}

/**
 * Public base URL of a tenant outside an HTTP request (jobs, e-mails): primary domain rendered with
 * PUBLIC_BASE_URL_TEMPLATE (e.g. `https://{domain}`), defaulting to `https://<domain>`.
 */
export async function tenantBaseUrl(db: Db, tenantId: string, template?: string): Promise<string | null> {
  const rows = await db
    .select({ domain: tenantDomains.domain, isPrimary: tenantDomains.isPrimary })
    .from(tenantDomains)
    .where(eq(tenantDomains.tenantId, tenantId));
  const chosen = rows.find((r) => r.isPrimary) ?? rows[0];
  if (!chosen) return null;
  return fillTemplate(template ?? 'https://{domain}', { domain: chosen.domain }).replace(/\/$/, '');
}
