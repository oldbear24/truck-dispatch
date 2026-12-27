import type { Group } from 'three';
import { Builder } from './kit';
import { lampPost, matt, tree } from './props';

/** A place beside the road for looking at one truck. */
export function createLayby(): Group {
  const b = new Builder();
  b.rod(650, 0.2, [0, -0.3, 0], 'y', '#7a9858', matt, 64);
  b.rod(11.4, 0.5, [0, -0.36, 0], 'y', '#c3c9cd', matt, 40);
  b.rod(11, 0.5, [0, -0.25, 0], 'y', '#5d666f', matt, 40);
  for (const z of [2.1, -2.1]) b.box([14.4, 0.014, 0.16], [0, 0.002, z], '#f4f6f7', matt);
  b.box([0.16, 0.014, 4.36], [-7.2, 0.002, 0], '#f4f6f7', matt);
  lampPost(b, [-4.5, 0, -8.2], 0);
  lampPost(b, [6.8, 0, -6.8], -25);
  const trees: [number, number, number][] = [
    [-27, -19, 2], [-14, -30, 2.4], [2, -32, 2], [16, -29, 2.3], [31, -13, 1.9], [-33, -4, 2.1], [-34, -30, 2.7], [30, -34, 2.6], [-29, 19, 2], [30, 14, 1.8],
    [-5, -44, 2.8], [13, -46, 2.6], [-20, 33, 2.3], [38, 4, 2.4], [4, 34, 2.1], [-46, 8, 2.6], [47, -16, 2.7], [21, 31, 2.2],
  ];
  trees.forEach(([x, z, size], i) => tree(b, [x, -0.1, z], size, i));
  for (const [i, [x, z]] of ([[-13.5, -4], [-12.8, 5.2], [13.2, -6.2], [12.8, 6], [1, -13.6]] as const).entries()) {
    b.ball([2, 1.5, 1.7], [x, 0.2, z], i % 2 ? '#74a84f' : '#5f9a4c', matt, i * 50);
  }
  return b.build('layby');
}
