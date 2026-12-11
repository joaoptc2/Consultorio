/**
 * Geometry of the staff week grid (prototype 6): which hours are visible, where each item of a day
 * column goes (top/height in px) and how overlapping items share the column width (lanes).
 * Pure functions — unit tested in grid.test.ts.
 */
import { type DateInput } from '@/core/lib/format';
import { dayKeyOf, minutesOfDay, parseTimeOfDay } from './time';

/** Height of one hour row (prototype: 56px at 1440px wide). */
export const HOUR_PX = 56;
/** Vertical gap kept between an item and the hour lines (top) / the next item (bottom). */
export const ITEM_INSET_TOP = 2;
export const ITEM_INSET_BOTTOM = 3;
/** Smallest rendered item (a 15-minute slot still shows its time). */
export const MIN_ITEM_PX = 24;

const DAY_MINUTES = 24 * 60;

export interface GridWindow {
  /** First visible minute of the day (always a full hour). */
  startMin: number;
  /** Last visible minute (exclusive, full hour). */
  endMin: number;
}

/** Part of an item inside one calendar day: minutes since midnight, end exclusive. */
export interface DaySegment {
  startMin: number;
  endMin: number;
}

/**
 * Portion of `[startsAt, endsAt)` that falls on `day` (clinic time zone), or null when it does not
 * touch that day. Items crossing midnight are cut at 24:00 / 00:00; zero-length items get 15 minutes.
 */
export function segmentForDay(startsAt: DateInput, endsAt: DateInput, day: string, timeZone: string): DaySegment | null {
  const startDay = dayKeyOf(startsAt, timeZone);
  const endDay = dayKeyOf(endsAt, timeZone);
  if (day < startDay || day > endDay) return null;
  const startMin = day === startDay ? minutesOfDay(startsAt, timeZone) : 0;
  let endMin = day === endDay ? minutesOfDay(endsAt, timeZone) : DAY_MINUTES;
  if (day === endDay && day !== startDay && endMin === 0) return null; // ends exactly at midnight
  if (endMin <= startMin) {
    if (startDay !== endDay || day !== startDay) return null;
    endMin = Math.min(DAY_MINUTES, startMin + 15);
  }
  return { startMin, endMin };
}

/**
 * Visible hours: the clinic day (`dayStart`–`dayEnd`, default 07:00–19:00) widened to full hours so
 * that every item of the week is visible (an 06:00 surgery or a 20:00 consultation still shows).
 */
export function gridWindow(dayStart: string | undefined, dayEnd: string | undefined, segments: readonly DaySegment[] = []): GridWindow {
  const start = parseTimeOfDay(dayStart ?? '');
  const end = parseTimeOfDay(dayEnd ?? '');
  let startMin = Number.isFinite(start) ? start : 7 * 60;
  let endMin = Number.isFinite(end) ? end : 19 * 60;
  if (endMin <= startMin) {
    startMin = 7 * 60;
    endMin = 19 * 60;
  }
  for (const s of segments) {
    startMin = Math.min(startMin, s.startMin);
    endMin = Math.max(endMin, s.endMin);
  }
  startMin = Math.max(0, Math.floor(startMin / 60) * 60);
  endMin = Math.min(DAY_MINUTES, Math.ceil(endMin / 60) * 60);
  if (endMin - startMin < 60) endMin = Math.min(DAY_MINUTES, startMin + 60);
  return { startMin, endMin };
}

/** Minutes of every hour line/label of the window (`[420, 480, …]` for 07:00…). */
export function hourMarks(window: GridWindow): number[] {
  const out: number[] = [];
  for (let m = window.startMin; m < window.endMin; m += 60) out.push(m);
  return out;
}

/** Total height of the grid body in px. */
export function gridHeight(window: GridWindow, hourPx = HOUR_PX): number {
  return ((window.endMin - window.startMin) / 60) * hourPx;
}

/** Vertical position of a segment inside the window (clamped), before insets. */
export function verticalPosition(segment: DaySegment, window: GridWindow, hourPx = HOUR_PX): { top: number; height: number } {
  const start = Math.max(segment.startMin, window.startMin);
  const end = Math.min(segment.endMin, window.endMin);
  const top = ((start - window.startMin) / 60) * hourPx;
  const height = Math.max(0, ((end - start) / 60) * hourPx);
  return { top, height };
}

/** Item box style (px) with the prototype insets and a minimum height. */
export function itemBox(segment: DaySegment, window: GridWindow, hourPx = HOUR_PX): { top: number; height: number } {
  const { top, height } = verticalPosition(segment, window, hourPx);
  return { top: top + ITEM_INSET_TOP, height: Math.max(MIN_ITEM_PX, height - ITEM_INSET_TOP - ITEM_INSET_BOTTOM) };
}

export interface LaneInput<T> {
  item: T;
  startMin: number;
  endMin: number;
}

export interface LanePlacement<T> extends LaneInput<T> {
  /** 0-based column inside the overlap group. */
  lane: number;
  /** Columns of the overlap group (width = 1 / lanes). */
  lanes: number;
  /**
   * Nesting level inside its lane (0 = own lane). An item that starts well after everything it
   * overlaps (≥ `STACK_MIN_GAP` minutes) is drawn on top of the earlier item, indented, instead of
   * splitting the column — so a long surgery keeps its width and its text when a consultation
   * lands in its last hours.
   */
  nest: number;
}

/** Minimum start difference (minutes) for an overlapping item to nest instead of taking a lane. */
export const STACK_MIN_GAP = 60;

/**
 * Layout of overlapping items of one day. Items that overlap — directly or through a chain — form
 * a group. An item that starts at least `STACK_MIN_GAP` after every item still running nests on top
 * of the most recent one (same lane, `nest + 1`); otherwise it takes the first free lane (interval
 * partitioning). Every item of a group shares the group's lane count. Touching items
 * (end = next start) do not overlap.
 */
export function assignLanes<T>(items: readonly LaneInput<T>[]): LanePlacement<T>[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: LanePlacement<T>[] = [];
  let group: LanePlacement<T>[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  const flush = () => {
    for (const placed of group) placed.lanes = Math.max(1, laneEnds.length);
    out.push(...group);
    group = [];
    laneEnds = [];
  };

  for (const input of sorted) {
    if (input.startMin >= groupEnd && group.length > 0) flush();
    const running = group.filter((placed) => placed.endMin > input.startMin);
    const canNest = running.length > 0 && running.every((placed) => input.startMin - placed.startMin >= STACK_MIN_GAP);
    if (canNest) {
      const parent = running.reduce((best, placed) =>
        placed.nest > best.nest || (placed.nest === best.nest && placed.startMin > best.startMin) ? placed : best,
      );
      laneEnds[parent.lane] = Math.max(laneEnds[parent.lane] ?? 0, input.endMin);
      group.push({ ...input, lane: parent.lane, lanes: 1, nest: parent.nest + 1 });
    } else {
      let lane = laneEnds.findIndex((end) => end <= input.startMin);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(input.endMin);
      } else {
        laneEnds[lane] = input.endMin;
      }
      group.push({ ...input, lane, lanes: 1, nest: 0 });
    }
    groupEnd = group.length === 1 ? input.endMin : Math.max(groupEnd, input.endMin);
  }
  if (group.length > 0) flush();
  return out;
}

/** Share of the lane width a nested item is shifted right by (level 1: 40%, level 2: 64%…). */
export function nestOffset(nest: number): number {
  return nest <= 0 ? 0 : 1 - 0.6 ** nest;
}

/** Horizontal placement in % of the column for a lane (and nesting level inside it). */
export function laneStyle(lane: number, lanes: number, nest = 0): { left: string; width: string } {
  const laneWidth = 100 / Math.max(1, lanes);
  const offset = laneWidth * nestOffset(nest);
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return { left: `${round(lane * laneWidth + offset)}%`, width: `${round(laneWidth - offset)}%` };
}

/** Position of the "now" line in the window, or null when outside it. */
export function nowOffset(nowMinutes: number, window: GridWindow, hourPx = HOUR_PX): number | null {
  if (nowMinutes < window.startMin || nowMinutes > window.endMin) return null;
  return ((nowMinutes - window.startMin) / 60) * hourPx;
}
