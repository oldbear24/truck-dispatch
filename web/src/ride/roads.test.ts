// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { findCovers, findGaps } from './cover';
import { Maker } from './maker';
import { createPath, seenMore, step } from './path';
import { pieceLength } from './road';
import { decode } from './tiles';

// Three places of the real map: a motorway junction near Jihlava with a roundabout, one near Hanover, and a town in Saxony. They are single
// tiles, so nothing is known beyond their edges. Map data © OpenStreetMap contributors (ODbL). real.test.ts looks at whole roads.

async function open(name) {
  const { tile, route } = JSON.parse(readFileSync(`src/ride/fixtures/${name}.json`, 'utf8'));
  const data = gunzipSync(readFileSync(`src/ride/fixtures/${name}.mvt.gz`));
  const path = createPath(route, seenMore);
  const before = { x: path.x.slice(), z: path.z.slice() };
  const maker = new Maker(path, [], [], async (x, y) => (x === tile[0] && y === tile[1] ? decode(new Uint8Array(data).buffer, x, y, path.frame) : { areas: [], lines: [], towns: [] }));
  for (let piece = 0; piece * pieceLength < path.count - 1; piece++) await maker.piece(piece);
  const nets = [...maker.nets.values()];
  const ways = nets.flatMap((net) => net.ways);
  return { path, before, maker, ways, nets };
}


describe.each(['junction', 'motorway', 'town'])('the roads of the real map: %s', (name) => {
  let real;
  beforeAll(async () => { real = await open(name); });

  it('leave room for a truck above each of them', async () => {
    const { covers, points } = await findCovers(real.maker, real.path);
    const hit = covers.reduce((sum, c) => sum + c.points, 0);
    expect(points).toBeGreaterThan(400);
    // In the middle of a junction, some centimetres can remain between two roads that touch.
    expect(hit / points, covers.sort((a, b) => b.points - a.points).slice(0, 5).map((c) => `${c.what} at ${c.sample}, ${c.high.toFixed(1)} m`).join('; ')).toBeLessThan(0.008);
    expect(covers.filter((c) => c.what.endsWith('own lane') && c.high > 0.5)).toEqual([]);
  });

  it('look like a road from above, and are not too steep', async () => {
    const { gaps, points, halves, steep } = await findGaps(real.maker, real.path);
    const list = (all) => all.sort((a, b) => b.high - a.high).slice(0, 4).map((c) => `${c.what} at ${c.sample}, ${c.high.toFixed(2)}`).join('; ');
    expect(points).toBeGreaterThan(1000);
    expect(gaps.reduce((sum, c) => sum + c.points, 0) / points, list(gaps)).toBeLessThan(0.004);
    expect(gaps.filter((c) => /^(track|gravel) in/.test(c.what))).toEqual([]);
    // Slip roads and halves between two crossings may need more than others, but nothing is as steep as a wall.
    expect(steep.filter((c) => c.high > 0.33), list(steep)).toEqual([]);
    // The own road can leave one half and go through below the other one. Everywhere else, both have the same height.
    expect(halves.filter((c) => c.high > 4), list(halves)).toEqual([]);
  }, 90_000);

  it('are sound numbers everywhere', () => {
    for (const way of real.ways) {
      expect([...way.x, ...way.z].every(Number.isFinite)).toBe(true);
      expect(new Set([way.x, way.z, way.node, way.sample, way.side, way.turn, way.along, way.from].map((list) => list.length)).size).toBe(1);
    }
  });

  it('keep the truck where it begins and ends', () => {
    const { path, before } = real;
    for (const i of [path.first, path.last]) expect([path.x[i], path.z[i]]).toEqual([before.x[i], before.z[i]]);
    for (let i = 1; i < path.count; i++) expect(Math.hypot(path.x[i] - path.x[i - 1], path.z[i] - path.z[i - 1])).toBeLessThan(step * 1.9);
  });
});

describe('a roundabout', () => {
  it('is round, and the truck goes around it in the same time', async () => {
    const { path, maker } = await open('junction');
    expect(maker.rings.length).toBeGreaterThan(0);
    for (const ring of maker.rings) {
      expect(ring.radius).toBeGreaterThanOrEqual(15);
      for (let i = ring.enter + 1; i < ring.leave; i++) expect(Math.hypot(path.x[i] - ring.x, path.z[i] - ring.z)).toBeCloseTo(ring.radius, 0);
      // Against the clock, as seen from above
      const angle = (i) => Math.atan2(path.z[i] - ring.z, path.x[i] - ring.x);
      const turn = angle(ring.enter + 1) - angle(ring.enter + 2);
      if (ring.leave > ring.enter + 2) expect(((turn + 3 * Math.PI) % (2 * Math.PI)) - Math.PI).toBeGreaterThan(0);
      const heights = Array.from({ length: ring.leave - ring.enter + 1 }, (_, k) => maker.road.heightAt(ring.enter + k));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.01);
    }
  });
});

describe('the halves of a large road', () => {
  it('are beside each other over the whole bridge', async () => {
    const { ways } = await open('motorway');
    const halves = ways.filter((w) => w.isHalf && w.kind === 'road');
    expect(halves.length).toBeGreaterThan(1);
    const [a, b] = halves.filter((w) => w.over.length);
    expect(b).toBeDefined();
    for (const c of a.over) for (const i of [c - 3, c, c + 3]) if (a.x[i] !== undefined) {
      const away = Math.min(...b.x.map((x, k) => Math.hypot(x - a.x[i], b.z[k] - a.z[i])));
      expect(away).toBeGreaterThan(a.width);
      expect(away).toBeLessThan(a.width + 6);
    }
  });
});

describe('the streets of a town', () => {
  it('open into the road, and none lies on another one', async () => {
    const { ways, nets } = await open('town');
    expect(nets.flatMap((n) => n.mouths).length).toBeGreaterThan(8);
    const streets = ways.filter((w) => w.kind === 'street');
    let bad = 0;
    for (const s of streets) for (const o of streets) {
      if (s === o || nets.some((n) => n.ways.includes(s) !== n.ways.includes(o))) continue;
      let run = 0;
      for (let i = 0; i + 1 < s.x.length; i++) {
        // Further away than 135 m, a street is only a plain strip.
        if (s.hidden[i] || s.sample[i] < 0) { run = 0; continue; }
        const [x, z] = [(s.x[i] + s.x[i + 1]) / 2, (s.z[i] + s.z[i + 1]) / 2];
        const isOn = o.x.some((_, k) => {
          if (k + 1 >= o.x.length || o.hidden[k]) return false;
          const [dx, dz] = [o.x[k + 1] - o.x[k], o.z[k + 1] - o.z[k]];
          const t = Math.max(0, Math.min(1, ((x - o.x[k]) * dx + (z - o.z[k]) * dz) / (dx * dx + dz * dz || 1)));
          return Math.hypot(o.x[k] + dx * t - x, o.z[k] + dz * t - z) < (s.width + o.width) / 2 - 0.5;
        });
        run = isOn ? run + Math.hypot(s.x[i + 1] - s.x[i], s.z[i + 1] - s.z[i]) : 0;
        if (run > 16) { bad++; break; }
      }
    }
    expect(bad).toBe(0);
  });
});

describe('a map with mistakes', () => {
  it('never stops the ride', async () => {
    const path = createPath([[14.4, 50.1, 0], [14.4, 50.12, 100_000]], seenMore);
    const line = (kind, points) => ({ kind, points, box: [-1e4, -1e4, 1e4, 1e4], isBridge: true, isTunnel: false });
    const maker = new Maker(path, [], [], async () => ({ areas: [], towns: [], lines: [line('road', [NaN, 0, 5, 5]), line('street', [3, 3, 3, 3]), line('motorway', [Infinity, 0, 0, 0]), line('ramp', [1, 1])] }));
    expect((await maker.piece(5)).mesh.index.length).toBeGreaterThan(50);
    expect((await maker.square(0, 0)).base.index.length).toBeGreaterThan(0);
  });
});
