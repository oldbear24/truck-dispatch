import { describe, expect, it } from 'vitest';
import { axisFor, hour, marksOf, pushAt, timeAt, widthOf, xOf } from './axis';

const at = (h: number, m = 0, day = 10) => new Date(2026, 5, day, h, m).getTime();

describe('the time axis', () => {
  it('starts at a full hour a little before now, and shows half a day', () => {
    const axis = axisFor([], at(14, 10), 76);
    expect(axis.start).toBe(at(13));
    expect(axisFor([], at(14, 40), 76).start).toBe(at(14));
    expect(axis.end).toBe(at(3, 0, 11));
  });

  it('reaches beyond the end of the last plan', () => {
    const axis = axisFor([0, at(9, 30, 11), at(20)], at(14), 76);
    expect(axis.end).toBeGreaterThanOrEqual(at(9, 30, 11) + 4 * hour);
  });

  it('gives each moment a place, and the other way round', () => {
    const axis = axisFor([], at(14, 40), 50);
    expect(xOf(axis, at(16))).toBe(100);
    expect(widthOf(axis, hour / 2)).toBe(25);
    expect(timeAt(axis, 100)).toBe(at(16));
  });

  it('has as many labels as there is room for', () => {
    const texts = (perHour: number) => marksOf({ start: at(21), end: at(4, 0, 11), perHour }).map((m) => m.text);
    expect(texts(76)).toEqual(['21:00', '22:00', '23:00', 'Thu', '01:00', '02:00', '03:00']);
    expect(texts(24)).toEqual(['22:00', 'Thu', '02:00']);
    expect(marksOf({ start: at(21), end: at(4, 0, 11), perHour: 76 }).filter((m) => m.isDay)).toHaveLength(1);
  });
});

describe('dragging near an edge', () => {
  it('scrolls faster the nearer it gets, and never in the middle', () => {
    expect(pushAt(400, 0, 800, 100)).toBe(0);
    expect(pushAt(780, 0, 800, 100)).toBeGreaterThan(pushAt(760, 0, 800, 100));
    expect(pushAt(10, 0, 800, -100)).toBeLessThan(0);
    expect(pushAt(2_000, 0, 800, 100)).toBe(pushAt(800, 0, 800, 100));
  });

  it('does not scroll away from where the player wants to go', () => {
    expect(pushAt(790, 0, 800, 0)).toBe(0);
    expect(pushAt(790, 0, 800, -5)).toBe(0);
    expect(pushAt(10, 0, 800, 5)).toBe(0);
  });
});
