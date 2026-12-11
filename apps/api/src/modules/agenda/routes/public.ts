import { z } from 'zod';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import type { AgendaRuntime } from '../runtime.js';

const CallbackQuery = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(4096).optional(),
  error: z.string().max(200).optional(),
  scope: z.string().max(2048).optional(),
});

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Minimal pt-BR page for OAuth callbacks that cannot be sent back to a clinic (invalid/expired state). */
function errorPage(message: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Google Agenda</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1.5rem; line-height: 1.5">
<h1 style="font-size: 1.25rem">Não foi possível conectar o Google Agenda</h1>
<p>${escapeHtml(message)}</p>
</body>
</html>`;
}

/** The callback is opened by people (a few per connection); the webhook by Google (bursts per calendar change). */
const callbackRateLimit = { max: 30, timeWindow: '1 minute' };
const webhookRateLimit = { max: 600, timeWindow: '1 minute' };

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Unguarded routes (`/api/m/agenda/public`): the single OAuth redirect URI shared by every tenant
 * (the tenant comes from the signed `state`) and the Google push-notification webhook (the tenant
 * comes from the channel id, authenticated by the channel token).
 */
export async function registerPublicRoutes(app: ZodFastifyInstance, rt: AgendaRuntime): Promise<void> {
  app.get('/google/callback', { config: { rateLimit: callbackRateLimit }, schema: { querystring: CallbackQuery } }, async (request, reply) => {
    const result = await rt.google.handleCallback(request.query);
    reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer');
    if (result.kind === 'redirect') return reply.redirect(result.url, 302);
    return reply.status(400).type('text/html; charset=utf-8').send(errorPage(result.message));
  });

  await app.register(async (hook) => {
    // Notifications have an empty body (any content type): never parse it.
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 4096 }, (_request, _body, done) => done(null, undefined));
    hook.post('/google/webhook', { config: { rateLimit: webhookRateLimit } }, async (request, reply) => {
      const status = await rt.google.handleWebhook({
        channelId: header(request.headers['x-goog-channel-id']),
        token: header(request.headers['x-goog-channel-token']),
        resourceId: header(request.headers['x-goog-resource-id']),
        resourceState: header(request.headers['x-goog-resource-state']),
      });
      return reply.status(status).send();
    });
  });
}
