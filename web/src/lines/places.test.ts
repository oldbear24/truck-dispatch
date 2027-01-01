// @ts-expect-error There are no types for Node in this project.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import places from './places.json';

const onServer = JSON.parse(readFileSync('../server/internal/lines/places.json', 'utf8')) as { ways: Record<string, unknown>[] };
const ways = places.ways as unknown as { id: string; kind: string; stop?: string; at?: number; meters: number; points?: [number, number][] }[];
const metersOf = (points: [number, number][]) => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot((x - points[i]![0]) * 111_320 * Math.cos((y * Math.PI) / 180), (y - points[i]![1]) * 111_320), 0);

describe('the ways of trains, planes and boats on the ground', () => {
  it('are the same for the page and for the server', () => {
    expect(ways.map(({ points: _, ...w }) => w)).toEqual(onServer.ways);
  });
  it('have names of their own and are as long as they say', () => {
    expect(new Set(ways.map((w) => w.id)).size).toBe(ways.length);
    for (const w of ways) if (w.points) expect(Math.abs(metersOf(w.points) - w.meters), w.id).toBeLessThan(2 + w.meters * 0.002);
  });
  it('let every plane come back to the place from which it can leave', () => {
    for (const out of ways.filter((w) => w.kind === 'out')) {
      const back = ways.find((w) => w.id === out.id.replace('-out', '-in'));
      const [from, to] = [out.points![0]!, back!.points!.at(-1)!];
      expect(metersOf([from, to]), out.id).toBeLessThan(1);
    }
  });
  it('begin and end at the same stand for both runways of an airport', () => {
    // So a plane that is being loaded does not move when the other runway becomes its own.
    const second = ways.filter((w) => /-b-\d+-(out|in)$/.test(w.id));
    expect(second.length).toBeGreaterThan(0);
    for (const w of second) {
      const usual = ways.find((u) => u.id === w.id.replace('-b-', '-'));
      const end = w.kind === 'out' ? 0 : -1;
      expect(w.points?.at(end), w.id).toEqual(usual?.points?.at(end));
    }
  });
  it('have no jump and no corner at which nobody could turn', () => {
    for (const { id, points } of ways) for (let i = 2; points && i < points.length; i++) {
      const [[ax, ay], [bx, by], [cx, cy]] = [points[i - 2]!, points[i - 1]!, points[i]!];
      const k = Math.cos((by * Math.PI) / 180);
      const turn = Math.atan2(cy - by, (cx - bx) * k) - Math.atan2(by - ay, (bx - ax) * k);
      expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * (180 / Math.PI), `${id} ${i}`).toBeLessThan(50);
    }
  });
});
