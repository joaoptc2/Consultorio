import { z } from 'zod';
import { ModuleKeySchema } from '../modules.js';
import { ThemeConfigSchema } from '../theme.js';
import { TenantPublicSchema } from './tenant.js';

export const BootstrapModuleSchema = z.object({
  key: ModuleKeySchema,
  /** Output of the module's `publicSettings(settings)` (or `{}`). */
  settings: z.record(z.string(), z.unknown()),
});
export type BootstrapModule = z.infer<typeof BootstrapModuleSchema>;

/**
 * `GET /api/public/bootstrap` (tenant from Host) — also injected server-side as
 * `window.__BOOTSTRAP__` in index.html. Only enabled modules are listed, in dependency order.
 */
export const BootstrapResponseSchema = z.object({
  /**
   * `tenant` (a clinic) or `platform` (PLATFORM_HOST without a clinic: neutral payload with a
   * placeholder tenant — nil id, slug `plataforma` — default theme and no modules; only the
   * `/plataforma` routes make sense there).
   */
  kind: z.enum(['tenant', 'platform']).optional(),
  tenant: TenantPublicSchema,
  theme: ThemeConfigSchema,
  assets: z.object({
    logoUrl: z.string().nullable(),
    logoDarkUrl: z.string().nullable(),
    iconUrl: z.string(),
  }),
  modules: z.array(BootstrapModuleSchema),
  push: z.object({ publicKey: z.string().nullable() }),
  /**
   * Server upload limit (`UPLOAD_MAX_MB`), so the browser checks files against the same value the
   * API and Caddy enforce. Optional: the web falls back to `DEFAULT_UPLOAD_MAX_MB`.
   */
  uploads: z.object({ maxMb: z.number().int().positive() }).optional(),
});
export type BootstrapResponse = z.infer<typeof BootstrapResponseSchema>;
