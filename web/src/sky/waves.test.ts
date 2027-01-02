import { describe, expect, it } from 'vitest';
import { swingOf, waterAt, waveHeight, wavesFor } from './waves';

const ship = { long: 118, wide: 18 };
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
const over = (of: (seconds: number) => number) => Array.from({ length: 1200 }, (_, i) => of(i * 0.5));

describe('the waves', () => {
  it('are as high as the wind makes them', () => {
    expect(waveHeight(5)).toBeLessThan(0.25);
    expect(waveHeight(45)).toBeGreaterThan(1);
    expect(waveHeight(45)).toBeLessThan(2);
    expect(waveHeight(100)).toBeGreaterThan(4);
    expect(waveHeight(400)).toBeLessThan(5.5);
    for (const kmh of [10, 45, 100]) {
      const waves = wavesFor({ from: 270, kmh });
      const seen = spread(over((s) => waterAt(waves, 40, 90, s)));
      expect(seen, `${kmh} km/h`).toBeGreaterThan(waveHeight(kmh) * 0.6);
      expect(seen, `${kmh} km/h`).toBeLessThan(waveHeight(kmh) * 1.7);
    }
  });
  it('go with the wind', () => {
    for (const from of [0, 90, 200, 270]) {
      const [first] = wavesFor({ from, kmh: 60 });
      const to = ((from + 180) * Math.PI) / 180;
      expect(first!.x).toBeCloseTo(Math.sin(to));
      expect(first!.z).toBeCloseTo(-Math.cos(to));
    }
  });
  it('do not jump, neither from place to place nor in time', () => {
    const waves = wavesFor({ from: 250, kmh: 100 });
    for (let i = 0; i < 400; i++) {
      expect(Math.abs(waterAt(waves, i, 7, 3) - waterAt(waves, i + 1, 7, 3))).toBeLessThan(0.6);
      expect(Math.abs(waterAt(waves, 5, 7, i / 30) - waterAt(waves, 5, 7, (i + 1) / 30))).toBeLessThan(0.25);
    }
  });
});

describe('a ship in the waves', () => {
  const most = (kmh: number, ahead: readonly [number, number], loaded = 0.5) => {
    const waves = wavesFor({ from: 270, kmh });
    const all = over(() => 0).map((_, i) => swingOf(waves, { x: 0, z: 0 }, ahead, ship, i * 0.5, loaded));
    return { up: spread(all.map((s) => s.up)), pitch: spread(all.map((s) => s.pitch)) * 57.3, roll: spread(all.map((s) => s.roll)) * 57.3 };
  };
  it('lies calm in a light wind, and never so that somebody has to be afraid', () => {
    const light = most(12, [1, 0]);
    expect(light.pitch).toBeLessThan(0.5);
    for (const ahead of [[1, 0], [0, 1], [0.7, 0.7]] as const) {
      const storm = most(110, ahead);
      expect(storm.pitch).toBeLessThan(12);
      expect(storm.roll).toBeLessThan(24);
    }
  });
  it('goes up and down more with the waves from ahead, and to the sides with waves from there', () => {
    const [into, across] = [most(80, [-1, 0]), most(80, [0, 1])];
    expect(into.pitch).toBeGreaterThan(across.pitch);
    expect(across.roll).toBeGreaterThan(into.roll);
  });
  it('is calmer with freight', () => {
    expect(most(80, [1, 0], 1).up).toBeLessThan(most(80, [1, 0], 0).up);
  });
});
