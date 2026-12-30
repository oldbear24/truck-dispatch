// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { squareSize } from './land';
import { createPath, step } from './path';
import { MeshBuilder, tones } from './pieces';
import { hasRealRoads, makerFor, realRoutes } from './real';
import { pieceLength } from './road';
import { addRaised } from './strips';

const cars = new Set(['motorway', 'dual', 'road', 'street', 'ramp']);
/** Metres above the own road that nothing may enter. */
const room = 4.6;

/** Whether a triangle is somewhere in the room of the own road. Returns the sample, or -1. */
function entered(path, near, road, c, more = 0.3) {
  const { x, z, count } = path;
  const long = Math.max(...[0, 1, 2].map((k) => Math.hypot(c[k][0] - c[(k + 1) % 3][0], c[k][2] - c[(k + 1) % 3][2])));
  const parts = Math.max(1, Math.ceil(long / 1.2));
  const box = [Math.min(c[0][0], c[1][0], c[2][0]), Math.min(c[0][2], c[1][2], c[2][2]), Math.max(c[0][0], c[1][0], c[2][0]), Math.max(c[0][2], c[1][2], c[2][2])];
  const samples = near.within(box, 24);
  if (!samples.length) return -1;
  for (let u = 0; u <= parts; u++) for (let v = 0; v <= parts - u; v++) {
    const w = parts - u - v;
    const [px, py, pz] = [0, 1, 2].map((a) => (c[0][a] * u + c[1][a] * v + c[2][a] * w) / parts);
    let [best, at] = [Infinity, -1];
    for (const i of samples) { const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2; if (d < best) [best, at] = [d, i]; }
    if (at <= 0 || at >= count - 1) continue;
    const [wx, wz] = [x[at + 1] - x[at - 1], z[at + 1] - z[at - 1]];
    const side = (wx * (pz - z[at]) - wz * (px - x[at])) / (Math.hypot(wx, wz) || 1);
    if (Math.sqrt(best) > 24) continue;
    const { far, right } = road.edgesAt(at);
    if (side > right - more || side < far + more) continue;
    // Between two samples, the road rises evenly.
    const t = ((px - x[at]) * wx + (pz - z[at]) * wz) / (Math.hypot(wx, wz) || 1) / step;
    const next = road.heightAt(at + Math.sign(t));
    const high = py - (road.heightAt(at) + (next - road.heightAt(at)) * Math.min(1, Math.abs(t)));
    if (high > 0.03 && high < room) return at;
  }
  return -1;
}

describe.runIf(hasRealRoads && process.env.RIDE_MEASURE)('along real roads', () => {
  it('counts what looks wrong', async () => {
    const all = { km: 0, samples: 0, above: 0, inside: 0, left: 0, missing: 0, metres: 0, gone: 0, joins: 0, loose: 0, triangles: { road: 0, land: 0 }, pieces: 0, squares: 0, ms: { net: 0, nets: 0, longest: 0, road: 0, land: 0 } };
    const places = [];
    const tally = {};
    const only = process.env.RIDE_ONLY;
    for (const [n, route] of realRoutes().entries()) {
      if (only && !route.name.includes(only)) continue;
      const path = createPath(route.points, 60);
      const { frame, count, x, z } = path;
      const maker = await makerFor(path);
      const { road, near } = maker;
      const placeOf = (i) => { const m = 2 ** 12; const [tx, ty] = [frame.left + x[i] / frame.size, frame.top + z[i] / frame.size]; return `${((Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / m))) * 180) / Math.PI).toFixed(5)},${((tx / m) * 360 - 180).toFixed(5)}`; };
      const note = (text, i) => { if (places.length < 400) places.push(`${text} | ${route.name} ${i} | ${placeOf(i)}`); };
      all.km += route.km;
      all.samples += count;
      const seen = new Set();
      for (let piece = 0; piece * pieceLength < count - 1; piece++) {
        for (const key of maker.tilesOf(piece)) if (!seen.has(key)) {
          seen.add(key);
          await maker.netReady(key);
          const start = performance.now();
          const net = maker.netOf(key);
          const took = performance.now() - start;
          all.ms.net += took;
          all.ms.nets++;
          all.ms.longest = Math.max(all.ms.longest, took);
          all.metres += net.metres.all;
          all.gone += net.metres.gone;
          for (const way of net.ways) for (const [is, i] of [[way.start, 0], [way.end, way.x.length - 1]]) if (is && way.sample[i] >= 0) {
            all.joins++;
            const { far, right } = road.edgesAt(Math.round(way.sample[i]));
            if (way.side[i] > right + way.width / 2 + 1.5 || way.side[i] < far - way.width / 2 - 1.5) { all.loose++; note(`loose ${way.kind} ${is} ${way.slips[i ? 'end' : 'start'] ? 'slip' : 'angle'} side ${way.side[i].toFixed(0)} of ${far.toFixed(0)}..${right.toFixed(0)}`, Math.round(way.sample[i])); }
          }
        }
        const made = await maker.piece(piece);
        const lifted = maker.liftedAt(piece);
        const [from, to] = [piece * pieceLength, Math.min(count - 1, (piece + 1) * pieceLength)];
        all.above += lifted.above.filter((i) => i >= from && i < to).length;
        for (const p of lifted.parts) {
          if (road.isInWay(p)) { all.left++; note(`left out ${p.way.kind}${p.isDeck ? ' deck' : ''}`, Math.round(p.way.sample[p.at])); continue; }
          const mesh = new MeshBuilder();
          addRaised(mesh, [p], road, 0, 0);
          const { position, index, tone } = mesh.build();
          for (let t = 0; t < index.length; t += 3) {
            const at = entered(path, near, road, [0, 1, 2].map((k) => { const i = index[t + k] * 3; return [position[i], position[i + 1], position[i + 2]]; }));
            if (at >= 0) { all.inside++; note(`inside ${tones[tone[index[t]]]} ${p.way.kind}${p.isDeck ? ' deck' : ''}${p.way.over.length ? ' over' : ''}${p.way.start || p.way.end ? ' joins' : ''}`, at); break; }
          }
        }
        // Bridges of the map over the own road that are not there
        for (const land of maker.road.landsAt(road.boxOf(from, to, 1))) for (const line of land.lines) {
          if (!line.isBridge || !(cars.has(line.kind) || line.kind === 'rail')) continue;
          for (let k = 2; k < line.points.length; k += 2) for (let i = from; i < to; i++) {
            const [ax, az, bx, bz] = line.points.slice(k - 2, k + 2);
            const [px, pz, qx, qz] = [x[i], z[i], x[i + 1], z[i + 1]];
            const cross = (qx - px) * (bz - az) - (qz - pz) * (bx - ax);
            const [s, u] = [((ax - px) * (bz - az) - (az - pz) * (bx - ax)) / cross, ((ax - px) * (qz - pz) - (az - pz) * (qx - px)) / cross];
            if (!(s >= 0 && s < 1 && u >= 0 && u <= 1) || road.isBridge(i) || road.isTunnel(i) || road.lineAt(i) === line) continue;
            if (Math.abs(cross) / (Math.hypot(bx - ax, bz - az) * Math.hypot(qx - px, qz - pz)) < 0.12) continue;
            if (lifted.above.some((at) => Math.abs(at - i) < 6)) continue;
            all.missing++;
            note(`missing ${line.kind}`, i);
          }
        }
      }
      if (n % 10 === 0 && !only) {
        const size = squareSize(frame);
        const middle = Math.floor(count / 2);
        const keys = new Set();
        for (let i = middle; i < Math.min(count, middle + 400); i += 5) for (const a of [-1, 0, 1]) for (const c of [-1, 0, 1]) keys.add(`${Math.floor(x[i] / size) + a} ${Math.floor(z[i] / size) + c}`);
        for (const key of keys) {
          const [a, c] = key.split(' ').map(Number);
          await maker.square(a, c);
          const start = performance.now();
          const made = await maker.square(a, c);
          all.ms.land += performance.now() - start;
          all.triangles.land += [made.mesh, made.detail, made.roads, made.lines, made.base].reduce((sum, m) => sum + m.index.length, 0) / 3;
          for (const m of [made.mesh, made.detail, made.roads, made.lines, made.base]) for (let t = 0; t < m.index.length; t += 3) { const name = tones[m.tone[m.index[t]]]; tally[name] = (tally[name] ?? 0) + 1; }
          all.squares++;
        }
        for (let p = Math.floor(middle / pieceLength); p < Math.floor(middle / pieceLength) + 16; p++) {
          await maker.piece(p);
          const start = performance.now();
          const made = await maker.piece(p);
          all.ms.road += performance.now() - start;
          all.triangles.road += made.mesh.index.length / 3;
          all.pieces++;
        }
      }
    }
    writeFileSync(process.env.RIDE_MEASURE, JSON.stringify({ all, perPiece: { triangles: all.triangles.road / all.pieces, ms: all.ms.road / all.pieces }, perSquare: { triangles: all.triangles.land / all.squares, ms: all.ms.land / all.squares }, screenKm: (all.samples * step) / 1000, tally, places }, null, 1));
    expect(all.samples).toBeGreaterThan(0);
  }, 3_600_000);
});
