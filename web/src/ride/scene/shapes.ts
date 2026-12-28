import { BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, PlaneGeometry } from 'three';
import type { Thing } from '../pieces';

// The shapes of everything that stands beside the road many times. Most are 1 metre wide, high and deep, and are made larger for each
// place. They stand on the ground, look along X, and have no more corners than one can see in passing.

/** Joins simple shapes into one with a colour for each. */
function join(parts: [shape: BufferGeometry, colour: string][]): BufferGeometry {
  const [position, color, uv]: [number[], number[], number[]] = [[], [], []];
  for (const [given, colour] of parts) {
    const shape = given.index ? given.toNonIndexed() : given;
    const { r, g, b } = new Color(colour);
    const [at, map] = [shape.getAttribute('position'), shape.getAttribute('uv')];
    for (let i = 0; i < at.count; i++) {
      position.push(at.getX(i), Math.max(0, at.getY(i)), at.getZ(i)); // the land hides nothing that is below it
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
function tapered(long: number, top: number, high: number, wide: number, narrow: number, at: [number, number, number]): BufferGeometry {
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

/** Four walls with windows. The lower side of the texture is on the ground. */
function walls(): BufferGeometry {
  const corners = [[0.5, 0.5], [0.5, -0.5], [-0.5, -0.5], [-0.5, 0.5]] as const;
  const [position, uv]: [number[], number[]] = [[], []];
  corners.forEach(([x, z], i) => {
    const [nx, nz] = corners[(i + 1) % 4]!;
    position.push(x, 0, z, nx, 0, nz, nx, 1, nz, x, 0, z, nx, 1, nz, x, 1, z);
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return geometry;
}

/** A gable roof over walls of one metre. It is as high as told, compared with the house. */
function gable(high: number, from = 1): BufferGeometry {
  const [x, z, y] = [0.54, 0.58, from + high];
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

export type Shape = Thing | 'roof' | 'flatRoof' | 'car' | 'pool';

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
    case 'house': case 'block': return join([[walls(), white]]);
    case 'roof': return join([[gable(0.62), white]]);
    case 'flatRoof': return join([[box(1.03, 0.04, 1.03, [0, 0.99, 0]), white]]);
    case 'hall': return join([[box(1, 0.9, 1, [0, 0, 0]), white], [box(1.004, 0.1, 1.004, [0, 0.9, 0]), '#7d8b97'], [box(0.12, 0.45, 1.01, [-0.25, 0, 0]), '#8996a1'], [box(0.12, 0.45, 1.01, [0.1, 0, 0]), '#8996a1']]);
    case 'church': return join([
      [box(0.6, 0.45, 0.8, [-0.2, 0, 0]), white], [gable(0.42, 0).scale(0.6, 1, 0.8).translate(-0.2, 0.45, 0), '#a9604c'], [box(0.34, 0.95, 0.34, [0.27, 0, 0]), white],
      [new ConeGeometry(0.27, 0.62, 4, 1, true).rotateY(Math.PI / 4).translate(0.27, 1.26, 0), '#56707a'],
    ]);
    case 'post': return join([[box(0.12, 1.05, 0.14, [0, 0, 0]), white], [box(0.125, 0.2, 0.145, [0, 0.72, 0]), '#23292f']]);
    case 'lamp': return join([[trunk(0.12, 7.6), '#8b959d'], [box(0.12, 0.1, 2.2, [0, 7.5, -1]), '#8b959d'], [box(0.3, 0.14, 0.9, [0, 7.42, -2]), '#4a535b']]);
    case 'car': return join([
      [box(4.2, 0.36, 1.74, [0, 0.3, 0]), white], [tapered(4.16, 3.7, 0.3, 1.74, 1.6, [0, 0.66, 0]), white], [tapered(2.7, 1.6, 0.46, 1.56, 1.3, [-0.3, 0.96, 0]), '#2c3a47'], [tapered(1.66, 1.5, 0.06, 1.34, 1.24, [-0.3, 1.42, 0]), white],
      ...[-1.28, 1.3].flatMap((x): [BufferGeometry, string][] => [
        [new CylinderGeometry(0.34, 0.34, 1.78, 10).rotateX(Math.PI / 2).translate(x, 0.34, 0), '#1d2125'], [new CylinderGeometry(0.19, 0.19, 1.8, 6).rotateX(Math.PI / 2).translate(x, 0.34, 0), '#aab2b8'],
      ]),
      [box(0.04, 0.14, 1.5, [2.09, 0.7, 0]), '#f3f1e4'], [box(0.04, 0.13, 1.5, [-2.09, 0.72, 0]), '#a3261d'],
    ]);
    // The light of a lamp on the ground
    case 'pool': return new PlaneGeometry(17, 17).rotateX(-Math.PI / 2).translate(0, 0.07, -2);
  }
}
