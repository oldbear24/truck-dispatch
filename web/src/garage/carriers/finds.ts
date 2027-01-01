import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, iron, plastic, steel, white } from '../models/looks';
import { slab } from './air';
import { boards, isStepDone } from './found';
import { hulls } from './fuselage';
import { type CarrierLook, carrierParts, heldOn, inkAt, inkOn } from './look';
import { darkWindow } from './window';

// The three that nobody sells: a steam locomotive, a plane that stood in a shed since a time that nobody remembers, and a steam tug.

const clear = '#00000000';
const brass = { gloss: 0.9, metal: 0.8, rust: 0.2 };
const soot = { gloss: 0.25, metal: 0.2, rust: 0.5 };
const gold = '#d2a93f';

/** A large round lamp as they were, with a little roof. It looks along X. */
function oldLamp(b: Kit, [x, y, z]: Vec, r: number, power = 1.2): void {
  b.rod(r, 0.22, [x - 0.1, y, z], 'x', '#2b2f33', soot, 16);
  b.rod(r + 0.025, 0.05, [x + 0.01, y, z], 'x', gold, brass, 18);
  b.rod(r * 0.84, 0.03, [x + 0.04, y, z], 'x', bright, white, 16);
  b.fine(() => b.rod(0.05, 0.12, [x - 0.1, y + r + 0.05, z], 'y', gold, brass, 8));
  b.lamp([x + 0.16, y, z], power, '#ffe2a6');
}

/** With its tender as long as the others: three driven axles, and everything that moves is outside. */
export function addSteamLocomotive(b: Kit, look: CarrierLook): void {
  const parts = carrierParts.train;
  const boiler = { y: 2.72, r: 0.86 };
  const wheels = [5.95, 4.05, 2.15] as const;
  const big = 0.84;
  b.anchor(parts.motors, [7.75, 1.05, 1.5]).anchor(parts.transformer, [3.6, 3.2, 0.9]).anchor(parts.brakes, [3.1, 0.8, 1.15]).anchor(parts.wheels, [4.05, 0.84, 1.2]).anchor(parts.collector, [7.5, 4.3, 0]).anchor(parts.couplings, [9.4, 1.0, 0.1]);
  // The boiler with its bands of brass, and the smoke box in front
  b.part(parts.transformer, () => {
    b.place([0, boiler.y, 0], { y: 90 }, () => b.turned([[0, 0.9], [boiler.r + 0.06, 0.9], [boiler.r + 0.06, 1.6], [boiler.r, 2.2], [boiler.r, 6.7]], [0, 0, 0], ...b.paint(), 32));
    b.fine(() => { for (const x of [1.75, 2.9, 4.05, 5.2, 6.35]) b.place([x, boiler.y, 0], { y: 90 }, () => b.turned([[boiler.r + 0.005, -0.04], [boiler.r + 0.03, -0.04], [boiler.r + 0.03, 0.04], [boiler.r + 0.005, 0.04]], [0, 0, 0], gold, brass, 32)); });
    // Two domes, a whistle and two valves
    for (const [x, r, h] of [[4.5, 0.42, 0.62], [2.85, 0.36, 0.5]] as const) { b.rod(r, h, [x, boiler.y + boiler.r + h / 2 - 0.14, 0], 'y', ...b.paint(0.06), 20, r * 0.92); b.ball([r * 1.9, 0.4, r * 1.9], [x, boiler.y + boiler.r + h - 0.14, 0], ...b.paint(0.06), {}, 14); b.fine(() => b.rod(r + 0.03, 0.06, [x, boiler.y + boiler.r - 0.02, 0], 'y', gold, brass, 20)); }
    if (isStepDone(look, 'whistle')) b.fine(() => { b.rod(0.045, 0.42, [1.75, boiler.y + 1.1, 0.24], 'y', gold, brass, 10); b.rod(0.08, 0.12, [1.75, boiler.y + 1.3, 0.24], 'y', gold, brass, 12); for (const z of [-0.14, 0.02]) b.rod(0.05, 0.3, [1.75, boiler.y + 1.0, z], 'y', gold, brass, 10); });
  });
  b.place([0, boiler.y, 0], { y: 90 }, () => b.turned([[boiler.r, 6.7], [boiler.r + 0.05, 6.72], [boiler.r + 0.05, 8.3], [boiler.r - 0.06, 8.36], [0, 8.38]], [0, 0, 0], '#26292c', soot, 32));
  b.fine(() => {
    // The round door with its star of hinges, and the number of brass
    b.place([0, boiler.y, 0], { y: 90 }, () => b.turned([[0.66, 8.37], [0.6, 8.46], [0.3, 8.54], [0, 8.56]], [0, 0, 0], '#2f3336', soot, 28));
    for (const y of [-0.26, 0.26]) b.box([0.04, 0.06, 1.0], [8.5, boiler.y + y - 0.03, 0.1], '#4a5056', steel);
    b.rod(0.07, 0.1, [8.6, boiler.y, 0], 'x', gold, brass, 12);
    for (let i = 0; i < 4; i++) b.box([0.03, 0.5, 0.05], [8.63, boiler.y - 0.25, 0], gold, brass, { x: i * 45 });
  });
  b.part(parts.collector, () => {
    b.place([7.5, boiler.y + boiler.r - 0.1, 0], { x: -90 }, () => b.turned([[0.36, 0], [0.24, 0.14], [0.22, 0.62], [0.31, 0.86], [0.33, 0.98], [0.27, 1.0], [0.2, 0.9], [0, 0.88]], [0, 0, 0], '#1f2224', soot, 24));
    b.fine(() => b.rod(0.345, 0.07, [7.5, boiler.y + boiler.r + 0.8, 0], 'y', gold, brass, 24));
    b.outlet([7.5, boiler.y + boiler.r + 0.95, 0]);
  });
  // Plates beside the chimney lead the smoke away.
  b.mirrored(() => { b.box([1.7, 1.25, 0.04], [7.5, boiler.y - 0.2, 1.18], ...b.paint()); b.fine(() => { b.bar([7.0, boiler.y + 0.5, 0.86], [7.0, boiler.y + 0.6, 1.17], 0.04, '#4a5056', steel); b.bar([8.0, boiler.y + 0.5, 0.86], [8.0, boiler.y + 0.6, 1.17], 0.04, '#4a5056', steel); b.pipe([[6.72, boiler.y - 0.15, 1.22], [6.72, boiler.y + 0.95, 1.22], [8.28, boiler.y + 0.95, 1.22], [8.28, boiler.y - 0.15, 1.22]], 0.02, bright, chrome, 6); }); });
  // The frame, and the boards along which one walks
  b.box([10.2, 0.44, 1.1], [3.7, 1.0, 0], '#8c2f27', steel);
  b.mirrored(() => {
    b.box([9.6, 0.06, 0.62], [3.9, 1.84, 1.1], '#33383c', steel);
    b.box([9.6, 0.16, 0.03], [3.9, 1.74, 1.41], look.second, { gloss: 0.5 });
    b.fine(() => { b.pipe([[-0.2, boiler.y + 0.2, 0.98], [6.5, boiler.y + 0.2, 0.92]], 0.022, bright, chrome, 6); for (const x of [1, 2.8, 4.6, 6.3]) b.rod(0.02, 0.14, [x, boiler.y + 0.2, 0.9], 'z', bright, chrome, 6); b.pipe([[1.3, 2.1, 1.0], [2.6, 2.0, 1.05], [6.4, 2.0, 1.05]], 0.05, '#b5703a', brass, 8); b.pipe([[6.7, 3.0, 0.84], [7.3, 2.4, 1.08], [7.5, 1.9, 1.15]], 0.12, '#2b2f33', soot, 10); });
  });
  // Wheels with spokes, a weight opposite to the rod, and the rods themselves
  for (const [i, x] of wheels.entries()) {
    b.part(parts.wheels, () => {
      b.rod(0.1, 2, [x, big, 0], 'z', '#4a525a', steel, 10);
      b.mirrored(() => b.wheel([x, big, 0.74], () => {
        b.place([x, big, 0.74], {}, () => b.turned([[big - 0.13, -0.06], [big, -0.06], [big, 0.06], [big - 0.13, 0.06], [big - 0.13, -0.06]], [0, 0, 0], '#8b959d', { gloss: 0.6, metal: 0.6, rust: 0.4 }, 30));
        b.rod(big + 0.035, 0.035, [x, big, 0.67], 'z', '#9aa3aa', { gloss: 0.7, metal: 0.7 }, 30);
        b.rod(0.2, 0.18, [x, big, 0.76], 'z', '#a5342a', steel, 16);
        for (let k = 0; k < (b.isSmall ? 6 : 12); k++) b.place([x, big, 0.74], { z: k * (b.isSmall ? 60 : 30) }, () => b.box([0.07, big - 0.12, 0.06], [0, 0, 0], '#a5342a', steel));
        b.fine(() => b.place([x, big, 0.8], { z: 130 }, () => b.facing([[-0.3, 0.38], [0.3, 0.38], [0.36, 0.68], [-0.36, 0.68]].map(([p, q]): Point => [p!, q!]), 0.05, [0, 0, 0], '#8c2f27', steel)));
      }));
    });
    b.part(parts.brakes, () => b.fine(() => b.mirrored(() => { b.block([0.12, 0.5, 0.14], [x - big - 0.1, 0.55, 0.74], '#3c444b', steel, 0.03); b.bar([x - big - 0.1, 1.0, 0.74], [x - big + 0.05, 1.3, 0.74], 0.05, '#3c444b', steel); })));
    if (i) continue;
  }
  b.part(parts.motors, () => b.mirrored(() => {
    b.rod(0.36, 1.15, [7.75, 1.05, 1.22], 'x', '#2b2f33', soot, 20);
    b.rod(0.22, 1.25, [7.75, 1.55, 1.2], 'x', '#2b2f33', soot, 16);
    b.fine(() => { for (const x of [7.16, 8.34]) { b.rod(0.38, 0.05, [x, 1.05, 1.22], 'x', '#8b959d', chrome, 20); b.rod(0.24, 0.05, [x, 1.55, 1.2], 'x', '#8b959d', chrome, 16); } });
    // The rod that joins the wheels, and the one from the cylinder
    b.bar([wheels[0], big - 0.28, 1.0], [wheels[2], big - 0.28, 1.0], 0.07, '#c3cad0', chrome, 0.13);
    for (const x of wheels) b.rod(0.12, 0.16, [x, big - 0.28, 1.0], 'z', '#9aa3aa', chrome, 14);
    b.bar([wheels[1], big - 0.28, 1.12], [6.55, 1.05, 1.16], 0.07, '#c3cad0', chrome, 0.15);
    b.rod(0.05, 1.3, [6.75, 1.05, 1.2], 'x', '#dfe5e8', chrome, 10);
    b.fine(() => { b.box([1.5, 0.06, 0.1], [6.45, 1.2, 1.2], '#8b959d', steel); b.box([1.5, 0.06, 0.1], [6.45, 0.84, 1.2], '#8b959d', steel); b.bar([5.3, 1.62, 1.1], [7.1, 1.52, 1.16], 0.05, '#c3cad0', chrome); b.bar([5.3, 1.62, 1.1], [5.2, 1.0, 1.12], 0.05, '#c3cad0', chrome); });
  }));
  // Small wheels before and behind the large ones
  const small = (x: number, r: number) => b.part(parts.wheels, () => { b.rod(0.07, 1.9, [x, r, 0], 'z', '#4a525a', steel, 8); b.mirrored(() => b.wheel([x, r, 0.74], () => { b.rod(r, 0.1, [x, r, 0.74], 'z', '#8b959d', { gloss: 0.5, metal: 0.5, rust: 0.5 }, 24); b.rod(r - 0.09, 0.12, [x, r, 0.745], 'z', '#a5342a', steel, 20); b.rod(r + 0.03, 0.03, [x, r, 0.67], 'z', '#9aa3aa', { gloss: 0.7, metal: 0.7 }, 24); })); });
  small(8.45, 0.46);
  small(0.15, 0.5);
  // The cab: open behind, with a round roof
  const half = 1.42;
  b.mirrored(() => {
    b.box([2.3, 0.95, 0.05], [-0.25, 1.86, half], ...b.paint());
    b.box([0.34, 1.05, 0.05], [0.73, 2.8, half], ...b.paint());
    b.box([0.3, 1.05, 0.05], [-1.25, 2.8, half], ...b.paint());
    b.box([2.3, 0.12, 0.05], [-0.25, 3.72, half], ...b.paint());
    darkWindow(b, [[-1.1, 2.82, half - 0.02], [0.56, 2.82, half - 0.02], [0.56, 3.7, half - 0.02], [-1.1, 3.7, half - 0.02]], [0.04, 0.04, 0.04, 0.04]);
    if (!isStepDone(look, 'cab')) boards(b, [[-1.1, 2.82, half], [0.56, 2.82, half], [0.56, 3.7, half], [-1.1, 3.7, half]]);
    darkWindow(b, [[0.915, 2.9, 1.3], [0.915, 2.9, 0.95], [0.915, 3.6, 0.95], [0.915, 3.6, 1.3]]);
    b.fine(() => { for (const x of [-1.5, 1.0]) b.pipe([[x, 1.3, half + 0.05], [x, 2.7, half + 0.05]], 0.022, bright, chrome, 6); for (const y of [0.45, 0.85, 1.25]) b.box([0.42, 0.04, 0.26], [-1.15, y, half - 0.1], '#59636c', steel); });
    if (look.name) b.picture({ kind: 'text', text: look.name, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.5, 0.27], [3.6, 2.28, 1.12], [1, 0, 0], [0, 1, 0]);
    b.picture({ kind: 'text', text: look.registration, style: 'plate', colours: ['#a5282a', '#f0d48a'] }, [1.25, 0.25], [-0.25, 2.36, half + 0.04], [1, 0, 0], [0, 1, 0]);
  });
  b.box([0.05, 2.0, half * 2], [0.9, 1.86, 0], ...b.paint());
  b.facing([[half + 0.12, 3.78], [half + 0.06, 3.9], [0.95, 4.16], [0, 4.28], [-0.95, 4.16], [-half - 0.06, 3.9], [-half - 0.12, 3.78], [0, 4.14]].map(([z, y]): Point => [z!, y!]), 2.9, [1.15, 0, 0], '#2f3336', soot, 0.01);
  b.box([2.3, 0.1, half * 2], [-0.25, 1.28, 0], '#3a2f28', plastic);
  b.fine(() => { b.rod(0.3, 0.1, [0.84, 2.45, 0], 'x', '#3a4046', steel, 18); b.rod(0.2, 0.06, [0.78, 2.45, 0], 'x', '#ff8a2a', { gloss: 0.3, glow: '#ff7a1a', glowPower: 0.9 }, 16); for (const [y, z] of [[3.1, -0.4], [3.1, 0.1], [3.1, 0.5], [2.85, -0.8]] as const) { b.rod(0.1, 0.05, [0.84, y, z], 'x', gold, brass, 14); b.rod(0.08, 0.02, [0.81, y, z], 'x', '#f4f6f7', plastic, 14); } });
  // The tender: water below, coal on top
  const [tail, head] = [-9.15, -1.95];
  b.block([head - tail, 1.5, 2.9], [(head + tail) / 2, 1.3, 0], ...b.paint(), 0.1);
  b.box([head - tail, 0.14, 2.94], [(head + tail) / 2, 1.24, 0], look.second, { gloss: 0.5 });
  b.mirrored(() => { b.box([head - tail - 1.5, 0.5, 0.06], [(head + tail) / 2 + 0.6, 2.78, 1.36], ...b.paint(0.05)); b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, -5.5, 2.05, 5, 0.6, look.scheme === 'plain' ? gold : look.second)] }, [5.6, 0.75], [-5.5, 2.06, 1.47], [1, 0, 0], [0, 1, 0]); });
  const [n, m] = b.isSmall ? [6, 2] : [18, 6];
  const coal = (i: number, k: number): Vec => { const [u, v] = [i / n, k / m]; return [-7.9 + u * 5.7, 2.7 + Math.min(1, Math.min(u * 4, (1 - u) * 9)) * Math.sin(Math.PI * v) ** 0.5 * (0.62 + 0.16 * Math.sin(u * 23 + v * 5) + 0.08 * Math.sin(u * 51 + v * 17)), (v - 0.5) * 2.62]; };
  b.faces(Array.from({ length: n * m }, (_, i) => { const [a, c] = [i % n, Math.floor(i / n)]; return [coal(a, c + 1), coal(a + 1, c + 1), coal(a + 1, c), coal(a, c)] as [Vec, Vec, Vec, Vec]; }), '#1d1f21', { gloss: 0.4, dirt: 0 });
  b.fine(() => { b.rod(0.3, 0.14, [-8.5, 2.86, 0], 'y', '#3a4046', steel, 18); b.pipe([[tail - 0.02, 1.4, 1.0], [tail - 0.06, 2.9, 1.0]], 0.02, bright, chrome, 6); b.pipe([[tail - 0.02, 1.4, 0.6], [tail - 0.06, 2.9, 0.6]], 0.02, bright, chrome, 6); for (let i = 0; i < 6; i++) b.rod(0.014, 0.4, [tail - 0.05, 1.55 + i * 0.24, 0.8], 'z', bright, chrome, 6); });
  b.box([head - tail - 0.3, 0.3, 1.3], [(head + tail) / 2, 0.96, 0], '#8c2f27', steel);
  for (const x of [-3.1, -4.9, -6.5, -8.1]) { small(x, 0.5); b.mirrored(() => b.block([0.5, 0.4, 0.16], [x, 0.5, 1.02], '#2f3438', steel, 0.04)); }
  // Both ends: lamps, buffers and hooks
  for (const way of [1, -1]) b.place([0, 0, 0], { y: way > 0 ? 0 : 180 }, () => {
    const end = 9.15;
    b.box([0.14, 0.42, 2.7], [end - 0.05, 0.86, 0], '#a5342a', steel);
    b.mirrored(() => { b.rod(0.12, 0.42, [end + 0.2, 1.06, 0.87], 'x', '#2b2f33', soot, 12); b.rod(0.25, 0.05, [end + 0.42, 1.06, 0.87], 'x', '#8b959d', steel, 18); oldLamp(b, [end + 0.06, 1.5, 0.95], 0.15, 1); });
    if (way > 0) { oldLamp(b, [8.5, boiler.y + 1.06, 0], 0.17, 1.4); b.box([0.9, 0.06, 2.6], [8.75, 1.3, 0], '#33383c', steel); }
    b.part(parts.couplings, () => { b.block([0.34, 0.24, 0.16], [end + 0.06, 0.94, 0], iron, steel, 0.03); b.fine(() => { b.pipe([[end + 0.2, 1.06, 0], [end + 0.36, 1.0, 0], [end + 0.34, 0.86, 0], [end + 0.22, 0.84, 0]], 0.045, '#4a525a', steel, 8); for (const z of [-0.3, 0.3]) b.pipe([[end + 0.02, 0.98, z], [end + 0.26, 0.9, z], [end + 0.24, 0.6, z * 1.1]], 0.03, '#16191d', plastic, 6); }); });
  });
}

/** Two round engines, a shining skin, and a small wheel below the tail. On the ground its nose points to the sky. */
export function addOldPlane(b: Kit, look: CarrierLook, isFlying: boolean): void {
  const parts = carrierParts.plane;
  const hull = hulls.air_old;
  const { middle } = hull;
  const isNew = isStepDone(look, 'wings');
  const metal = isNew ? { gloss: 0.8, metal: 0.55, rust: 0.25 } : { gloss: 0.15, rust: 0.6, dirt: 1 };
  const build = () => {
    b.anchor(parts.right, [4.2, middle - 0.35, 3.2]).anchor(parts.left, [4.2, middle - 0.35, -3.2]).anchor(parts.propellers, [5.2, middle - 0.3, 2.9]).anchor(parts.tyres, [2.5, 0.5, 2.9]).anchor(parts.flaps, [-1.2, middle - 0.5, 7.5]).anchor(parts.instruments, [7.1, middle + 0.9, 0.4]).anchor(parts.hull, [-2.5, middle + 0.2, 1.2]);
    b.part(parts.hull, () => {
      hull.skin(b);
      b.mirrored(() => {
        hull.pane(b, [[6.55, 16], [7.05, 18], [6.95, 50], [6.55, 48]]);
        hull.pane(b, [[7.14, 30], [7.3, 86], [6.72, 86], [6.96, 54]]);
        for (let i = 0; i < 6; i++) hull.pane(b, [[4.35 - i * 1.15, 6], [4.95 - i * 1.15, 6], [4.95 - i * 1.15, 32], [4.35 - i * 1.15, 32]]);
        b.fine(() => { for (const x of [5.6, 3.4, 1.1, -1.2, -3.4, -5.5]) hull.band(b, x, x + 0.025, '#8b959d', steel, 0.003); });
        b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, 1.4, middle + 0.78, 4.4, 0.4)] }, [4.7, 0.5], [1.4, middle + 0.82, 0.91], [1, 0, 0], [0, 0.74, -0.67]);
        b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -4.9, middle + 0.2, 1.8, 0.4)] }, [1.9, 0.44], [-4.9, middle + 0.22, 0.98], [1, 0.02, 0.1], [0, 1, -0.1]);
        if (look.name && !look.extras?.includes('sign-nose')) b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 7, middle - 0.28, 1, 0.25)] }, [1.1, 0.25], [6.85, middle - 0.3, 1.0], [1, 0, -0.16], [0, 1, 0.3]);
      });
      b.onLeft(() => b.fine(() => hull.door(b, [-4.1, -2.5], [-38, 40], 0.022, '#4c565e')));
    });
    const silver = isNew ? '#d9dfe3' : '#8d9289';
    b.mirrored(() => {
      slab(b, [4.0, middle - 0.86, 0.6], [4.0, middle - 0.86, 3.4], [4.2, 0.5], [4.2, 0.5], silver, metal);
      slab(b, [4.0, middle - 0.86, 3.4], [1.55, middle + 0.1, 13.4], [4.2, 0.5], [1.5, 0.16], silver, metal);
      slab(b, [1.55, middle + 0.1, 13.4], [0.95, middle + 0.15, 14.1], [1.5, 0.16], [0.7, 0.06], look.second, metal);
      b.part(parts.flaps, () => b.fine(() => { for (const [z0, z1] of [[1.5, 3.9], [5.4, 9], [9.2, 12.8]] as const) { const at = (z: number): Vec => { const t = Math.max(0, (z - 3.4) / 10); return [-0.2 + t * 0.25, middle - 0.86 + t * 0.96, z]; }; const [p, q] = [at(z0), at(z1)]; b.faces([[[p[0] + 0.75, p[1] + 0.1, z0], [p[0] + 0.05, p[1] + 0.02, z0], [q[0] + 0.05, q[1] + 0.02, z1], [q[0] + 0.75, q[1] + 0.08, z1]]], '#c3cad0', metal); } }));
    });
    for (const [part, side] of [[parts.right, 1], [parts.left, -1]] as const) {
      const [x, y, z] = [3.9, middle - 0.55, side * 2.95];
      b.part(part, () => {
        b.place([x, y, z], { y: 90 }, () => b.turned([[0, -3.2], [0.2, -2.9], [0.55, -1.6], [0.72, -0.2], [0.8, 0.4], [0.82, 1.1], [0.74, 1.3], [0.6, 1.32]], [0, 0, 0], ...b.paint(), 26));
        b.rod(0.62, 0.04, [x + 1.18, y, z], 'x', '#24282b', soot, 24);
        // Nine cylinders in a star
        b.fine(() => { for (let i = 0; i < 9; i++) b.place([x + 1.2, y, z], { x: i * 40 }, () => { b.block([0.16, 0.38, 0.17], [0, 0.18, 0], '#6b757c', steel, 0.03); for (let k = 0; k < 4; k++) b.box([0.18, 0.02, 0.2], [0, 0.24 + k * 0.08, 0], '#39424a', steel); }); b.rod(0.2, 0.2, [x + 1.3, y, z], 'x', '#8b959d', chrome, 16); b.pipe([[x + 0.2, y - 0.5, z + side * 0.55], [x - 0.6, y - 0.6, z + side * 0.7], [x - 1.2, y - 0.6, z + side * 0.72]], 0.1, '#6b5444', { gloss: 0.3, metal: 0.5, rust: 1 }, 10); });
        b.outlet([x - 1.25, y - 0.6, z + side * 0.72]);
      });
      b.part(parts.propellers, () => {
        b.place([x + 1.42, y, z], { y: 90 }, () => b.turned([[0.2, 0], [0.16, 0.14], [0, 0.26]], [0, 0, 0], '#c3cad0', chrome, 16));
        for (let i = 0; i < 3; i++) b.place([x + 1.48, y, z], { x: i * 120 + 35 }, () => { b.block([0.06, 1.44, 0.24], [0, 0.14, 0], '#2b2f33', { gloss: 0.5 }, 0.04, { y: 30 }); b.box([0.066, 0.16, 0.242], [0, 1.44, 0], '#e9c53c', { gloss: 0.35 }, { y: 30 }); });
      });
      if (!isFlying) b.part(parts.tyres, () => b.wheel([2.5, 0.55, z], () => { b.rod(0.55, 0.36, [2.5, 0.55, z], 'z', '#1d2125', { gloss: 0.2, rust: 0 }, 26); b.rod(0.25, 0.4, [2.5, 0.55, z], 'z', '#c3cad0', chrome, 16); for (const s of [-0.26, 0.26]) b.bar([2.5, 0.55, z + s], [3.1, middle - 0.9, z + s], 0.1, '#8b959d', steel); b.bar([2.5, 0.6, z], [1.4, middle - 0.9, z], 0.07, '#8b959d', steel); }));
    }
    // A round fin, and the tail plane below it
    for (const way of [1, -1]) { slab(b, [-5.6, middle + 0.95, 0], [-7.8, middle + 3.0, 0], [3.9, 0.24 * way], [1.9, 0.16 * way], look.second, metal, true); slab(b, [-7.8, middle + 3.0, 0], [-8.7, middle + 3.5, 0], [1.9, 0.16 * way], [0.7, 0.06 * way], look.second, metal, true); }
    b.part(parts.flaps, () => b.mirrored(() => { slab(b, [-6.5, middle + 0.5, 0.3], [-7.7, middle + 0.55, 3.9], [2.6, 0.22], [1.3, 0.12], silver, metal); slab(b, [-7.7, middle + 0.55, 3.9], [-8.2, middle + 0.56, 4.3], [1.3, 0.12], [0.5, 0.05], silver, metal); }));
    b.mirrored(() => b.picture({ kind: 'text', text: look.company.slice(0, 1).toUpperCase(), style: 'bare', colours: [clear, inkOn(look.second)] }, [1.1, 1.1], [-8.0, middle + 2.0, 0.16], [1, 0, 0], [0, 1, 0]));
    if (isStepDone(look, 'cockpit')) b.part(parts.instruments, () => b.fine(() => { b.pipe([[6.1, middle + 1.5, 0], [-8.0, middle + 3.3, 0]], 0.008, '#2b3238', plastic, 4); b.bar([6.1, middle + 1.0, 0], [6.1, middle + 1.5, 0], 0.04, bright, plastic); b.mirrored(() => b.pipe([[7.9, middle - 0.6, 0.35], [8.0, middle - 1.0, 0.36], [8.45, middle - 1.0, 0.36]], 0.02, bright, chrome, 6)); b.place([4.9, middle + 1.28, 0], {}, () => b.ball([0.5, 0.3, 0.3], [0, 0, 0], '#39424a', steel)); }));
    b.part(parts.tyres, () => { if (isFlying) { b.mirrored(() => b.rod(0.55, 0.3, [2.2, middle - 1.1, 2.95], 'z', '#1d2125', { gloss: 0.2, rust: 0 }, 20)); } b.bar([-7.9, middle + 0.1, 0], [-8.2, 1.84, 0], 0.09, '#8b959d', steel); b.rod(0.22, 0.14, [-8.3, 1.76, 0], 'z', '#1d2125', { gloss: 0.2, rust: 0 }, 16); });
    b.ball([0.18, 0.13, 0.13], [1.3, middle + 0.14, 13.9], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
    b.ball([0.18, 0.13, 0.13], [1.3, middle + 0.14, -13.9], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
    b.mirrored(() => { b.rod(0.14, 0.05, [3.05, middle - 0.2, 7.4], 'x', bright, white, 14); b.lamp([3.2, middle - 0.2, 7.4], 1, '#ffe9bd'); });
  };
  // It turns around its large wheels until the small one behind touches the ground.
  const tilt = 8.35;
  if (isFlying) build();
  else b.place([2.5 * (1 - Math.cos((tilt * Math.PI) / 180)) - 0.55 * -Math.sin((tilt * Math.PI) / 180), 0.55 * (1 - Math.cos((tilt * Math.PI) / 180)) - 2.5 * Math.sin((tilt * Math.PI) / 180), 0], { z: tilt }, build);
}

/** A tug with a tall chimney. Behind its house there is a little room for freight. */
export function addOldTug(b: Kit, look: CarrierLook): void {
  const parts = carrierParts.boat;
  const sheer = (x: number) => 1.15 + (x > 0 ? (x / 12) ** 2 * 1.15 : (-x / 12) ** 2 * 0.25);
  const edge: Point[] = [[-12.3, 0.9], [-12, 1.9], [-10.8, 2.65], [-8, 2.95], [3.5, 2.95], [7.5, 2.55], [10.2, 1.6], [11.9, 0.5], [12.15, 0.05]];
  const below: Point[] = [[-10.9, 0.6], [-10.6, 1.3], [-9.6, 2.1], [-7.6, 2.6], [3.2, 2.65], [6.9, 2.1], [9.4, 1.15], [10.9, 0.35], [11.1, 0.03]];
  b.anchor(parts.hull, [2, 0.8, 2.9]).anchor(parts.engine, [-1.2, 4.6, 0]).anchor(parts.gearbox, [-3.6, 1.3, 1.6]).anchor(parts.screw, [-10.6, 0, 0.5]).anchor(parts.rudder, [-11.6, 0.3, 0.2]).anchor(parts.pumps, [8.4, sheer(8.4) + 0.4, 0.9]);
  b.part(parts.hull, () => {
    b.mirrored(() => {
      for (let i = 1; i < edge.length; i++) {
        const [[ax, az], [bx, bz], [cx, cz], [dx, dz]] = [edge[i - 1]!, edge[i]!, below[i - 1]!, below[i]!];
        b.faces([[[cx, 0.25, cz], [dx, 0.25, dz], [bx, sheer(bx), bz], [ax, sheer(ax), az]]], ...b.paint());
        b.faces([[[cx * 0.97, -1, cz * 0.6], [dx * 0.97, -1, dz * 0.6], [dx, 0.25, dz], [cx, 0.25, cz]]], '#8a3328', { gloss: 0.3, rust: 1 });
        // The low wall around the deck, and a thick rope as a fender
        b.bar([ax, sheer(ax) + 0.28, az], [bx, sheer(bx) + 0.28, bz], 0.09, ...b.paint(0.06), 0.58);
        if (isStepDone(look, 'ropes')) b.fine(() => b.bar([ax, sheer(ax) - 0.1, az + 0.1], [bx, sheer(bx) - 0.1, bz + 0.1], 0.2, '#9a7f55', { gloss: 0.05 }, 0.2));
      }
      if (isStepDone(look, 'ropes')) b.fine(() => { for (const x of [-9, -5.5, -2, 1.5, 5, 8.4]) { const z = x < 3.5 ? 2.95 : x < 7.5 ? 2.84 : 2.3; b.place([x, sheer(x) - 0.55, z + 0.12], {}, () => b.turned([[0.2, -0.1], [0.34, -0.12], [0.4, 0], [0.34, 0.12], [0.2, 0.1]], [0, 0, 0], '#1b1f23', { gloss: 0.15 }, 16)); } });
      b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -5.5, 0.72, 1.8, 0.3)] }, [1.9, 0.3], [-6.8, 0.72, 2.86], [1, 0, 0], [0, 1, 0.12]);
      if (!look.extras?.includes('sign-bow')) b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, 8.5, 1.1, 1.8, 0.4)] }, [1.9, 0.42], [8.75, 1.28, 2.06], [0.93, 0.03, -0.35], [0, 1, 0.12]);
    });
    b.faces(edge.slice(1).map(([bx, bz], i) => { const [ax, az] = edge[i]!; return [[ax, sheer(ax), az], [bx, sheer(bx), bz], [bx, sheer(bx), -bz], [ax, sheer(ax), -az]] as [Vec, Vec, Vec, Vec]; }), '#7a5a3c', { gloss: 0.15 });
    b.faces([[[-12.3, sheer(-12.3), -0.9], [-10.9, 0.25, -0.6], [-10.9, 0.25, 0.6], [-12.3, sheer(-12.3), 0.9]]], ...b.paint());
  });
  // The long low house, and the wheelhouse of dark wood in front
  const wood = { gloss: 0.55 };
  const cream = '#efe6d0';
  b.block([8.6, 1.45, 3.5], [0, 1.15, 0], cream, { gloss: 0.4 }, 0.12);
  b.block([9, 0.1, 3.9], [0, 2.6, 0], look.second, { gloss: 0.5 }, 0.04);
  b.mirrored(() => { for (const x of [-3.2, -1.7, -0.2, 1.3, 2.8]) { b.rod(0.24, 0.03, [x, 1.98, 1.76], 'z', gold, brass, 20); b.rod(0.18, 0.045, [x, 1.98, 1.76], 'z', '#14202a', { gloss: 1 }, 18); } b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, '#5a3a22'] }, [3.9, 0.4], [-0.2, 2.38, 1.765], [1, 0, 0], [0, 1, 0]); });
  b.block([2.5, 1.05, 2.7], [2.7, 2.7, 0], '#6b3f22', wood, 0.06);
  b.block([2.4, 1.0, 2.6], [2.7, 3.75, 0], '#2a343c', { gloss: 0.5 }, 0.04);
  b.block([3.0, 0.12, 3.2], [2.75, 4.75, 0], cream, { gloss: 0.5 }, 0.05);
  b.mirrored(() => { for (const x of [2.1, 3.3]) darkWindow(b, [[x - 0.5, 3.84, 1.315], [x + 0.5, 3.84, 1.315], [x + 0.5, 4.64, 1.315], [x - 0.5, 4.64, 1.315]]); if (!isStepDone(look, 'bridge')) boards(b, [[1.6, 3.84, 1.32], [3.8, 3.84, 1.32], [3.8, 4.64, 1.32], [1.6, 4.64, 1.32]]); b.fine(() => { for (const y of [2.95, 3.3, 3.65]) b.box([2.54, 0.02, 0.02], [2.7, y, 1.355], '#4f2d17', wood); }); });
  for (const z of [-0.82, 0, 0.82]) { darkWindow(b, [[3.915, 3.84, z + 0.37], [3.915, 3.84, z - 0.37], [3.915, 4.64, z - 0.37], [3.915, 4.64, z + 0.37]]); darkWindow(b, [[1.485, 3.84, z - 0.37], [1.485, 3.84, z + 0.37], [1.485, 4.64, z + 0.37], [1.485, 4.64, z - 0.37]]); }
  // The chimney that everybody sees from far away, with the colours of its company
  b.part(parts.engine, () => {
    b.rod(0.62, 3.9, [-1.2, 4.6, 0], 'y', ...b.paint(), 28, 0.56);
    b.rod(0.6, 0.7, [-1.2, 5.55, 0], 'y', look.second, { gloss: 0.5 }, 28, 0.59);
    b.rod(0.6, 0.35, [-1.2, 6.42, 0], 'y', '#1f2224', soot, 28, 0.62);
    b.rod(0.48, 0.02, [-1.2, 6.6, 0], 'y', '#0d0f11', soot, 24);
    b.outlet([-1.2, 6.65, 0]);
    b.fine(() => { b.mirrored(() => b.picture({ kind: 'text', text: look.company.slice(0, 1).toUpperCase(), style: 'bare', colours: [clear, inkOn(look.second)] }, [0.55, 0.55], [-1.2, 5.55, 0.605], [1, 0, 0], [0, 1, 0])); b.rod(0.05, 2.6, [-0.42, 4.4, 0], 'y', gold, brass, 10); b.rod(0.09, 0.3, [-0.42, 5.75, 0], 'y', gold, brass, 12); });
    b.hidden(() => { b.rod(0.95, 2.8, [-1.6, 0.4, 0], 'x', '#3a4046', steel, 24); b.block([1.6, 1.3, 1.2], [-4, -0.6, 0], '#4b8a5a', steel, 0.08); });
  });
  b.fine(() => {
    // Air pipes that turn with the wind, life belts, a boat, a bell, and ropes
    for (const [x, z] of [[-2.9, 1.1], [-2.9, -1.1], [0.5, 1.2], [0.5, -1.2]] as const) { b.rod(0.15, 0.8, [x, 3.05, z], 'y', cream, { gloss: 0.5 }, 12); b.place([x + 0.05, 3.5, z], { z: -40 }, () => { b.rod(0.24, 0.36, [0, 0, 0], 'x', cream, { gloss: 0.5 }, 14); b.rod(0.2, 0.37, [0.01, 0, 0], 'x', '#a5342a', { gloss: 0.3 }, 14); }); }
    b.mirrored(() => b.place([2.7, 3.25, 1.4], {}, () => b.turned([[0.18, -0.05], [0.32, -0.06], [0.36, 0], [0.32, 0.06], [0.18, 0.05]], [0, 0, 0], '#e2552f', plastic, 18)));
    // The little boat, with a cover over it and the two blocks on which it lies
    const boat = (long: number, wide: number): Point[] => [[-1, 0.35], [-0.86, 0.8], [-0.4, 1], [0.35, 0.94], [0.8, 0.55], [1, 0], [0.8, -0.55], [0.35, -0.94], [-0.4, -1], [-0.86, -0.8], [-1, -0.35]].map(([u, v]): Point => [u! * long, v! * wide]);
    b.place([-3.25, 3.12, 0], { x: -90 }, () => { b.profile(boat(1.35, 0.52), 0.42, '#f2f4f5', { gloss: 0.5 }, 0.04); b.profile(boat(1.38, 0.55), 0.08, '#6b3f22', { gloss: 0.5 }, 0.01, 0.23); b.profile(boat(1.1, 0.38), 0.12, '#3f6c93', { gloss: 0.1 }, 0.03, 0.3); });
    for (const x of [-4, -2.5]) b.box([0.14, 0.2, 1], [x, 2.7, 0], '#6b3f22', plastic);
    b.rod(0.13, 0.2, [4.1, 4.95, 0], 'y', gold, brass, 14, 0.08);
    if (isStepDone(look, 'ropes')) for (const r of [0.2, 0.3, 0.4]) b.place([-9.8, sheer(-9.8) + 0.06, 1.2], { x: 90 }, () => b.turned([[r - 0.045, -0.04], [r + 0.045, -0.04], [r + 0.045, 0.04], [r - 0.045, 0.04]], [0, 0, 0], '#b59a68', { gloss: 0.05 }, 18));
  });
  // The mast, and the hook that has pulled a hundred boats
  b.pipe([[4.6, 2.65, 0], [4.5, 7.1, 0]], 0.06, '#a8814f', plastic, 8);
  b.ball([0.18, 0.18, 0.18], [4.5, 7.2, 0], '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
  b.fine(() => b.pipe([[4.5, 7.0, 0], [11.4, sheer(11.4) + 0.5, 0]], 0.012, '#2b3238', plastic, 4));
  b.part(parts.gearbox, () => { b.hidden(() => b.block([1, 0.8, 0.8], [-6.4, -0.4, 0], '#3f6fae', steel, 0.06)); b.rod(0.24, 0.5, [-5.2, 1.5, 0], 'y', iron, steel, 14); b.fine(() => b.pipe([[-5.2, 1.75, 0], [-5.75, 1.75, 0], [-5.9, 1.55, 0], [-5.7, 1.42, 0]], 0.07, '#4a525a', steel, 8)); });
  // What it carries stands behind, in crates and sacks.
  heldOn(look.loads ?? []).slice(0, 8).forEach((colour, i) => b.block([0.95, 0.72, 1.05], [-7 - (i % 4) * 1.06, sheer(-8) + 0.02 + (i > 5 ? 0.74 : 0), i % 2 ? 0.62 : -0.62], colour, { gloss: 0.15 }, 0.06));
  oldLamp(b, [4.0, 5.1, 0], 0.16, 1.5);
  b.ball([0.2, 0.2, 0.14], [3.4, 4.5, 1.66], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.2, 0.2, 0.14], [3.4, 4.5, -1.66], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  b.part(parts.screw, () => { for (let i = 0; i < 4; i++) b.place([-10.6, -0.35, 0], { x: i * 90 }, () => b.block([0.08, 0.72, 0.36], [0, 0.03, 0], '#c9913a', chrome, 0.03, { y: 30 })); });
  b.part(parts.rudder, () => { b.block([1.0, 1.7, 0.1], [-11.6, -0.9, 0], '#8a3b2c', steel, 0.02); b.rod(0.06, 1.4, [-11.5, 1.1, 0], 'y', '#59636c', steel, 8); });
  b.part(parts.pumps, () => { b.fine(() => { b.rod(0.26, 1, [8.4, sheer(8.4) + 0.36, 0], 'z', '#59636c', steel, 16); for (const z of [-0.55, 0.55]) b.rod(0.38, 0.08, [8.4, sheer(8.4) + 0.36, z], 'z', iron, steel, 18); }); b.block([0.4, 0.45, 0.4], [7.5, sheer(7.5), 1.1], '#3d78b8', steel, 0.04); });
}
