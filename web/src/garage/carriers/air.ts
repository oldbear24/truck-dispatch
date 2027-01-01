import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel } from '../models/looks';
import { type CarrierLook, carrierParts, inkAt, inkOn } from './look';

// A small cargo plane with two propellers and its wings on top, so that vans can come close. It looks along X, stands on its wheels at 0, and is 20 m long.

const parts = carrierParts.plane;
/** The middle of the hull, and its radius along X, from the tail to the nose. */
const middle = 2.55;
const hull: readonly (readonly [x: number, r: number, lift: number])[] = [
  [-10.4, 0.1, 0.95], [-9.6, 0.36, 0.82], [-8.2, 0.68, 0.58], [-6.6, 0.98, 0.34], [-5, 1.2, 0.14], [-3.4, 1.31, 0.02], [-1.5, 1.34, 0], [2.5, 1.34, 0], [5.4, 1.34, 0], [6.5, 1.26, -0.03], [7.5, 1.08, -0.11], [8.3, 0.8, -0.2], [8.9, 0.48, -0.28], [9.25, 0.18, -0.32], [9.32, 0.02, -0.33],
];
const at = (x: number): [r: number, lift: number] => {
  const i = Math.max(1, hull.findIndex(([h]) => h >= x));
  const [[ax, ar, al], [bx, br, bl]] = [hull[i - 1]!, hull[i]!];
  const t = (x - ax) / (bx - ax);
  return [ar + (br - ar) * t, al + (bl - al) * t];
};
/** A point on the hull. At 0 degrees it is on the right side, and at 90 on top. */
export const on = (x: number, angle: number, out = 0): Vec => { const [r, lift] = at(x); const a = (angle * Math.PI) / 180; return [x, middle + lift + Math.sin(a) * (r + out), Math.cos(a) * (r + out)]; };
export const wing = { y: middle + 1.3, root: 3.1, tip: 1.75, half: 13.2, front: 2.15 };

export function addPlane(b: Kit, look: CarrierLook, isFlying: boolean): void {
  b.anchor(parts.right, [2.4, wing.y - 0.2, 4.8]).anchor(parts.left, [2.4, wing.y - 0.2, -4.8]).anchor(parts.propellers, [4.5, wing.y - 0.1, 4.2]).anchor(parts.tyres, [-0.3, 0.45, 2]).anchor(parts.flaps, [-0.6, wing.y + 0.2, 8]).anchor(parts.instruments, [7.7, middle + 0.9, 0.5]).anchor(parts.hull, [-3, middle + 0.3, 1.35]);
  b.part(parts.hull, () => addHull(b, look));
  addWings(b, look);
  addTail(b, look);
  addEngine(b, 1, parts.right);
  addEngine(b, -1, parts.left);
  if (!isFlying) b.part(parts.tyres, () => addGear(b));
}

function addHull(b: Kit, look: CarrierLook): void {
  const sides = b.isSmall ? 10 : 32;
  const ring = (k: number, s: number): Vec => on(hull[k]![0], (s / sides) * 360);
  for (let k = 1; k < hull.length; k++) b.faces(Array.from({ length: sides }, (_, s) => [ring(k - 1, s), ring(k, s), ring(k, s + 1), ring(k - 1, s + 1)] as [Vec, Vec, Vec, Vec]), ...b.paint());
  // The windows of the pilots follow the hull: two in front and two on each side
  b.mirrored(() => {
    pane(b, [[6.62, 12], [7.26, 14], [7.14, 45], [6.68, 45]]);
    pane(b, [[7.38, 15], [7.96, 20], [7.66, 48], [7.26, 46]]);
    pane(b, [[8.05, 24], [8.14, 86], [7.5, 86], [7.76, 50]]);
    // Two small windows, and the door for the crew
    b.fine(() => {
      for (const x of [3.7, 2.6, 1.5]) b.rod(0.17, 0.02, [x, middle + 0.28, 1.315], 'z', '#14202a', { gloss: 1 }, 16);
      // A line that follows the round hull
      const seam = (x0: number, a0: number, x1: number, a1: number) => { for (let k = 0; k < 5; k++) { const [s, t] = [k / 5, (k + 1) / 5]; b.bar(on(x0 + (x1 - x0) * s, a0 + (a1 - a0) * s, 0.004), on(x0 + (x1 - x0) * t, a0 + (a1 - a0) * t, 0.004), 0.018, '#5a646c', { gloss: 0.3 }); } };
      seam(4.55, -32, 4.55, 30); seam(5.3, -32, 5.3, 30); seam(4.55, -32, 5.3, -32); seam(4.55, 30, 5.3, 30);
      b.box([0.14, 0.04, 0.03], [5.18, middle + 0.05, 1.345], bright, chrome);
    });
  });
  // The large cargo door behind the wing, on the left side as on real ones
  b.onLeft(() => b.fine(() => {
    const seam = (x0: number, a0: number, x1: number, a1: number) => { for (let k = 0; k < 6; k++) { const [s, t] = [k / 6, (k + 1) / 6]; b.bar(on(x0 + (x1 - x0) * s, a0 + (a1 - a0) * s, 0.004), on(x0 + (x1 - x0) * t, a0 + (a1 - a0) * t, 0.004), 0.025, '#4c565e', { gloss: 0.3 }); } };
    seam(-4.6, -38, -4.6, 40); seam(-2.3, -38, -2.3, 40); seam(-4.6, -38, -2.3, -38); seam(-4.6, 40, -2.3, 40);
    b.picture({ kind: 'text', text: 'CARGO', style: 'bare', colours: ['#00000000', '#2b3640'] }, [1.1, 0.24], [-3.55, middle + 0.1, 1.345], [1, 0, 0], [0, 1, 0]);
  }));
  b.part(parts.instruments, () => b.fine(() => {
    // Aerials, and two small pipes that measure the speed
    b.profile([[3.4, 0], [3.9, 0], [3.55, 0.42], [3.3, 0.42]].map(([x, y]): Point => [x!, middle + 1.3 + y!]), 0.03, bright, plastic);
    b.profile([[-3.2, 0], [-2.7, 0], [-3.05, 0.34], [-3.3, 0.34]].map(([x, y]): Point => [x!, middle + 1.28 + y!]), 0.03, bright, plastic);
    b.mirrored(() => b.pipe([on(7.9, -8), [8.05, middle - 0.32, 1.02], [8.4, middle - 0.32, 1.02]], 0.02, bright, chrome, 6));
    b.pipe([[3.3, middle + 1.72, 0], [-9.2, middle + 4.2, 0]], 0.008, '#2b3238', plastic, 4);
  }));
  b.mirrored(() => {
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: ['#00000000', inkAt(look, 1.4, middle + 0.42, 4.3, 0.5)] }, [4.3, 0.62], [1.4, middle + 0.42, 1.29], [1, 0, 0], [0, 0.95, -0.31]);
    b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: ['#00000000', inkAt(look, -6.1, middle + 0.52, 2.1, 0.4)] }, [2.1, 0.46], [-6.1, middle + 0.52, 1.045], [1, 0.1, 0], [-0.08, 0.97, -0.2]);
    if (look.name && !look.extras?.includes('sign-nose')) b.picture({ kind: 'text', text: look.name, style: 'bare', colours: ['#00000000', inkAt(look, 6.35, middle - 0.42, 1.1, 0.2)] }, [1.1, 0.24], [6.35, middle - 0.42, 1.235], [1, 0, 0], [0, 1, 0.12]);
  });
}

/** A dark window on the round hull with a frame. Its corners are X and the angle around the hull: below behind, below in front, above in front and above behind. */
function pane(b: Kit, corners: readonly [Point, Point, Point, Point]): void {
  const [p, q, r, s] = corners;
  const middleOf = [0, 1].map((i) => (p[i]! + q[i]! + r[i]! + s[i]!) / 4) as [number, number];
  const layer = (size: number, out: number, colour: string, look: object) => {
    const spot = (u: number, v: number): Vec => {
      const [x, a] = [0, 1].map((i) => { const whole = (p[i]! * (1 - u) + q[i]! * u) * (1 - v) + (s[i]! * (1 - u) + r[i]! * u) * v; return middleOf[i]! + (whole - middleOf[i]!) * size; }) as [number, number];
      return on(x, a, out);
    };
    const [wide, high] = b.isSmall ? [2, 2] : [5, 7];
    b.faces(Array.from({ length: wide * high }, (_, i) => { const [u, v] = [i % wide, Math.floor(i / wide)]; return [spot(u / wide, v / high), spot((u + 1) / wide, v / high), spot((u + 1) / wide, (v + 1) / high), spot(u / wide, (v + 1) / high)] as [Vec, Vec, Vec, Vec]; }), colour, look);
  };
  layer(1, 0.012, '#1c2228', { gloss: 0.3 });
  layer(0.86, 0.02, '#16222c', { gloss: 1, metal: 0.1 });
}

/** The section of a wing: round in front and sharp behind. */
function slab(b: Kit, from: Vec, to: Vec, [longA, thickA]: Point, [longB, thickB]: Point, colour: string, look = { gloss: 0.5 } as object, isUpright = false): void {
  const shape: Point[] = [[0, 0], [0.03, 0.5], [0.18, 1], [0.45, 0.86], [1, 0.02], [1, -0.02], [0.45, -0.42], [0.1, -0.44], [0.02, -0.28]];
  const point = ([x, y, z]: Vec, [u, v]: Point, long: number, thick: number): Vec => (isUpright ? [x - u * long, y, z + v * thick * 0.62] : [x - u * long, y + v * thick, z]);
  const quads = shape.map((p, i) => { const q = shape[(i + 1) % shape.length]!; return [point(from, p, longA, thickA), point(to, p, longB, thickB), point(to, q, longB, thickB), point(from, q, longA, thickA)] as [Vec, Vec, Vec, Vec]; });
  b.faces(isUpright ? quads.map(([p, q, r, s]) => [s, r, q, p] as [Vec, Vec, Vec, Vec]) : quads, colour, look);
  // The end
  for (let i = 1; i < shape.length - 2; i += 1) { const [p, q, r] = [shape[0]!, shape[i]!, shape[i + 1]!].map((s) => point(to, s, longB, thickB)) as [Vec, Vec, Vec]; b.faces([isUpright ? [p, q, r, r] : [r, q, p, p]], colour, look); b.faces([isUpright ? [r, q, p, p] : [p, q, r, r]], colour, look); }
}

function addWings(b: Kit, look: CarrierLook): void {
  const { y, root, tip, half, front } = wing;
  const [white, skin] = [b.coat.main === b.coat.second ? '#eef1f3' : '#eef1f3', { gloss: 0.6, rust: 0.3 }];
  b.block([3.9, 0.42, 1.9], [0.75, y - 0.16, 0], ...b.paint(), 0.14);
  b.mirrored(() => {
    slab(b, [front, y + 0.1, 0.5], [front, y + 0.1, 4.2], [root, 0.36], [root, 0.36], white, skin);
    slab(b, [front, y + 0.1, 4.2], [front - 0.55, y + 0.34, half], [root, 0.36], [tip, 0.2], white, skin);
    // The tips are in the colour of the company
    slab(b, [front - 0.55, y + 0.34, half], [front - 1.0, y + 0.95, half + 0.45], [tip, 0.2], [0.9, 0.1], look.second, skin);
    b.part(parts.flaps, () => b.fine(() => {
      const back = (z: number) => front - (z < 4.2 ? root : root + ((z - 4.2) / (half - 4.2)) * (tip - root + 0.55));
      for (const [z0, z1] of [[1.3, 4.1], [5.2, 8.4], [8.6, 12.7]] as const) b.faces([[[back(z0) + 0.66, y + 0.245 + z0 * 0.012, z0], [back(z0) + 0.02, y + 0.13 + z0 * 0.012, z0], [back(z1) + 0.02, y + 0.13 + z1 * 0.016, z1], [back(z1) + 0.5, y + 0.245 + z1 * 0.016, z1]]], '#dbe1e5', { gloss: 0.5 });
      for (const z of [2, 3.6, 6.2, 7.8, 10]) b.block([0.9, 0.16, 0.1], [back(z) + 0.1, y - 0.12 + z * 0.012, z], '#c5ccd1', plastic, 0.04);
    }));
    // Red on the left, green on the right, and a white light behind
    b.ball([0.24, 0.12, 0.12], [front - 0.72, y + 0.42, half + 0.12], '#dfe6ea', { gloss: 1 });
  });
  b.ball([0.2, 0.14, 0.14], [front - 0.6, y + 0.44, half + 0.16], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.2, 0.14, 0.14], [front - 0.6, y + 0.44, -half - 0.16], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  b.lamp([front - 0.4, y + 0.44, half + 0.2], 0.9, '#4dff9c');
  b.lamp([front - 0.4, y + 0.44, -half - 0.2], 0.9, '#ff5a48');
  b.fine(() => b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: ['#00000000', '#2b3640'] }, [3.6, 0.9], [front - 1.5, y + 0.52, -7.6], [0, 0, -1], [1, 0, 0]));
}

function addEngine(b: Kit, side: 1 | -1, part: (typeof parts)['left' | 'right']): void {
  const [x, y, z] = [2.9, wing.y - 0.18, side * 4.2];
  b.part(part, () => {
    b.place([x, y, z], { y: 90 }, () => b.turned([[0, -3.1], [0.16, -2.9], [0.4, -2], [0.58, -0.8], [0.62, 0.2], [0.56, 0.9], [0.4, 1.25], [0.36, 1.27]], [0, 0, 0], ...b.paint(), 24));
    b.block([2.3, 0.44, 0.7], [x - 0.9, y - 0.02, z], ...b.paint(0.05), 0.12);
    // The mouth for the air, and two exhausts
    b.block([0.26, 0.24, 0.5], [x + 1.05, y - 0.62, z], dark, plastic, 0.06);
    b.fine(() => { for (const s of [1, -1]) b.pipe([[x - 0.2, y - 0.1, z + s * 0.56], [x - 0.7, y - 0.16, z + s * 0.72], [x - 1.0, y - 0.16, z + s * 0.74]], 0.1, '#6b5444', { gloss: 0.3, metal: 0.5, rust: 1 }, 10); });
  });
  b.part(parts.propellers, () => {
    b.place([x + 1.25, y, z], { y: 90 }, () => b.turned([[0.36, 0], [0.33, 0.2], [0.2, 0.46], [0, 0.6]], [0, 0, 0], '#d6dce0', chrome, 20));
    for (let i = 0; i < 6; i++) b.place([x + 1.43, y, z], { x: i * 60 + 12 }, () => {
      b.block([0.07, 1.42, 0.26], [0, 0.24, 0], '#23292e', { gloss: 0.35 }, 0.03, { y: 32 });
      b.box([0.075, 0.16, 0.262], [0, 1.52, 0], '#e9c53c', { gloss: 0.35 }, { y: 32 });
    });
  });
}

function addTail(b: Kit, look: CarrierLook): void {
  const foot = middle + 1.1;
  slab(b, [-7.0, foot, 0], [-9.1, foot + 3.3, 0], [3.0, 0.3], [1.75, 0.22], look.second, { gloss: 0.7, kind: 'plain' }, true);
  slab(b, [-7.0, foot, 0], [-9.1, foot + 3.3, 0], [3.0, -0.3], [1.75, -0.22], look.second, { gloss: 0.7 }, true);
  b.profile([[-4.6, middle + 1.3], [-7.1, middle + 1.02], [-7.5, middle + 1.9]], 0.12, look.second, { gloss: 0.7 }, 0.03);
  b.part(parts.flaps, () => b.mirrored(() => slab(b, [-8.9, foot + 3.32, 0.05], [-9.4, foot + 3.4, 4.1], [1.9, 0.2], [1.15, 0.12], '#eef1f3', { gloss: 0.6 })));
  b.ball([0.9, 0.34, 0.3], [-9.3, foot + 3.36, 0], look.second, { gloss: 0.7 });
  b.ball([0.14, 0.14, 0.14], [-10.5, middle + 0.95, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.8 });
  b.ball([0.16, 0.2, 0.16], [-9.5, foot + 3.62, 0], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  b.mirrored(() => b.picture({ kind: 'text', text: look.company.slice(0, 1).toUpperCase(), style: 'bare', colours: ['#00000000', inkOn(look.second)] }, [1.25, 1.25], [-9.35, foot + 1.7, 0.16], [1, 0, 0], [0, 1, 0]));
}

function addGear(b: Kit): void {
  const tyre = (x: number, y: number, z: number, r: number, w: number) => b.wheel([x, y, z], () => { b.rod(r, w, [x, y, z], 'z', '#1d2125', { gloss: 0.2, rust: 0 }, 22); b.rod(r * 0.52, w + 0.03, [x, y, z], 'z', '#c6ced3', chrome, 16); });
  // In front two small wheels under the nose, with the landing lamp
  b.rod(0.07, 1.1, [6.7, 0.92, 0], 'y', bright, chrome, 12);
  b.bar([6.7, 1.1, 0], [5.9, 1.5, 0], 0.07, '#aab3b9', steel);
  for (const z of [-0.2, 0.2]) tyre(6.7, 0.3, z, 0.3, 0.16);
  b.rod(0.1, 0.06, [6.82, 1.0, 0], 'x', '#f4f8fa', { gloss: 1, glow: '#fff3d6', glowPower: 0.7 }, 12);
  b.lamp([6.95, 1.0, 0], 1.1, '#fff1cf');
  b.mirrored(() => {
    b.block([2.3, 0.62, 0.66], [-0.3, middle - 1.42, 1.12], ...b.paint(0.06), 0.2);
    b.bar([-0.3, middle - 1.1, 1.15], [-0.3, 0.46, 1.75], 0.14, '#aab3b9', steel);
    for (const x of [-0.72, 0.16]) tyre(x, 0.42, 1.86, 0.42, 0.28);
    b.fine(() => b.block([1.2, 0.5, 0.04], [-0.3, 0.72, 1.62], ...b.paint(0.02), 0.02, { x: 10 }));
  });
  b.box([0.2, 0.05, 0.9], [6.5, 1.3, 0], iron, steel);
}
