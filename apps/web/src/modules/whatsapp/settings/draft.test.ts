import { WhatsAppSettingsSchema } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { diffWhatsAppSettings, errorUnder, normalizeWhatsAppSettings, validateWhatsAppSettings, whatsappSettingsErrorsFromDetails } from './draft';

const DEFAULTS = WhatsAppSettingsSchema.parse({});

describe('whatsapp settings draft', () => {
  it('normalizes per key, keeping valid values and defaulting invalid ones', () => {
    const value = normalizeWhatsAppSettings({ journeyReminders: true, optOutKeywords: [], unknownContactPolicy: 'nope' });
    expect(value.journeyReminders).toBe(true);
    expect(value.optOutKeywords).toEqual(DEFAULTS.optOutKeywords);
    expect(value.unknownContactPolicy).toBe('queue');
    expect(normalizeWhatsAppSettings(null)).toEqual(DEFAULTS);
  });

  it('diffs only the changed keys', () => {
    const draft = { ...DEFAULTS, inviteViaWhatsapp: true, optOutKeywords: ['PARAR'] };
    expect(diffWhatsAppSettings(draft, DEFAULTS)).toEqual({ inviteViaWhatsapp: true, optOutKeywords: ['PARAR'] });
    expect(diffWhatsAppSettings(DEFAULTS, DEFAULTS)).toEqual({});
  });

  it('validates with the shared schema', () => {
    expect(validateWhatsAppSettings(DEFAULTS)).toEqual({});
    const errors = validateWhatsAppSettings({ ...DEFAULTS, optOutKeywords: ['X'], optInTextVersion: '' });
    expect(errorUnder(errors, 'optOutKeywords')).toBeTruthy();
    expect(errors.optInTextVersion).toBeTruthy();
  });

  it('maps API error details to fields', () => {
    expect(whatsappSettingsErrorsFromDetails([{ path: 'body.optOutKeywords.0', message: 'Curta' }], 'x')).toEqual({ 'optOutKeywords.0': 'Curta' });
    expect(whatsappSettingsErrorsFromDetails({ fields: ['inboundMedia', 'other'] }, 'Proibido')).toEqual({ inboundMedia: 'Proibido' });
  });
});
