import { Matrix4, type Mesh, Sphere, Vector3 } from 'three';
import type { DogPose } from '../dog';
import { Builder, type Vec } from './kit';
import { matt } from './props';

/** Larger than a real dog, because the yard is seen from far away. */
const size = 1.12;
const coat = '#d08a45';
const cream = '#fbf1de';
const brown = '#5a3420';
const nose = '#1d1a1a';
const legLength = 0.62;

/** The parts that move on their own. Each one is built around the point where it turns, and looks along X. */
const parts = {
  body(b: Builder) {
    b.ball([1.25, 0.6, 0.6], [0, 0, 0], coat, matt);
    b.ball([0.66, 0.66, 0.64], [0.36, 0.03, 0], coat, matt);
    b.ball([0.42, 0.52, 0.5], [0.52, -0.07, 0], cream, matt);
    b.place([0.6, 0.16, 0], { z: -58 }, () => b.rod(0.27, 0.1, [0, 0, 0], 'y', '#d6322a', { gloss: 0.4 }, 10)); // a red collar
  },
  head(b: Builder) {
    b.ball([0.56, 0.5, 0.52], [0.1, 0.12, 0], coat, matt);
    b.block([0.36, 0.22, 0.26], [0.4, -0.06, 0], cream, matt, 0.06);
    b.box([0.4, 0.05, 0.1], [0.2, 0.33, 0], cream, matt, { z: -12 }); // a stripe on his forehead
    b.ball([0.13, 0.12, 0.15], [0.59, 0.13, 0], nose, { gloss: 0.7 });
    for (const side of [1, -1]) {
      b.block([0.2, 0.36, 0.08], [-0.02, -0.06, side * 0.28], brown, matt, 0.04, { x: side * -18, z: 8 });
      b.ball([0.08, 0.1, 0.08], [0.33, 0.2, side * 0.14], nose, { gloss: 0.9 });
    }
  },
  tail(b: Builder) {
    b.bar([0, 0, 0], [-0.3, 0.05, 0], 0.13, coat, matt);
    b.bar([-0.28, 0.05, 0], [-0.55, 0.14, 0], 0.15, cream, matt);
  },
  leg(b: Builder) {
    b.rod(0.09, legLength - 0.1, [0, -legLength / 2 + 0.05, 0], 'y', coat, matt, 7, 0.12);
    b.block([0.26, 0.14, 0.2], [0.04, -legLength, 0], cream, matt, 0.04);
  },
};

const hips: Vec[] = [[0.42, 0, 0.19], [0.42, 0, -0.19], [-0.42, 0, 0.19], [-0.42, 0, -0.19]];
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export interface Dog { mesh: Mesh; pose: (now: DogPose) => void }

/** The dog as one mesh, so that he costs one draw call. A new pose writes his few corners again. */
export function createDog(): Dog {
  const b = new Builder(0, true);
  const ends: number[] = [];
  for (const add of [parts.body, parts.head, parts.tail, parts.leg, parts.leg, parts.leg, parts.leg]) {
    add(b);
    ends.push(b.corners);
  }
  const mesh = b.build().children[0] as Mesh;
  mesh.removeFromParent();
  const [position, normal] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('normal')];
  const [points, normals] = [position.array.slice(), normal.array.slice()];
  mesh.geometry.boundingSphere = new Sphere(new Vector3(0, 0.6, 0), 1.6);

  const pose = (now: DogPose) => {
    mesh.position.set(now.x, 0, now.z);
    mesh.rotation.y = radians(now.turn);
    mesh.scale.setScalar(size);
    const v = new Vector3();
    placesOf(now).forEach((matrix, part) => {
      for (let i = ends[part - 1] ?? 0; i < ends[part]!; i++) {
        v.fromArray(points, i * 3).applyMatrix4(matrix);
        position.setXYZ(i, v.x, v.y, v.z);
        v.fromArray(normals, i * 3).transformDirection(matrix);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
    });
    position.needsUpdate = normal.needsUpdate = true;
  };
  return { mesh, pose };
}

/** Where the parts are in a pose, in the order in which they were built. */
function placesOf({ up, head, look, tail, walked }: DogPose): Matrix4[] {
  // Lying, his legs point forward along the ground.
  const fold = radians(84 * (1 - up));
  const hip = legLength * Math.cos(fold) + 0.12 * Math.sin(fold);
  const body = hip + mix(0.16, 0.1, up);
  const step = walked === null ? 0 : walked * 5;
  const swing = walked === null ? 0 : 30;
  return [
    at([0, body + (walked === null ? 0 : Math.abs(Math.sin(step)) * 0.04), 0]),
    at([mix(0.86, 0.62, head), mix(0.22, body + 0.42, head), 0], { y: look, z: mix(-6, 6, head) }),
    at([-0.58, body + 0.1, 0], { y: tail + 35 * (1 - up), z: mix(12, -42, up) }),
    ...hips.map(([x, , z], i) => at([x, hip, z], { z: (fold * 180) / Math.PI + swing * Math.sin(step + (i === 0 || i === 3 ? 0 : Math.PI)) })),
  ];
}

function at([x, y, z]: Vec, turn: { y?: number; z?: number } = {}): Matrix4 {
  return new Matrix4().makeRotationY(radians(turn.y ?? 0)).multiply(new Matrix4().makeRotationZ(radians(turn.z ?? 0))).setPosition(x, y, z);
}
