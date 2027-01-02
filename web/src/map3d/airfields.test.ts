import { describe, expect, it } from 'vitest';
import type { Points } from '../ride/tiles';
import { farFrom, nameAt } from './airfields';
import { SolidBuilder } from './solid';
import { addJet, addTower } from './airfields';
import type { Building, Tile, Way, WayKind } from './tile';
import { createTown, doMeet, rectangle } from './town';

const boxOf = (p: number[]): Building['box'] => { const [x, z] = [0, 1].map((k) => p.filter((_, i) => i % 2 === k)) as [number[], number[]]; return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)]; };
const way = (kind: WayKind, points: number[], name?: string): Way => ({ kind, points: points as unknown as Points, box: boxOf(points), isBridge: false, isTunnel: false, isOneWay: false, isSiding: false, ...(name ? { name } : {}) });
const hall = (x: number, z: number, wide: number, deep: number): Building => { const ring = rectangle(x, z, 0, wide, deep); return { rings: [ring], box: boxOf([...ring]), high: 12, area: wide * deep }; };
/** A runway from west to east, a taxiway beside it, a terminal, and a street with room for houses on the other side. */
const airport = (from = 300, to = 3700): Tile => ({
  size: 4000, places: [], towers: [{ x: 1500, z: 1420 }, { x: 3900, z: 3900 }], buildings: [hall(2000, 1400, 420, 60)],
  areas: [{ ground: 'airfield', rings: [[100, 800, 3900, 800, 3900, 1600, 100, 1600] as unknown as Points], box: [100, 800, 3900, 1600], shade: 0 }],
  ways: [way('runway', [from, 1000, to, 1000], '09/27'), way('taxiway', [300, 1200, 3700, 1200]), way('taxiway', [2000, 1200, 2000, 1000]), way('street', [200, 1550, 3800, 1550])],
});

describe('the number of a runway', () => {
  it('is the course of a plane that begins there', () => {
    // East is X, and south is Z.
    expect([nameAt('06/24', 0.87, -0.5), nameAt('06/24', -0.87, 0.5)]).toEqual(['06', '24']);
    expect([nameAt('18/36', 0, 1), nameAt('36/18', 0, -1)]).toEqual(['18', '36']);
    expect(nameAt('15L/33R', 0.5, 0.87)).toBe('15L');
  });
  it('is left out when it cannot be right', () => expect([nameAt('', 1, 0), nameAt('grass', 1, 0), nameAt('18/36', 1, 0)]).toEqual(['', '', '']));
});

describe('an airport', () => {
  const tile = airport();
  const { airfield, houses, taken } = createTown(tile);
  it('has both ends of its runway, each with its number', () => {
    expect(airfield!.runways).toHaveLength(1);
    expect(airfield!.runways[0]!.ends.map(({ x, dx, name }) => [x, dx, name])).toEqual([[300, 1, '09'], [3700, -1, '27']]);
    expect(airfield!.runways[0]!.wide).toBe(45);
  });
  it('has no end where the runway goes on in the next piece of land', () => {
    const { runways } = createTown(airport(-20, 3700)).airfield!;
    expect(runways[0]!.ends.map((e) => e.name)).toEqual(['27']);
  });
  it('parks planes at its terminal, with their noses to it, and never in a wall, on the runway or on each other', () => {
    const { jets } = airfield!;
    expect(jets.length).toBeGreaterThan(3);
    const shapes = jets.map(({ x, z, turn, isSmall }) => rectangle(x, z, turn, isSmall ? 23 : 38, isSmall ? 24 : 35));
    for (const [i, shape] of shapes.entries()) {
      expect(doMeet(shape, tile.buildings[0]!.rings)).toBe(false);
      expect(farFrom([300, 1000, 3700, 1000] as unknown as Points, jets[i]!.x, jets[i]!.z)).toBeGreaterThan(60);
      // The nose comes nearer to the terminal.
      expect(Math.abs(jets[i]!.z - Math.sin(jets[i]!.turn) * 10 - 1400)).toBeLessThan(Math.abs(jets[i]!.z - 1400) + 0.1);
      for (const other of shapes.slice(i + 1)) expect(doMeet(shape, [other])).toBe(false);
    }
  });
  it('has its own tower, and not the one of a television far away', () => expect(airfield!.towers).toEqual([{ x: 1500, z: 1420 }]));
  it('keeps trees and houses away from the runway', () => {
    for (let x = 320; x < 3700; x += 60) { expect(airfield!.quiet.at(x, 1060)).toBe(1); expect(taken.at(x, 1010)).not.toBe(0); }
    expect([airfield!.quiet.at(2000, 1500), airfield!.quiet.at(2000, 2500)]).toEqual([2, 0]);
    expect(houses.filter((h) => h.z < 1300)).toEqual([]);
  });
  it('has a strip of grass for small planes beside a long runway', () => {
    const tile2 = airport();
    tile2.ways.push(way('runway', [1000, 900, 1800, 900], '09/27'));
    expect(createTown(tile2).airfield!.runways.map((r) => r.isGrass)).toEqual([false, true]);
  });
  it('is not there where there is no runway', () => expect(createTown({ ...airport(), ways: [] }).airfield).toBeNull());
  it('builds planes and towers that are not inside out', () => {
    for (const build of [(to: SolidBuilder) => addJet(to, { x: 0, z: 0, turn: 0.7, isSmall: false, luck: 0.3 }, 0), (to: SolidBuilder) => addTower(to, 0, 0, 0)]) {
      const to = new SolidBuilder();
      build(to);
      const { position: p, index } = to.build();
      let volume = 0;
      for (let i = 0; i < index.length; i += 3) { const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3]; volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6; }
      expect(volume).toBeGreaterThan(200);
      for (const v of p) expect(Number.isFinite(v)).toBe(true);
    }
  });
});
