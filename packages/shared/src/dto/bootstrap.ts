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
  tenant: TenantPublicSchema,
  theme: ThemeConfigSchema,
  assets: z.object({
    logoUrl: z.string().nullable(),
    logoDarkUrl: z.string().nullable(),
    iconUrl: z.string(),
  }),
  modules: z.array(BootstrapModuleSchema),
  push: z.object({ publicKey: z.string().nullable() }),
});
export type BootstrapResponse = z.infer<typeof BootstrapResponseSchema>;
