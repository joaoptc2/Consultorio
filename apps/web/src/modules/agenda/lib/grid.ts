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
  /**
   * Sub-column among simultaneous items nested on the same parent (0-based) and how many there are.
   * Two consultations at 10:00 during a 07:00 surgery split the nested area of the surgery between
   * them instead of adding a lane to the whole group (which would halve the surgery as well).
   */
  sub: number;
  subs: number;
  /** Horizontal box as a fraction of the day column (0–1): what the grid renders. */
  left: number;
  width: number;
}

/** Minimum start difference (minutes) for an overlapping item to nest instead of taking a lane. */
export const STACK_MIN_GAP = 60;
/** Share of the parent width a nested item is shifted right by (divided among simultaneous siblings). */
const NEST_SHIFT = 0.4;

interface LaneNode<T> extends LanePlacement<T> {
  parent: LaneNode<T> | null;
}

/** Simultaneous children of one parent (they share its nested area as sub-columns). */
interface SubCluster<T> {
  ends: number[];
  end: number;
  members: LaneNode<T>[];
}

/**
 * Layout of overlapping items of one day. Items that overlap — directly or through a chain — form
 * a group. An item that starts at least `STACK_MIN_GAP` after every item still running nests on top
 * of the most recent one (same lane, `nest + 1`). An item that starts with/near a nested item but
 * well after that item's parent becomes its sibling: they split the parent's nested area as
 * sub-columns. Anything else takes the first free lane (interval partitioning). Every item of a
 * group shares the group's lane count. Touching items (end = next start) do not overlap.
 */
export function assignLanes<T>(items: readonly LaneInput<T>[]): LanePlacement<T>[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const out: LanePlacement<T>[] = [];
  let group: LaneNode<T>[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;
  let clusters = new Map<LaneNode<T>, SubCluster<T>>();
  let allClusters: SubCluster<T>[] = [];

  const flush = () => {
    const lanes = Math.max(1, laneEnds.length);
    for (const cluster of allClusters) for (const member of cluster.members) member.subs = cluster.ends.length;
    // Parents always precede their children (sorted by start), so their box is already known.
    for (const node of group) {
      node.lanes = lanes;
      if (!node.parent) {
        node.left = node.lane / lanes;
        node.width = 1 / lanes;
      } else {
        // Siblings get a smaller indent (the parent's text sits at its top, above them anyway).
        const shift = NEST_SHIFT / node.subs;
        const nestedLeft = node.parent.left + node.parent.width * shift;
        node.width = (node.parent.width * (1 - shift)) / node.subs;
        node.left = nestedLeft + node.sub * node.width;
      }
    }
    out.push(...group.map(({ parent: _parent, ...placed }) => placed));
    group = [];
    laneEnds = [];
    clusters = new Map();
    allClusters = [];
  };

  const latestDeepest = (candidates: LaneNode<T>[]) =>
    candidates.reduce((best, placed) => (placed.nest > best.nest || (placed.nest === best.nest && placed.startMin > best.startMin) ? placed : best));

  const nestUnder = (input: LaneInput<T>, parent: LaneNode<T>) => {
    let cluster = clusters.get(parent);
    if (!cluster || input.startMin >= cluster.end) {
      cluster = { ends: [], end: -Infinity, members: [] };
      clusters.set(parent, cluster);
      allClusters.push(cluster);
    }
    let sub = cluster.ends.findIndex((end) => end <= input.startMin);
    if (sub === -1) {
      sub = cluster.ends.length;
      cluster.ends.push(input.endMin);
    } else {
      cluster.ends[sub] = input.endMin;
    }
    cluster.end = Math.max(cluster.end, input.endMin);
    laneEnds[parent.lane] = Math.max(laneEnds[parent.lane] ?? 0, input.endMin);
    const node: LaneNode<T> = { ...input, lane: parent.lane, lanes: 1, nest: parent.nest + 1, sub, subs: 1, left: 0, width: 1, parent };
    cluster.members.push(node);
    group.push(node);
  };

  const ownLane = (input: LaneInput<T>) => {
    let lane = laneEnds.findIndex((end) => end <= input.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(input.endMin);
    } else {
      laneEnds[lane] = input.endMin;
    }
    group.push({ ...input, lane, lanes: 1, nest: 0, sub: 0, subs: 1, left: 0, width: 1, parent: null });
  };

  for (const input of sorted) {
    if (input.startMin >= groupEnd && group.length > 0) flush();
    const running = group.filter((placed) => placed.endMin > input.startMin);
    const farEnough = running.filter((placed) => input.startMin - placed.startMin >= STACK_MIN_GAP);
    if (running.length > 0 && farEnough.length === running.length) {
      nestUnder(input, latestDeepest(running));
    } else if (farEnough.length > 0) {
      // Starts with/near nested items: a sibling of theirs when they all hang from the same parent.
      const parent = latestDeepest(farEnough);
      const near = running.filter((placed) => !farEnough.includes(placed));
      if (near.every((placed) => placed.parent === parent)) nestUnder(input, parent);
      else ownLane(input);
    } else {
      ownLane(input);
    }
    groupEnd = group.length === 1 ? input.endMin : Math.max(groupEnd, input.endMin);
  }
  if (group.length > 0) flush();
  return out;
}

/** Share of the lane width a nested item is shifted right by (level 1: 40%, level 2: 64%…). */
export function nestOffset(nest: number): number {
  return nest <= 0 ? 0 : 1 - (1 - NEST_SHIFT) ** nest;
}

const percent = (fraction: number) => `${Math.round(fraction * 100 * 1000) / 1000}%`;

/** Horizontal placement in % of the column for a lane (and nesting level inside it), without sub-columns. */
export function laneStyle(lane: number, lanes: number, nest = 0): { left: string; width: string } {
  const laneWidth = 1 / Math.max(1, lanes);
  const offset = laneWidth * nestOffset(nest);
  return { left: percent(lane * laneWidth + offset), width: percent(laneWidth - offset) };
}

/** Horizontal placement in % of the column of a placed item (lanes, nesting and sub-columns). */
export function placementStyle(placed: Pick<LanePlacement<unknown>, 'left' | 'width'>): { left: string; width: string } {
  return { left: percent(placed.left), width: percent(placed.width) };
}

/** Position of the "now" line in the window, or null when outside it. */
export function nowOffset(nowMinutes: number, window: GridWindow, hourPx = HOUR_PX): number | null {
  if (nowMinutes < window.startMin || nowMinutes > window.endMin) return null;
  return ((nowMinutes - window.startMin) / 60) * hourPx;
}
