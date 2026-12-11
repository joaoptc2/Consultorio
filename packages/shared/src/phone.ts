/**
 * Phone numbers in E.164 (`+5511988887777`), shared by the API and the web.
 *
 * The clinics are Brazilian, so a number typed without a country code is read as Brazilian
 * (`defaultCountry = '55'`). What `toE164` accepts:
 * - formatted national numbers: `(11) 98888-7777`, `11 8888-7777`, `011 98888-7777` (trunk 0),
 *   `0 21 11 98888-7777` (trunk 0 + carrier code);
 * - international numbers: `+55 11 98888-7777`, `+1 415 555 2671`, `0055 11 98888-7777`;
 * - digits with the country code but no `+` (`5511988887777`) and, for backward compatibility with
 *   the wa.me links, 12–15 digits that do not fit a Brazilian number are read as already
 *   international (`351912345678` → `+351912345678`).
 *
 * Brazilian numbers are validated (DDD without zeros; 9 digits starting with 9 for mobiles, or 8
 * digits for landlines and old mobile numbers). Anything else returns null.
 */

const ALLOWED_CHARS_RE = /^[+\d\s().\-/]*$/;

/** True for a Brazilian national number (DDD + subscriber), digits only. */
export function isValidBrNational(national: string): boolean {
  if (!/^\d+$/.test(national)) return false;
  if (!/^[1-9][1-9]/.test(national)) return false;
  const subscriber = national.slice(2);
  if (subscriber.length === 9) return subscriber.startsWith('9');
  if (subscriber.length === 8) return /^[2-9]/.test(subscriber);
  return false;
}

/**
 * Normalizes a phone typed by a person (or a WhatsApp `wa_id`, which is E.164 without the `+`)
 * to E.164 (`+<country><number>`), or null when it is not a usable number.
 */
export function toE164(input: string | null | undefined, defaultCountry = '55'): string | null {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw || raw.length > 40 || !ALLOWED_CHARS_RE.test(raw)) return null;
  if (raw.lastIndexOf('+') > 0) return null;
  const country = defaultCountry.replace(/\D/g, '') || '55';
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  if (!raw.startsWith('+')) {
    if (digits.startsWith('00')) {
      // International prefix (`00 55 11 …`).
      digits = digits.slice(2);
    } else {
      const trunk = digits.startsWith('0');
      digits = digits.replace(/^0+/, '');
      if (country === '55') {
        // `0 XX DDD NUMBER`: trunk prefix + carrier selection code.
        if (trunk && (digits.length === 12 || digits.length === 13) && isValidBrNational(digits.slice(2))) digits = digits.slice(2);
        if (digits.length === 10 || digits.length === 11) {
          if (!isValidBrNational(digits)) return null;
          digits = `55${digits}`;
        } else if (digits.length < 12) {
          // Local number without the DDD (or too short): not dialable from WhatsApp.
          return null;
        }
      } else if (!digits.startsWith(country) || digits.length - country.length < 6) {
        digits = `${country}${digits}`;
      }
    }
  }

  if (digits.startsWith('0') || digits.length < 8 || digits.length > 15) return null;
  // Country codes are prefix-free: everything starting with 55 is Brazilian and must be valid.
  if (digits.startsWith('55') && !isValidBrNational(digits.slice(2))) return null;
  return `+${digits}`;
}

/**
 * The two forms of a Brazilian mobile number — with and without the 9th digit — because the
 * WhatsApp `wa_id` of older accounts comes with 12 digits (`551188887777`) while the patient record
 * has 13 (`+5511988887777`). Accepts E.164 with or without `+`; returns E.164 strings, the given
 * form first. Landlines and non-Brazilian numbers return just themselves; invalid input, `[]`.
 */
export function brPhoneVariants(e164: string | null | undefined): string[] {
  if (!e164) return [];
  const digits = String(e164).trim().replace(/^\+/, '');
  if (!/^\d{8,15}$/.test(digits)) return [];
  const self = `+${digits}`;
  if (!digits.startsWith('55')) return [self];
  const national = digits.slice(2);
  if (!isValidBrNational(national)) return [self];
  const ddd = national.slice(0, 2);
  const subscriber = national.slice(2);
  if (subscriber.length === 9) return [self, `+55${ddd}${subscriber.slice(1)}`];
  // 8 digits: only mobiles (6–9) gained the 9th digit; landlines (2–5) did not.
  if (/^[6-9]/.test(subscriber)) return [self, `+55${ddd}9${subscriber}`];
  return [self];
}

/**
 * Human formatting of an E.164 number: Brazilian numbers as `+55 (11) 98888-7777`, others as
 * `+<digits>`. Returns the input unchanged when it is not E.164.
 */
export function formatE164(e164: string | null | undefined): string {
  if (!e164) return '';
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(e164);
  if (m) return `+55 (${m[1]}) ${m[2]}-${m[3]}`;
  return e164;
}
