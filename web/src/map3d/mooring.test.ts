import { describe, expect, it } from 'vitest';
import { floatOf } from './ownTrains';
import { headStart, metersTo, Mooring } from './mooring';

// A river that flows to the east and turns a little to the south. The quay is on its northern side, 300 m from the stop.
const at = (m: number) => ({ x: m, z: m < 600 ? 0 : (m - 600) * 0.3 });
const quay = { x: 300, z: -40, turn: 0 };
const mooring = new Mooring(at, 5000, quay);

describe('a train at its terminal', () => {
  it('stands with its middle below the cranes, and is where it should be when it is far away', () => {
    expect(metersTo(at, 5000, { x: 402, z: -9 })).toBe(400);
    expect(345 / 2 + headStart(400, 345, 0)).toBe(400);
    expect(headStart(400, 345, 2500)).toBe(0);
  });
  it('needs no head start when the cranes are beside it anyway', () => expect(headStart(120, 345, 0)).toBe(0));
  it('never goes back while it loses its head start', () => {
    for (let gone = 0; gone < 2500; gone += 20) expect(20 + headStart(600, 200, gone + 20) - headStart(600, 200, gone)).toBeGreaterThan(8);
  });
});

describe('the depth of a boat', () => {
  it('grows with its freight, and the line between red and the other paint is at the water when it is full', () => {
    // That line is 25 cm above the keel line of the model.
    expect(floatOf(0)).toBeGreaterThan(floatOf(20));
    expect(floatOf(60) + 0.25).toBeLessThan(0);
    expect(floatOf(60) + 0.25).toBeGreaterThan(-0.3);
  });
});

describe('a boat at its quay', () => {
  it('lies along the edge, and does not touch it', () => {
    const { x, z, turn } = mooring.poseOf(0);
    expect(x).toBeCloseTo(300, 0);
    // The boat is 9.5 m wide.
    expect(z - quay.z).toBeGreaterThan(4.75);
    expect(z - quay.z).toBeLessThan(8);
    expect(turn).toBeCloseTo(0);
  });
  it('has room for another one beside it', () => {
    expect(mooring.poseOf(0, 1).z - mooring.poseOf(0).z).toBeGreaterThan(9.5);
  });
  it('comes to the middle of the river without a jump, and never goes back', () => {
    let last = mooring.poseOf(0);
    for (let m = 10; m < 920; m += 10) {
      const now = mooring.poseOf(m);
      expect(now.x).toBeGreaterThan(last.x);
      expect(Math.hypot(now.x - last.x, now.z - last.z)).toBeLessThan(14);
      expect(Math.abs(now.turn - last.turn)).toBeLessThan(0.09);
      last = now;
    }
    expect(mooring.isNear(919)).toBe(true);
    expect(mooring.isNear(921)).toBe(false);
    const there = mooring.poseOf(920);
    expect(Math.hypot(there.x - at(920).x, there.z - at(920).z)).toBeLessThan(1);
  });
  it('points away from the stop also where the edge is counted the other way', () => {
    // The quay is on the southern side, so its front looks to the north.
    expect(Math.cos(new Mooring(at, 5000, { x: 300, z: 40, turn: Math.PI }).poseOf(0).turn)).toBeCloseTo(1);
  });
});
