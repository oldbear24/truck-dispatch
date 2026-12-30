import { expect, it } from 'vitest';
import { between, placeOf, poseBehindHelpInTunnel, poseFor } from './camera';
import { free } from './land';
import { createPath } from './path';

const path = createPath([[14.4, 50.1, 0], [14.4, 50.3, 900_000]]);

it.each([2.1, 1.6, 1, 0.5])('shows the whole truck from the side, at a width of %f times the height', (aspect) => {
  const { from, to, lens } = poseFor('beside', aspect);
  const [cx, , cz] = placeOf(path, 500, from, () => 0);
  const [tx, , tz] = placeOf(path, 500, to, () => 0);
  const look = Math.atan2(tz - cz, tx - cx);
  const half = Math.atan(Math.tan((lens * Math.PI) / 360) * aspect);
  for (const metres of [4.8, -7.4]) { // both ends
    const [x, , z] = placeOf(path, 500, { ahead: metres, side: 0, up: 0 }, () => 0);
    const off = Math.atan2(z - cz, x - cx) - look;
    expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off)))).toBeLessThan(half);
  }
  expect(from.side).toBeGreaterThan(-free.left + 4); // where no trees and banks are
});

it('stays under the bridges, and swings from one view to the other', () => {
  const [a, b] = [poseFor('beside', 1.8), poseFor('behind', 1.8)];
  for (const aspect of [2, 0.5]) for (const view of ['beside', 'behind'] as const) expect(poseFor(view, aspect).from.up).toBeLessThan(6.6);
  expect(between(a, b, 0)).toEqual(a);
  expect(between(a, b, 1)).toEqual(b);
  expect(between(a, b, 0.5).from.ahead).toBeCloseTo((a.from.ahead + b.from.ahead) / 2);
});

it.each([1.6, 0.5])('stays below the roof of a tunnel and behind the service truck that stands in it, at a width of %f times the height', (aspect) => {
  const { from, to } = poseBehindHelpInTunnel(aspect);
  // The hall is 6.6 metres high, and the service truck ends about 27 metres behind the origin of a truck with a trailer.
  expect(from.up).toBeLessThan(6);
  expect(from.ahead).toBeLessThan(-35);
  // It stands on the right side of the road, and the line to the broken one goes past it.
  const sideAt = (ahead: number) => from.side + ((to.side - from.side) * (ahead - from.ahead)) / (to.ahead - from.ahead);
  expect(sideAt(-20)).toBeLessThan(1.5);
});
