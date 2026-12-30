// @ts-nocheck There are no types for Node in this project, and only tests need it.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { moved, placeOf, poseAt, poseFor, poseOverHelp } from './camera';
import { squareSize } from './land';
import { Maker } from './maker';
import { createPath, seenMore, spotAt } from './path';
import { each } from './pieces';
import { isWide, pieceLength, rightOf } from './road';
import { besideRoad, besideStop, edgeOf, slipOf, spaceOf } from './space';
import { layoutOf } from './stand';
import { decode } from './tiles';

/** Real places of the map, see roads.test.ts. Map data © OpenStreetMap contributors (ODbL). */
async function open(name) {
  const { tile, route } = JSON.parse(readFileSync(`src/ride/fixtures/${name}.json`, 'utf8'));
  const data = gunzipSync(readFileSync(`src/ride/fixtures/${name}.mvt.gz`));
  const path = createPath(route, seenMore);
  return { path, maker: new Maker(path, [], [], async (x, y) => (x === tile[0] && y === tile[1] ? decode(new Uint8Array(data).buffer, x, y, path.frame) : { areas: [], lines: [], towns: [] })) };
}

const stage = (kind) => ({ kind, startsAt: 0, endsAt: 1, from: 0, to: 0, level: 3, helpAt: 0, cause: 'belt' });
const ends = [4.8, -7.5];
const kinds = ['service', 'loading', 'unloading', 'refuel', 'break', 'rest', 'check', 'swap', 'repair'];
const stopAt = (kind, at, wide, more = {}) => ({ at, isSudden: false, layout: layoutOf(stage(kind), { right: rightOf(wide), isWide: isWide(wide) }, 'curtain', at, true, ends), ...more });

/** How far a point is inside of something that stands there, by its own numbers. */
const isInside = ({ x, z, turn, wide, deep }, [px, pz]) => {
  const [dx, dz, cos, sin] = [px - x, pz - z, Math.cos(turn), Math.sin(turn)];
  return Math.abs(dx * cos - dz * sin) < wide / 2 && Math.abs(dx * sin + dz * cos) < deep / 2;
};

/** Points on the asphalt, in the own building, and on the ground between the camera and the truck. */
function pointsOf(path, { at, layout }, right) {
  const { pad, props, aside, look } = layout;
  const points = [];
  if (pad) for (let ahead = pad.from - slipOf(pad); ahead <= pad.to + slipOf(pad); ahead += 1.5) for (let side = right; side < edgeOf(pad, right, ahead); side += 1.5) { const { x, z } = besideRoad(path, at, ahead, side); points.push([x, z]); }
  for (const { prop, ahead, side } of props) if (prop.startsWith('workshop')) for (let u = -6; u <= 6; u += 1.5) for (let v = -5.5; v <= 5.5; v += 1.5) { const { x, z } = besideStop(path, { at, layout }, ahead + u, side + v); points.push([x, z]); }
  for (const aspect of [1.8, 1.3, 0.9, 0.5]) for (const pose of [poseAt(look, aspect), look === 'help' ? poseOverHelp(aspect) : poseFor('behind', aspect)]) for (const sway of [-4, 0, 4]) for (const end of ends) {
    const [x, , z] = placeOf(path, at, moved(pose, aside.side, sway).from, () => 0);
    const to = besideRoad(path, at, end, aside.side);
    for (let t = 0; t <= 1; t += 0.05) points.push([x + (to.x - x) * t, z + (to.z - z) * t]);
  }
  return points;
}

describe.each(['junction', 'motorway', 'town'])('a stop at a real place: %s', (name) => {
  let real;
  const things = [];
  beforeAll(async () => {
    real = await open(name);
    const { path, maker } = real;
    const size = squareSize(path.frame);
    const squares = new Set();
    for (let i = 0; i < path.count; i += 3) { const { x, z } = spotAt(path, i); for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) squares.add(`${Math.floor(x / size) + a} ${Math.floor(z / size) + b}`); }
    const pieces = [];
    for (const key of squares) pieces.push(await maker.square(...key.split(' ').map(Number)));
    for (let k = 0; k * pieceLength < path.count - 1; k++) pieces.push(await maker.piece(k));
    for (const piece of pieces) for (const [thing, list] of Object.entries(piece.things)) for (let i = 0; i < list.length; i += each) things.push({ thing, x: list[i] + piece.x, z: list[i + 2] + piece.z, turn: list[i + 3], wide: list[i + 4], deep: list[i + 6] });
  }, 60_000);

  it.each(kinds)('has nothing of the landscape in its area: %s', async (kind) => {
    const { path, maker } = real;
    let gone = 0;
    for (const share of [0.3, 0.42, 0.55, 0.7]) {
      const at = Math.round(path.first + (path.last - path.first) * share);
      const wide = (await maker.piece(Math.floor(at / pieceLength))).kind;
      const stop = stopAt(kind, at, wide);
      const space = spaceOf(path, stop, rightOf(wide), ends);
      const near = things.filter((t) => Math.hypot(t.x - path.x[at], t.z - path.z[at]) < 170);
      const stays = near.filter((t) => !space.isTouchedBy(t.thing, t.x, t.z, t.turn, t.wide, t.deep));
      gone += near.length - stays.length;
      const points = pointsOf(path, stop, rightOf(wide));
      expect(stays.filter((t) => points.some((p) => isInside(t, p))), `${kind} at ${at}`).toEqual([]);
      // Everything else is still there: nothing vanishes that is far away from the place.
      for (const t of near) if (!stays.includes(t)) expect(Math.min(...points.map(([x, z]) => Math.hypot(x - t.x, z - t.z))), `${t.thing} at ${at}`).toBeLessThan(Math.hypot(t.wide, t.deep) / 2 + 12);
    }
    // A breakdown on a hard shoulder needs so little that nothing has to go at some places.
    if (kind !== 'repair') expect(gone).toBeGreaterThan(0);
  });
});

describe('the place of a stop', () => {
  const path = createPath([[14.4, 50.1, 0], [14.4, 50.3, 900_000]]);
  const at = 1000;
  const hall = (ahead, side) => { const { x, z, turn } = besideRoad(path, at, ahead, side); return ['hall', x, z, turn, 36, 18]; };

  it('keeps a hall away whose middle is beside it', () => {
    const space = spaceOf(path, stopAt('service', at, 'street'), rightOf('street'), ends);
    expect(space.isTouchedBy(...hall(-1, 33))).toBe(true); // it would reach 8 metres into the asphalt
    expect(space.isTouchedBy(...hall(-1, 38))).toBe(false);
    expect(space.isTouchedBy(...hall(30, -12))).toBe(true); // the camera stands there
    expect(space.isTouchedBy(...hall(0, -60))).toBe(false);
  });

  it('changes nothing in the view when nobody knew of the stop', () => {
    const [known, sudden] = [false, true].map((isSudden) => spaceOf(path, stopAt('repair', at, 'motorway', { isSudden }), rightOf('motorway'), ends));
    expect(known.isTouchedBy(...hall(8, -22))).toBe(true);
    expect(sudden.isTouchedBy(...hall(8, -22))).toBe(false);
  });

  it('stays as it is when a truck is loaded after a service at the same place', () => {
    const [service, loading] = ['service', 'loading'].map((kind) => spaceOf(path, stopAt(kind, at, 'road'), rightOf('road'), ends));
    for (let ahead = -120; ahead <= 120; ahead += 4) for (let side = -40; side <= 60; side += 4) expect(loading.isTouchedBy(...hall(ahead, side)), `${ahead} ${side}`).toBe(service.isTouchedBy(...hall(ahead, side)));
  });
});
