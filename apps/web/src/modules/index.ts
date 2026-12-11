import type { WebModuleDefinition } from '@/core/modules';
import { agendaWebModule } from './agenda';
import { chatWebModule } from './chat';
import { journeyWebModule } from './journey';
import { whatsappWebModule } from './whatsapp';

/**
 * Every web module of the codebase, in REGISTRY order (slots and equal-order items follow this
 * order). Only modules enabled for the tenant (bootstrap) are rendered.
 * To add a module: create `src/modules/<key>/index.tsx` and list it here (docs/MODULES.md).
 */
export const webModules: readonly WebModuleDefinition[] = [journeyWebModule, chatWebModule, agendaWebModule, whatsappWebModule];
