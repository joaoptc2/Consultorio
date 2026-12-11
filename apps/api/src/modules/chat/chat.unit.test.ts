import { describe, expect, it } from 'vitest';
import {
  CHAT_DEFAULT_AUTO_REPLY,
  CHAT_DEFAULT_BUSINESS_HOURS,
  ChatBusinessHoursSchema,
  ChatSendMessageBodySchema,
  ChatSettingsSchema,
} from '@jornada/shared';
import { decodeCursor, encodeCursor } from './cursor.js';
import { businessHoursLabel, isWithinBusinessHours, zonedClock, zonedParts, zonedTimeToUtc } from './hours.js';
import { chatModule } from './index.js';
import { firstName, initials, journeySubtitle, previewOf, sanitizeBody, shortName, staffLabelForPatient } from './labels.js';

describe('chat — labels', () => {
  it('derives names and labels', () => {
    expect(firstName('Dr. Samir Fádels')).toBe('Samir');
    expect(firstName('  Mariana   Costa ')).toBe('Mariana');
    expect(firstName('')).toBe('');
    expect(shortName('Dr. Samir Fádels')).toBe('Dr. Samir');
    expect(shortName('Dra Helena Prado')).toBe('Dra Helena');
    expect(shortName('Ana Ribeiro')).toBe('Ana');
    expect(staffLabelForPatient({ name: 'Ana Ribeiro', role: 'staff', jobTitle: 'Atendimento' })).toBe('Ana · Atendimento');
    expect(staffLabelForPatient({ name: 'Marta Siqueira', role: 'admin', jobTitle: null })).toBe('Marta');
    expect(staffLabelForPatient({ name: 'Dr. Samir Fádels', role: 'doctor', jobTitle: 'Cirurgião plástico' })).toBe('Dr. Samir Fádels');
    expect(initials('Fadel Clinic')).toBe('FC');
    expect(initials('Equipe da Clínica Aurora')).toBe('EA');
    expect(initials('Jornada')).toBe('JO');
    expect(initials('Dr. Samir Fádels')).toBe('SF');
    expect(journeySubtitle({ procedureName: 'Mastopexia com prótese', surgeonName: 'Dr. Samir Fádels' })).toBe('Mastopexia com prótese · Dr. Samir');
    expect(journeySubtitle({ procedureName: 'Lipoaspiração', surgeonName: null })).toBe('Lipoaspiração');
  });

  it('sanitizes bodies and builds previews', () => {
    expect(sanitizeBody('  Olá\r\nequipe\u0000​!  ')).toBe('Olá\nequipe!');
    expect(sanitizeBody('a\n\n\n\n\n\nb')).toBe('a\n\n\nb');
    expect(sanitizeBody('\t tab\tkept')).toBe('tab\tkept');
    expect(previewOf('Linha 1\n\nLinha 2', 0, 140)).toBe('Linha 1 Linha 2');
    expect(previewOf('x'.repeat(200), 0, 140)).toHaveLength(140);
    expect(previewOf('x'.repeat(200), 0, 140).endsWith('…')).toBe(true);
    expect(previewOf('', 1, 140)).toBe('Anexo');
    expect(previewOf('  ', 3, 140)).toBe('3 anexos');
    expect(previewOf('', 0, 140)).toBe('');
  });
});

describe('chat — business hours', () => {
  const tz = 'America/Sao_Paulo';

  it('checks opening hours in the tenant time zone (end exclusive)', () => {
    // Wednesday 2026-12-09
    expect(isWithinBusinessHours(CHAT_DEFAULT_BUSINESS_HOURS, new Date('2026-12-09T11:00:00Z'), tz)).toBe(true); // 08:00
    expect(isWithinBusinessHours(CHAT_DEFAULT_BUSINESS_HOURS, new Date('2026-12-09T10:59:00Z'), tz)).toBe(false); // 07:59
    expect(isWithinBusinessHours(CHAT_DEFAULT_BUSINESS_HOURS, new Date('2026-12-09T20:59:00Z'), tz)).toBe(true); // 17:59
    expect(isWithinBusinessHours(CHAT_DEFAULT_BUSINESS_HOURS, new Date('2026-12-09T21:00:00Z'), tz)).toBe(false); // 18:00
    // Saturday 2026-12-12 at noon → closed.
    expect(isWithinBusinessHours(CHAT_DEFAULT_BUSINESS_HOURS, new Date('2026-12-12T15:00:00Z'), tz)).toBe(false);
    // Friday 23:30 local is already Saturday in UTC: the tenant day matters.
    expect(zonedClock(new Date('2026-12-12T02:30:00Z'), tz)).toEqual({ weekday: 5, minutes: 23 * 60 + 30 });
    // Split shifts.
    const split = ChatBusinessHoursSchema.parse({ mon: [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }] });
    expect(isWithinBusinessHours(split, new Date('2026-12-07T16:00:00Z'), tz)).toBe(false); // Mon 13:00
    expect(isWithinBusinessHours(split, new Date('2026-12-07T17:30:00Z'), tz)).toBe(true); // Mon 14:30
    // Unknown time zones fall back to São Paulo instead of throwing.
    expect(() => zonedClock(new Date(), 'Mars/Olympus')).not.toThrow();
  });

  it('generates the hours label', () => {
    expect(businessHoursLabel(CHAT_DEFAULT_BUSINESS_HOURS)).toBe('Seg a sex, 8h às 18h');
    const hours = ChatBusinessHoursSchema.parse({
      mon: [{ start: '14:00', end: '18:00' }, { start: '08:00', end: '12:00' }],
      tue: [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }],
      wed: [],
      thu: [{ start: '09:30', end: '17:00' }],
      fri: [{ start: '09:30', end: '17:00' }],
      sat: [{ start: '08:00', end: '12:00' }],
    });
    expect(businessHoursLabel(hours)).toBe('Seg e ter, 8h às 12h e 14h às 18h · Qui e sex, 9h30 às 17h · Sáb, 8h às 12h');
    expect(businessHoursLabel({ sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] })).toBe('');
    // Monday and Wednesday share hours but are not consecutive.
    const gaps = ChatBusinessHoursSchema.parse({ tue: [], thu: [], fri: [] });
    expect(businessHoursLabel(gaps)).toBe('Seg, 8h às 18h · Qua, 8h às 18h');
  });

  it('converts wall-clock times to UTC (with day overflow)', () => {
    expect(zonedTimeToUtc(2026, 12, 10, 9, 12, tz).toISOString()).toBe('2026-12-10T12:12:00.000Z');
    expect(zonedTimeToUtc(2026, 12, 31 + 1, 0, 0, tz).toISOString()).toBe('2027-01-01T03:00:00.000Z');
    expect(zonedTimeToUtc(2026, 7, 1, 10, 0, 'America/Los_Angeles').toISOString()).toBe('2026-07-01T17:00:00.000Z');
    expect(zonedParts(new Date('2026-12-10T02:00:00Z'), tz)).toEqual({ year: 2026, month: 12, day: 9, hour: 23, minute: 0 });
  });
});

describe('chat — settings and payloads', () => {
  it('fills defaults and validates the settings', () => {
    const defaults = ChatSettingsSchema.parse({});
    expect(defaults).toEqual({
      teamName: '',
      teamInitials: '',
      businessHoursLabel: '',
      businessHours: CHAT_DEFAULT_BUSINESS_HOURS,
      outOfHoursAutoReply: CHAT_DEFAULT_AUTO_REPLY,
      whatsappNotice: null,
      allowAttachments: true,
      notifyRoles: ['admin', 'staff'],
    });
    expect(ChatSettingsSchema.parse({ outOfHoursAutoReply: '   ', whatsappNotice: '' })).toMatchObject({ outOfHoursAutoReply: null, whatsappNotice: null });
    expect(ChatSettingsSchema.safeParse({ teamInitials: 'ABCD' }).success).toBe(false);
    expect(ChatSettingsSchema.safeParse({ notifyRoles: ['patient'] }).success).toBe(false);
    expect(ChatSettingsSchema.safeParse({ businessHours: { mon: [{ start: '18:00', end: '08:00' }] } }).success).toBe(false);
    expect(ChatSettingsSchema.safeParse({ businessHours: { mon: [{ start: '8:00', end: '18:00' }] } }).success).toBe(false);
    // Partial hours keep the defaults of the other days.
    expect(ChatSettingsSchema.parse({ businessHours: { sat: [{ start: '08:00', end: '12:00' }] } }).businessHours.mon).toEqual([{ start: '08:00', end: '18:00' }]);
  });

  it('exposes only the public settings (hours label generated when empty)', () => {
    const settings = ChatSettingsSchema.parse({});
    const pub = chatModule.publicSettings!(settings);
    expect(pub).toEqual({ teamName: '', teamInitials: '', businessHoursLabel: 'Seg a sex, 8h às 18h', whatsappNotice: null, allowAttachments: true });
    expect(chatModule.publicSettings!(ChatSettingsSchema.parse({ businessHoursLabel: 'Todos os dias' }))).toMatchObject({ businessHoursLabel: 'Todos os dias' });
    expect(pub).not.toHaveProperty('notifyRoles');
    expect(pub).not.toHaveProperty('outOfHoursAutoReply');
  });

  it('validates message payloads', () => {
    expect(ChatSendMessageBodySchema.safeParse({ body: 'Oi' }).success).toBe(true);
    expect(ChatSendMessageBodySchema.safeParse({ body: '   ' }).success).toBe(false);
    expect(ChatSendMessageBodySchema.safeParse({ fileIds: [crypto.randomUUID()] }).success).toBe(true);
    const id = crypto.randomUUID();
    expect(ChatSendMessageBodySchema.safeParse({ body: 'x', fileIds: [id, id] }).success).toBe(false);
    expect(ChatSendMessageBodySchema.safeParse({ body: 'x'.repeat(4001) }).success).toBe(false);
    expect(ChatSendMessageBodySchema.safeParse({ body: 'x', clientId: 'tmp 1' }).success).toBe(false);
    expect(ChatSendMessageBodySchema.safeParse({ body: 'x', clientId: 'tmp_1-a' }).success).toBe(true);
  });

  it('round-trips cursors and rejects tampered ones', () => {
    const c = { ts: '2026-12-10T12:12:00.123456Z', id: crypto.randomUUID() };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(undefined)).toBeNull();
    expect(() => decodeCursor('bad')).toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(() => decodeCursor(Buffer.from(`2026-12-10|${c.id}`).toString('base64url'))).toThrow();
    expect(() => decodeCursor(Buffer.from(`${c.ts}|nope`).toString('base64url'))).toThrow();
    // Regression: the detail path used to be `query.cursor` whatever the parameter was called.
    expect(() => decodeCursor('bad', 'before')).toThrow(
      expect.objectContaining({ details: [{ path: 'querystring.before', message: 'Cursor inválido' }] }),
    );
    expect(() => decodeCursor('bad')).toThrow(expect.objectContaining({ details: [expect.objectContaining({ path: 'querystring.cursor' })] }));
  });
});
