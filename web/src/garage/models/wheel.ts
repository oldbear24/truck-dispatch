import type { CarePart } from '../catalogue/maintenance';
import type { PartId } from '../catalogue/parts';
import type { Kit, Look } from './kit';

interface Wheel {
  x: number;
  /** Outer side of the tyre, from the middle of the vehicle. */
  outer: number;
  radius: number;
  width: number;
  /** The hub sticks out on steered axles and lies deep inside on driven ones. */
  hub: 'out' | 'deep';
  style: PartId;
  tyres: CarePart;
  /** Corners of the tyre. A trailer has many wheels, so its wheels have fewer. */
  sides?: number;
}

const chrome: Look = { gloss: 0.9, metal: 0.8, rust: 0.4, dirt: 0.7 };
const normal = 20;

/** Height of the axle, so that the flat lower side of the tyre stands on the ground. */
export const axleHeight = (radius: number, sides = normal) => radius * Math.cos(Math.PI / sides);

/** The two wheels of an axle. */
export function addWheels(b: Kit, { x, outer, radius: r, width: w, hub, style, tyres, sides = normal }: Wheel): void {
  // The simple wheel has fewer corners, so its middle is lower.
  const y = axleHeight(r, b.isSmall ? 10 : sides);
  // Without air, the tyre lies on the ground with its sides pressed out.
  const ground = b.flat - y;
  const flat = (build: () => void, above = 0) => (b.flat ? b.shaped((p) => { if (p.y < ground + above) { p.z += (ground - p.y) * (p.z > -w / 2 ? 0.7 : -0.7); p.y = ground + above; } }, build) : build());
  b.mirrored(() => b.place([x, y, outer], {}, () => b.wheel([0, 0, 0], () => {
    const rim = r * 0.64;
    b.part(tyres, () => flat(() => {
      const rubber: Look = { gloss: 0.12, dirt: 0.8 };
      if (!b.isSmall) b.turned([[rim, -w], [r, -w + 0.05]], [0, 0, 0], '#23272c', rubber, sides);
      b.turned([[r, b.isSmall ? -w : -w + 0.05], [r, -0.07]], [0, 0, 0], '#25292e', { ...rubber, kind: 'tread' }, sides);
      b.turned([[r, -0.07], [r - 0.07, 0], [rim + 0.05, 0.02], [rim, -0.005]], [0, 0, 0], '#23272c', rubber, sides);
    }));
    // Between two wheels
    if (w > 0.5) b.part(tyres, () => flat(() => {
      b.turned([[r + 0.002, -w / 2 - 0.045], [r + 0.002, -w / 2 + 0.045]], [0, 0, 0], '#0b0d10', { gloss: 0, dirt: 0.3 }, sides);
    }, 0.004));
    b.part('brakes', () => addRim(b, rim, hub, style, sides));
  })));
}

function addRim(b: Kit, rim: number, hub: Wheel['hub'], style: PartId, sides: number): void {
  const colour = b.coat.rims;
  const painted: Look = { gloss: 0.45, rust: 1 };
  if (b.isSmall) {
    b.turned([[rim, -0.005], [rim * 0.5, -0.05], [0, 0.02]], [0, 0, 0], style === 'wheels-covers' ? b.coat.main : colour, painted);
    return;
  }
  if (style === 'wheels-covers') {
    const [paint, look] = b.paint(0, { rust: 0.3 });
    b.turned([[rim, 0], [rim - 0.03, 0.045], [rim * 0.55, 0.075], [0.1, 0.08]], [0, 0, 0], paint, { ...look, kind: 'plain' }, sides);
    b.turned([[0.12, 0.075], [0.09, 0.105], [0, 0.105]], [0, 0, 0], '#e8edf2', chrome, 12);
    return;
  }
  const depth = hub === 'deep' ? -0.17 : -0.07;
  const isAlloy = style === 'wheels-alloy';
  const [lip, lipLook]: [string, Look] = isAlloy ? ['#dfe6ec', chrome] : [colour, painted];
  b.turned([[rim, -0.005], [rim - 0.025, 0.025], [rim - 0.06, 0.01], [rim - 0.085, depth]], [0, 0, 0], lip, lipLook, sides);
  if (isAlloy) {
    b.turned([[rim - 0.08, depth - 0.05], [0, depth - 0.05]], [0, 0, 0], '#1b1f24', { dirt: 0.7 }, sides);
    for (let i = 0; i < 8; i++) b.place([0, 0, depth - 0.02], { z: i * 45 }, () => b.box([rim - 0.12, 0.075, 0.06], [(rim - 0.12) / 2 + 0.06, -0.0375, 0], lip, lipLook));
  } else {
    b.turned([[rim - 0.08, depth], [0.13, depth + 0.025], [0, depth + 0.025]], [0, 0, 0], colour, painted, sides);
    const holes = sides < normal ? 6 : 8;
    for (let i = 0; i < holes; i++) {
      const a = (i / holes) * Math.PI * 2;
      const at = (rim - 0.08 + 0.13) / 2 + 0.02;
      b.turned([[0.036, 0], [0, 0]], [Math.cos(a) * at, Math.sin(a) * at, depth + 0.022], '#1b2025', { dirt: 0.5 }, 6);
    }
  }
  const high = hub === 'deep' ? depth + 0.12 : 0.05;
  if (style === 'wheels-caps') {
    b.turned([[rim - 0.055, 0.015], [rim - 0.075, 0.032], [rim - 0.1, 0.01]], [0, 0, 0], '#e8edf2', chrome, sides);
    b.turned([[0.165, depth + 0.015], [0.15, high - 0.01], [0.09, high + 0.045], [0, high + 0.06]], [0, 0, 0], '#e8edf2', chrome, 12);
  } else {
    b.turned([[0.13, depth + 0.02], [0.11, high], [0.05, high + 0.03], [0, high + 0.03]], [0, 0, 0], isAlloy ? '#c9d2da' : blendHub(colour), isAlloy ? chrome : painted, 8);
  }
}

const blendHub = (colour: string) => (colour === '#c3c9cd' ? '#8f989f' : colour);
