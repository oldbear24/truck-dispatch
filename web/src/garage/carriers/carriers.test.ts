import { describe, expect, it } from 'vitest';
import { careAt } from '../catalogue/maintenance';
import { buildCarrier } from './build';
import { extrasOf } from './extras';
import { type CarrierKind, carrierParts, heldOn, inkAt, inkOn, onDeck, plainLook } from './look';
import { wornAs } from './worn';

const kinds = Object.keys(plainLook) as CarrierKind[];
const sizes = { train: [18.5, 19.5, 6.5, 3.4], plane: [19.5, 21, 8, 28], boat: [80, 84, 11, 11] } as const;

describe.each(kinds)('the model of a %s', (kind) => {
  const [full, small] = [buildCarrier(plainLook[kind]), buildCarrier(plainLook[kind], true)];
  const box = (positions: readonly number[]) => [0, 1, 2].map((axis) => { const v = positions.filter((_, i) => i % 3 === axis); return [v.reduce((a, b) => Math.min(a, b), Infinity), v.reduce((a, b) => Math.max(a, b), -Infinity)] as const; }) as [readonly [number, number], readonly [number, number], readonly [number, number]];

  it('has its real size and stands on the ground or in the water', () => {
    const [x, y, z] = box(full.body.position);
    const [from, to, high, wide] = sizes[kind];
    expect(x[1] - x[0]).toBeGreaterThan(from);
    expect(x[1] - x[0]).toBeLessThan(to);
    expect(y[1]).toBeLessThan(high);
    expect(z[1] - z[0]).toBeLessThan(wide);
    if (kind === 'boat') expect(y[0]).toBeLessThan(0);
    else expect(Math.abs(y[0])).toBeLessThan(0.15);
  });

  it('is small enough for the page, and much smaller for the map', () => {
    expect(full.body.index.length / 3).toBeLessThan(26_000);
    expect(small.body.index.length / 3).toBeLessThan(7000);
    expect(small.arts).toHaveLength(0);
  });

  it('shows each of its parts, and every part has a mark', () => {
    const shown = new Set([full.body, full.inner].flatMap(({ care }) => Array.from({ length: care.length / 4 }, (_, i) => careAt(care[i * 4]!)?.part)));
    for (const part of Object.values(carrierParts[kind])) {
      expect(shown, part).toContain(part);
      expect(full.anchors.has(`0:${part}`), part).toBe(true);
    }
    // Two parts of one kind never share a place in the material.
    expect(new Set(Object.values(carrierParts[kind])).size).toBe(Object.keys(carrierParts[kind]).length);
  });

  it('turns its outside to the one who looks at it', () => {
    // On a closed shape, the corners add up to its volume. Inside out it would be negative.
    for (const kit of [full, small]) {
      const { position: p, index } = kit.body;
      let volume = 0;
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => p.slice(index[i + k]! * 3, index[i + k]! * 3 + 3)) as [number[], number[], number[]];
        volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
      }
      expect(volume).toBeGreaterThan({ train: 100, plane: 60, boat: 500 }[kind]);
    }
  });

  it('has nothing broken in its shape', () => {
    for (const { position, normal } of [full.body, small.body, full.glass]) for (const v of [...position, ...normal]) if (!Number.isFinite(v)) throw new Error('a corner is not a number');
  });
});

describe('a carrier', () => {
  it('tells its wear to the material of the trucks', () => {
    expect(wornAs({ ...plainLook.plane, condition: { left: 40, flaps: 80, unknown: 3 }, dirt: 0.5 })).toEqual({ model: 'bozena', dirt: 0.5, condition: { engine: 40, suspension: 80 } });
  });
  it('flies without its wheels', () => {
    const lowest = (isFlying: boolean) => buildCarrier(plainLook.plane, false, isFlying).body.position.filter((_, i) => i % 3 === 1).reduce((a, b) => Math.min(a, b), Infinity);
    expect(lowest(false)).toBeLessThan(0.1);
    expect(lowest(true)).toBeGreaterThan(0.5);
  });
  it('shows what is on board a boat, and with very much freight each kind in its share', () => {
    const corners = (loads: string[]) => buildCarrier({ ...plainLook.boat, loads }).body.position.length;
    expect(corners(['#ff0000', '#00ff00'])).toBeGreaterThan(corners([]));
    expect(heldOn(['a', 'b'])).toEqual(['a', 'b']);
    const many = heldOn([...Array(36).fill('coal'), ...Array(12).fill('salt')]);
    expect(many).toHaveLength(onDeck);
    expect(many.filter((l) => l === 'salt')).toHaveLength(6);
    expect(corners(many)).toBe(corners([...many, ...many]));
  });
  it('lifts the bridge of a boat over its containers, but not over an empty hold', () => {
    const top = (count: number) => buildCarrier({ ...plainLook.boat, loads: Array(count).fill('#ff0000') }).body.position.reduce((most, v, i) => (i % 3 === 1 ? Math.max(most, v) : most), -Infinity);
    expect(top(12)).toBeCloseTo(top(0));
    expect(top(13)).toBeGreaterThan(top(12) + 2);
    expect(top(24)).toBeCloseTo(top(13));
  });
  it('shows every extra that one can buy, and nothing for an unknown one', () => {
    const names = { train: ['lamps-long', 'horn-deep', 'sign-front', 'flags'], plane: ['nose-stripe', 'lights-bright', 'sign-nose', 'flag-tail'], boat: ['flag-stern', 'lamps-deck', 'horn-deep', 'sign-bow', 'flowers'] };
    for (const kind of kinds) {
      expect(extrasOf(kind).toSorted()).toEqual(names[kind].toSorted());
      const plain = buildCarrier(plainLook[kind]);
      const size = (kit: typeof plain) => kit.body.index.length + kit.pictures.index.length + kit.arts.length * 1000;
      for (const extra of names[kind]) {
        const kit = buildCarrier({ ...plainLook[kind], extras: [extra] });
        expect(size(kit) !== size(plain) || JSON.stringify(kit.arts) !== JSON.stringify(plain.arts), extra).toBe(true);
        expect(kit.coats[0]!.area, extra).toEqual(plain.coats[0]!.area);
      }
      expect(size(buildCarrier({ ...plainLook[kind], extras: ['unknown'] }))).toBe(size(plain));
      expect(buildCarrier({ ...plainLook[kind], extras: names[kind] }).body.index.length / 3).toBeLessThan(30_000);
    }
  });
  it('keeps the pattern of a boat in its place when it is loaded', () => {
    expect(buildCarrier({ ...plainLook.boat, loads: Array(24).fill('#ff0000') }).coats[0]!.area).toEqual(buildCarrier(plainLook.boat).coats[0]!.area);
  });
  it('writes so that one can read it on every colour', () => {
    expect([inkOn('#f4f6f7'), inkOn('#14181c'), inkOn('#ffd35a')]).toEqual(['#2b3640', '#ffffff', '#2b3640']);
    // The wave of this locomotive is red below its name, and the name would be red, too.
    const wave = { ...plainLook.train, main: '#f0f0ea', second: '#c9402f', scheme: 'wave' } as const;
    expect(inkAt(wave, 0, 1.5, 6, 0.6, wave.second)).not.toBe(wave.second);
    expect(inkAt(plainLook.train, 0, 1.5, 6, 0.6, plainLook.train.second)).toBe(plainLook.train.second);
  });
  it('has its first wagons behind a locomotive, and they touch it', () => {
    const back = (loads: string[]) => buildCarrier({ ...plainLook.train, loads }).body.position.reduce((least, v, i) => (i % 3 === 0 ? Math.min(least, v) : least), Infinity);
    expect(back(['#ff0000'])).toBeCloseTo(-9.75 - 16.2, 0);
    expect(back(Array(20).fill('#ff0000'))).toBeCloseTo(-9.75 - 4 * 16.2, 0);
  });
});
