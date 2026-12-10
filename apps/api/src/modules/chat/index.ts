import { z } from 'zod';
import { defineModule } from '../../core/modules/types.js';

/** Module "chat" — stub (routes, schema and services are implemented by the module agent). */
export const chatModule = defineModule({
  key: 'chat',
  settingsSchema: z.object({}).default({}),
  publicSettings: () => ({}),
  routes: async (app) => {
    app.get('/ping', { schema: { response: { 200: z.object({ module: z.literal('chat') }) } } }, async () => ({
      module: 'chat' as const,
    }));
  },
});

export default chatModule;
