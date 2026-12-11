import { describe, expect, it } from 'vitest';
import { WHATSAPP_TEMPLATE_KEYS, WHATSAPP_TEMPLATE_TEXTS } from '@jornada/shared';
import { createTranslator } from '@/core/i18n';
import { whatsappWebModule } from '../index';
import { appointmentParams, clinicPhone, displayPhone, parseKeywords, qualityInfo, templateParamLabels, templatePreview, tierLimit, unbreakablePhone, windowUntil } from './format';

const waT = createTranslator(whatsappWebModule.i18n ?? {});

const TZ = 'America/Sao_Paulo';

describe('whatsapp format helpers', () => {
  it('maps Meta quality ratings to labels without color names', () => {
    expect(qualityInfo('GREEN')).toEqual({ key: 'high', tone: 'success' });
    expect(qualityInfo('yellow')).toEqual({ key: 'medium', tone: 'warning' });
    expect(qualityInfo('RED').key).toBe('low');
    expect(qualityInfo(null).key).toBe('unknown');
    expect(qualityInfo('SOMETHING_NEW').key).toBe('unknown');
  });

  it('reads messaging tiers tolerantly', () => {
    expect(tierLimit('TIER_250')).toEqual({ kind: 'count', value: '250' });
    expect(tierLimit('TIER_1K')).toEqual({ kind: 'count', value: '1.000' });
    expect(tierLimit('TIER_100K')).toEqual({ kind: 'count', value: '100.000' });
    expect(tierLimit('TIER_UNLIMITED')).toEqual({ kind: 'unlimited' });
    expect(tierLimit('TIER_2K_NEW')).toEqual({ kind: 'raw', value: 'TIER_2K_NEW' });
    expect(tierLimit(null)).toBeNull();
  });

  it('describes when the 24 h window closes in the clinic time zone', () => {
    const now = new Date('2026-12-11T13:00:00.000Z'); // 10:00 in São Paulo
    expect(windowUntil('2026-12-11T17:32:00.000Z', TZ, now)).toMatchObject({ day: 'today', time: '14:32' });
    expect(windowUntil('2026-12-12T12:05:00.000Z', TZ, now)).toMatchObject({ day: 'tomorrow', time: '09:05' });
    // 01:30 UTC on the 12th is still the 11th in São Paulo
    expect(windowUntil('2026-12-12T01:30:00.000Z', TZ, now)).toMatchObject({ day: 'today', time: '22:30' });
  });

  it('formats appointment parameters like the server (dd/MM, HH:mm)', () => {
    expect(appointmentParams('2026-12-17T17:30:00.000Z', TZ)).toEqual({ date: '17/12', time: '14:30' });
  });

  it('previews catalog templates with the values the server fills', () => {
    const reminder = templatePreview('jr_lembrete_compromisso', {
      patientName: 'Carla Mendes',
      brand: 'Fadel Clinic',
      appointmentStartsAt: '2026-12-17T17:30:00.000Z',
      timeZone: TZ,
      labels: templateParamLabels('jr_lembrete_compromisso', waT),
    });
    expect(reminder.text).toBe('Olá, Carla! Lembrete da Fadel Clinic: você tem um compromisso em 17/12 às 14:30.');
    expect(reminder.buttons).toEqual(['Confirmar presença', 'Preciso remarcar']);
    expect(reminder.params.map((p) => p.value)).toEqual(['Carla', 'Fadel Clinic', '17/12', '14:30']);

    const noAppointment = templatePreview('jr_lembrete_compromisso', { patientName: 'Carla', brand: 'Fadel Clinic', timeZone: TZ, labels: templateParamLabels('jr_lembrete_compromisso', waT) });
    expect(noAppointment.text).toContain('[Data]');
    expect(noAppointment.params[2]?.value).toBeNull();
  });

  it('PW8: parameter labels come from t() (clinic overrides apply), not from the shared pt-BR catalog', () => {
    const custom = createTranslator({ ...whatsappWebModule.i18n, 'whatsapp.template.param.firstName': 'Nome da paciente' });
    const preview = templatePreview('jr_nova_mensagem', { patientName: '', brand: 'Fadel Clinic', timeZone: TZ, labels: templateParamLabels('jr_nova_mensagem', custom) });
    expect(preview.params[0]).toEqual({ label: 'Nome da paciente', value: null });
    expect(preview.text).toContain('[Nome da paciente]');
    // Non-catalog templates keep the labels the API sent.
    expect(templateParamLabels('custom', custom, ['Campo'])).toEqual(['Campo']);
    // Default pt-BR labels match the catalog registered at Meta (no drift between UI and template).
    for (const key of WHATSAPP_TEMPLATE_KEYS) {
      expect(templateParamLabels(key, waT)).toEqual([...WHATSAPP_TEMPLATE_TEXTS[key].params]);
    }
  });

  it('parses opt-out keywords (any separator, uppercase, no duplicates)', () => {
    expect(parseKeywords('parar, sair;stop\nPARAR,  ,cancelar')).toEqual(['PARAR', 'SAIR', 'STOP', 'CANCELAR']);
    expect(parseKeywords('')).toEqual([]);
  });

  it('PW8: shows the clinic number (Meta display format) like patient numbers', () => {
    expect(clinicPhone('+55 11 4000-1234')).toBe('+55 (11) 4000-1234');
    expect(clinicPhone('+55 11 99111-0004')).toBe(displayPhone('+5511991110004'));
    expect(clinicPhone('+1 555-0100')).toBe('+1 555-0100');
    expect(clinicPhone(null)).toBe('');
  });

  it('displays E.164 numbers', () => {
    expect(displayPhone('+5511991110003')).toMatch(/11/);
    expect(displayPhone(null)).toBe('');
  });
  it('keeps phone numbers on one line in running text', () => {
    const phone = unbreakablePhone('+55 11 4000-1234');
    expect(phone).toBe('+55\u00a011\u00a04000-\u20601234');
    expect(phone).not.toContain(' ');
  });
});
