export type { ApiModuleDefinition, ModuleContext, ModuleAccess, PatientDataInput, ZodFastifyInstance } from './types.js';
export { defineModule } from './types.js';
export { ModuleRegistry } from './registry.js';
export { TenantModuleService, type TenantModuleState } from './state.js';
export { mountModules, moduleGuard } from './mount.js';
