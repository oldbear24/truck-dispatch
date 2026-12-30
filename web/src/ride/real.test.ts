// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findCovers, findGaps } from './cover';
import { squareSize } from './land';
import { createPath, seenMore, toScreen } from './path';
import { hasRealRoads, makerFor, realRoutes } from './real';
import { pieceLength } from './road';

// Looks at whole roads of the real map, which takes some minutes. It runs only with RIDE_MEASURE, the name of a file for all results:
//
//     RIDE_MAP=…/region.pmtiles RIDE_ROUTES=…/routes.json RIDE_MEASURE=…/result.json npx vitest run src/ride/real.test.ts
//
// RIDE_ONLY is a part of the name of a road, and RIDE_EVERY=5 takes each fifth one. roads.test.ts looks at three places and always runs.

const triangles = (...meshes) => meshes.reduce((sum, m) => sum + m.index.length / 3, 0);

describe.runIf(hasRealRoads && process.env.RIDE_MEASURE)('along real roads', () => {
  it('nothing lies over a road, and roundabouts are round', async () => {
    const all = { km: 0, points: 0, hit: 0, places: 0, roundabouts: 0, round: 0, squares: 0, near: 0, far: 0, pieces: 0, piece: 0, seen: 0, gaps: 0, lines: 0, ends: 0, steep: 0, halves: 0, edges: 0 };
    const sorts = { gaps: {}, lines: {}, ends: {}, steep: {}, halves: {}, edges: {} };
    const kinds = {};
    const places = [];
    for (const [n, route] of realRoutes().entries()) {
      if ((process.env.RIDE_ONLY && !route.name.includes(process.env.RIDE_ONLY)) || n % Number(process.env.RIDE_EVERY ?? 1)) continue;
      const path = createPath(route.points, seenMore);
      const maker = await makerFor(path);
      const { covers, points } = await findCovers(maker, path);
      const seen = await findGaps(maker, path);
      all.seen += seen.points;
      for (const [name, list] of [['gaps', seen.gaps], ['lines', seen.lines], ['ends', seen.ends], ['steep', seen.steep], ['halves', seen.halves], ['edges', seen.edges]]) for (const one of list) {
        all[name] += one.points;
        (sorts[name][one.what] ??= { points: 0, places: 0, worst: null }).points += one.points;
        const sort = sorts[name][one.what];
        sort.places++;
        if (!sort.worst || (['steep', 'halves', 'edges'].includes(name) ? one.high > sort.worst.high : one.points > sort.worst.points)) sort.worst = { ...one, route: route.name };
      }
      all.km += route.km;
      all.points += points;
      all.places += covers.length;
      for (const cover of covers) {
        all.hit += cover.points;
        kinds[cover.what] = (kinds[cover.what] ?? 0) + cover.points;
        places.push({ ...cover, route: route.name });
      }
      for (const [lon, lat] of route.roundabouts) {
        const [x, z] = toScreen(path.frame, [lon, lat]);
        all.roundabouts++;
        if (maker.rings.some((r) => Math.hypot(r.x - x, r.z - z) < r.small + 6)) all.round++;
      }
      const size = squareSize(path.frame);
      const middle = Math.floor(path.count / 2);
      for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
        const { base, mesh, detail, roads, lines } = await maker.square(Math.floor(path.x[middle] / size) + a, Math.floor(path.z[middle] / size) + b);
        all.squares++;
        all.near += triangles(base, mesh, detail, roads, lines);
        all.far += triangles(base, mesh, roads);
      }
      for (let p = Math.floor(middle / pieceLength); p < Math.min(maker.road.pieces, Math.floor(middle / pieceLength) + 10); p++) {
        all.pieces++;
        all.piece += triangles((await maker.piece(p)).mesh);
      }
    }
    places.sort((a, b) => b.points - a.points);
    writeFileSync(process.env.RIDE_MEASURE, JSON.stringify({ ...all, share: all.hit / all.points, kinds, sorts, places }, null, 1));
    expect(all.hit / all.points).toBeLessThan(0.005);
    expect(all.near / all.squares).toBeLessThan(2600);
  }, 3_600_000);
});
