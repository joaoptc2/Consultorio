import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayKeyOf,
  daysBetween,
  durationMinutes,
  formatDayRange,
  formatDuration,
  formatTimeOfDay,
  formatTimeRange,
  isDayKey,
  minutesOfDay,
  mondayOf,
  parseTimeOfDay,
  rangeIso,
  visibleWeekDays,
  weekdayLong,
  weekdayOf,
  weekdayShort,
  zonedIso,
  dayMonthNumeric,
} from './time';

const TZ = 'America/Sao_Paulo';

describe('calendar keys', () => {
  it('validates real calendar days only', () => {
    expect(isDayKey('2026-12-14')).toBe(true);
    expect(isDayKey('2026-02-30')).toBe(false);
    expect(isDayKey('2026-1-1')).toBe(false);
    expect(isDayKey(null)).toBe(false);
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-12-14', '2026-12-19')).toBe(5);
  });

  it('finds the Monday of the week (Sunday belongs to the previous week)', () => {
    expect(weekdayOf('2026-12-14')).toBe(1);
    expect(mondayOf('2026-12-17')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
  });

  it('uses the clinic time zone, not the browser one', () => {
    // 01:30 UTC on the 17th is still the 16th in São Paulo (UTC−3).
    expect(dayKeyOf('2026-12-17T01:30:00Z', TZ)).toBe('2026-12-16');
    expect(minutesOfDay('2026-12-17T10:00:00Z', TZ)).toBe(7 * 60);
  });
});

describe('times of day', () => {
  it('parses and formats HH:MM', () => {
    expect(parseTimeOfDay('07:30')).toBe(450);
    expect(parseTimeOfDay('7:05')).toBe(425);
    expect(parseTimeOfDay('24:00')).toBe(1440);
    expect(parseTimeOfDay('24:30')).toBeNaN();
    expect(parseTimeOfDay('aa')).toBeNaN();
    expect(formatTimeOfDay(450)).toBe('07:30');
    expect(formatTimeOfDay(2000)).toBe('23:59');
    expect(formatTimeOfDay(-5)).toBe('00:00');
  });

  it('converts wall time to UTC instants (two passes around DST)', () => {
    expect(zonedIso('2026-12-17', '07:00', TZ)).toBe('2026-12-17T10:00:00.000Z');
    expect(zonedIso('2026-12-17', 25 * 60, TZ)).toBe('2026-12-18T04:00:00.000Z');
    // New York switches to DST on 8 Mar 2026 at 02:00 (UTC−5 → UTC−4).
    expect(zonedIso('2026-03-08', '09:00', 'America/New_York')).toBe('2026-03-08T13:00:00.000Z');
    expect(zonedIso('2026-03-07', '09:00', 'America/New_York')).toBe('2026-03-07T14:00:00.000Z');
  });

  it('builds the [from, to) range of a set of days', () => {
    expect(rangeIso('2026-12-14', '2026-12-19', TZ)).toEqual({ from: '2026-12-14T03:00:00.000Z', to: '2026-12-20T03:00:00.000Z' });
  });

  it('formats durations and ranges like the prototype', () => {
    expect(formatDuration(30)).toBe('30 min');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(270)).toBe('4h30');
    expect(durationMinutes('2026-12-16T10:00:00Z', '2026-12-16T14:30:00Z')).toBe(270);
    expect(formatTimeRange('2026-12-16T10:00:00Z', '2026-12-16T14:30:00Z', TZ)).toBe('07:00–11:30');
  });
});

describe('labels', () => {
  it('formats the week range of the header', () => {
    expect(formatDayRange('2026-12-14', '2026-12-19')).toBe('14 a 19 de dezembro');
    expect(formatDayRange('2026-11-30', '2026-12-05')).toBe('30 de novembro a 5 de dezembro');
    expect(formatDayRange('2026-12-28', '2027-01-02')).toBe('28 de dezembro de 2026 a 2 de janeiro de 2027');
    expect(formatDayRange('2026-12-14', '2026-12-14')).toBe('14 de dezembro');
  });

  it('names weekdays in pt-BR', () => {
    expect(weekdayShort('2026-12-19')).toBe('sáb');
    expect(weekdayLong('2026-12-17')).toBe('Quinta');
    expect(dayMonthNumeric('2026-12-05')).toBe('05/12');
  });
});

describe('visibleWeekDays', () => {
  it('shows the working days of the clinic (Mon–Sat by default)', () => {
    expect(visibleWeekDays('2026-12-14', [1, 2, 3, 4, 5, 6])).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
    ]);
  });

  it('adds a non-working day only when it has items', () => {
    expect(visibleWeekDays('2026-12-14', [1, 2, 3, 4, 5], ['2026-12-20'])).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-20',
    ]);
  });

  it('falls back to Mon–Sat when no working day is configured', () => {
    expect(visibleWeekDays('2026-12-14', [])).toHaveLength(6);
  });
});
