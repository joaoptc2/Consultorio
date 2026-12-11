/**
 * The chat test world does not depend on the time the suite runs (rehearsal RH-6): with the default
 * hours (Mon–Fri, 8h–18h) the automatic out-of-hours reply added a system message — and an extra
 * external send — to every patient message after 18h or on weekends, failing chat/WhatsApp tests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import type { ChatServiceImpl } from './service.js';
import { chatWorld, startConversation } from './test-utils.js';

const SUNDAY_3AM_SAO_PAULO = '2026-12-13T06:00:00.000Z';

describe('chat test world', () => {
  let t: TestApp;
  let chat: ChatServiceImpl;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
    chat = t.core.services.require('chat') as ChatServiceImpl;
  });
  afterAll(async () => {
    await t.close();
  });

  it('has no out-of-hours auto-reply unless the test sets one', async () => {
    const w = await chatWorld(t);
    const plain = await startConversation(t, w.patient, 'Oi');
    t.jobs.reset();
    expect(await chat.autoReply({ tenantId: w.tenant.id, conversationId: plain.conversationId, messageId: plain.message.id, receivedAt: SUNDAY_3AM_SAO_PAULO })).toBeNull();

    const on = await chatWorld(t, { name: 'Clínica Aurora', settings: { outOfHoursAutoReply: 'Fora do horário.' } });
    const asked = await startConversation(t, on.patient, 'Oi');
    t.jobs.reset();
    const reply = await chat.autoReply({ tenantId: on.tenant.id, conversationId: asked.conversationId, messageId: asked.message.id, receivedAt: SUNDAY_3AM_SAO_PAULO });
    expect(reply).toMatchObject({ kind: 'auto_reply', body: 'Fora do horário.' });
  });
});
