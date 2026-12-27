import { type Builder, type Look, turned, type Vec } from './kit';

export type WheelStyle = 'steel' | 'alloy' | 'covers';

interface Wheel {
  style: WheelStyle;
  radius: number;
  width: number;
  paint: string;
  /** The hub sticks out on steered axles and lies deep inside on driven ones. */
  hub: 'out' | 'deep';
}

const rubber: Look = { gloss: 0.12, dirt: 0.8 };
const chrome: Look = { gloss: 0.8, metal: 0.75, rust: 0.5 };
const sides = 24;

/** Height of the axle, so that the flat bottom facet of the tyre stands on the ground. */
export const axleHeight = (radius: number) => radius * Math.cos(Math.PI / sides);

/** One wheel. `side` is 1 for the side towards Z and -1 for the other. */
export function addWheel(b: Builder, x: number, outer: number, side: 1 | -1, wheel: Wheel): void {
  const { radius: r, width: w, style, hub } = wheel;
  const at: Vec = [x, axleHeight(r), side * outer];
  b.place(at, { y: side > 0 ? 0 : 180 }, () => {
    b.add(turned([[0.1, -w], [r - 0.06, -w], [r, -w + 0.07], [r, -0.07], [r - 0.05, 0], [r * 0.68, 0.015]], sides), '#23272c', rubber);

    const rim = r * 0.68;
    if (style === 'covers') {
      b.add(turned([[rim, 0.015], [rim - 0.03, 0.04], [rim * 0.6, 0.085], [0, 0.095]], sides), wheel.paint, { gloss: 0.75, rust: 0.3 });
      b.add(turned([[0.11, 0.085], [0.09, 0.115], [0, 0.115]], 12), '#e8edf2', chrome);
      return;
    }

    const depth = hub === 'deep' ? -0.17 : -0.07;
    const colour = style === 'alloy' ? '#dfe6ec' : '#c3c9cd';
    const look: Look = style === 'alloy' ? chrome : { gloss: 0.4, rust: 1 };
    b.add(turned([[rim, 0.015], [rim - 0.02, 0.03], [rim - 0.05, 0.015], [rim - 0.075, depth]], sides), colour, look);
    if (style === 'steel') {
      b.add(turned([[rim - 0.07, depth], [0.15, depth + 0.02], [0, depth + 0.02]], sides), colour, look);
      ring(8, (rim - 0.07 + 0.15) / 2, (px, py) => b.rod(0.036, 0.02, [px, py, depth + 0.016], 'z', '#2b3036', { dirt: 0.5 }, 8));
    } else {
      b.add(turned([[rim - 0.07, depth - 0.04], [0, depth - 0.04]], sides), '#22272d', { dirt: 0.7 });
      ring(8, (rim - 0.07) / 2 + 0.05, (px, py, turn) => b.box([rim - 0.16, 0.055, 0.045], [px, py - 0.0275, depth - 0.02], colour, look, { z: turn }));
    }
    b.add(turned(hub === 'deep'
      ? [[0.14, depth], [0.13, depth + 0.1], [0.05, depth + 0.13], [0, depth + 0.13]]
      : [[0.13, depth], [0.11, 0.05], [0.05, 0.08], [0, 0.08]], 12), style === 'alloy' ? '#c9d2da' : '#8f989f', look);
  });
}

function ring(count: number, radius: number, add: (x: number, y: number, turn: number) => void): void {
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    add(Math.cos(angle) * radius, Math.sin(angle) * radius, (angle * 180) / Math.PI);
  }
}
