import { describe, expect, it } from 'vitest';
import {
  businessHoursLabel,
  byChannelHint,
  dayKeyOf,
  dayLabel,
  fillQuickReply,
  givenName,
  isAcceptedAttachment,
  isImageMime,
  isPdfMime,
  linkify,
  listTimeLabel,
  newClientId,
  renderAutoReply,
  shortName,
  teamInitials,
} from './format';

const TZ = 'America/Sao_Paulo';
// Thursday 10/12/2026, 12:00 in São Paulo (UTC-3).
const NOW = new Date('2026-12-10T15:00:00.000Z');
const WORKDAY = [{ start: '08:00', end: '18:00' }];

describe('names', () => {
  it('shortName keeps honorifics with the first name', () => {
    expect(shortName('Dr. Samir Fádels')).toBe('Dr. Samir');
    expect(shortName('Dra Helena Duarte')).toBe('Dra Helena');
    expect(shortName('Ana Ribeiro')).toBe('Ana');
    expect(shortName('  ')).toBe('');
    expect(shortName(null)).toBe('');
  });

  it('givenName skips honorifics', () => {
    expect(givenName('Dr. Samir Fádels')).toBe('Samir');
    expect(givenName('Mariana Costa')).toBe('Mariana');
    expect(givenName(undefined)).toBe('');
  });

  it('teamInitials uses first and last words, ignoring connectors', () => {
    expect(teamInitials('Equipe Fadel')).toBe('EF');
    expect(teamInitials('Fadel Clinic')).toBe('FC');
    expect(teamInitials('Clínica da Ana')).toBe('CA');
    expect(teamInitials('Aurora')).toBe('AU');
    expect(teamInitials('')).toBe('');
  });
});

describe('dates (tenant time zone)', () => {
  it('dayLabel: today, yesterday, weekday and dates', () => {
    expect(dayLabel('2026-12-10T12:00:00Z', TZ, NOW)).toEqual({ kind: 'today' });
    expect(dayLabel('2026-12-09T12:00:00Z', TZ, NOW)).toEqual({ kind: 'yesterday' });
    // 23:30 local on the 9th (02:30Z on the 10th) is still yesterday in São Paulo.
    expect(dayLabel('2026-12-10T02:30:00Z', TZ, NOW)).toEqual({ kind: 'yesterday' });
    expect(dayLabel('2026-12-07T12:00:00Z', TZ, NOW)).toEqual({ kind: 'weekday', text: 'segunda' });
    expect(dayLabel('2026-11-20T12:00:00Z', TZ, NOW)).toEqual({ kind: 'date', text: '20 de novembro' });
    expect(dayLabel('2025-11-20T12:00:00Z', TZ, NOW)).toEqual({ kind: 'date', text: '20 de novembro de 2025' });
  });

  it('listTimeLabel: time today, “ontem”, weekday, date', () => {
    expect(listTimeLabel('2026-12-10T14:40:00Z', TZ, NOW)).toBe('11:40');
    expect(listTimeLabel('2026-12-09T14:40:00Z', TZ, NOW)).toBe('ontem');
    expect(listTimeLabel('2026-12-09T14:40:00Z', TZ, NOW, 'yesterday')).toBe('yesterday');
    expect(listTimeLabel('2026-12-07T14:40:00Z', TZ, NOW)).toBe('seg');
    expect(listTimeLabel('2026-11-20T14:40:00Z', TZ, NOW)).toMatch(/^20 nov/);
    expect(listTimeLabel('2025-11-20T14:40:00Z', TZ, NOW)).toMatch(/2025$/);
  });

  it('dayKeyOf groups by the local calendar day', () => {
    expect(dayKeyOf('2026-12-10T02:30:00Z', TZ)).toBe(dayKeyOf('2026-12-09T15:00:00Z', TZ));
    expect(dayKeyOf('2026-12-10T03:30:00Z', TZ)).not.toBe(dayKeyOf('2026-12-09T15:00:00Z', TZ));
  });
});

describe('businessHoursLabel', () => {
  const week = { sun: [], mon: WORKDAY, tue: WORKDAY, wed: WORKDAY, thu: WORKDAY, fri: WORKDAY, sat: [] };

  it('groups consecutive days with the same intervals', () => {
    expect(businessHoursLabel(week)).toBe('Seg a sex, 8h às 18h');
    expect(businessHoursLabel({ ...week, sat: [{ start: '08:00', end: '12:00' }] })).toBe('Seg a sex, 8h às 18h · Sáb, 8h às 12h');
  });

  it('handles split days, pairs, gaps and half hours', () => {
    const split = [
      { start: '14:00', end: '18:00' },
      { start: '08:00', end: '12:00' },
    ];
    expect(businessHoursLabel({ ...week, mon: split, tue: split, wed: split, thu: split, fri: split })).toBe('Seg a sex, 8h às 12h e 14h às 18h');
    expect(businessHoursLabel({ mon: WORKDAY, tue: WORKDAY })).toBe('Seg e ter, 8h às 18h');
    expect(businessHoursLabel({ mon: WORKDAY, wed: WORKDAY })).toBe('Seg, 8h às 18h · Qua, 8h às 18h');
    expect(businessHoursLabel({ fri: [{ start: '08:30', end: '17:45' }] })).toBe('Sex, 8h30 às 17h45');
  });

  it('is empty when closed every day', () => {
    expect(businessHoursLabel({ sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] })).toBe('');
    expect(businessHoursLabel(null)).toBe('');
  });
});

describe('templates', () => {
  it('fillQuickReply replaces {nome}/{paciente} with the first name', () => {
    expect(fillQuickReply('Olá, {nome}! Tudo bem, {Paciente}?', 'Mariana Costa')).toBe('Olá, Mariana! Tudo bem, Mariana?');
    expect(fillQuickReply('Olá, {nome}!', null)).toBe('Olá, {nome}!');
  });

  it('renderAutoReply replaces {horario} and {equipe}', () => {
    expect(renderAutoReply('{equipe}: atendemos {horario}.', { hours: 'Seg a sex, 8h às 18h', team: 'Equipe Fadel' })).toBe(
      'Equipe Fadel: atendemos Seg a sex, 8h às 18h.',
    );
  });

  it('byChannelHint omits empty channels', () => {
    const label = (channel: 'app' | 'whatsapp', count: number) => `${count} pelo ${channel === 'app' ? 'app' : 'WhatsApp'}`;
    expect(byChannelHint({ app: 3, whatsapp: 2 }, label)).toBe('3 pelo app · 2 pelo WhatsApp');
    expect(byChannelHint({ app: 0, whatsapp: 1 }, label)).toBe('1 pelo WhatsApp');
    expect(byChannelHint({}, label)).toBe('');
  });
});

describe('linkify', () => {
  it('splits http(s) and www links and drops trailing punctuation', () => {
    expect(linkify('Veja https://fadel.com.br/preparo. Obrigada')).toEqual([
      { type: 'text', text: 'Veja ' },
      { type: 'link', text: 'https://fadel.com.br/preparo', href: 'https://fadel.com.br/preparo' },
      { type: 'text', text: '. Obrigada' },
    ]);
    expect(linkify('www.fadel.com.br')).toEqual([{ type: 'link', text: 'www.fadel.com.br', href: 'https://www.fadel.com.br' }]);
  });

  it('keeps parentheses that belong to the URL', () => {
    expect(linkify('(https://pt.wikipedia.org/wiki/Mama_(anatomia))')).toContainEqual({
      type: 'link',
      text: 'https://pt.wikipedia.org/wiki/Mama_(anatomia))',
      href: 'https://pt.wikipedia.org/wiki/Mama_(anatomia))',
    });
  });

  it('never produces other schemes', () => {
    expect(linkify('javascript:alert(1)')).toEqual([{ type: 'text', text: 'javascript:alert(1)' }]);
    expect(linkify('sem links')).toEqual([{ type: 'text', text: 'sem links' }]);
  });
});

describe('files and ids', () => {
  it('recognizes images and PDFs', () => {
    expect(isImageMime('image/jpeg')).toBe(true);
    expect(isImageMime('image/svg+xml')).toBe(false);
    expect(isPdfMime('application/pdf')).toBe(true);
    expect(isAcceptedAttachment({ type: 'image/png', name: 'a.png' })).toBe(true);
    expect(isAcceptedAttachment({ type: '', name: 'IMG_0001.HEIC' })).toBe(true);
    expect(isAcceptedAttachment({ type: 'text/plain', name: 'notas.txt' })).toBe(false);
  });

  it('newClientId matches the API format and is unique', () => {
    const a = newClientId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(newClientId()).not.toBe(a);
  });
});
