import type { ApiModuleDefinition } from '../core/modules/types.js';
import { agendaModule } from './agenda/index.js';
import { chatModule } from './chat/index.js';
import { journeyModule } from './journey/index.js';
import { whatsappModule } from './whatsapp/index.js';

/**
 * Installed modules (static list). Order here is only a tie-breaker: the core sorts by
 * `dependsOn`. Every key must exist in MODULE_CATALOG (packages/shared/src/modules.ts).
 */
export const apiModules: readonly ApiModuleDefinition[] = [journeyModule, chatModule, agendaModule, whatsappModule];
