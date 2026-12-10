import { z } from 'zod';
import { defineModule } from '../../core/modules/types.js';

/** Module "agenda" — stub (routes, schema and services are implemented by the module agent). */
export const agendaModule = defineModule({
  key: 'agenda',
  settingsSchema: z.object({}).default({}),
  publicSettings: () => ({}),
  routes: async (app) => {
    app.get('/ping', { schema: { response: { 200: z.object({ module: z.literal('agenda') }) } } }, async () => ({
      module: 'agenda' as const,
    }));
  },
});

export default agendaModule;
