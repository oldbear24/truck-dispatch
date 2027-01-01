import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { carrierModels } from '../garage/carriers/look';
import { buildCarrier } from '../garage/carriers/build';
import { plainLook } from '../garage/carriers/look';
import { firstSeat, freeSide, Ride, type Seat, viewFrom } from './seat';

const inside = (...of: Parameters<typeof firstSeat>): Seat => ({ ...firstSeat(...of), place: 'inside' });

const flat = () => 0;
// It drives to the north, which is against Z.
const north = new Matrix4().makeRotationY(Math.PI / 2).setPosition(100, 5, 200);

describe('a seat on an own train, plane or boat', () => {
  it('looks ahead from inside, and to the left when one turns the head to the left', () => {
    const seat = inside(1, 'train');
    const { eye, towards } = viewFrom(seat, north, 0, flat);
    expect(eye.z).toBeLessThan(200 - 7);
    expect(eye.y).toBeCloseTo(5 + 3.16);
    expect(towards.z).toBeLessThan(-0.98);
    expect(viewFrom({ ...seat, turn: 90 }, north, 0, flat).towards.x).toBeCloseTo(-1, 1);
    expect(viewFrom({ ...seat, tilt: 30 }, north, 0, flat).towards.y).toBeGreaterThan(0.4);
  });
  it('is inside of each model, below its roof and behind its window', () => {
    for (const kind of ['train', 'plane', 'boat'] as const) for (const model of carrierModels[kind]) {
      const { body } = buildCarrier({ ...plainLook[kind], model });
      const { eye } = viewFrom(inside(1, kind, model), new Matrix4(), 0, flat);
      // Something is above the eyes and something in front of them.
      let [above, front] = [0, 0];
      for (let i = 0; i < body.position.length; i += 3) {
        const [x, y, z] = [body.position[i]!, body.position[i + 1]!, body.position[i + 2]!];
        if (Math.abs(x - eye.x) < 1.6 && Math.abs(z - eye.z) < 2.4 && y > eye.y && y < eye.y + 2.2) above++;
        if (x > eye.x + 0.2 && x < eye.x + 3.2 && Math.abs(z - eye.z) < 2.6 && Math.abs(y - eye.y) < 1.4) front++;
      }
      expect(above, `${model}: the roof`).toBeGreaterThan(0);
      expect(front, `${model}: the window`).toBeGreaterThan(0);
    }
  });
  it('goes up with the bridge of a boat', () => expect(viewFrom(inside(1, 'boat'), north, 2.6, flat).eye.y - viewFrom(inside(1, 'boat'), north, 0, flat).eye.y).toBeCloseTo(2.6));
  it('begins outside behind it, and is never below the land', () => {
    const seat = firstSeat(1, 'train');
    expect(seat.place).toBe('outside');
    const { eye, towards } = viewFrom(seat, north, 0, flat);
    expect(eye.z).toBeGreaterThan(200 + 20);
    expect(new Vector3(100, 8, 200).sub(eye).normalize().dot(towards)).toBeCloseTo(1);
    expect(viewFrom({ ...seat, zoom: 2 }, north, 0, flat).eye.distanceTo(new Vector3(100, 8, 200))).toBeCloseTo(23);
    expect(viewFrom(seat, north, 0, () => 60).eye.y).toBeCloseTo(61.8);
  });
});

describe('the first place of somebody who rides along', () => {
  it('is on the side without the cranes', () => {
    const seat = firstSeat(1, 'train');
    for (const x of [70, 130]) {
      const side = freeSide(seat, north, { x, z: 200 });
      const { eye } = viewFrom(seat, north, 0, flat, side);
      // The train is at 100.
      expect(Math.sign(eye.x - 100)).toBe(-Math.sign(x - 100));
    }
    expect(freeSide(seat, north, null)).toBe(1);
  });
});

describe('the way of a ride', () => {
  it('has no jerks, and follows', () => {
    const ride = new Ride();
    ride.smooth({ turn: 0, y: 10, up: 0, lean: 0 }, 0.016);
    const first = ride.smooth({ turn: 0.3, y: 11, up: 0.02, lean: 0 }, 0.016);
    expect(first.turn).toBeLessThan(0.05);
    expect(first.y).toBeLessThan(10.2);
    let last = first;
    for (let i = 0; i < 200; i++) last = ride.smooth({ turn: 0.3, y: 11, up: 0.02, lean: 0 }, 0.016);
    expect(last.turn).toBeCloseTo(0.3, 2);
    expect(last.y).toBeCloseTo(11, 2);
  });
  it('turns the short way, and at once after a stop', () => {
    const ride = new Ride();
    ride.smooth({ turn: 3.1, y: 0, up: 0, lean: 0 }, 0.016);
    expect(ride.smooth({ turn: -3.1, y: 0, up: 0, lean: 0 }, 0.016).turn).toBeGreaterThan(3.1);
    expect(ride.smooth({ turn: 1, y: 0, up: 0, lean: 0 }, 0.016).turn).toBe(1);
  });
});
