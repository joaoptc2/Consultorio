import { describe, expect, it } from 'vitest';
import { HOUR_PX, assignLanes, gridHeight, gridWindow, hourMarks, itemBox, laneStyle, nestOffset, nowOffset, placementStyle, segmentForDay, verticalPosition } from './grid';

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
    // `b` starts with `a` (no nesting possible): own lane; `c` nests on the most recent item.
    expect(
      lanesOf([
        { id: 'a', startMin: 420, endMin: 720 },
        { id: 'b', startMin: 430, endMin: 700 },
        { id: 'c', startMin: 540, endMin: 600 },
      ]),
    ).toEqual({ a: [0, 2, 0], b: [1, 2, 0], c: [1, 2, 1] });
  });

  it('splits the nested area between simultaneous items instead of halving the surgery (E2E-4)', () => {
    // Wed 16: Juliana's surgery 07:00–11:30, Fernanda's consultation 10:00–11:00 and Renata's
    // anesthesia evaluation 10:00–10:30. Before: lanes=2 halved the surgery and Fernanda got ~30%.
    const placed = Object.fromEntries(
      assignLanes([
        { item: 'surgery', startMin: 420, endMin: 690 },
        { item: 'consult', startMin: 600, endMin: 660 },
        { item: 'anesthesia', startMin: 600, endMin: 630 },
      ]).map((p) => [p.item, p]),
    );
    expect(placed.surgery).toMatchObject({ lane: 0, lanes: 1, nest: 0, left: 0, width: 1 });
    expect(placed.consult).toMatchObject({ lane: 0, lanes: 1, nest: 1, sub: 0, subs: 2 });
    expect(placed.anesthesia).toMatchObject({ lane: 0, lanes: 1, nest: 1, sub: 1, subs: 2 });
    expect(placementStyle(placed.surgery!)).toEqual({ left: '0%', width: '100%' });
    // Smaller indent for siblings (20%), then two equal sub-columns.
    expect(placementStyle(placed.consult!)).toEqual({ left: '20%', width: '40%' });
    expect(placementStyle(placed.anesthesia!)).toEqual({ left: '60%', width: '40%' });
    // Nothing overlaps horizontally between the two nested items.
    expect(placed.consult!.left + placed.consult!.width).toBeCloseTo(placed.anesthesia!.left);
  });

  it('reuses a free sub-column and keeps later nested items full width', () => {
    const placed = Object.fromEntries(
      assignLanes([
        { item: 'surgery', startMin: 420, endMin: 780 },
        { item: 'a', startMin: 600, endMin: 660 },
        { item: 'b', startMin: 600, endMin: 630 },
        { item: 'c', startMin: 635, endMin: 650 }, // starts after b ended → b's sub-column
        { item: 'd', startMin: 690, endMin: 720 }, // alone later → whole nested area
      ]).map((p) => [p.item, p]),
    );
    expect(placed.c).toMatchObject({ nest: 1, sub: 1, subs: 2 });
    expect(placementStyle(placed.d!)).toEqual({ left: '40%', width: '60%' });
    expect(Object.values(placed).every((p) => p.lanes === 1)).toBe(true);
  });

  it('nests inside a lane relative to that lane', () => {
    const placed = Object.fromEntries(
      assignLanes([
        { item: 'a', startMin: 420, endMin: 720 },
        { item: 'b', startMin: 425, endMin: 720 },
        { item: 'c', startMin: 540, endMin: 600 },
      ]).map((p) => [p.item, p]),
    );
    expect(placementStyle(placed.b!)).toEqual({ left: '50%', width: '50%' });
    expect(placementStyle(placed.c!)).toEqual({ left: '70%', width: '30%' });
  });

  it('computes horizontal placement per lane and nesting level', () => {
    expect(laneStyle(1, 2)).toEqual({ left: '50%', width: '50%' });
    expect(laneStyle(0, 1, 1)).toEqual({ left: '40%', width: '60%' });
    expect(nestOffset(0)).toBe(0);
    expect(nestOffset(2)).toBeCloseTo(0.64);
  });
});
