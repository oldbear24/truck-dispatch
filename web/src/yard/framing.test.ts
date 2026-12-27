import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraAt, dogOutline, type Free, frameFor, lens, limitTurn, project, type Size, signSpot, target, turned, vehicleOutline } from './framing';
import { beds, parking, yard } from './plan';

const whole = ({ width, height }: Size): Free => ({ left: 0, top: 0, right: width, bottom: height });
const desktop = { width: 1280, height: 656 };
const wide = { width: 2560, height: 1200 };
const phone = { width: 390, height: 730 };
const views: [string, Size, Free][] = [
  ['a small desktop', desktop, whole(desktop)],
  ['a small desktop with cards', desktop, { ...whole(desktop), left: 392 }],
  ['a wide desktop with cards', wide, { ...whole(wide), left: 392 }],
  ['a phone', phone, whole(phone)],
  ['a phone with cards', phone, { ...whole(phone), bottom: 330 }],
];
const { x, z } = yard.half;
const wall: [number, number, number][] = [[-x, 0, z], [x, 0, z], [-x, 2, -z], [x, 2, -z]];

describe.each(views)('the yard on %s', (_, size, free) => {
  const frame = frameFor(size, free);

  it('is in the free part and fills it', () => {
    const spots = wall.map((corner) => project(frame, size, corner));
    const [left, right] = [Math.min(...spots.map((s) => s[0])), Math.max(...spots.map((s) => s[0]))];
    const [top, bottom] = [Math.min(...spots.map((s) => s[1])), Math.max(...spots.map((s) => s[1]))];
    expect(left).toBeGreaterThanOrEqual(free.left);
    expect(right).toBeLessThanOrEqual(free.right);
    expect(top).toBeGreaterThanOrEqual(free.top);
    expect(bottom).toBeLessThanOrEqual(free.bottom);
    expect(Math.max((right - left) / (free.right - free.left), (bottom - top) / (free.bottom - free.top))).toBeGreaterThan(0.7);
  });

  it('is found on the screen where three.js draws it', () => {
    const camera = new PerspectiveCamera(lens, size.width / size.height, 1, 1000);
    const far = turned(frame, { around: 20, above: -5 });
    camera.position.set(...cameraAt(far));
    camera.lookAt(...target);
    camera.setViewOffset(size.width, size.height, -far.shift[0], -far.shift[1], size.width, size.height);
    camera.updateMatrixWorld();
    for (const point of wall) {
      const drawn = new Vector3(...point).project(camera);
      const [sx, sy] = project(far, size, point);
      expect(sx).toBeCloseTo(((drawn.x + 1) / 2) * size.width, 3);
      expect(sy).toBeCloseTo(((1 - drawn.y) / 2) * size.height, 3);
    }
  });

  it('shows every place, however the player turns the view', () => {
    for (const around of [-90, 0, 90]) {
      for (const above of [-90, 0, 90]) {
        const now = turned(frame, limitTurn({ around, above }));
        for (const place of parking) {
          for (const [sx, sy] of vehicleOutline(now, size, place).outline) {
            expect(sx).toBeGreaterThan(free.left - 60);
            expect(sx).toBeLessThan(free.right + 60);
            expect(sy).toBeGreaterThan(free.top);
            expect(sy).toBeLessThan(free.bottom + 60);
          }
        }
      }
    }
  });
});

it('makes the dog large enough for a finger, and puts the signs in front of their rows', () => {
  for (const [, size, free] of views) {
    const frame = frameFor(size, free);
    for (const bed of Object.values(beds)) {
      const xs = dogOutline(frame, size, bed).outline.map((s) => s[0]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(36);
    }
    const [trucks, vans] = [signSpot(frame, size, 'truck'), signSpot(frame, size, 'van')];
    expect(vans[0] - trucks[0]).toBeGreaterThan(80); // a sign is about 75 pixels wide
    expect(trucks[0]).toBeGreaterThan(free.left);
    expect(vans[0]).toBeLessThan(free.right);
  }
});

it('gives vehicles an outline without dents that holds all their corners', () => {
  const { outline, name } = vehicleOutline(frameFor(desktop, whole(desktop)), desktop, parking[0]!);
  expect(outline.length).toBeGreaterThanOrEqual(5);
  const turns = outline.map((a, i) => {
    const [b, c] = [outline[(i + 1) % outline.length]!, outline[(i + 2) % outline.length]!];
    return Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]));
  });
  expect(new Set(turns).size).toBe(1);
  expect(name[1]).toBeLessThan(Math.max(...outline.map((s) => s[1])));
});

it('turns only a little', () => {
  expect(limitTurn({ around: 5, above: 3 })).toEqual({ around: 5, above: 3 });
  const most = limitTurn({ around: 500, above: -500 });
  expect(most.around).toBeLessThan(30);
  expect(most.above).toBeGreaterThan(-10);
});
