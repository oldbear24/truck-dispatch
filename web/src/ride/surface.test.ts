import { describe, expect, it } from 'vitest';
import type { RoutePoint } from '../api';
import { Maker } from './maker';
import { createPath, spotAt, step, tileOf } from './path';
import { each, MeshBuilder, Near, tones } from './pieces';
import { naturalAt, placeOnMap, pointsInSquare, Relief, squareName, steeper } from './relief';
import { gentle, pieceLength, Road, steepest } from './road';
import { runningDown, Surface } from './surface';
import { boxOf, type Land, type Line, type Points } from './tiles';
import { coreOf, styleAt } from './town';

const hour = 3_600_000;
const route: RoutePoint[] = [[14.4, 50.1, 0], [14.4, 50.3, 0.25 * hour], [14.4, 50.5, 0.5 * hour]];
const path = createPath(route);

/** A file with heights from a rule, as the script in tools/mapdata makes it. */
const fileOf = (north: number, east: number, rule: (lon: number, lat: number) => number) => {
  const view = new DataView(new ArrayBuffer(pointsInSquare * 2));
  for (let row = 0; row <= 200; row++) for (let column = 0; column <= 130; column++) view.setInt16((row * 131 + column) * 2, Math.round(rule(east + column / 130, north + 1 - row / 200)), true);
  return view.buffer as ArrayBuffer;
};
/** Rolling hills with a steep edge across the road, as high as the Ore Mountains. */
const hills = (lon: number, lat: number) => 300 + 90 * Math.sin(lon * 220) * Math.cos(lat * 160) + 450 / (1 + Math.exp(-(lat - 50.3) * 260));
const relief = new Relief(async (name) => (name === 'N50E014' ? fileOf(50, 14, hills) : null));

describe('the heights', () => {
  it('are found in the files by their place', async () => {
    const loaded: string[] = [];
    const slope = new Relief(async (name) => { loaded.push(name); return name === squareName(50, 14) ? fileOf(50, 14, (lon, lat) => (lon - 14) * 1300 + (lat - 50) * 400) : null; });
    await slope.ready([[14.5, 50.5]]);
    await slope.ready([[14.51, 50.5]]);
    expect(loaded).toEqual(['N50E014']);
    expect(slope.heightAt(14.5, 50.5)).toBeCloseTo(850, 0);
    expect(slope.heightAt(14.503, 50.7013)).toBeCloseTo(653.9 + 280.5, 0);
    await slope.ready([[14.999, 50.5]]);
    expect(loaded.slice(0, 2)).toEqual(['N50E014', 'N50E015']);
    expect(new Set(loaded).size).toBe(loaded.length);
    expect(slope.heightAt(15.5, 50.5)).toBeCloseTo(1500, 0); // that one has no file, so the land goes on
  });

  it('are tried again after a failure, and a wrong answer is no height', async () => {
    let tries = 0;
    const shaky = new Relief(async (name) => { if (++tries === 1) throw new Error('offline'); return name === 'N50E014' ? fileOf(50, 14, () => 77) : new ArrayBuffer(10); });
    await shaky.ready([[14.5, 50.5]]);
    expect(shaky.heightAt(14.5, 50.5)).toBe(0);
    await shaky.ready([[14.5, 50.5]]);
    expect(shaky.heightAt(14.5, 50.5)).toBeCloseTo(77, 5);
    await shaky.ready([[17.5, 50.5]]);
    expect(shaky.heightAt(17.5, 50.5)).toBe(0); // no square near by has a file
  });

  it('knows the place on the map for metres on the screen', () => {
    const [x, y] = tileOf([14.4321, 50.2345]);
    const { left, top, size } = path.frame;
    const [lon, lat] = placeOnMap(path.frame, (x - left) * size, (y - top) * size);
    expect([lon, lat]).toEqual([expect.closeTo(14.4321, 8), expect.closeTo(50.2345, 8)]);
  });
});

describe('the road through hills', async () => {
  await relief.ready([[14.4, 50.1], [14.4, 50.5]]);
  const natural = (x: number, z: number) => naturalAt(relief, path.frame, x, z);
  const road = new Road(path, [], () => [], natural);

  it('is never too steep, but the land is', () => {
    let [most, land] = [0, 0];
    for (let i = 1; i < path.count; i++) {
      most = Math.max(most, Math.abs(road.heightAt(i) - road.heightAt(i - 1)) / step);
      land = Math.max(land, Math.abs(natural(path.x[i]!, path.z[i]!) - natural(path.x[i - 1]!, path.z[i - 1]!)) / step);
    }
    expect(land).toBeGreaterThan(0.1);
    expect(most).toBeLessThanOrEqual(steepest.motorway + 1e-9);
    expect(steepest.motorway).toBeLessThan(0.06);
  });

  it('lies on land that is a little lower, right under it and beside it', () => {
    const surface = new Surface(path, new Near(path), relief, road, () => []);
    for (let i = 50; i < path.count - 50; i += 7) {
      for (const side of [-24, -12, 0, 6]) {
        const under = road.heightAt(i) - surface.heightAt(path.x[i]! + side, path.z[i]!); // to the north, so the right side is the east
        // This road ends 5 m to the left. In the field far beside it, the land may already rise with the hill.
        expect(under).toBeGreaterThan(side < road.edgesAt(i).far - 10 ? -0.5 : 0.3);
        expect(under).toBeLessThan(9);
      }
    }
  });

  it('takes the land along only on the side of a mountain, not in flat land', () => {
    // This road goes to the south, so the land beside it is to the east and to the west.
    const [flat, gentle, steep] = [0, 0.04, 0.4].map((up) => new Road(path, [], () => [], (x, z) => (x - path.x[0]!) * up + 6 * Math.sin(z / 160)));
    for (let i = 60; i < path.count - 60; i += 20) {
      const land = (x: number, up: number) => (x - path.x[0]!) * up + 6 * Math.sin(path.z[i]! / 160);
      expect([flat!.slopeAt(i), gentle!.slopeAt(i), steep!.slopeAt(i)]).toEqual([0, 0, 1]);
      // In flat land, a road that is higher than its land lies on a bank, and nothing beside it gets hidden.
      expect(flat!.groundAt(i)).toBeCloseTo(Math.max(flat!.heightAt(i) - 7, Math.min(land(path.x[i]!, 0), flat!.heightAt(i) - 0.55)), 0);
      expect(steep!.heightAt(i) - steep!.groundAt(i)).toBeCloseTo(0.55, 5);
    }
  });

  it('bends a line only where it is too steep', () => {
    const line = Float64Array.from([0, 0, 0, 10, 10, 10, 10, 10.5]);
    const soft = gentle(line, () => 2);
    soft.slice(1).forEach((h, i) => expect(Math.abs(h - soft[i]!)).toBeLessThanOrEqual(2 + 1e-9));
    expect([...gentle(Float64Array.from([1, 2, 1.5]), () => 2)]).toEqual([1, 2, 1.5]);
  });
});

describe('the surface', async () => {
  await relief.ready([[14.4, 50.1], [14.4, 50.5]]);
  const middle = 1300;
  const at = (right: number, back: number) => [path.x[middle]! + right, path.z[middle]! + back];
  const line = (kind: Line['kind'], points: Points): Line => ({ kind, points, box: boxOf(points), isBridge: false, isTunnel: false });
  const ring = [...at(-300, -200), ...at(300, -200), ...at(300, 200), ...at(-300, 200)];
  const land: Land = { areas: [{ ground: 'forest', rings: [ring], box: boxOf(ring), shade: 0.4 }], lines: [line('road', [...at(-500, 90), ...at(500, 140)]), line('river', [...at(-400, -120), ...at(-150, -150), ...at(400, -130)])], towns: [] };
  const maker = new Maker(path, [], [], async () => land, relief);
  const size = path.frame.size / 8;
  const [column, row] = [Math.floor(path.x[middle]! / size), Math.floor(path.z[middle]! / size)];

  it('has no gaps between squares, and everything on it lies exactly on it', async () => {
    const { surface } = maker as unknown as { surface: Surface };
    const edges = new Map<string, number>();
    for (const [a, b] of [[column, row], [column + 1, row], [column, row + 1], [column - 1, row]] as const) {
      const { x, z, base, mesh, detail, things } = await maker.square(a, b);
      for (let i = 0; i < base.position.length; i += 3) {
        const key = `${Math.round((x + base.position[i]!) * 20)} ${Math.round((z + base.position[i + 2]!) * 20)}`;
        const known = edges.get(key);
        if (known !== undefined) expect(base.position[i + 1]).toBeCloseTo(known, 3);
        edges.set(key, base.position[i + 1]!);
      }
      for (const { position, tone, index } of [mesh, detail]) {
        expect(position.every(Number.isFinite) && index.every((i) => i < tone.length) && tone.every((t) => t < tones.length)).toBe(true);
        // The middle of each triangle lies on the land, so none of them goes through a hill.
        for (let i = 0; i < index.length; i += 3) {
          const middleOf = (axis: number) => [0, 1, 2].reduce((sum, k) => sum + position[index[i + k]! * 3 + axis]! / 3, 0);
          expect(Math.abs(surface.heightAt(x + middleOf(0), z + middleOf(2)) - middleOf(1))).toBeLessThan(0.02);
        }
      }
      for (const list of Object.values(things)) for (let i = 0; i < list.length; i += each) expect(list[i + 1]! - surface.heightAt(x + list[i]!, z + list[i + 2]!)).toBeLessThan(0.01);
    }
  });

  it('lets a river run down only', () => {
    expect([...runningDown(Float64Array.from([9, 7, 8, 5, 6, 2]))]).toEqual([9, 7.5, 7.5, 5.5, 5.5, 2]);
    const up = runningDown(Float64Array.from([1, 3, 2, 6]));
    up.slice(1).forEach((h, i) => expect(h).toBeGreaterThanOrEqual(up[i]!));
  });

  it('is flat without heights', async () => {
    const { base } = await new Maker(path, [], [], async () => land).square(column + 2, row);
    expect(new Set([...base.position].filter((_, i) => i % 3 === 1))).toEqual(new Set([0]));
  });

  it('draws hills in the distance', async () => {
    const { mesh } = await maker.far(0, 0);
    const heights = [...mesh.position].filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan((150 * steeper) / 4);
    expect(mesh.index.length / 3).toBeLessThan(2500);
  });
});

/** The way of a van through Dresden, with all of its short streets. */
const inTown: RoutePoint[] = [[13.70757, 51.06161, 0], [13.71285, 51.06156, 26842], [13.71343, 51.0629, 38715], [13.71716, 51.0628, 57763], [13.71961, 51.06228, 70983], [13.7208, 51.06173, 78473], [13.72317, 51.06018, 95876], [13.72608, 51.05871, 114829], [13.72764, 51.06014, 130523], [13.72834, 51.06017, 134540], [13.72913, 51.05988, 139730], [13.73065, 51.05868, 153681], [13.73115, 51.0575, 164790], [13.73342, 51.05551, 186854], [13.7346, 51.05593, 194274], [13.73496, 51.05589, 197307], [13.73616, 51.05507, 211338], [13.73806, 51.05434, 229025], [13.74081, 51.05363, 252610], [13.74639, 51.0534, 296923], [13.74847, 51.05358, 313558], [13.74913, 51.05253, 325285], [13.74894, 51.05121, 338852], [13.74911, 51.051, 341140], [13.7514, 51.05077, 352931], [13.75716, 51.04973, 383427], [13.75584, 51.04745, 406010], [13.75471, 51.04604, 420764], [13.75755, 51.04505, 437495], [13.7782, 51.03685, 562706], [13.77449, 51.03313, 603818], [13.80298, 51.02187, 775411], [13.80596, 51.01888, 804096], [13.80798, 51.0176, 818746], [13.80956, 51.01601, 834015], [13.81261, 51.01098, 877678], [13.82736, 51.00207, 981973], [13.8289, 51.00346, 997721], [13.82996, 51.00297, 1010117]];

describe('a short road in a city', async () => {
  const path = createPath(inTown);
  const size = path.frame.size / 8;
  const middle = 400;
  const [column, row] = [Math.floor(path.x[middle]! / size), Math.floor(path.z[middle]! / size)];

  it('has only real numbers, also where a small way runs along the edge of the land', async () => {
    // The banks of this way lie half a millimetre in the next square.
    const edge = (column + 1) * size;
    const track = (x: number): Line => { const points = [x, row * size - 50, x, (row + 2) * size]; return { kind: 'track', points, box: boxOf(points), isBridge: false, isTunnel: false }; };
    const land: Land = { areas: [], lines: Array.from({ length: 9 }, (_, i) => track(edge - 3 + i * 0.75 + 0.0005)), towns: [] };
    const relief = new Relief(async (name) => { const [, north, east] = /N(\d+)E(\d+)/.exec(name)!; return fileOf(Number(north), Number(east), hills); });
    await relief.ready(inTown.map(([lon, lat]) => [lon, lat]));
    const maker = new Maker(path, [], [], async () => land, relief);
    for (const [a, b] of [[column, row], [column + 1, row], [column + 1, row + 1]] as const) {
      const { base, mesh, detail, things } = await maker.square(a, b);
      for (const list of [base.position, mesh.position, detail.position, ...Object.values(things)]) expect(list.every(Number.isFinite)).toBe(true);
    }
    for (let i = 0; i * pieceLength < path.count; i++) expect((await maker.piece(i)).mesh.position.every(Number.isFinite)).toBe(true);
  });

  it('leaves out a sliver that touches no part of the land', () => {
    const surface = new Surface(path, new Near(path), relief, { groundAt: () => 0, edgesAt: () => ({ far: -5.7, right: 2.3 }), isBridge: () => false, isTunnel: () => false, isOpen: () => false, lidAt: () => null }, () => []);
    const mesh = new MeshBuilder();
    const [x, z] = [column * size, row * size];
    surface.drape(mesh, [x, z, x + 1e-5, z + 9, x, z + 9], [0, 1, 2], [x, z], 'gravel');
    surface.drape(mesh, [x, z, x + 5, z + 9, x, z + 9], [0, 1, 2], [x, z], 'gravel');
    const { position } = mesh.build();
    expect(position.length).toBeGreaterThan(0);
    expect(position.every(Number.isFinite)).toBe(true);
  });
});

describe('a tunnel', () => {
  /** The road leads below a wide river for a while. */
  const from = 1000;
  const way = (a: number, b: number): Points => Array.from({ length: Math.floor((b - a) / 20) + 1 }, (_, i) => [path.x[a + i * 20]!, path.z[a + i * 20]!]).flat();
  const river: Points = [path.x[from]! - 500, path.z[from + 70]!, path.x[from]! + 500, path.z[from + 70]!, path.x[from]! + 500, path.z[from + 30]!, path.x[from]! - 500, path.z[from + 30]!];
  const line = (points: Points, isTunnel: boolean): Line => ({ kind: 'motorway', points, box: boxOf(points), isBridge: false, isTunnel });
  const land: Land = { areas: [{ ground: 'water', rings: [river], box: boxOf(river), shade: 0 }], lines: [line(way(0, from), false), line(way(from, from + 100), true), line(way(from + 100, path.count - 21), false)], towns: [] };
  const road = new Road(path, [], () => [land]);

  it('goes down below a river, and the land stays above it', () => {
    expect([road.isTunnel(from + 50), road.isTunnel(from - 20), road.isBridge(from + 50)]).toEqual([true, false, false]);
    expect(road.heightAt(from + 50)).toBeLessThan(-9);
    expect(road.groundAt(from + 50)).toBeGreaterThan(-1);
    expect(road.groundAt(from - 5)).toBeLessThan(road.heightAt(from - 5));
    for (let i = from - 60; i < from + 160; i++) expect(Math.abs(road.heightAt(i + 1) - road.heightAt(i)) / step).toBeLessThan(0.1);
  });

  it('has a hole in the land only below its roof', () => {
    const open = Array.from({ length: 130 }, (_, k) => road.isOpen(from - 15 + k, -8));
    expect(open.slice(0, 13)).not.toContain(true);
    expect(open[20]).toBe(true);
    expect(open[65]).toBe(false);
    expect(road.isOpen(from + 5, 60)).toBe(false);
  });

  it('leads straight through a mountain, and the road does not climb it first', () => {
    // About as long and as high as the tunnel below the Tauern.
    const [first, last] = [1000, 1500];
    const mountain = (_: number, z: number) => 400 * Math.exp(-(((z - path.z[(first + last) / 2]!) / 400) ** 2));
    const alps: Land = { areas: [], lines: [line(way(0, first), false), line(way(first, last), true), line(way(last, path.count - 21), false)], towns: [] };
    const below = new Road(path, [], () => [alps], mountain);
    const all = Array.from({ length: path.count }, (_, i) => below.heightAt(i));
    expect(Math.max(...all.filter((_, i) => i < first || i > last))).toBeLessThan(25);
    for (let i = 1; i < path.count; i++) expect(Math.abs(all[i]! - all[i - 1]!) / step).toBeLessThan(0.1);
    expect(below.groundAt((first + last) / 2)).toBeGreaterThan(350); // the mountain is still there

    // At its mouth, no land is in the hall, but the ground in front of it is there.
    const surface = new Surface(path, new Near(path), null, below, () => []);
    const holeAt = (i: number, side: number) => { const { x, z, dx, dz } = spotAt(path, i); return surface['isHole'](...surface['cellAt'](x - dz * side, z + dx * side)); };
    const sides = [-24, -16, -8, 0, 8, 16];
    let count = 0;
    for (let i = first - 12; i < first + 12; i += 0.5) for (const side of sides) {
      const { x, z, dx, dz } = spotAt(path, i);
      const isHole = holeAt(i, side);
      if (isHole) count++;
      else if (i > first + 2 && below.isOpen(Math.round(i), side)) expect(surface.heightAt(x - dz * side, z + dx * side), `${i} ${side}`).toBeLessThan(below.heightAt(Math.round(i)));
      if (!below.isTunnel(Math.floor(i))) expect(isHole, `${i} ${side}`).toBe(false);
    }
    expect(count).toBeGreaterThan(20);
  });

  it('tells the scene where it is', () => {
    const { tunnel } = road.create(Math.floor((from + 50) / pieceLength));
    expect([...tunnel].every((v) => v === 1)).toBe(true);
  });
});

describe('a town', () => {
  const dresden = { name: 'Dresden', people: 560_000, x: 0, z: 0 };
  it('is dense in the middle, has flats at the edge of a city, and a village is loose', () => {
    expect(coreOf({ people: 900 })).toBe(0);
    expect(coreOf({ people: 30_000 })).toBeLessThan(coreOf(dresden));
    expect(styleAt([dresden], 100, 50)).toMatchObject({ kind: 'core' });
    expect(styleAt([dresden], 800, 0).kind).toBe('edge');
    expect(styleAt([dresden], 3000, 0).kind).toBe('loose');
    expect(styleAt([{ ...dresden, people: 9000 }], 100, 0).kind).toBe('loose');
  });

  it('has rows of houses with shops, a church, cranes in a harbour and winding towers over the coal', async () => {
    const middle = 1300;
    const [cx, cz] = [path.x[middle]! + 330, path.z[middle]!];
    const ring = [cx - 900, cz - 900, cx + 900, cz - 900, cx + 900, cz + 900, cx - 900, cz + 900];
    const count = async (land: Land, marks: ConstructorParameters<typeof Maker>[2]) => {
      const maker = new Maker(path, [], marks, async () => land);
      const size = path.frame.size / 8;
      const sum: Record<string, number> = {};
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [thing, list] of Object.entries((await maker.square(Math.floor(cx / size) + a, Math.floor(cz / size) + b)).things)) sum[thing] = (sum[thing] ?? 0) + list.length / each;
      return sum;
    };
    const area = (ground: 'town' | 'works' | 'water', points: Points) => ({ ground, rings: [points], box: boxOf(points), shade: 0.5 });
    const city = await count({ areas: [area('town', ring)], lines: [], towns: [{ name: 'Leipzig', people: 600_000, x: cx, z: cz }] }, []);
    const village = await count({ areas: [area('town', ring)], lines: [], towns: [{ name: 'Lhota', people: 400, x: cx, z: cz }] }, []);
    expect(city.shop! + city.house!).toBeGreaterThan(400);
    expect(city.church).toBe(1);
    expect(village.shop).toBeUndefined();
    const basin = [cx - 100, cz - 60, cx + 200, cz - 60, cx + 200, cz + 40, cx - 100, cz + 40];
    const works: Land = { areas: [area('works', ring), area('water', basin)], lines: [], towns: [] };
    const port = await count(works, [{ kind: 'port', x: cx, z: cz, reach: 700 }]);
    expect(port.crane).toBeGreaterThan(3);
    expect(port.containers).toBeGreaterThan(5);
    // A river port is small.
    const river = await count(works, [{ kind: 'riverPort', x: cx, z: cz, reach: 260 }]);
    expect(river.crane).toBeGreaterThan(0);
    expect(river.crane).toBeLessThan(port.crane! / 2);
    const mine = await count(works, [{ kind: 'mine', x: cx, z: cz, reach: 7000 }]);
    expect(mine.winding).toBeGreaterThan(0);
    expect(mine.crane).toBeUndefined();
    expect((await count(works, [])).winding).toBeUndefined();
  });
});
