import { describe, expect, it } from 'vitest';
import { soon, stepsAhead } from './ahead';
import { Grid } from './grid';
import { bytesOf, pack, type Plan, planName, tileMetres, tooMuch, unpack } from './plans';
import type { TrainOnLand } from '../map/land';
import { wayOf } from '../lines/way';

const note = (key: string, used: number, bytes = 10, version = 'new') => ({ key, used, bytes, version });

describe('the plans of the land on the disk', () => {
  it('come back exactly as they were, and a road is still the same road', () => {
    const [ground, taken, quiet] = [new Grid(300, 3), new Grid(300, 1.5), new Grid(300, 12)];
    ground.line([10, 10, 250, 200], 9, 2);
    taken.line([0, 0, 300, 300], 3, 1);
    quiet.cells[7] = 2;
    const way = { kind: 'street', points: [1, 2, 3, 4] };
    const plan = { tile: { size: 300, ways: [way] }, town: { ground, taken, houses: [{ x: 1 }], raised: new Map([[way, [{ ax: 5 }]]]), crossings: [], airfield: { jets: [], quiet } } } as unknown as Plan;
    const back = unpack(structuredClone(pack(plan)));
    expect(back.town.ground.cells).toEqual(ground.cells);
    expect(back.town.taken.cells).toEqual(taken.cells);
    expect(back.town.taken.at(150, 150)).toBe(1);
    expect(back.town.airfield!.quiet.cells).toEqual(quiet.cells);
    expect(back.town.raised.get(back.tile.ways[0]!)).toEqual([{ ax: 5 }]);
    expect(back.town.houses).toEqual([{ x: 1 }]);
  });
  it('need much less room than the grids themselves', () => {
    const grid = new Grid(6000, 1.5);
    for (let i = 0; i < 60; i++) grid.line([0, i * 100, 6000, i * 90], 4, 1);
    expect(bytesOf(pack({ tile: {}, town: { ground: grid, taken: grid, airfield: null } } as unknown as Plan))).toBeLessThan(grid.cells.length / 4);
  });
  it('of an older version go first, and then the ones that were not used for the longest time', () => {
    expect(tooMuch([note('a', 1), note('b', 2, 10, 'old'), note('c', 3)], 'new', 100)).toEqual(['b']);
    expect(tooMuch([note('a', 3), note('b', 1), note('c', 2)], 'new', 25)).toEqual(['b']);
    expect(tooMuch([note('a', 3), note('b', 1), note('c', 2)], 'new', 30)).toEqual([]);
  });
});

describe('the measure of the land', () => {
  it('has only a few values, each near to the real one', () => {
    const lats = Array.from({ length: 900 }, (_, i) => 46 + i / 100);
    expect(new Set(lats.map((lat) => tileMetres(lat, 12))).size).toBeLessThanOrEqual(6);
    for (const lat of lats) expect(Math.abs(tileMetres(lat, 12) / ((40_075_016.7 * Math.cos((lat * Math.PI) / 180)) / 4096) - 1), String(lat)).toBeLessThan(0.026);
  });
  it('is the same wherever in a region one opens the map', () => expect(tileMetres(50.08, 12)).toBe(tileMetres(49.2, 12)));
  it('is in the name of a plan, so that nothing stands in a wrong place', () => {
    // A map that was opened in Hamburg must not get what was planned for one that was opened in Prague.
    const [prague, hamburg] = [50.08, 53.55].map((lat) => planName(2210, 1386, tileMetres(lat, 12), []));
    expect(prague).not.toBe(hamburg);
    expect(planName(2210, 1386, tileMetres(49.9, 12), [])).toBe(prague);
    expect(planName(2210, 1386, tileMetres(49.9, 12), [{ id: 'yard 1' }])).not.toBe(prague);
  });
});

describe('looking ahead', () => {
  const way = wayOf([[14, 50], [15, 50]], 71_500);
  const train = (speed: number, id: number | string = 4): TrainOnLand => ({ id, kind: 'train', way, head: (later: number) => 1000 + (later / 1000) * speed, isBack: false, loads: [], look: {} }) as unknown as TrainOnLand;
  const toLand = ([lon, lat]: readonly [number, number]) => ({ x: (lon - 14) * 71_500, z: (50 - lat) * 111_000 });
  it('goes along the way of the one on which somebody rides', () => {
    const steps = stepsAhead({ id: 4, kind: 'train' }, [train(500, 3), train(100)], toLand, soon);
    expect(steps.map((s) => Math.round(s.x))).toEqual(soon.map((s) => s * 100));
  });
  it('has nothing to do while it stands, or when nobody is there', () => {
    expect(stepsAhead({ id: 4, kind: 'train' }, [train(0)], toLand, soon)).toEqual([]);
    expect(stepsAhead({ id: 9, kind: 'train' }, [train(100)], toLand, soon)).toEqual([]);
  });
});
