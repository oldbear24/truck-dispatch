import type { Kit, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel } from '../models/looks';
import { slab } from './air';
import { hulls } from './fuselage';
import { type CarrierLook, carrierParts, inkAt, inkOn } from './look';

// Two more planes: a small one with one propeller that can land nearly everywhere, and a jet that carries a lot and needs a long runway.

const parts = carrierParts.plane;
const clear = '#00000000';
const skin = { gloss: 0.6, rust: 0.3 };
const silver = '#eef1f3';

const tyre = (b: Kit, x: number, z: number, r: number, w: number) => b.wheel([x, r, z], () => { b.rod(r, w, [x, r, z], 'z', '#1d2125', { gloss: 0.2, rust: 0 }, 22); b.rod(r * 0.52, w + 0.03, [x, r, z], 'z', '#c3cad0', chrome, 16); });

/** Red on the left, green on the right, and a white light at the tail. */
function lights(b: Kit, [x, y, z]: Vec, tail: Vec): void {
  b.ball([0.2, 0.14, 0.14], [x, y, z], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.2, 0.14, 0.14], [x, y, -z], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  b.lamp([x + 0.2, y, z], 0.8, '#4dff9c');
  b.lamp([x + 0.2, y, -z], 0.8, '#ff5a48');
  b.ball([0.14, 0.14, 0.14], tail, '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.8 });
}
const letter = (b: Kit, look: CarrierLook, [x, y, z]: Vec, size: number) => b.mirrored(() => b.picture({ kind: 'text', text: look.company.slice(0, 1).toUpperCase(), style: 'bare', colours: [clear, inkOn(look.second)] }, [size, size], [x, y, z], [1, 0, 0], [0, 1, 0]));

/** The small one: 11.8 m long, with its wings on top and wheels that stay out. */
export function addSmallPlane(b: Kit, look: CarrierLook, isFlying: boolean): void {
  const hull = hulls.air_0;
  const { middle } = hull;
  const wing = { y: middle + 0.86, front: 2.05, root: 1.95, tip: 1.35, half: 7.9 };
  b.anchor(parts.left, [4.2, middle, -0.72]).anchor(parts.right, [4.2, middle, 0.72]).anchor(parts.propellers, [5.6, middle + 0.5, 0]).anchor(parts.tyres, [0.3, 0.42, 1.55]).anchor(parts.flaps, [0, wing.y + 0.2, 4.5]).anchor(parts.instruments, [3.1, middle + 0.6, 0.5]).anchor(parts.hull, [-2, middle + 0.1, 0.8]);
  b.part(parts.hull, () => {
    hull.skin(b);
    b.mirrored(() => {
      hull.pane(b, [[2.5, 12], [3.1, 14], [2.86, 52], [2.5, 50]]);
      hull.pane(b, [[3.2, 32], [3.34, 86], [2.74, 86], [2.92, 56]]);
      b.fine(() => {
        for (const x of [1.35, 0.35, -0.65]) hull.pane(b, [[x - 0.24, 8], [x + 0.24, 8], [x + 0.24, 38], [x - 0.24, 38]]);
        hull.door(b, [1.85, 2.42], [-34, 44], 0.014, '#5a646c');
      });
      b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, -0.3, middle - 0.22, 2.6, 0.3)] }, [2.9, 0.38], [-0.3, middle - 0.24, 0.82], [1, 0, 0], [0, 1, 0.28]);
      b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -3.4, middle + 0.3, 1.3, 0.3)] }, [1.35, 0.3], [-3.3, middle + 0.28, 0.63], [1, 0.05, 0.13], [0, 1, 0]);
      if (look.name && !look.extras?.includes('sign-nose')) b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 4.15, middle - 0.3, 0.8, 0.2)] }, [0.82, 0.19], [4.1, middle - 0.34, 0.64], [1, 0, -0.15], [0, 1, 0.3]);
    });
    b.onLeft(() => b.fine(() => hull.door(b, [-2.5, -1.05], [-36, 40], 0.018, '#4c565e')));
    // A flat box below for more freight
    b.block([4.6, 0.5, 1.05], [0.1, middle - 1.18, 0], ...b.paint(0.05), 0.14);
  });
  b.block([2.3, 0.26, 1.2], [1.05, wing.y - 0.12, 0], ...b.paint(), 0.1);
  b.mirrored(() => {
    slab(b, [wing.front, wing.y + 0.06, 0.4], [wing.front, wing.y + 0.1, 2.9], [wing.root, 0.22], [wing.root, 0.22], silver, skin);
    slab(b, [wing.front, wing.y + 0.1, 2.9], [wing.front - 0.28, wing.y + 0.34, wing.half], [wing.root, 0.22], [wing.tip, 0.13], silver, skin);
    slab(b, [wing.front - 0.28, wing.y + 0.34, wing.half], [wing.front - 0.5, wing.y + 0.6, wing.half + 0.25], [wing.tip, 0.13], [0.7, 0.06], look.second, skin);
    // A strut from the belly holds the wing.
    b.bar([1.15, middle - 0.62, 0.72], [1.2, wing.y + 0.08, 3.5], 0.1, '#dfe5e8', steel);
    b.part(parts.flaps, () => b.fine(() => { for (const [z0, z1] of [[0.9, 3.7], [3.9, 7.4]] as const) { const back = wing.front - wing.root + (z0 > 3 ? 0.14 : 0); b.box([0.42, 0.025, z1 - z0], [back + 0.2, wing.y + 0.13 + z0 * 0.035, (z0 + z1) / 2], '#c5ccd1', plastic, { x: -2 }); } }));
  });
  lights(b, [wing.front - 0.35, wing.y + 0.42, wing.half + 0.1], [-6.4, middle + 0.6, 0]);
  // The engine in the nose with its two pipes, and the propeller
  for (const [part, side] of [[parts.left, -1], [parts.right, 1]] as const) b.part(part, () => {
    b.fine(() => { b.pipe([[4.1, middle - 0.42, side * 0.5], [3.8, middle - 0.52, side * 0.72], [3.3, middle - 0.56, side * 0.78]], 0.085, '#6b5444', { gloss: 0.3, metal: 0.5, rust: 1 }, 10); for (let i = 0; i < 4; i++) b.box([0.5, 0.03, 0.02], [4.2, middle - 0.05 + i * 0.09, side * 0.69], dark, plastic); });
    b.hidden(() => b.rod(0.24, 1.2, [4.1, middle - 0.1, side * 0.2], 'x', '#767f86', steel, 14));
  });
  b.block([0.3, 0.26, 0.5], [4.85, middle - 0.72, 0], dark, plastic, 0.06);
  b.part(parts.propellers, () => {
    b.place([5.2, middle - 0.17, 0], { y: 90 }, () => b.turned([[0.3, 0], [0.27, 0.16], [0.16, 0.36], [0, 0.46]], [0, 0, 0], '#d6dce0', chrome, 20));
    for (let i = 0; i < 3; i++) b.place([5.34, middle - 0.17, 0], { x: i * 120 + 20 }, () => { b.block([0.06, 1.12, 0.2], [0, 0.18, 0], '#23292e', { gloss: 0.35 }, 0.03, { y: 32 }); b.box([0.065, 0.14, 0.202], [0, 1.18, 0], '#e9c53c', { gloss: 0.35 }, { y: 32 }); });
  });
  const foot = middle + 0.72;
  slab(b, [-4.3, foot, 0], [-5.6, foot + 1.9, 0], [1.75, 0.18], [1.05, 0.13], look.second, { gloss: 0.7 }, true);
  slab(b, [-4.3, foot, 0], [-5.6, foot + 1.9, 0], [1.75, -0.18], [1.05, -0.13], look.second, { gloss: 0.7 }, true);
  b.part(parts.flaps, () => b.mirrored(() => slab(b, [-4.9, foot + 0.12, 0.12], [-5.15, foot + 0.16, 2.7], [1.2, 0.12], [0.8, 0.08], silver, { gloss: 0.6 })));
  letter(b, look, [-5.6, foot + 1.05, 0.1], 0.7);
  b.part(parts.instruments, () => b.fine(() => { b.pipe([[1.4, wing.y + 0.3, 0], [-5.5, foot + 1.9, 0]], 0.006, '#2b3238', plastic, 4); b.bar([0.4, wing.y + 0.1, 0], [0.25, wing.y + 0.5, 0], 0.03, bright, plastic); b.mirrored(() => b.pipe([[3.8, middle - 0.2, 0.7], [3.95, middle - 0.24, 0.8], [4.25, middle - 0.24, 0.8]], 0.015, bright, chrome, 6)); }));
  // It lands on grass, so its wheels are large and never go in.
  b.part(parts.tyres, () => {
    if (isFlying) b.hidden(() => tyre(b, 0.3, 1.5, 0.2, 0.1));
    b.mirrored(() => { b.bar([0.3, middle - 0.78, 0.45], [0.3, 0.42, 1.4], 0.12, '#dfe5e8', steel); tyre(b, 0.3, 1.52, 0.4, 0.26); });
    b.bar([4.15, middle - 0.6, 0], [4.2, 0.34, 0], 0.09, '#dfe5e8', steel);
    tyre(b, 4.2, 0, 0.32, 0.2);
  });
  b.rod(0.09, 0.05, [5.05, middle - 0.5, 0.36], 'x', '#f4f8fa', { gloss: 1, glow: '#fff3d6', glowPower: 0.7 }, 12);
  b.lamp([5.2, middle - 0.5, 0.36], 0.8, '#fff1cf');
}

/** The jet: 33 m long, with two engines below its swept wings and a large door in front. */
export function addJetPlane(b: Kit, look: CarrierLook, isFlying: boolean): void {
  const hull = hulls.air_2;
  const { middle } = hull;
  b.anchor(parts.right, [2.6, 1.5, 6.3]).anchor(parts.left, [2.6, 1.5, -6.3]).anchor(parts.propellers, [3.8, 1.5, 5.3]).anchor(parts.tyres, [-1.1, 0.5, 2.9]).anchor(parts.flaps, [-4.6, 2.5, 8]).anchor(parts.instruments, [13.4, middle + 0.9, 0.7]).anchor(parts.hull, [-7, middle + 0.2, 1.9]);
  b.part(parts.hull, () => {
    hull.skin(b);
    b.mirrored(() => {
      hull.pane(b, [[12.35, 14], [13.05, 17], [12.95, 42], [12.45, 40]]);
      hull.pane(b, [[13.15, 18], [13.95, 24], [13.5, 50], [13.05, 44]]);
      hull.pane(b, [[14.05, 30], [14.14, 87], [13.36, 87], [13.62, 54]]);
      b.fine(() => { hull.door(b, [10.5, 11.3], [-14, 34], 0.022, '#5a646c'); for (const x of [-5.5, -11.5]) hull.door(b, [x, x + 0.7], [-10, 32], 0.02, '#5a646c'); });
      b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, -1, middle + 0.62, 6.5, 0.8)] }, [7.4, 1.05], [-1.2, middle + 0.62, 1.78], [1, 0, 0], [0, 0.94, -0.33]);
      b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -9, middle + 0.5, 2, 0.4)] }, [2.2, 0.48], [-9, middle + 0.66, 1.72], [1, 0.05, 0.06], [0, 0.95, -0.3]);
      if (look.name && !look.extras?.includes('sign-nose')) b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 12.1, middle - 0.5, 1.4, 0.3)] }, [1.5, 0.32], [12, middle - 0.52, 1.66], [1, 0, -0.08], [0, 1, 0.3]);
    });
    b.onLeft(() => b.fine(() => { hull.door(b, [5.2, 8.7], [-20, 62], 0.035, '#4c565e'); b.picture({ kind: 'text', text: 'CARGO', style: 'bare', colours: [clear, inkAt(look, 6.9, middle + 0.1, 1.6, 0.3)] }, [1.7, 0.36], [6.95, middle + 0.05, 1.885], [1, 0, 0], [0, 1, 0]); }));
    b.block([8.4, 0.9, 3], [-0.4, middle - 2.02, 0], ...b.paint(0.05), 0.3);
  });
  b.mirrored(() => {
    // From the body to the bend, then to the tip, and the tip itself
    slab(b, [4.4, middle - 1.25, 1.2], [1.2, middle - 0.72, 5.2], [7.4, 0.62], [4.3, 0.42], silver, skin);
    slab(b, [1.2, middle - 0.72, 5.2], [-5.4, middle + 0.15, 15.6], [4.3, 0.42], [1.5, 0.18], silver, skin);
    slab(b, [-5.4, middle + 0.15, 15.6], [-6.7, middle + 2.1, 16.5], [1.5, 0.18], [0.7, 0.08], look.second, skin);
    b.part(parts.flaps, () => b.fine(() => {
      for (const [z0, z1] of [[2.2, 5], [5.4, 10.6]] as const) { const at = (z: number) => (z < 5.2 ? -3 - ((z - 1.2) / 4) * 0.1 : -3.1 - ((z - 5.2) / 10.4) * 3.8); b.faces([[[at(z0) + 1, middle - 0.9 + z0 * 0.045, z0], [at(z0) + 0.1, middle - 1.0 + z0 * 0.045, z0], [at(z1) + 0.1, middle - 1.0 + z1 * 0.06, z1], [at(z1) + 1, middle - 0.9 + z1 * 0.06, z1]]], '#d3d9dd', plastic); }
      for (const z of [3.4, 7.2, 10]) b.block([1.9, 0.24, 0.2], [(z < 5.2 ? -3 : -3.1 - ((z - 5.2) / 10.4) * 3.8) + 0.4, middle - 1.35 + z * 0.06, z], '#c5ccd1', plastic, 0.07);
    }));
  });
  for (const [part, side] of [[parts.right, 1], [parts.left, -1]] as const) {
    const [x, y, z] = [2.6, 1.4, side * 5.3];
    b.part(part, () => {
      b.place([x, y, z], { y: 90 }, () => b.turned([[0.5, -2.5], [0.62, -2.5], [0.86, -1.3], [1.08, 0.3], [1.1, 1.2], [1.0, 1.62], [0.9, 1.66], [0.84, 1.5]], [0, 0, 0], ...b.paint(), 30));
      b.place([x, y, z], { y: 90 }, () => b.turned([[0, -3.1], [0.2, -3], [0.44, -2.3]], [0, 0, 0], '#6b5444', { gloss: 0.3, metal: 0.5, rust: 0.8 }, 20));
      b.block([2.9, 0.34, 0.28], [x - 1.15, y + 0.94, z], silver, skin, 0.08);
      b.fine(() => b.place([x, y, z], { y: 90 }, () => b.turned([[1.005, 1.58], [1.03, 1.45], [1.06, 1.3]], [0, 0, 0], bright, chrome, 30)));
    });
    b.part(parts.propellers, () => {
      b.rod(0.85, 0.04, [x + 1.32, y, z], 'x', '#171c21', steel, 28);
      b.fine(() => { for (let i = 0; i < 18; i++) b.place([x + 1.38, y, z], { x: i * 20 }, () => b.box([0.03, 0.64, 0.13], [0, 0.2, 0], '#8b959d', steel, { y: 38 })); });
      b.place([x + 1.34, y, z], { y: 90 }, () => b.turned([[0.24, 0], [0.19, 0.2], [0, 0.42]], [0, 0, 0], '#39444e', chrome, 16));
    });
  }
  lights(b, [-5.7, middle + 0.27, 15.7], [-17.6, middle + 1.28, 0]);
  const foot = middle + 1.45;
  for (const way of [1, -1]) slab(b, [-9.6, foot, 0], [-14.9, foot + 5.2, 0], [5.4, 0.4 * way], [2.1, 0.26 * way], look.second, { gloss: 0.7 }, true);
  b.part(parts.flaps, () => b.mirrored(() => slab(b, [-12.9, middle + 0.95, 0.6], [-15.9, middle + 1.35, 5.8], [3.3, 0.28], [1.2, 0.13], silver, { gloss: 0.6 })));
  letter(b, look, [-14.4, foot + 2.7, 0.24], 2);
  b.ball([0.2, 0.24, 0.2], [0.5, middle + 1.95, 0], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  b.part(parts.instruments, () => b.fine(() => { for (const x of [6, -3.5]) b.profile([[x, 1.84], [x + 0.55, 1.84], [x + 0.2, 2.3], [x - 0.1, 2.3]].map(([a, h]) => [a!, middle + h!]), 0.04, bright, plastic); b.mirrored(() => b.pipe([hull.on(14, -6), [14.1, middle - 0.44, 1.42], [14.6, middle - 0.44, 1.42]], 0.025, bright, chrome, 6)); }));
  if (isFlying) return;
  b.part(parts.tyres, () => {
    b.rod(0.09, 1.5, [11.6, 1.2, 0], 'y', bright, chrome, 12);
    for (const z of [-0.26, 0.26]) tyre(b, 11.6, z, 0.36, 0.2);
    b.rod(0.12, 0.06, [11.74, 1.45, 0], 'x', '#f4f8fa', { gloss: 1, glow: '#fff3d6', glowPower: 0.7 }, 12);
    b.lamp([11.9, 1.45, 0], 1.2, '#fff1cf');
    b.mirrored(() => { b.bar([-1.1, middle - 1.2, 2.3], [-1.1, 0.52, 2.72], 0.2, '#aab3b9', steel); for (const z of [2.42, 3.04]) tyre(b, -1.1, z, 0.54, 0.38); b.fine(() => b.block([0.9, 1.1, 0.05], [-1.1, 0.9, 3.34], silver, skin, 0.02)); });
  });
  b.box([0.2, 0.05, 0.9], [11.3, 1.4, 0], iron, steel);
}
