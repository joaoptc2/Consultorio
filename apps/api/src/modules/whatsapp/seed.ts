import { randomInt } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { WHATSAPP_TEMPLATE_KEYS, toE164 } from '@jornada/shared';
import { users } from '../../core/db/schema.js';
import type { ModuleContext } from '../../core/modules/types.js';
import { tenantBaseUrl } from '../../core/tenancy/theme.js';
import { consentTextOf, recordConsent } from './consent.js';
import { firstName } from './patients.js';
import type { WhatsAppRuntime } from './runtime.js';
import { whatsappAccounts, whatsappContacts, whatsappMessages, whatsappTemplates } from './schema.js';
import { TEMPLATE_LANGUAGE, templateDefinition } from './templates.js';

type ChatRow = {
  id: string;
  sender_type: string;
  created_at: Date | string;
};

/**
 * Demo data (docs/specs/whatsapp.md A.4): a `demo` account (fictitious number, always the fake
 * gateway) with the catalog approved, and the conversations of Carla and Juliana moved to the
 * WhatsApp channel (contacts, opt-ins, wamids, read/delivered ticks on the team's messages).
 *
 * The chat rows are updated with SQL on the chat tables by name (seed only — no import of the chat
 * module's code): conversation/message `channel`, patient messages' `external_id` and team messages'
 * `delivery_status`. Mariana stays on the app.
 */
export async function seedWhatsAppDemo(rt: WhatsAppRuntime, ctx: ModuleContext, tenant: { id: string; slug: string }): Promise<void> {
  const { db } = ctx;
  const tenantId = tenant.id;
  const now = new Date();
  // Phone Number IDs are globally unique: random 15-digit fake ids.
  const phoneNumberId = `9${String(randomInt(1e9)).padStart(9, '0')}${String(randomInt(1e5)).padStart(5, '0')}`;
  const [account] = await db
    .insert(whatsappAccounts)
    .values({
      tenantId,
      mode: 'demo',
      wabaId: `8${String(randomInt(1e9)).padStart(9, '0')}${String(randomInt(1e5)).padStart(5, '0')}`,
      phoneNumberId,
      displayPhoneNumber: '+55 11 4000-1234',
      verifiedName: 'Fadel Clinic',
      nameStatus: 'APPROVED',
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_1K',
      status: 'active',
      webhookSubscribedAt: now,
      webhookVerifiedAt: now,
      healthCheckedAt: now,
      connectedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (!account) return; // already seeded

  const baseUrl = await tenantBaseUrl(db, tenantId, ctx.env.PUBLIC_BASE_URL_TEMPLATE);
  await db.insert(whatsappTemplates).values(
    WHATSAPP_TEMPLATE_KEYS.map((key) => {
      const def = templateDefinition(key, baseUrl);
      return {
        tenantId,
        accountId: account.id,
        key,
        name: key,
        language: TEMPLATE_LANGUAGE,
        category: 'UTILITY',
        components: def.components,
        metaTemplateId: `demo-${key}`,
        status: 'APPROVED',
      };
    }),
  );

  const patients = await db
    .select({ id: users.id, name: users.name, email: users.email, phoneE164: users.phoneE164 })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, 'patient'), inArray(users.email, [`carla@${tenant.slug}.demo`, `juliana@${tenant.slug}.demo`])));
  const text = await consentTextOf(rt, tenantId);

  for (const patient of patients) {
    if (!patient.phoneE164) continue;
    const waId = patient.phoneE164.replace(/\D/g, '');
    const conv = await db.execute<{ id: string }>(sql`select id from chat_conversations where tenant_id = ${tenantId} and patient_id = ${patient.id} limit 1`);
    const conversationId = (conv as unknown as { id: string }[])[0]?.id;
    if (!conversationId) continue;
    const rawRows = (await db.execute<ChatRow>(
      sql`select id, sender_type, created_at from chat_messages where tenant_id = ${tenantId} and conversation_id = ${conversationId} and deleted_at is null order by created_at asc`,
    )) as unknown as ChatRow[];
    // Raw SQL results: timestamps may come back as strings (driver without type parsing).
    const rows = rawRows.map((r) => ({ ...r, created_at: new Date(r.created_at) }));
    const patientMessages = rows.filter((r) => r.sender_type === 'patient');
    const lastInbound = patientMessages.at(-1)?.created_at ?? null;
    const optInAt = new Date((rows[0]?.created_at ?? now).getTime() - 3 * 86_400_000);

    await recordConsent(rt, {
      tenantId,
      patientId: patient.id,
      action: 'opt_in',
      source: patient.email.startsWith('carla') ? 'app' : 'invite',
      phoneE164: patient.phoneE164,
      text,
      at: optInAt,
    });
    await db.insert(whatsappContacts).values({
      tenantId,
      patientId: patient.id,
      waId,
      phoneE164: toE164(`+${waId}`),
      profileName: firstName(patient.name),
      lastInboundAt: lastInbound,
      lastOutboundAt: rows.filter((r) => r.sender_type !== 'patient').at(-1)?.created_at ?? null,
    });

    await db.execute(sql`update chat_conversations set channel = 'whatsapp' where tenant_id = ${tenantId} and id = ${conversationId}`);
    for (const [index, row] of rows.entries()) {
      const wamid = rt.fake.newWamid();
      const at = new Date(row.created_at);
      if (row.sender_type === 'patient') {
        await db.execute(sql`update chat_messages set channel = 'whatsapp', external_id = ${wamid} where tenant_id = ${tenantId} and id = ${row.id}`);
        await db.insert(whatsappMessages).values({
          tenantId,
          accountId: account.id,
          patientId: patient.id,
          chatMessageId: row.id,
          direction: 'in',
          wamid,
          type: 'text',
          status: 'received',
          receivedAt: at,
          processedAt: at,
        });
      } else {
        // A team message the patient answered afterwards was read; otherwise only delivered.
        const status = rows.slice(index + 1).some((r) => r.sender_type === 'patient') ? 'read' : 'delivered';
        await db.execute(
          sql`update chat_messages set channel = 'whatsapp', external_id = ${wamid}, delivery_status = ${status}, delivery_updated_at = ${new Date(at.getTime() + 60_000).toISOString()}::timestamptz where tenant_id = ${tenantId} and id = ${row.id}`,
        );
        await db.insert(whatsappMessages).values({
          tenantId,
          accountId: account.id,
          patientId: patient.id,
          chatMessageId: row.id,
          direction: 'out',
          wamid,
          type: 'text',
          status,
          pricingCategory: 'service',
          sentAt: at,
          deliveredAt: new Date(at.getTime() + 30_000),
          readAt: status === 'read' ? new Date(at.getTime() + 60_000) : null,
        });
      }
    }
  }
}
