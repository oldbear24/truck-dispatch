import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { flickering, floating } from './check';
import { buildService, isOld, serviceAxles, serviceBeacons, type ServiceKind, type ServiceLook } from './service';
import { corners, expectSound, piecesOf } from './testing';

const looks: Record<ServiceKind, ServiceLook> = {
  own: { kind: 'own', colours: ['#2f6fb8', '#ffd23c'], name: 'Helper', sign: 'Novak Transport' },
  neighbour: { kind: 'neighbour', colours: ['#5fa23f', '#f3e6c3'], sign: 'Green Wheels' },
  quick: { kind: 'quick' }, cheap: { kind: 'cheap' },
};

describe.each(Object.values(looks))('the service truck: $kind', (look) => {
  const kit = buildService(look);

  it('is sound, does not flicker, and nothing floats', () => {
    expectSound(kit, look.kind);
    expect(flickering(kit.body.build())).toEqual([]);
    expect(floating(piecesOf(kit)).map((box) => box.map((v) => Number(v.toFixed(2))).join(' '))).toEqual([]);
  });

  it('is as large as a real one', () => {
    const { min, max } = new Box3().setFromPoints(corners(kit));
    expect(max.x - min.x).toBeGreaterThan(6.4);
    expect(max.x - min.x).toBeLessThan(7.6);
    expect(max.y).toBeLessThan(3.4);
    expect(min.y).toBeGreaterThan(-0.02);
    expect(max.z - min.z).toBeLessThan(3.1); // with its mirrors
  });

  it('has few triangles, and far fewer from far away', () => {
    const count = (small: boolean) => buildService(look, small).body.index.length / 3;
    expect(count(false)).toBeLessThan(9000);
    expect(count(true)).toBeLessThan(2600);
  });

  it('has its beacons on its roof, and four wheels that turn', () => {
    const all = corners(kit);
    for (const [x, y, z] of serviceBeacons[isOld(look) ? 'old' : 'modern']) expect(all.some((c) => Math.hypot(c.x - x, c.y - y, c.z - z) < 0.3), `${x} ${y} ${z}`).toBe(true);
    expect(new Set(kit.wheels.map((w) => w.middle[0].toFixed(2)))).toEqual(new Set([serviceAxles.steer, serviceAxles.drive].map((x) => x.toFixed(2))));
  });
});

it('service trucks wear the colours of their company, and the hired ones their own', () => {
  expect(buildService(looks.own).coats[0]).toMatchObject({ main: '#2f6fb8', second: '#ffd23c' });
  expect(buildService({ ...looks.quick, colours: ['#000000', '#000000'] }).coats[0]!.main).not.toBe('#000000');
  const texts = (look: ServiceLook) => buildService(look).arts.flatMap(({ art }) => (art.kind === 'text' ? [art.text] : []));
  expect(texts(looks.own)).toEqual(expect.arrayContaining(['Novak Transport', 'Helper']));
  expect(texts(looks.cheap)).toContain('REPAIRS');
});
