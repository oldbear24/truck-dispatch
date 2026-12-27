import { type Builder, type Look, turned, type Vec } from './kit';

interface Wheel {
  radius: number;
  width: number;
  /** The hub sticks out on steered axles and lies deep inside on driven ones. */
  hub: 'out' | 'deep';
}

const rubber: Look = { gloss: 0.12 };
const rimLook: Look = { gloss: 0.4 };
const rimColour = '#c3c9cd';
const sides = 16;

/** Height of the axle, so that the flat bottom facet of the tyre stands on the ground. */
export const axleHeight = (radius: number) => radius * Math.cos(Math.PI / sides);

/** One steel wheel. `side` is 1 for the side towards Z and -1 for the other. */
export function addWheel(b: Builder, x: number, outer: number, side: 1 | -1, { radius: r, width: w, hub }: Wheel): void {
  const at: Vec = [x, axleHeight(r), side * outer];
  b.place(at, { y: side > 0 ? 0 : 180 }, () => {
    b.add(turned([[0.1, -w], [r - 0.06, -w], [r, -w + 0.07], [r, -0.07], [r - 0.05, 0], [r * 0.68, 0.015]], sides), '#23272c', rubber);
    const rim = r * 0.68;
    const depth = hub === 'deep' ? -0.17 : -0.07;
    b.add(turned([[rim, 0.015], [rim - 0.02, 0.03], [rim - 0.05, 0.015], [rim - 0.075, depth]], sides), rimColour, rimLook);
    b.add(turned([[rim - 0.07, depth], [0.15, depth + 0.02], [0, depth + 0.02]], sides), rimColour, rimLook);
    b.add(turned(hub === 'deep'
      ? [[0.14, depth], [0.13, depth + 0.1], [0.05, depth + 0.13], [0, depth + 0.13]]
      : [[0.13, depth], [0.11, 0.05], [0.05, 0.08], [0, 0.08]], 8), '#8f989f', rimLook);
  });
}
