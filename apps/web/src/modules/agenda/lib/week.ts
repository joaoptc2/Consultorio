/**
 * Week layout of the staff agenda (pure): which days are visible, the visible hours and where each
 * appointment / Google busy block of each day goes (lanes for overlaps). Unit tested in week.test.ts.
 */
import type { AgendaAppointmentDto, AgendaExternalEventDto } from '@jornada/shared';
import { type DaySegment, type GridWindow, type LanePlacement, assignLanes, gridWindow, segmentForDay } from './grid';
import { addDays, dayKeyOf, visibleWeekDays } from './time';

export type GridEntry =
  | { type: 'appointment'; id: string; startsAt: string; endsAt: string; appointment: AgendaAppointmentDto }
  | { type: 'external'; id: string; startsAt: string; endsAt: string; event: AgendaExternalEventDto };

export type PlacedEntry = LanePlacement<GridEntry>;

export interface WeekLayout {
  days: string[];
  window: GridWindow;
  /** Timed entries per visible day, with lanes. */
  byDay: Record<string, PlacedEntry[]>;
  /** All-day Google events per visible day (shown in the header row). */
  allDay: Record<string, AgendaExternalEventDto[]>;
}

export interface WeekLayoutInput {
  monday: string;
  weekDays: readonly number[];
  dayStart?: string;
  dayEnd?: string;
  appointments: readonly AgendaAppointmentDto[];
  externalEvents: readonly AgendaExternalEventDto[];
  timeZone: string;
}

function weekKeys(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Day keys (inside the week) touched by `[startsAt, endsAt)`. */
function touchedDays(startsAt: string, endsAt: string, week: readonly string[], timeZone: string): string[] {
  return week.filter((day) => segmentForDay(startsAt, endsAt, day, timeZone) !== null);
}

export function buildWeekLayout(input: WeekLayoutInput): WeekLayout {
  const { monday, timeZone } = input;
  const week = weekKeys(monday);
  const entries: GridEntry[] = [
    ...input.appointments.map((a): GridEntry => ({ type: 'appointment', id: a.id, startsAt: a.startsAt, endsAt: a.endsAt, appointment: a })),
    ...input.externalEvents
      .filter((e) => !e.allDay)
      .map((e): GridEntry => ({ type: 'external', id: e.id, startsAt: e.startsAt, endsAt: e.endsAt, event: e })),
  ];

  const daysWithItems = new Set<string>();
  for (const entry of entries) for (const day of touchedDays(entry.startsAt, entry.endsAt, week, timeZone)) daysWithItems.add(day);
  const days = visibleWeekDays(monday, input.weekDays, daysWithItems);

  const segmentsByDay: Record<string, { entry: GridEntry; segment: DaySegment }[]> = {};
  const allSegments: DaySegment[] = [];
  for (const day of days) {
    const list: { entry: GridEntry; segment: DaySegment }[] = [];
    for (const entry of entries) {
      const segment = segmentForDay(entry.startsAt, entry.endsAt, day, timeZone);
      if (segment) {
        list.push({ entry, segment });
        allSegments.push(segment);
      }
    }
    segmentsByDay[day] = list;
  }

  const window = gridWindow(input.dayStart, input.dayEnd, allSegments);
  const byDay: Record<string, PlacedEntry[]> = {};
  for (const day of days) {
    byDay[day] = assignLanes((segmentsByDay[day] ?? []).map(({ entry, segment }) => ({ item: entry, startMin: segment.startMin, endMin: segment.endMin })));
  }

  const allDay: Record<string, AgendaExternalEventDto[]> = {};
  for (const event of input.externalEvents) {
    if (!event.allDay) continue;
    // All-day events end at the next midnight (exclusive): list them on every day they cover.
    for (const day of days) {
      const startDay = dayKeyOf(event.startsAt, timeZone);
      const endDay = dayKeyOf(new Date(new Date(event.endsAt).getTime() - 1), timeZone);
      if (day >= startDay && day <= endDay) (allDay[day] ??= []).push(event);
    }
  }

  return { days, window, byDay, allDay };
}

/** Entries of one day sorted by start (mobile day list), all-day events first. */
export function dayEntries(layout: WeekLayout, day: string): PlacedEntry[] {
  return [...(layout.byDay[day] ?? [])].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}
