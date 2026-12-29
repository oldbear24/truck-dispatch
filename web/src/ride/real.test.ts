// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { squareSize } from './land';
import { createPath, step } from './path';
import { besideWay, Near } from './pieces';
import { hasRealRoads, landOf, realRoutes } from './real';
import { pieceLength, Road } from './road';
import type { Box, Land, LineKind } from './tiles';
import { Maker } from './maker';

const cars: ReadonlySet<LineKind> = new Set(['motorway', 'dual', 'road', 'street', 'ramp']);
/** Metres above the own road that nothing may enter. */
const room = 4.6;

describe.runIf(hasRealRoads && process.env.RIDE_MEASURE)('today, along real roads', () => {
  it('counts what looks wrong', async () => {
    const all = { km: 0, samples: 0, drawn: 0, inside: 0, flat: 0, slanted: 0, close: 0, tunnels: 0, otherMetres: 0, goneMetres: 0, ends: 0, joins: 0, triangles: { road: 0, land: 0 }, pieces: 0, squares: 0, ms: { road: 0, land: 0 } };
    const places: string[] = [];
    for (const [n, route] of realRoutes().entries()) {
      const path = createPath(route.points);
      const { frame, count, x, z } = path;
      const near = new Near(path);
      const lands = new Map<string, Land>();
      const load = landOf(path);
      const keysIn = (b: Box) => { const keys: [number, number][] = []; for (let a = Math.floor(b[0] / frame.size); a <= Math.floor(b[2] / frame.size); a++) for (let c = Math.floor(b[1] / frame.size); c <= Math.floor(b[3] / frame.size); c++) keys.push([frame.left + a, frame.top + c]); return keys; };
      const landsAt = (b: Box) => keysIn(b).map(([a, c]) => lands.get(`${a} ${c}`)!);
      const road = new Road(path, [], landsAt);
      const bare = new Road(path, [], landsAt);
      bare.crossingsIn = () => [];
      const placeOf = (i: number) => { const all = 2 ** 12; const [tx, ty] = [frame.left + x[i]! / frame.size, frame.top + z[i]! / frame.size]; return `${((Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / all))) * 180) / Math.PI).toFixed(5)},${((tx / all) * 360 - 180).toFixed(5)}`; };
      all.km += route.km;
      all.samples += count;
      const seenLines = new Set<string>();
      for (let piece = 0; piece * pieceLength < count - 1; piece++) {
        const box = road.boxOf(piece * pieceLength, (piece + 1) * pieceLength, 460);
        for (const [a, c] of keysIn(box)) if (!lands.has(`${a} ${c}`)) lands.set(`${a} ${c}`, await load(a, c));
        const [from, to] = [piece * pieceLength, Math.min(count - 1, (piece + 1) * pieceLength)];
        // Bridges that are drawn, and whether a part of them is in the room of the own road
        const crossings = road.crossingsIn(piece);
        all.drawn += crossings.length;
        if (crossings.length) {
          const [made, own] = [road.create(piece), bare.create(piece)];
          const { position, index } = made.mesh;
          const { right } = { right: 2 };
          const samples = near.within([made.x - 250, made.z - 250, made.x + 250, made.z + 250], 0);
          let isInside = false;
          for (let t = own.mesh.index.length; t < index.length && !isInside; t += 3) {
            const c = [0, 1, 2].map((k) => { const i = index[t + k]! * 3; return [position[i]! + made.x, position[i + 1]!, position[i + 2]! + made.z] as const; });
            const long = Math.max(...[0, 1, 2].map((k) => Math.hypot(c[k]![0] - c[(k + 1) % 3]![0], c[k]![2] - c[(k + 1) % 3]![2])));
            const parts = Math.max(2, Math.ceil(long / 1.5));
            for (let u = 0; u <= parts && !isInside; u++) for (let v = 0; v <= parts - u; v++) {
              const w = parts - u - v;
              const [px, py, pz] = [0, 1, 2].map((a) => (c[0]![a]! * u + c[1]![a]! * v + c[2]![a]! * w) / parts) as [number, number, number];
              const side = besideWay(path, samples, px, pz);
              if (side > right || side < -2) continue; // only the own lane, whatever the kind of the road
              const at = samples.reduce((best, i) => ((x[i]! - px) ** 2 + (z[i]! - pz) ** 2 < (x[best]! - px) ** 2 + (z[best]! - pz) ** 2 ? i : best), samples[0]!);
              const high = py - road.heightAt(at);
              if (high > -0.1 && high < room) { isInside = true; if (places.length < 60) places.push(`${route.name} bridge in the road ${placeOf(at)}`); break; }
            }
          }
          if (isInside) all.inside++;
        }
        // Bridges of the map over the own road that are not drawn as bridges
        for (const land of landsAt(road.boxOf(from, to, 1))) for (const line of land.lines) {
          if (!line.isBridge || !(cars.has(line.kind) || line.kind === 'rail')) continue;
          for (let k = 2; k < line.points.length; k += 2) for (let i = from; i < to; i++) {
            const [ax, az, bx, bz] = [line.points[k - 2]!, line.points[k - 1]!, line.points[k]!, line.points[k + 1]!];
            const [px, pz, qx, qz] = [x[i]!, z[i]!, x[i + 1]!, z[i + 1]!];
            const cross = (qx - px) * (bz - az) - (qz - pz) * (bx - ax);
            const [s, u] = [((ax - px) * (bz - az) - (az - pz) * (bx - ax)) / cross, ((ax - px) * (qz - pz) - (az - pz) * (qx - px)) / cross];
            if (!(s >= 0 && s < 1 && u >= 0 && u <= 1) || road.isBridge(i) || road.isTunnel(i)) continue;
            const sine = Math.abs(cross) / (Math.hypot(bx - ax, bz - az) * Math.hypot(qx - px, qz - pz));
            if (sine < 0.12) continue; // the own road, which is on the bridge itself
            if (crossings.some((c) => Math.abs(c.at - i) < 2)) continue;
            all.flat++;
            if (sine < 0.55) all.slanted++; else all.close++;
            if (places.length < 60) places.push(`${route.name} ${sine < 0.55 ? 'slanted' : 'second'} bridge flat ${placeOf(i)}`);
          }
        }
        // Other roads beside the own one, and those that the land leaves out
        for (const land of landsAt(road.boxOf(from, to, 40))) for (const line of land.lines) {
          if (!cars.has(line.kind) || line.isTunnel) continue;
          const key = `${line.kind} ${line.points.slice(0, 4).map(Math.round).join()} ${line.points.length}`;
          if (seenLines.has(key)) continue;
          seenLines.add(key);
          const reach = line.kind === 'ramp' || line.kind === 'motorway' || line.kind === 'dual' ? 34 : 12;
          let was: boolean | null = null;
          for (let k = 2; k < line.points.length; k += 2) {
            const [ax, az, bx, bz] = [line.points[k - 2]!, line.points[k - 1]!, line.points[k]!, line.points[k + 1]!];
            const long = Math.hypot(bx - ax, bz - az);
            for (let d = 2; d < long; d += 4) {
              const [px, pz] = [ax + ((bx - ax) * d) / long, az + ((bz - az) * d) / long];
              const samples = near.within([px, pz, px, pz], 45);
              if (!samples.length) { was = null; continue; }
              const side = besideWay(path, samples, px, pz);
              if (Math.abs(side) > 40) { was = null; continue; }
              const isBeside = samples.some((i) => { if ((x[i]! - px) ** 2 + (z[i]! - pz) ** 2 > reach * reach) return false; const q = Math.min(count - 1, i + 1); const [wx, wz] = [x[q]! - x[q - 1]!, z[q]! - z[q - 1]!]; return Math.abs((wx * (bz - az) - wz * (bx - ax)) / long) < 0.5 * Math.hypot(wx, wz); });
              // The own road and its other half are drawn by the road itself.
              const isOwn = isBeside && (Math.abs(side) < 3 || (line.kind === 'motorway' && side < 0 && side > -13));
              if (isOwn) { was = null; continue; }
              all.otherMetres += 4;
              if (isBeside) all.goneMetres += 4;
              if (was === false && isBeside && Math.abs(side) > 5) all.ends++;
              if (was === true && !isBeside && Math.abs(side) > 5) all.ends++;
              was = isBeside;
            }
          }
        }
        for (const key of [...lands.keys()].slice(0, -30)) lands.delete(key);
      }
      // What it costs, on some of the roads
      if (n % 10 === 0) {
        const maker = new Maker(path, [], [], load);
        const size = squareSize(frame);
        const middle = Math.floor(count / 2);
        const keys = new Set<string>();
        for (let i = middle; i < Math.min(count, middle + 400); i += 5) for (const a of [-1, 0, 1]) for (const c of [-1, 0, 1]) keys.add(`${Math.floor(x[i]! / size) + a} ${Math.floor(z[i]! / size) + c}`);
        for (const key of keys) {
          const [a, c] = key.split(' ').map(Number) as [number, number];
          await maker.square(a, c);
          const start = performance.now();
          const made = await maker.square(a, c);
          all.ms.land += performance.now() - start;
          all.triangles.land += (made.mesh.index.length + made.detail.index.length + made.base.index.length) / 3;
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
    writeFileSync(process.env.RIDE_MEASURE!, JSON.stringify({ all, perPiece: { triangles: all.triangles.road / all.pieces, ms: all.ms.road / all.pieces }, perSquare: { triangles: all.triangles.land / all.squares, ms: all.ms.land / all.squares }, screenKm: (all.samples * step) / 1000, places }, null, 1));
    expect(all.samples).toBeGreaterThan(0);
  }, 3_600_000);
});
