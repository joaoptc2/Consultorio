import { WHATSAPP_ERROR_CODES, WhatsAppMyConsentBodySchema, WhatsAppMyConsentResponseSchema, type WhatsAppMyConsentResponse } from '@jornada/shared';
import { auditActor } from '../../../core/audit/index.js';
import { AppError } from '../../../core/http/errors.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { consentTextOf, recordConsent } from '../consent.js';
import { deliveryContext } from '../patients.js';
import type { WhatsAppRuntime } from '../runtime.js';

async function myConsent(rt: WhatsAppRuntime, tenantId: string, patientId: string): Promise<WhatsAppMyConsentResponse> {
  const [d, text] = await Promise.all([deliveryContext(rt, tenantId, patientId), consentTextOf(rt, tenantId)]);
  return {
    available: d.connected,
    displayPhone: d.connected ? (d.account?.displayPhoneNumber ?? null) : null,
    hasPhone: !!d.phoneE164,
    consent: d.consent.summary,
    text,
  };
}

/** The patient's own WhatsApp consent (Conta → “Receber avisos pelo WhatsApp”). */
export async function registerPatientRoutes(app: ZodFastifyInstance, rt: WhatsAppRuntime): Promise<void> {
  const self = requirePermission('whatsapp.self');

  app.get('/me/consent', { onRequest: self, schema: { response: { 200: WhatsAppMyConsentResponseSchema } } }, async (request) =>
    myConsent(rt, request.user.tenantId, request.user.id),
  );

  app.put('/me/consent', { onRequest: self, schema: { body: WhatsAppMyConsentBodySchema, response: { 200: WhatsAppMyConsentResponseSchema } } }, async (request) => {
    const tenantId = request.user.tenantId;
    const patientId = request.user.id;
    const d = await deliveryContext(rt, tenantId, patientId);
    if (!d.phoneE164) throw new AppError(409, WHATSAPP_ERROR_CODES.noPhone, 'Cadastre um celular para receber mensagens pelo WhatsApp.');
    const text = await consentTextOf(rt, tenantId);
    const { optIn, textVersion, textSha256 } = request.body;
    if (optIn && ((textVersion && textVersion !== text.version) || (textSha256 && textSha256 !== text.sha256))) {
      throw new AppError(409, WHATSAPP_ERROR_CODES.consentVersionChanged, 'O texto da autorização mudou. Leia a nova versão e confirme de novo.');
    }
    const current = d.consent.summary.state;
    // Idempotent: repeating the same decision does not append a record.
    if ((optIn && current !== 'opted_in') || (!optIn && current === 'opted_in')) {
      const row = await recordConsent(rt, {
        tenantId,
        patientId,
        action: optIn ? 'opt_in' : 'opt_out',
        source: 'app',
        phoneE164: d.phoneE164,
        text,
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
      });
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: optIn ? 'whatsapp.consent.record' : 'whatsapp.consent.revoke',
        entity: 'user',
        entityId: patientId,
        metadata: { patientId, consentId: row.id, source: 'app', textVersion: text.version },
      });
    }
    return myConsent(rt, tenantId, patientId);
  });
}
