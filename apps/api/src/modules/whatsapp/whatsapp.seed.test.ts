/**
 * WhatsApp part of the demo seed: Fadel has a demo account (fake gateway) with approved templates,
 * Carla's and Juliana's conversations run on WhatsApp (opt-in, contact, ticks); Aurora has it off.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WHATSAPP_TEMPLATE_KEYS } from '@jornada/shared';
import { createCoreContext } from '../../core/context.js';
import { tenantModules, tenants, users } from '../../core/db/schema.js';
import { MemoryJobs } from '../../core/jobs/memory.js';
import { LogMailer } from '../../core/mail/index.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { seedDemoData } from '../../scripts/lib/demo-seed.js';
import { chatConversations, chatMessages } from '../chat/schema.js';
import { apiModules } from '../index.js';
import { whatsappAccounts, whatsappContacts, whatsappMessages, whatsappOptIns, whatsappTemplates } from './schema.js';

describe('whatsapp — demo seed', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('fadel: demo account + approved catalog; Carla and Juliana on WhatsApp with opt-in and ticks; aurora: module off, no account', async () => {
    const core = createCoreContext({ env: t.env, db: t.db, logger: t.core.logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(t.core.logger) });
    const result = await seedDemoData(core, { password: 'senha-de-teste' });
    expect(result.skipped).toBeFalsy();

    const [fadel] = await t.db.select().from(tenants).where(eq(tenants.slug, 'fadel'));
    const [aurora] = await t.db.select().from(tenants).where(eq(tenants.slug, 'aurora'));
    const [account] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, fadel!.id));
    expect(account).toMatchObject({ mode: 'demo', status: 'active', displayPhoneNumber: '+55 11 4000-1234', accessTokenEnc: null, appSecretEnc: null });
    const templates = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, fadel!.id));
    expect(templates.map((r) => r.key).sort()).toEqual([...WHATSAPP_TEMPLATE_KEYS].sort());
    expect(templates.every((r) => r.status === 'APPROVED')).toBe(true);

    const patients = await t.db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, fadel!.id), inArray(users.email, ['carla@fadel.demo', 'juliana@fadel.demo', 'mariana@fadel.demo'])));
    const byEmail = new Map(patients.map((p) => [p.email, p]));
    for (const email of ['carla@fadel.demo', 'juliana@fadel.demo']) {
      const patient = byEmail.get(email)!;
      const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, patient.id));
      expect(conv!.channel).toBe('whatsapp');
      const msgs = await t.db.select().from(chatMessages).where(eq(chatMessages.conversationId, conv!.id));
      expect(msgs.length).toBeGreaterThan(0);
      expect(msgs.every((m) => m.channel === 'whatsapp' && m.externalId)).toBe(true);
      for (const m of msgs.filter((x) => x.senderType !== 'patient')) expect(['delivered', 'read']).toContain(m.deliveryStatus);
      const [consent] = await t.db.select().from(whatsappOptIns).where(eq(whatsappOptIns.patientId, patient.id));
      expect(consent).toMatchObject({ action: 'opt_in', phoneE164: patient.phoneE164 });
      const [contact] = await t.db.select().from(whatsappContacts).where(eq(whatsappContacts.patientId, patient.id));
      expect(`+${contact!.waId}`).toBe(patient.phoneE164);
      const wa = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.patientId, patient.id));
      expect(wa).toHaveLength(msgs.length);
      expect(wa.every((r) => r.content === null)).toBe(true);
    }
    // Mariana stays on the app.
    const [marianaConv] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, byEmail.get('mariana@fadel.demo')!.id));
    expect(marianaConv!.channel).toBe('app');

    const [auroraModule] = await t.db
      .select()
      .from(tenantModules)
      .where(and(eq(tenantModules.tenantId, aurora!.id), eq(tenantModules.moduleKey, 'whatsapp')));
    expect(auroraModule?.enabled ?? false).toBe(false);
    expect(await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, aurora!.id))).toHaveLength(0);
  });
});
