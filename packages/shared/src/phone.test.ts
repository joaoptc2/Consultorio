import { describe, expect, it } from 'vitest';
import { PhoneSchema } from './dto/index.js';
import { brPhoneVariants, formatE164, isValidBrNational, toE164 } from './phone.js';

describe('toE164', () => {
  it('normalizes formatted Brazilian numbers (default country 55)', () => {
    expect(toE164('(11) 98888-7777')).toBe('+5511988887777');
    expect(toE164('11 98888 7777')).toBe('+5511988887777');
    expect(toE164('11988887777')).toBe('+5511988887777');
    expect(toE164('(21) 3333-4444')).toBe('+552133334444');
    expect(toE164('11 8888-7777')).toBe('+551188887777');
    expect(toE164('  (11)98888.7777 ')).toBe('+5511988887777');
  });

  it('handles the trunk prefix, carrier codes and the 00 international prefix', () => {
    expect(toE164('011 98888-7777')).toBe('+5511988887777');
    expect(toE164('0 21 11 98888-7777')).toBe('+5511988887777');
    expect(toE164('0055 11 98888-7777')).toBe('+5511988887777');
  });

  it('accepts international input with + and digits that already carry the country code', () => {
    expect(toE164('+55 11 98888-7777')).toBe('+5511988887777');
    expect(toE164('+1 (415) 555-2671')).toBe('+14155552671');
    expect(toE164('+351 912 345 678')).toBe('+351912345678');
    expect(toE164('5511988887777')).toBe('+5511988887777');
    // WhatsApp wa_id of an older account (12 digits, no 9th digit).
    expect(toE164('551188887777')).toBe('+551188887777');
    // Backward compatible with the wa.me links: other 12–15 digit numbers are already international.
    expect(toE164('351912345678')).toBe('+351912345678');
  });

  it('rejects unusable input', () => {
    for (const bad of [null, undefined, '', '   ', '123', '98888-7777', '1201234567', '(10) 98888-7777', '11 18888-7777', '+55 11 1234', '+55 00 98888 7777', '11 9888a-7777', '11+988887777', '+0 11 2222 3333', '+1234567890123456']) {
      expect(toE164(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });

  it('uses another default country for national numbers when asked', () => {
    expect(toE164('912 345 678', '351')).toBe('+351912345678');
    expect(toE164('0912 345 678', '351')).toBe('+351912345678');
    expect(toE164('+55 11 98888-7777', '351')).toBe('+5511988887777');
  });
});

describe('brPhoneVariants', () => {
  it('returns both forms of a Brazilian mobile number (with and without the 9th digit)', () => {
    expect(brPhoneVariants('+5511988887777')).toEqual(['+5511988887777', '+551188887777']);
    expect(brPhoneVariants('+551188887777')).toEqual(['+551188887777', '+5511988887777']);
    // wa_id without "+".
    expect(brPhoneVariants('551188887777')).toEqual(['+551188887777', '+5511988887777']);
  });

  it('keeps landlines, foreign and invalid numbers as they are', () => {
    expect(brPhoneVariants('+552133334444')).toEqual(['+552133334444']);
    expect(brPhoneVariants('+14155552671')).toEqual(['+14155552671']);
    expect(brPhoneVariants('+55001234567')).toEqual(['+55001234567']);
    expect(brPhoneVariants('abc')).toEqual([]);
    expect(brPhoneVariants(null)).toEqual([]);
  });
});

describe('phone helpers', () => {
  it('validates Brazilian national numbers', () => {
    expect(isValidBrNational('11988887777')).toBe(true);
    expect(isValidBrNational('1133334444')).toBe(true);
    expect(isValidBrNational('1118888777')).toBe(false);
    expect(isValidBrNational('0198888777')).toBe(false);
    expect(isValidBrNational('11888877771')).toBe(false);
  });

  it('formats E.164 for display', () => {
    expect(formatE164('+5511988887777')).toBe('+55 (11) 98888-7777');
    expect(formatE164('+552133334444')).toBe('+55 (21) 3333-4444');
    expect(formatE164('+14155552671')).toBe('+14155552671');
    expect(formatE164(null)).toBe('');
  });

  it('PhoneSchema keeps its output and validates with toE164', () => {
    expect(PhoneSchema.parse('(11) 98888-7777')).toBe('11988887777');
    expect(PhoneSchema.parse('+1 415 555 2671')).toBe('+14155552671');
    expect(PhoneSchema.parse('')).toBeNull();
    expect(PhoneSchema.safeParse('(11) 18888-7777').success).toBe(false);
    expect(PhoneSchema.safeParse('1201234567').success).toBe(false);
  });
});
