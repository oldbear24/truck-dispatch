import type { Fitted } from '../catalogue/rules';
import type { Vehicle } from '../catalogue/vehicles';
import { arc, type Kit, type Look, type Point, type Vec } from './kit';
import { amber, bright, chrome, dark, iron, orange, plastic, steel } from './looks';
import { type Ring, Shell } from './shell';

/** What a builder needs to know about one vehicle. */
export interface Job {
  b: Kit;
  vehicle: Vehicle;
  fitted: Fitted;
  /** What a bad body looks like: 0 for good, 1 with a dent and tape, 2 with parts that hang down. */
  damage: 0 | 1 | 2;
  /** Nobody pulls it. A trailer has its legs down then. */
  isAlone: boolean;
}

/** Where things are on a finished cab, so that accessories find their place. X is measured from the front axle. */
export interface Cab {
  shell: Shell;
  /** Lower and upper edge of the windscreen, and half of its width. */
  windscreen: { low: number; high: number; half: number };
  /** Back and front edge of the side window. */
  window: { back: number; front: number; low: number; high: number };
  /** Lower edge and back of the door. */
  door: { back: number; low: number };
  /** The flat part of the roof. */
  roof: { y: number; front: number; back: number; half: number };
  bumper: { x: number; low: number; high: number; half: number };
  /** Free place for a name plate below the windscreen. */
  plate: { y: number; width: number };
  /** Floor of the cab inside. */
  floor: number;
  /** Lower edge of the lower part behind the front wheel. */
  sill: number;
  /** The second colour begins here: below, and around the windows. */
  waist: [low: number, belt: number];
}

interface Lower {
  /** Front end above the bumper, back end, half of the width and lower edge. */
  front: number;
  back: number;
  half: number;
  sill: number;
  top: number;
  round: Point;
  arch: number;
  axle: number;
  shade?: number;
  bumper: { out: number; low: number; high: number; colour: string; look: Look };
  /** How much the edges of the sides are cut. */
  cut?: number;
  isHanging?: boolean;
  hasSteps?: boolean;
}

/** Everything on a bumper. One that is hanging is held only at its right end, and all of it hangs with it. */
export function onBumper(b: Kit, { high, half }: { high: number; half: number }, isHanging: boolean, build: () => void): void {
  if (!isHanging) return build();
  b.place([0, high, -half], { x: 4 }, () => b.place([0, -high, half], {}, build));
}

/** The part of a truck cab around the front wheels: arches, steps and bumper. */
export function addLower(b: Kit, { front, back, half, sill, top, round, arch, axle, shade = 0.1, bumper, cut: edges = 0.03, isHanging, hasSteps = true }: Lower): void {
  const [paint, look] = b.paint(shade);
  const steps = b.isSmall ? 5 : 9;
  const start = Math.asin(Math.min(1, (sill - axle) / arch));
  const [from, to] = [(start * 180) / Math.PI, 180 - (start * 180) / Math.PI];
  const hole = arc([0, axle], arch, from, to, steps);
  const edge = hole[0]![0];
  b.profile([[edge + 0.02, top], [back, top], [back, sill], ...hole.toReversed(), [edge + 0.02, sill]], half * 2, paint, look, edges);
  if (!b.isSmall) {
    b.profile([...arc([0, axle], arch + 0.035, 6, 174, steps), ...arc([0, axle], arch - 0.03, 174, 6, steps)], half * 2 + 0.05, dark, plastic);
    if (hasSteps) b.mirrored(() => {
      for (const y of [sill + 0.06, (sill + top) / 2 + 0.02]) b.box([Math.max(0.12, -edge - back - 0.1), 0.05, 0.05], [(back - edge) / 2, y, half + 0.01], bright, chrome);
    });
  }
  new Shell([sill + 0.004, top].map((y) => ({ y, front, back: edge, half, round }))).build(b, (_, column) => (column === 'back' ? null : [paint, look]), { bottom: [dark, plastic] });
  b.box([arch * 2 + 0.1, top - 0.47, half * 1.24], [0, 0.45, 0], '#14181c', plastic);
  const { out, low, high, colour, look: shine } = bumper;
  onBumper(b, { high, half }, isHanging ?? false, () => b.place([front, high, 0], {}, () => {
    const cut = Math.min(0.06, (high - low) / 3);
    const ring = (y: number, less: number): Ring => ({ y: y - high, front: out - less, back: edge + 0.03 - front, half: half + 0.03 - less, round: [round[0] + 0.05, round[1] + 0.05] });
    new Shell([ring(low, cut), ring(low + cut, 0), ring(high - cut, 0), ring(high, cut)]).build(b, () => [colour, shine], { top: [colour, shine], bottom: [colour, shine] });
  }));
}

/** Seats, dashboard and steering wheel, which one sees through the windows. */
export function addInside(b: Kit, { shell, floor, windscreen, window }: Cab, isLeftHand = true): void {
  if (b.isSmall) return;
  const front = shell.at(windscreen.low).front;
  const { half } = shell.at(windscreen.low);
  const seat = '#2c3947';
  const back = Math.max(window.back - 0.15, shell.at(windscreen.low).back + 0.12);
  // In a round cab, a dashboard as wide as the cab would look out at both corners.
  const widthAt = (y: number, x: number, most: number) => { let wide = most; while (shell.frontAt(y, wide) < x) wide -= 0.02; return wide; };
  const wide = widthAt(windscreen.low - 0.1, front - 0.19, half - 0.12);
  b.box([0.42, 0.34, wide * 2], [front - 0.425, windscreen.low - 0.36, 0], '#1a1f25', plastic);
  b.box([0.2, windscreen.low - 0.31 - floor, 0.3], [front - 0.44, floor + 0.01, 0], '#1a1f25', plastic);
  b.box([front - back - 0.3, 0.05, widthAt(floor, front - 0.22, half - 0.1) * 2], [(front + back) / 2 - 0.1, floor, 0], '#15191e');
  for (const side of [1, -1]) {
    const z = side * half * 0.5;
    b.box([0.34, windscreen.low - 0.38 - floor, 0.36], [back + 0.42, floor + 0.01, z], '#1a1f25', plastic);
    b.block([0.5, 0.16, 0.52], [back + 0.42, windscreen.low - 0.415, z], seat, { gloss: 0.1 }, 0.05);
    b.block([0.14, 0.72, 0.5], [back + 0.18, windscreen.low - 0.34, z], seat, { gloss: 0.1 }, 0.05, { z: 8 });
    b.block([0.1, 0.18, 0.28], [back + 0.1, windscreen.low + 0.36, z], seat, { gloss: 0.1 }, 0.03, { z: 8 });
  }
  const z = (isLeftHand ? -1 : 1) * half * 0.5;
  b.placeDriver([back + 0.42, windscreen.low - 0.255, z], [front - 0.72, windscreen.low + 0.02, z]);
  b.place([front - 0.72, windscreen.low + 0.02, z], { z: 65 }, () => {
    const points = arc([0, 0], 0.23, 0, 360, 10).map(([x, y]): Vec => [x, 0, y]);
    b.pipe(points, 0.022, '#0e1114', plastic, 5);
    b.box([0.42, 0.03, 0.05], [0, -0.02, 0], '#0e1114', plastic);
  });
}

/** Lines around a door, and its handle. */
export function addDoor(b: Kit, { shell, door, window }: Cab, colour: string, handle: [string, Look] = [dark, plastic]): void {
  // The line stays on the flat part of the side.
  const flat = [door.low, window.low - 0.08].map((y) => shell.at(y)).map((r) => r.front - r.round[0] - 0.02);
  const front = Math.min(window.front + 0.1, ...flat);
  b.mirrored(() => {
    shell.seam(b, [[door.back, window.high], [door.back, door.low], [front, door.low], [front, window.low - 0.08]], colour, 0.022);
    b.box([0.17, 0.04, 0.03], shell.side(door.back + 0.17, window.low - 0.18, 0.012), ...handle);
  });
}

/** Two wipers at rest, along the lower edge of the windscreen, where they hide nothing behind it. */
export function addWipers(b: Kit, { shell, windscreen: { low, high, half } }: Cab): void {
  if (b.isSmall) return;
  for (const z of [-half * 0.62, half * 0.12]) {
    const at = (y: number, z: number): Vec => [shell.frontAt(y, z) + 0.03, y, z];
    b.bar(at(low + 0.03, z), at(low + (high - low) * 0.075, z + half * 0.55), 0.025, '#0d1013');
  }
}

/** A small window in the back wall. It lies on the wall, which leans forward a little. */
export function addRearWindow(b: Kit, shell: Shell, [low, high]: Point, half: number): void {
  const [x, y] = [shell.at(low).back, high - low];
  b.place([x - 0.008, low, 0], { z: -(Math.atan2(shell.at(high).back - x, y) * 180) / Math.PI }, () => {
    b.block([0.02, y, half * 2], [0, 0, 0], '#1c2127', { gloss: 0.4 }, 0.009);
    b.box([0.02, y - 0.08, half * 2 - 0.08], [-0.005, 0.04, 0], '#1b2a39', { gloss: 1, metal: 0.1 });
  });
}

/** A small orange lamp at the corner. */
export function addIndicator(b: Kit, at: Vec, size: Vec): void {
  b.block(size, at, orange, amber, 0.02);
}

export function addFloorOfCab(b: Kit, cab: Cab): void {
  const { back, front, half, round } = cab.shell.at(cab.floor);
  const end = front - round[0] - 0.02;
  b.box([end - back - 0.02, 0.06, half * 2 - 0.02], [(end + back) / 2, cab.floor - 0.03, 0], iron, steel);
}
