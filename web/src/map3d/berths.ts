import { BoxGeometry, Group, type Material, Mesh } from 'three';
import { Builder } from '../yard/models/kit';
import { bollard, door, forklift, lampPost, matt, pallet, pane, rollerDoor, roofUnit, wallLamp } from '../yard/models/props';
import { type Nature, natureOf, type Season } from '../yard/outside';
import { type BerthKind, footprints, isBerth } from './footprints';
import { boxes, container, lorry } from './spots';
import type { Site } from './yards';

// Where own trains and boats are loaded: a terminal beside the rails with two cranes over them, and a quay with a harbour crane. X goes along the
// rails or the water, which are in front, along Z.

/** One that moves: `step` puts it where it is after some seconds. */
interface Crane { group: Group; step: (seconds: number) => void }
export interface Berth { still: Group; cranes: Crane[] }

const wave = (t: number) => (1 - Math.cos(Math.max(0, Math.min(1, t)) * Math.PI)) / 2;
/** Goes through some values, each of them at its second, and begins again. */
export function along(keys: readonly (readonly [second: number, value: number])[], seconds: number): number {
  const whole = keys.at(-1)![0];
  const at = ((seconds % whole) + whole) % whole;
  const next = Math.max(1, keys.findIndex(([s]) => s > at));
  const [[s0, v0], [s1, v1]] = [keys[next - 1]!, keys[next]!];
  return v0 + (v1 - v0) * wave((at - s0) / (s1 - s0));
}

const made = (build: (b: Builder) => void): Group => { const b = new Builder(); build(b); return b.build(); };
/** Moving parts are not in the shadows of the land, which stand still. */
const withoutShadow = (group: Group): Group => { group.traverse((o) => { o.castShadow = false; }); return group; };

/** The height of the beam of a crane over the rails. */
const beam = 13;

/** `rails` are the metres from the edge of the terminal to the train. The beam reaches a little over it. */
function gantry(x: number, colour: string, load: string, shift: number, rails: number): { still: Group; crane: Crane } {
  const overRails = rails + 5;
  const still = made((b) => {
    for (const dx of [-5, 5]) {
      for (const z of [-2.5, -20.5]) {
        b.bar([x + dx, 0.9, z], [x + dx * 0.72, beam, z], 0.75, colour, { gloss: 0.4 });
        b.box([2.2, 0.9, 1], [x + dx, 0, z], '#2f3943', matt);
      }
      // Two beams from the trucks to the other side of the rails
      b.box([0.9, 1.3, 36 + overRails - 2], [x + dx * 0.36, beam, (overRails - 36) / 2 + 1], colour, { gloss: 0.4 });
    }
    for (const z of [-2.5, -20.5]) { b.box([8.4, 0.8, 0.8], [x, beam - 0.7, z], colour, { gloss: 0.4 }); b.box([10.4, 0.5, 0.5], [x, 1.2, z], colour, { gloss: 0.4 }); }
    for (const z of [overRails - 1, -33]) b.box([4.4, 1.2, 0.7], [x, beam, z], colour, { gloss: 0.4 });
    // A ladder, and a lamp at each end that shines down
    b.box([0.5, 11, 0.12], [x + 4.6, 1.5, -21.1], '#c9d2d8', matt);
    for (const z of [-9, 6]) b.box([0.6, 0.25, 0.6], [x - 2.3, beam - 0.25, z], '#fff3d6', { gloss: 0.6, glow: '#fff1cf', glowPower: 0.9 });
  });
  const trolley = withoutShadow(made((b) => {
    b.block([5.2, 1.1, 3.6], [0, beam + 1.3, 0], '#39444e', { gloss: 0.3 }, 0.05);
    b.block([1.7, 2, 1.9], [3.1, beam - 1.9, 0], colour, { gloss: 0.4 }, 0.08);
    b.box([1.5, 1, 1.94], [3.25, beam - 1.3, 0], '#22303b', { gloss: 0.9 });
    b.ball([0.4, 0.4, 0.4], [0, beam + 2.6, 0], '#ff9a2a', { glow: '#ff9a2a', glowPower: 0.9 });
  }));
  const hook = withoutShadow(made((b) => { b.box([12, 0.35, 2.3], [0, 0, 0], '#e0aa28', { gloss: 0.4 }); }));
  const rope = withoutShadow(made((b) => { for (const dx of [-2, 2]) for (const dz of [-0.9, 0.9]) b.box([0.06, 1, 0.06], [dx, 0, dz], '#20262c', matt); }));
  const box = withoutShadow(made((b) => container(b, 0, -2.55, 0, load, 12, true)));
  const group = new Group();
  group.position.x = x;
  group.add(trolley, hook, rope, box);
  // From the train to the store: take it, lift it, go, set it down, and come back empty. Then the same the other way.
  const turn = 46;
  const z = [[0, rails], [8, rails], [18, -11], [26, -11], [36, rails], [turn, rails]] as const;
  const y = [[0, 10.5], [4, 4.1], [5, 4.1], [9, 10.5], [18, 10.5], [22, 2.6], [23, 2.6], [27, 10.5], [turn, 10.5]] as const;
  return {
    still,
    crane: {
      group,
      step(seconds) {
        const s = seconds + shift;
        const [deep, high] = [along(z, s), along(y, s)];
        trolley.position.z = deep;
        hook.position.set(0, high, deep);
        rope.position.set(0, high + 0.3, deep);
        rope.scale.y = Math.max(0.1, beam + 1.2 - high);
        box.position.set(0, high, deep);
        box.visible = ((s % turn) + turn) % turn > 4.5 && ((s % turn) + turn) % turn < 22.5;
      },
    },
  };
}

function terminal(b: Builder): Crane[] {
  const { left, right, back, front } = footprints.terminal;
  b.block([right - left, 0.4, front - back], [0, -0.4, (front + back) / 2], '#737b81', matt, 0.05);
  // The rails on which the cranes roll, and the lanes for the trucks
  for (const z of [-2.5, -20.5]) b.box([right - left - 4, 0.05, 0.3], [0, 0, z], '#4d5459', matt);
  for (const z of [-22.6, -27, -31.4]) b.box([right - left - 6, 0.014, 0.16], [0, 0.004, z], '#f4f6f7', matt);
  // The store: four rows, and each place has up to three on top of each other
  for (let i = 0; i < 9; i++) for (let k = 0; k < 4; k++) {
    const count = (i * 5 + k * 3 + ((i * k) % 4)) % 4;
    for (let y = 0; y < count; y++) container(b, -58 + i * 13, y * 2.6, -6.2 - k * 3.4, boxes[(i * 2 + k * 3 + y) % boxes.length]!, 12, true);
  }
  for (const [x, z, k] of [[-44, -24.8, 0], [-8, -24.8, 3], [22, -29.2, 4]] as const) b.place([x, 0, z], { y: 90 }, () => lorry(b, 0, 0, 0, boxes[k]!, boxes[(k + 2) % boxes.length]!));
  // A house for the people who plan all this
  b.block([9, 6.4, 8], [right - 7, 0, back + 5.5], '#e8ecef', { gloss: 0.2 }, 0.06);
  b.block([9.4, 0.5, 8.4], [right - 7, 6.2, back + 5.5], '#c9402f', { gloss: 0.4 }, 0.04);
  for (const y of [1.2, 4.1]) for (const x of [-2.6, 0, 2.6]) pane(b, [right - 7 + x, y, back + 9.53], [1.9, 1.4], 0.7);
  door(b, [right - 3.4, 0, back + 9.53], '#3f6c93');
  roofUnit(b, [right - 8, 6.8, back + 5], 1);
  // Their light falls on the ground, so they stand where there is ground around them.
  for (const [x, turn] of [[left + 1.5, 0], [right - 1.5, 180]] as const) lampPost(b, [x, 0, back + 16], turn);
  for (let i = 0; i < 3; i++) pallet(b, [-68 + i * 2, 0, -30], 2, boxes[i]!);
  return [];
}

function quay(b: Builder, nature: Nature): void {
  const { left, right, back, front } = footprints.quay;
  b.block([right - left, 0.4, front - back], [0, -0.4, (front + back) / 2], '#8a8f8d', matt, 0.05);
  // The wall that goes down into the water, with its edge, wood for the boats, ladders and bollards
  b.box([right - left, 6, 1], [0, -6, front - 0.5], '#8f938f', matt);
  b.box([right - left, 0.3, 0.7], [0, 0, front - 0.35], '#c9c6bb', matt);
  for (let x = left + 4; x < right; x += 8) b.box([0.5, 3.6, 0.35], [x, -3.5, front + 0.1], '#4f4036', matt);
  for (const x of [-46, -16, 16, 46]) { b.box([0.6, 3.8, 0.12], [x + 3, -3.6, front + 0.06], '#c9a12f', matt); bollard(b, [x, 0, front - 1.6]); b.rod(0.28, 0.7, [x, 0.35, front - 1.6], 'y', '#2f3943', matt, 12); }
  for (const z of [-2.6, -12.6]) b.box([right - left - 4, 0.05, 0.3], [0, 0, z], '#4d5459', matt);
  for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) for (let y = 0; y < (i * 3 + k * 5 + 1) % 4; y++) container(b, 14 + i * 13, y * 2.6, -17 - k * 3.4, boxes[(i + k * 2 + y * 3) % boxes.length]!, 12, true);
  // A store for what must not get wet
  const wide = 40;
  b.block([wide, 9, 15], [left + 4 + wide / 2, 0, back + 8.5], '#b9775a', { gloss: 0.15 }, 0.06);
  b.profile([[-8.2, 9], [8.2, 9], [0, 12.4]], 0.1, '#b9775a', matt);
  b.block([wide + 0.6, 0.5, 15.6], [left + 4 + wide / 2, 8.9, back + 8.5], '#59636c', { gloss: 0.3 }, 0.04);
  for (let i = 0; i < 4; i++) { rollerDoor(b, [left + 10 + i * 9.4, 0, back + 16.05], [4.6, 4.8], '#3f6c93', i === 1 ? 0.7 : 0); if (i % 2) wallLamp(b, [left + 14.6 + i * 9.4, 6.4, back + 16.05], 7); }
  for (const i of [0, 1, 2]) roofUnit(b, [left + 12 + i * 12, 9.5, back + 7], 1.3);
  // Gravel and coal, which boats carry since there are boats
  for (const [x, colour, size] of [[-4, '#b9a888', 1], [5, '#3a3a3c', 0.8]] as const) b.place([x, 0, -27], {}, () => b.rod(5.6 * size, 4.4 * size, [0, 2.2 * size, 0], 'y', colour, matt, 14, 0.5));
  forklift(b, [left + 22, 0, back + 21], 130);
  for (let i = 0; i < 4; i++) pallet(b, [left + 30 + i * 2.1, 0, back + 20], 1 + (i % 3), boxes[i]!);
  for (const [x, turn] of [[left + 1.5, 0], [right - 1.5, 180]] as const) lampPost(b, [x, 0, front - 9], turn);
  lorry(b, 6, -14.5, 0, boxes[1], boxes[3]);
  void nature;
}

/** A harbour crane that turns on a high foot, between the boat and the store. */
function harbourCrane(): { still: Group; crane: Crane } {
  const [x, top, colour] = [-6, 8.6, '#2f6fb0'];
  const still = made((b) => {
    for (const dx of [-4, 4]) for (const z of [-2.6, -12.6]) { b.bar([x + dx, 0.8, z], [x + dx * 0.5, top, -7.6 + (z + 7.6) * 0.45], 0.7, colour, { gloss: 0.4 }); b.box([1.9, 0.8, 1], [x + dx, 0, z], '#2f3943', matt); }
    b.block([5.4, 0.8, 5.8], [x, top, -7.6], colour, { gloss: 0.4 }, 0.06);
    b.rod(1.9, 1.2, [x, top + 1.3, -7.6], 'y', '#39444e', { gloss: 0.3 }, 18);
  });
  const turning = withoutShadow(made((b) => {
    // Out along X is where the arm points.
    b.block([8.4, 3.4, 4.2], [-2.2, 1.9, 0], colour, { gloss: 0.4 }, 0.1);
    b.block([2, 3, 4.6], [-5.8, 2, 0], '#39444e', { gloss: 0.3 }, 0.08);
    b.block([2.2, 2.4, 1.7], [3, 2.2, 1.5], '#eef1f2', { gloss: 0.4 }, 0.08);
    b.box([0.9, 1.5, 1.74], [3.75, 2.9, 1.5], '#22303b', { gloss: 0.9 });
    for (const z of [-1.1, 1.1]) { b.bar([1.6, 3, z], [23, 20.5, z * 0.25], 0.42, colour, { gloss: 0.4 }); b.bar([-3.5, 5.2, z], [-1, 13, z * 0.4], 0.34, colour, { gloss: 0.4 }); b.bar([-1, 13, z * 0.4], [23, 20.6, z * 0.25], 0.09, '#20262c', matt); }
    for (let i = 1; i < 7; i++) { const t = i / 7; b.bar([1.6 + 21.4 * t, 3 + 17.5 * t, -1.1 + 0.825 * t], [1.6 + 21.4 * (t + 0.07), 3 + 17.5 * (t + 0.07), 1.1 - 0.825 * t], 0.14, colour, { gloss: 0.4 }); }
    b.ball([0.5, 0.5, 0.5], [23, 21, 0], '#ff3a28', { glow: '#ff3a28', glowPower: 0.9 });
  }));
  const rope = withoutShadow(made((b) => { for (const z of [-0.3, 0.3]) b.box([0.06, 1, 0.06], [23, 0, z], '#20262c', matt); }));
  const hook = withoutShadow(made((b) => { b.box([2.3, 0.35, 11.6], [23, 0, 0], '#e0aa28', { gloss: 0.4 }); }));
  const box = withoutShadow(made((b) => container(b, 23, -2.55, 0, boxes[3], 11.6)));
  const arm = new Group();
  arm.position.set(x, top + 1, -7.6);
  arm.add(turning, rope, hook, box);
  const group = new Group();
  group.add(arm);
  const whole = 58;
  // At 90 degrees, the arm is over the water, and at -30 degrees over the store.
  const turns = [[0, 90], [10, 90], [24, -24], [34, -24], [48, 90], [whole, 90]] as const;
  const heights = [[0, 6], [5, -6.4], [6, -6.4], [11, 6], [24, 6], [29, -4.4], [30, -4.4], [35, 6], [whole, 6]] as const;
  return {
    still,
    crane: {
      group,
      step(seconds) {
        const s = ((seconds % whole) + whole) % whole;
        // The first angle is that of the arm against the clock as seen from above, so water in front is at -90.
        arm.rotation.y = (-along(turns, s) * Math.PI) / 180;
        const high = along(heights, s);
        hook.position.y = high;
        rope.position.y = high + 0.3;
        rope.scale.y = Math.max(0.1, 19.4 - high);
        box.position.y = high;
        box.visible = s > 5.5 && s < 29.5;
      },
    },
  };
}

export function createBerth(kind: BerthKind, nature: Nature, out = 9): Berth {
  const still = made((b) => { if (kind === 'terminal') terminal(b); else quay(b, nature); });
  const cranes = kind === 'terminal' ? [gantry(-33, '#ffb81c', boxes[1], 0, out), gantry(21, '#ffb81c', boxes[2], 19, out)] : [harbourCrane()];
  for (const { still: foot } of cranes) still.add(...foot.children);
  return { still, cranes: cranes.map((c) => c.crane) };
}

/** So near, in metres from the camera, one is there. */
const [seenFrom, goneFrom] = [2600, 3300];

export class Berths {
  readonly group = new Group();
  private sites = new Map<string, Site & { kind: BerthKind }>();
  private shown = new Map<string, Berth & { group: Group }>();

  constructor(private season: Season | undefined, private ground: Material) {}

  add(sites: readonly Site[]): void {
    for (const site of sites) if (isBerth(site.kind)) this.sites.set(site.id, { ...site, kind: site.kind });
  }

  /** Where the front of one is, and the direction of its rails or its bank, in metres in the large frame. */
  siteOf(id: string): (Site & { kind: BerthKind }) | null {
    return this.sites.get(id) ?? null;
  }

  /** The middle of the nearest one, if it is not further away than told. */
  nearest(x: number, z: number, most: number): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    for (const site of this.sites.values()) {
      const middle = { x: site.x - Math.sin(site.turn) * 18, z: site.z - Math.cos(site.turn) * 18 };
      const far = Math.hypot(middle.x - x, middle.z - z);
      if (far < most) { most = far; best = middle; }
    }
    return best;
  }

  /** Puts them on the land, and moves their cranes. It says whether there is a new one or one less, which changes the shadows. */
  step(camera: { x: number; y: number; z: number }, base: { x: number; z: number }, seconds: number): boolean {
    let isNew = false;
    for (const [id, site] of this.sites) {
      const far = Math.hypot(site.x - base.x - camera.x, site.z - base.z - camera.z, site.high - camera.y);
      let shown = this.shown.get(id);
      if (far > (shown ? goneFrom : seenFrom)) {
        if (shown) { this.forget(id, shown); isNew = true; }
        continue;
      }
      if (!shown) {
        // One in each picture is enough.
        if (isNew) continue;
        const berth = createBerth(site.kind, natureOf(this.season), site.out);
        const group = new Group();
        group.rotation.y = site.turn;
        group.add(berth.still, ...berth.cranes.map((c) => c.group));
        const { left, right, back, front } = footprints[site.kind];
        const high = Math.max(1, site.high - site.low + 2);
        const foot = new Mesh(new BoxGeometry(right - left, high, front - back - 1), this.ground);
        foot.position.set((left + right) / 2, -high / 2 - 0.42, (front + back) / 2 - 0.5);
        foot.castShadow = foot.receiveShadow = true;
        group.add(foot);
        this.shown.set(id, shown = { ...berth, group });
        this.group.add(group);
        isNew = true;
      }
      shown.group.position.set(site.x - base.x, site.high + 0.25, site.z - base.z);
      if (far < 1500) for (const crane of shown.cranes) crane.step(seconds);
    }
    return isNew;
  }

  private forget(id: string, { group }: { group: Group }): void {
    group.removeFromParent();
    group.traverse((o) => { if (o instanceof Mesh) o.geometry.dispose(); });
    this.shown.delete(id);
  }

  dispose(): void {
    for (const [id, shown] of this.shown) this.forget(id, shown);
  }
}
