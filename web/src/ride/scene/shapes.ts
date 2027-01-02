import { BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, PlaneGeometry } from 'three';
import type { Thing } from '../pieces';

// The shapes of everything that stands beside the road many times. Most are 1 metre wide, high and deep, and are made larger for each
// place. They stand on the ground, look along X, and have no more corners than one can see in passing.

/** Joins simple shapes into one with a colour for each. */
export function join(parts: [shape: BufferGeometry, colour: string][]): BufferGeometry {
  const [position, color, uv]: [number[], number[], number[]] = [[], [], []];
  for (const [given, colour] of parts) {
    const shape = given.index ? given.toNonIndexed() : given;
    const { r, g, b } = new Color(colour);
    const [at, map] = [shape.getAttribute('position'), shape.getAttribute('uv')];
    for (let i = 0; i < at.count; i++) {
      position.push(at.getX(i), at.getY(i), at.getZ(i));
      color.push(r, g, b);
      uv.push(map?.getX(i) ?? 0, map?.getY(i) ?? 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return geometry;
}

const box = (x: number, y: number, z: number, [ax, ay, az]: [number, number, number]) => new BoxGeometry(x, y, z).translate(ax, ay + y / 2, az);
/** A box whose upper side is shorter and narrower than the lower one. */
export function tapered(long: number, top: number, high: number, wide: number, narrow: number, at: [number, number, number]): BufferGeometry {
  const shape = box(1, high, 1, [0, 0, 0]);
  const position = shape.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const isTop = position.getY(i) > high / 2;
    position.setX(i, position.getX(i) * (isTop ? top : long));
    position.setZ(i, position.getZ(i) * (isTop ? narrow : wide));
  }
  return shape.translate(...at);
}
const trunk = (radius: number, height: number) => new CylinderGeometry(radius * 0.7, radius, height, 3, 1, true).translate(0, height / 2, 0);
const cone = (radius: number, height: number, from: number, sides: number) => new ConeGeometry(radius, height, sides, 1, true).translate(0, from + height / 2, 0);
const white = '#ffffff';
const bark = '#8a7a6a';

type Part = [shape: BufferGeometry, colour: string];
export const cow = (): Part[] => [[box(1.7, 0.75, 0.62, [0, 0.72, 0]), '#f0ebe2'], [box(0.6, 0.5, 0.64, [-0.2, 0.96, 0]), '#5a4032'], [box(0.42, 0.34, 0.3, [1.12, 1.2, 0]), '#5a4032'], [box(0.14, 0.2, 0.26, [1.38, 1.18, 0]), '#e3b7a0'], ...[0.62, -0.62].flatMap((x) => [0.2, -0.2].map((z): Part => [box(0.14, 0.74, 0.14, [x, 0, z]), '#f0ebe2']))];

/** Four walls with windows. The lower side of the texture is on the ground. */
function walls(): BufferGeometry {
  const corners = [[0.5, 0.5], [0.5, -0.5], [-0.5, -0.5], [-0.5, 0.5]] as const;
  const [position, uv, along]: [number[], number[], number[]] = [[], [], []];
  corners.forEach(([x, z], i) => {
    const [nx, nz] = corners[(i + 1) % 4]!;
    position.push(x, 0, z, nx, 0, nz, nx, 1, nz, x, 0, z, nx, 1, nz, x, 1, z);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    along.push(...Array<number>(6).fill(i % 2)); // its length is the depth of the house, or the width
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(position.map(() => 1), 3));
  geometry.setAttribute('along', new Float32BufferAttribute(along, 1));
  return geometry;
}

/** A gable roof of one metre, which stands on walls of this height. */
function gable(high: number, from = 0): BufferGeometry {
  const [x, z, y] = [0.505, 0.55, from + high];
  const [a, b, c, d, e, f] = [[-x, from - 0.03, z], [x, from - 0.03, z], [x, from - 0.03, -z], [-x, from - 0.03, -z], [-x, y, 0], [x, y, 0]] as const;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([a, b, f, a, f, e, c, d, e, c, e, f, b, c, f, d, a, e].flat(), 3));
  return geometry;
}

/** A tree without leaves. */
function bare(branches: number): BufferGeometry {
  const parts: [BufferGeometry, string][] = [[trunk(0.045, 0.75), white]];
  for (let i = 0; i < branches; i++) {
    parts.push([new CylinderGeometry(0.006, 0.02, 0.5, 3, 1, true).translate(0, 0.25, 0).rotateZ(-0.7 - (i % 2) * 0.25).rotateY((i * Math.PI * 2) / branches).translate(0, 0.36 + (i % 3) * 0.14, 0), white]);
  }
  return join(parts);
}

export type Shape = Exclude<Thing, 'spot' | 'wagon'> | 'roof' | 'flatRoof' | 'car' | 'pool' | 'beam';

/** The shape of a thing from near by, and a simpler one from further away. */
export function createShape(shape: Shape, isNear: boolean, isBare: boolean): BufferGeometry {
  switch (shape) {
    case 'fir': return isNear
      ? join([[trunk(0.05, 0.2), bark], [cone(0.5, 0.5, 0.14, 6), '#d5dccf'], [cone(0.34, 0.56, 0.44, 5), white]])
      : join([[cone(0.45, 0.9, 0.1, 5), '#eef2ea']]);
    case 'leafy': return isBare ? bare(isNear ? 5 : 2) : isNear
      ? join([[trunk(0.05, 0.4), bark], [new IcosahedronGeometry(0.5, 0).scale(1, 0.72, 0.95).translate(0, 0.56, 0), '#e3e8dc'], [cone(0.36, 0.42, 0.66, 5).translate(0.06, 0, -0.04), white]])
      : join([[new CylinderGeometry(0.5, 0.36, 0.4, 5, 1, true).translate(0, 0.35, 0), '#dfe5d8'], [cone(0.5, 0.42, 0.55, 5), white]]);
    case 'bush': return join([[new IcosahedronGeometry(0.5, 0).scale(1, 1, 1).rotateZ(0.3).translate(0, 0.3, 0), white]]);
    case 'house': case 'shop': case 'block': return walls();
    case 'roof': return join([[gable(1), white]]);
    case 'flatRoof': return join([[box(1.02, 0.5, 1.02, [0, -0.1, 0]), white]]);
    case 'column': return join([[box(1, 0.12, 1, [0, 0, 0]), '#b9b6ad'], [new CylinderGeometry(0.12, 0.16, 0.66, 6).translate(0, 0.45, 0), '#c9c5ba'], [new IcosahedronGeometry(0.17, 0).scale(1, 1.1, 1).translate(0, 0.88, 0), '#6f8f82']]);
    case 'chimney': return join([
      [new CylinderGeometry(0.34, 0.5, 1, 7, 1, true).translate(0, 0.5, 0), '#c9c4ba'], ...[0.72, 0.88].map((y): [BufferGeometry, string] => [new CylinderGeometry(0.375, 0.39, 0.07, 7, 1, true).translate(0, y, 0), '#b8432f']),
    ]);
    case 'silo': return join(([[-6, 0, 4, 17], [1.5, -2, 3.4, 14], [8, 1, 3.4, 14]] as const).flatMap(([x, z, r, high]): [BufferGeometry, string][] => [
      [new CylinderGeometry(r, r, high, 8, 1, true).translate(x, high / 2, z), white], [new ConeGeometry(r * 1.03, 2.2, 8, 1, true).translate(x, high + 1.1, z), '#aab4bb'],
    ]).concat([[box(16, 0.8, 1.2, [1, 17.4, 0]), '#7d8b97']]));
    // A crane for containers. Its arm reaches out over the water, along X.
    case 'crane': return join([
      ...[[-6, -7], [-6, 7], [6, -7], [6, 7]].map(([x, z]): [BufferGeometry, string] => [box(1, 26, 1, [x!, 0, z!]), white]), ...[-7, 7].map((z): [BufferGeometry, string] => [box(13, 1, 0.9, [0, 13, z]), white]),
      ...[-6, 6].map((x): [BufferGeometry, string] => [box(0.9, 1, 14, [x, 25, 0]), white]), [box(56, 1.5, 2.6, [14, 26, 0]), white], [box(7, 3.4, 4, [-7, 27.5, 0]), '#e8ecef'], [box(1, 12, 1, [6, 27, 0]), white],
      [box(29, 0.4, 0.4, [0, 0, 0]).rotateZ(-0.38).translate(20, 32.8, 0), '#5b646d'], [box(2.4, 2.4, 2.2, [26, 23.4, 0]), '#dfe6ec'],
    ]);
    case 'containers': return join(([[0, 0, '#b5382c'], [0, 2.6, '#2f6fb8'], [0, 5.2, '#d98a1f'], [2.7, 0, '#3f7f74'], [2.7, 2.6, '#c9ced2'], [-2.7, 0, '#7a4f3e'], [-2.7, 2.6, '#1f8a8c'], [-2.7, 5.2, '#b5382c']] as const)
      .map(([z, y, colour]): [BufferGeometry, string] => [box(12.2, 2.55, 2.45, [0, y, z]), colour]));
    // The tower over a coal mine, with the wheels for the ropes on top
    case 'winding': return join([
      [box(22, 10, 14, [-14, 0, 0]), '#a5604a'], [box(23, 0.8, 15, [-14, 10, 0]), '#6c5c58'], ...[-3, 3].flatMap((z): [BufferGeometry, string][] => [[box(1, 34, 1, [0, 0, z]), white], [box(1, 38, 1, [0, 0, 0]).rotateZ(0.42).translate(15.5, 0, z), white], [box(1, 1, 1, [0, 20, z]), white]]),
      ...[12, 23, 33].map((y): [BufferGeometry, string] => [box(1, 1, 7, [0, y, 0]), white]), ...[-1.7, 1.7].map((z): [BufferGeometry, string] => [new CylinderGeometry(4, 4, 0.7, 10).rotateX(Math.PI / 2).translate(0, 37, z), '#39424b']),
    ]);
    case 'hall': return join([[box(1, 0.9, 1, [0, 0, 0]), white], [box(1.004, 0.1, 1.004, [0, 0.9, 0]), '#7d8b97'], [box(0.12, 0.45, 1.01, [-0.25, 0, 0]), '#8996a1'], [box(0.12, 0.45, 1.01, [0.1, 0, 0]), '#8996a1']]);
    case 'church': return join([
      [box(0.6, 0.45, 0.8, [-0.2, 0, 0]), white], [gable(0.42).scale(0.6, 1, 0.8).translate(-0.2, 0.45, 0), '#a9604c'], [box(0.34, 0.95, 0.34, [0.27, 0, 0]), white],
      [new ConeGeometry(0.27, 0.62, 4, 1, true).rotateY(Math.PI / 4).translate(0.27, 1.26, 0), '#56707a'],
    ]);
    // A wooden hut on a foot of stone. Its roof is light from the sun of many years.
    case 'hut': return join([
      [box(0.92, 0.16, 0.8, [0, -0.06, 0]), '#d8d6d2'], [box(0.86, 0.5, 0.74, [0, 0.1, 0]), white], [gable(0.4).scale(0.86, 1, 0.74).translate(0, 0.58, 0), white], [gable(0.43).scale(1, 1, 0.93).translate(0, 0.6, 0), '#b7aa9c'],
      [box(0.13, 0.32, 0.02, [0.1, 0.1, 0.375]), '#5d4a3c'], ...[-0.22, 0.31].map((x): Part => [box(0.12, 0.13, 0.02, [x, 0.3, 0.375]), '#e8eef0']),
    ]);
    // Two poles from post to post
    case 'fence': return join([[box(0.045, 1.15, 0.14, [-0.5, -0.15, 0]), white], ...[0.42, 0.78].map((y): Part => [box(1.02, 0.1, 0.07, [0, y, 0.05]), '#e9e0d2'])]);
    case 'haystack': return join([[new CylinderGeometry(0.34, 0.5, 0.6, 7, 1, true).translate(0, 0.3, 0), white], [cone(0.4, 0.42, 0.55, 7), '#f1e6c4']]);
    case 'cow': return join(cow());
    case 'flowers': return join([[0, 0.05], [0.34, 0.2], [-0.3, 0.28], [0.1, -0.36], [-0.4, -0.16], [0.42, -0.24], [-0.08, 0.42]].map(([x, z], i): Part => [new ConeGeometry(0.055, 0.16, 4, 1, true).rotateX(Math.PI).translate(x!, 0.3 + 0.03 * (i % 3), z!), white]));
    case 'rock': return join([[new IcosahedronGeometry(0.5, 0).rotateZ(0.4).scale(1, 1, 1).translate(0, 0.3, 0), white], [new IcosahedronGeometry(0.26, 0).rotateX(0.6).translate(0.48, 0.12, 0.24), '#e6e4e0']]);
    case 'post': return join([[box(0.12, 1.05, 0.14, [0, 0, 0]), white], [box(0.125, 0.2, 0.145, [0, 0.72, 0]), '#23292f']]);
    case 'lamp': return join([[trunk(0.12, 7.6), '#8b959d'], [box(0.12, 0.1, 2.2, [0, 7.5, -1]), '#8b959d'], [box(0.3, 0.14, 0.9, [0, 7.42, -2]), '#4a535b']]);
    case 'car': return join([
      [box(4.2, 0.36, 1.74, [0, 0.3, 0]), white], [tapered(4.16, 3.7, 0.3, 1.74, 1.6, [0, 0.66, 0]), white], [tapered(2.7, 1.6, 0.46, 1.56, 1.3, [-0.3, 0.96, 0]), '#2c3a47'], [tapered(1.66, 1.5, 0.06, 1.34, 1.24, [-0.3, 1.42, 0]), white],
      ...[-1.28, 1.3].flatMap((x): [BufferGeometry, string][] => [
        [new CylinderGeometry(0.34, 0.34, 1.78, 10).rotateX(Math.PI / 2).translate(x, 0.34, 0), '#1d2125'], [new CylinderGeometry(0.19, 0.19, 1.8, 6).rotateX(Math.PI / 2).translate(x, 0.34, 0), '#aab2b8'],
      ]),
      [box(0.04, 0.14, 1.5, [2.09, 0.7, 0]), '#f3f1e4'], [box(0.04, 0.13, 1.5, [-2.09, 0.72, 0]), '#a3261d'],
    ]);
    // The light in front of a car on the road
    case 'beam': return new PlaneGeometry(17, 6.5).rotateX(-Math.PI / 2).translate(10.6, 0.09, 0);
    // The light of a lamp on the ground
    case 'pool': return new PlaneGeometry(17, 17).rotateX(-Math.PI / 2).translate(0, 0.07, -2);
  }
}
