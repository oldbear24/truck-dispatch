import { mountainsFrom, upright } from './mountains';
import { chance } from './path';
import type { Thing } from './pieces';
import type { Area, Box } from './tiles';

// Life in a valley between high mountains: huts with a fence and hay, cows, flowers beside the road, and rocks that have fallen from the
// walls. There are few kinds, and in low land there is none of it.

interface Place {
  box: Box;
  /** Height on the screen where the forest ends. */
  trees: number;
  /** The land before anybody has built a road, and the land as it is now. */
  natural: (x: number, z: number) => number;
  heightAt: (x: number, z: number) => number;
  groundAt: (x: number, z: number) => Area | undefined;
  /** Metres to the way of the truck, positive on its right side. */
  beside: (x: number, z: number) => number;
  /** Whether nothing else stands there, with this much room around it. */
  isFree: (x: number, z: number, room: number) => boolean;
  add: (thing: Thing, x: number, z: number, turn: number, width: number, height: number, depth: number, shade: number) => void;
  spread: (apart: number, seed: number, see: (x: number, z: number, luck: number) => void) => void;
}

/** Metres on the screen in which a mountain has to be close to the valley. */
const close = 330;

export function addAlps({ box, trees, natural, heightAt, groundAt, beside, isFree, add, spread }: Place): void {
  const [mx, mz] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const around = [-1, -0.5, 0, 0.5, 1].flatMap((a) => [-1, -0.5, 0, 0.5, 1].map((b) => natural(mx + a * close, mz + b * close)));
  const [low, high] = [Math.min(...around), Math.max(...around)];
  // So close, already half of the height is a mountain.
  if (mountainsFrom(low, low + 2 * (high - low)) < 0.3 || high < trees - 1100 * upright) return;

  /** How much the land goes up within some metres, and the way up. */
  const slopeAt = (x: number, z: number, reach: number) => {
    const [dx, dz] = [heightAt(x + reach, z) - heightAt(x - reach, z), heightAt(x, z + reach) - heightAt(x, z - reach)];
    return { up: Math.hypot(dx, dz) / (2 * reach), turn: Math.atan2(dz, dx) };
  };
  const isMeadow = (x: number, z: number) => {
    const ground = groundAt(x, z)?.ground;
    if (heightAt(x, z) > trees + 250 * upright) return false;
    return ground === 'meadow' || ground === 'field' || (!ground && heightAt(x, z) > trees - 700 * upright);
  };

  // A hut with its back to the hill, a fence beside it, and hay in front of it
  spread(58, 131, (x, z, luck) => {
    const far = Math.abs(beside(x, z));
    if (luck > 0.42 || far > 150 || !isMeadow(x, z) || !isFree(x, z, 7)) return;
    const { up, turn } = slopeAt(x, z, 4);
    if (up > 0.34) return;
    const size = 0.85 + 0.5 * chance(x, z, 132);
    const along = -turn + Math.PI / 2;
    add('hut', x, z, along, 6.4 * size, 4.7 * size, 5 * size, chance(x, z, 133));
    const [ax, az] = [Math.cos(along), -Math.sin(along)];
    const [down, side] = [Math.PI + turn, chance(x, z, 134) < 0.5 ? 1 : -1];
    for (let i = 0; i < 7; i++) {
      const out = side * (5.4 * size + 1.5 + i * 3);
      const [px, pz] = [x + ax * out, z + az * out];
      if (!isMeadow(px, pz) || !isFree(px, pz, 2)) break;
      // It goes up and down with the land.
      if (Math.abs(heightAt(px + ax * 1.5, pz + az * 1.5) - heightAt(px - ax * 1.5, pz - az * 1.5)) < 1.1) add('fence', px, pz, along, 3, 1, 1, chance(px, pz, 135));
    }
    for (let i = 0; i < 3; i++) {
      const [px, pz] = [x + Math.cos(down) * 9 - ax * side * (2 + i * 3.6), z + Math.sin(down) * 9 - az * side * (2 + i * 3.6)];
      if (chance(px, pz, 136) < 0.7 && isMeadow(px, pz) && isFree(px, pz, 2)) add('haystack', px, pz, luck * 60 + i, 1.7, 2.3, 1.7, chance(px, pz, 137));
    }
  });

  // Cows keep together.
  spread(85, 141, (x, z, luck) => {
    if (luck > 0.4 || Math.abs(beside(x, z)) > 120 || !isMeadow(x, z)) return;
    for (let i = 0; i < 6; i++) {
      const [px, pz] = [x + 22 * (chance(x, z, 142 + i) - 0.5), z + 22 * (chance(x, z, 152 + i) - 0.5)];
      if (isMeadow(px, pz) && isFree(px, pz, 3) && slopeAt(px, pz, 2).up < 0.45) add('cow', px, pz, 6.28 * chance(x, z, 162 + i), 1, 1, 1, chance(x, z, 172 + i));
    }
  });

  spread(8, 181, (x, z, luck) => {
    if (luck > 0.34 || Math.abs(beside(x, z)) > 62 || !isMeadow(x, z) || !isFree(x, z, 0) || slopeAt(x, z, 2).up > 0.6) return;
    // Some meadows are full of them, and others have none.
    if (chance(Math.floor(x / 40), Math.floor(z / 40), 182) < 0.45) return;
    add('flowers', x, z, luck * 90, 2.6 + 4 * luck, 1, 2.6 + 4 * luck, chance(x, z, 183));
  });

  // Rocks lie below a wall that is steep, and here and there above the forest.
  spread(11, 191, (x, z, luck) => {
    if (Math.abs(beside(x, z)) > 170 || luck > 0.5) return;
    const { up, turn } = slopeAt(x, z, 3);
    if (up > 0.8) return;
    const ground = groundAt(x, z)?.ground;
    if (ground === 'water' || ground === 'town' || ground === 'works' || ground === 'forest') return;
    const isBelow = heightAt(x + Math.cos(turn) * 17, z + Math.sin(turn) * 17) - heightAt(x, z) > 15;
    const isHigh = heightAt(x, z) > trees && luck < 0.12;
    if (!(isBelow || isHigh) || !isFree(x, z, 2)) return;
    const size = 0.9 + 3.6 * chance(x, z, 192) ** 3;
    add('rock', x, z, luck * 40, size * 1.25, size * 0.9, size, chance(x, z, 193));
  });
}
