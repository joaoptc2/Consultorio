import { z } from 'zod';
import { defineModule } from '../../core/modules/types.js';

/** Module "journey" — stub (routes, schema and services are implemented by the module agent). */
export const journeyModule = defineModule({
  key: 'journey',
  settingsSchema: z.object({}).default({}),
  publicSettings: () => ({}),
  routes: async (app) => {
    app.get('/ping', { schema: { response: { 200: z.object({ module: z.literal('journey') }) } } }, async () => ({
      module: 'journey' as const,
    }));
  },
});

export default journeyModule;
