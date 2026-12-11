import { describe, expect, it } from 'vitest';
import { HOUR_PX, assignLanes, gridHeight, gridWindow, hourMarks, itemBox, laneStyle, nestOffset, nowOffset, segmentForDay, verticalPosition } from './grid';

const TZ = 'America/Sao_Paulo';

describe('segmentForDay', () => {
  it('returns the part of an item on a day (clinic time zone)', () => {
    expect(segmentForDay('2026-12-16T10:00:00Z', '2026-12-16T14:30:00Z', '2026-12-16', TZ)).toEqual({ startMin: 420, endMin: 690 });
    expect(segmentForDay('2026-12-16T10:00:00Z', '2026-12-16T14:30:00Z', '2026-12-17', TZ)).toBeNull();
  });

  it('cuts items that cross midnight', () => {
    // 22:00 on the 16th → 02:00 on the 17th (São Paulo)
    const start = '2026-12-17T01:00:00Z';
    const end = '2026-12-17T05:00:00Z';
    expect(segmentForDay(start, end, '2026-12-16', TZ)).toEqual({ startMin: 1320, endMin: 1440 });
    expect(segmentForDay(start, end, '2026-12-17', TZ)).toEqual({ startMin: 0, endMin: 120 });
  });

  it('gives zero-length items 15 minutes', () => {
    expect(segmentForDay('2026-12-16T12:00:00Z', '2026-12-16T12:00:00Z', '2026-12-16', TZ)).toEqual({ startMin: 540, endMin: 555 });
  });
});

describe('gridWindow', () => {
  it('uses the clinic hours by default', () => {
    expect(gridWindow('07:00', '19:00')).toEqual({ startMin: 420, endMin: 1140 });
    expect(gridWindow(undefined, undefined)).toEqual({ startMin: 420, endMin: 1140 });
  });

  it('widens to full hours so early/late items stay visible', () => {
    expect(gridWindow('07:30', '18:15', [{ startMin: 360, endMin: 400 }, { startMin: 1200, endMin: 1230 }])).toEqual({ startMin: 360, endMin: 1260 });
  });

  it('recovers from an inverted configuration', () => {
    expect(gridWindow('19:00', '07:00')).toEqual({ startMin: 420, endMin: 1140 });
  });

  it('lists hour marks and the body height', () => {
    const window = { startMin: 420, endMin: 600 };
    expect(hourMarks(window)).toEqual([420, 480, 540]);
    expect(gridHeight(window)).toBe(3 * HOUR_PX);
  });
});

describe('vertical geometry', () => {
  const window = { startMin: 420, endMin: 1140 };
  it('positions items by time with the prototype insets', () => {
    expect(verticalPosition({ startMin: 540, endMin: 600 }, window)).toEqual({ top: 2 * HOUR_PX, height: HOUR_PX });
    expect(itemBox({ startMin: 540, endMin: 600 }, window)).toEqual({ top: 2 * HOUR_PX + 2, height: HOUR_PX - 5 });
  });

  it('keeps a minimum height and clamps to the window', () => {
    expect(itemBox({ startMin: 540, endMin: 545 }, window).height).toBe(24);
    expect(verticalPosition({ startMin: 360, endMin: 480 }, window)).toEqual({ top: 0, height: HOUR_PX });
  });

  it('places the now line only inside the window', () => {
    expect(nowOffset(450, window)).toBe(HOUR_PX / 2);
    expect(nowOffset(300, window)).toBeNull();
  });
});

describe('assignLanes', () => {
  const lanesOf = (items: { id: string; startMin: number; endMin: number }[]) =>
    Object.fromEntries(assignLanes(items.map((i) => ({ item: i.id, startMin: i.startMin, endMin: i.endMin }))).map((p) => [p.item, [p.lane, p.lanes, p.nest]]));

  it('keeps non-overlapping items full width', () => {
    expect(
      lanesOf([
        { id: 'a', startMin: 420, endMin: 480 },
        { id: 'b', startMin: 480, endMin: 540 },
      ]),
    ).toEqual({ a: [0, 1, 0], b: [0, 1, 0] });
  });

  it('puts items that start together side by side', () => {
    expect(
      lanesOf([
        { id: 'a', startMin: 540, endMin: 600 },
        { id: 'b', startMin: 540, endMin: 570 },
        { id: 'c', startMin: 570, endMin: 630 },
      ]),
    ).toEqual({ a: [0, 2, 0], b: [1, 2, 0], c: [1, 2, 0] });
  });

  it('nests an item that starts well after a long one (surgery keeps its width)', () => {
    // Juliana 07:00–11:30, Fernanda 10:00–11:00
    expect(
      lanesOf([
        { id: 'surgery', startMin: 420, endMin: 690 },
        { id: 'consult', startMin: 600, endMin: 660 },
      ]),
    ).toEqual({ surgery: [0, 1, 0], consult: [0, 1, 1] });
  });

  it('mixes nesting and lanes inside one group', () => {
    expect(
      lanesOf([
        { id: 'long', startMin: 420, endMin: 720 },
        { id: 'nested', startMin: 540, endMin: 600 },
        { id: 'near', startMin: 555, endMin: 615 },
      ]),
    ).toEqual({ long: [0, 2, 0], nested: [0, 2, 1], near: [1, 2, 0] });
  });

  it('computes horizontal placement per lane and nesting level', () => {
    expect(laneStyle(1, 2)).toEqual({ left: '50%', width: '50%' });
    expect(laneStyle(0, 1, 1)).toEqual({ left: '40%', width: '60%' });
    expect(nestOffset(0)).toBe(0);
    expect(nestOffset(2)).toBeCloseTo(0.64);
  });
});
