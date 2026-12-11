/**
 * The WhatsApp test world does not depend on the time the suite runs (rehearsal RH-6): its chat has
 * no out-of-hours auto-reply unless `chatSettings` asks for one; otherwise a patient message after
 * 18h or on a weekend produced an extra system message and an extra Meta send.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type WaTestApp, buildWaApp, waWorld } from './test-utils.js';

describe('whatsapp test world', () => {
  let t: WaTestApp;
  beforeAll(async () => {
    t = await buildWaApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('chat auto-reply is off by default and can be turned on with chatSettings', async () => {
    const w = await waWorld(t);
    const settings = await t.core.modules.getSettings<{ outOfHoursAutoReply: string | null }>(w.tenant.id, 'chat');
    expect(settings.outOfHoursAutoReply).toBeNull();
    const on = await waWorld(t, { name: 'Clínica Aurora', chatSettings: { outOfHoursAutoReply: 'Fora do horário.' } });
    expect((await t.core.modules.getSettings<{ outOfHoursAutoReply: string | null }>(on.tenant.id, 'chat')).outOfHoursAutoReply).toBe('Fora do horário.');
  });
});
