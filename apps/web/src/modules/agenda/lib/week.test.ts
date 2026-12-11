import type { AgendaExternalEventDto } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { IDS, TZ, appointment, consultation, returnVisit } from '../test/fixtures';
import { buildWeekLayout, dayEntries } from './week';

const external = (overrides: Partial<AgendaExternalEventDto> = {}): AgendaExternalEventDto => ({
  id: IDS.external,
  professionalId: IDS.samir,
  title: null,
  startsAt: '2026-12-15T17:00:00.000Z',
  endsAt: '2026-12-15T18:00:00.000Z',
  allDay: false,
  calendarName: 'Pessoal',
  ...overrides,
});

describe('buildWeekLayout', () => {
  const base = { monday: '2026-12-14', weekDays: [1, 2, 3, 4, 5, 6], dayStart: '07:00', dayEnd: '19:00', timeZone: TZ };

  it('places appointments and busy blocks on their days', () => {
    const layout = buildWeekLayout({ ...base, appointments: [appointment(), consultation, returnVisit], externalEvents: [external()] });
    expect(layout.days).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
    expect(layout.window).toEqual({ startMin: 420, endMin: 1140 });
    expect(layout.byDay['2026-12-16']?.map((p) => p.item.id)).toEqual([appointment().id]);
    expect(layout.byDay['2026-12-14']?.[0]).toMatchObject({ startMin: 540, endMin: 600, lane: 0, lanes: 1 });
    expect(layout.byDay['2026-12-15']?.[0]?.item.type).toBe('external');
  });

  it('shows Sunday only when something happens on it and widens the hours', () => {
    const sunday = appointment({ startsAt: '2026-12-20T09:00:00.000Z', endsAt: '2026-12-20T10:00:00.000Z' }); // 06:00–07:00
    const layout = buildWeekLayout({ ...base, appointments: [sunday], externalEvents: [] });
    expect(layout.days.at(-1)).toBe('2026-12-20');
    expect(layout.window.startMin).toBe(360);
  });

  it('lists all-day Google events on every day they cover', () => {
    const allDay = external({ allDay: true, startsAt: '2026-12-17T03:00:00.000Z', endsAt: '2026-12-19T03:00:00.000Z', title: 'Congresso' });
    const layout = buildWeekLayout({ ...base, appointments: [], externalEvents: [allDay] });
    expect(Object.keys(layout.allDay).sort()).toEqual(['2026-12-17', '2026-12-18']);
    expect(layout.byDay['2026-12-17']).toEqual([]);
  });

  it('sorts the entries of a day for the mobile list', () => {
    const late = appointment({ id: IDS.apptBlock, startsAt: '2026-12-16T18:00:00.000Z', endsAt: '2026-12-16T19:00:00.000Z' });
    const layout = buildWeekLayout({ ...base, appointments: [late, appointment()], externalEvents: [] });
    expect(dayEntries(layout, '2026-12-16').map((p) => p.item.id)).toEqual([appointment().id, IDS.apptBlock]);
  });
});
