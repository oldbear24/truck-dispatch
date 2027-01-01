import { BoxGeometry, Group, type Material, Mesh, Points } from 'three';
import { addBuilding } from '../yard/models/buildings';
import { Builder } from '../yard/models/kit';
import { door, forklift, lampPost, matt, pallet, pane, rollerDoor, roofUnit, solarRoof, tree, wallLamp } from '../yard/models/props';
import { type Nature, natureOf, type Season } from '../yard/outside';
import { turningAt, wayIn } from './docking';
import { type Footprint, footprints, isBerth, isLand, type SpotKind } from './footprints';
import type { Site } from './yards';

// Places to load and stops on the map in 3D. Quick models from the parts of the yard. The front looks along Z, to the street.

const paint = '#f4f6f7';
export const boxes = ['#c9402f', '#2f6fb0', '#3f8f5a', '#e08a2c', '#d9dde0', '#7a4b8c'] as const;
const walls: Partial<Record<SpotKind, readonly [wall: string, edge: string]>> = {
  port: ['#d5dce1', '#2f6fb0'], rail: ['#d9d4c8', '#c9402f'], industrial: ['#cfc6b8', '#5b6873'], warehouse: ['#e8ecef', '#e08a2c'], market: ['#f0e8d8', '#3f8f5a'], customer: ['#f0e8d8', '#7a4b8c'],
};

function ground(b: Builder, { left, right, back, front }: Footprint): void {
  b.block([right - left, 0.4, front - back], [(left + right) / 2, -0.4, (front + back) / 2], '#6a737b', matt, 0.05);
}

/** Lines between the places, which lie along Z. */
function lines(b: Builder, from: number, z: number, count: number, wide: number, long: number): void {
  for (let i = 0; i <= count; i++) b.box([0.16, 0.014, long], [from + i * wide, 0.004, z], paint, matt);
}

/** A parked truck of somebody. From above, one sees little more than its colours. */
export function lorry(b: Builder, x: number, z: number, turn: number, colour: string, load: string): void {
  b.place([x, 0, z], { y: turn }, () => {
    b.block([2.5, 2.7, 9.8], [0, 1.15, -2.2], load, { gloss: 0.35 }, 0.06);
    b.block([2.4, 2.8, 2.1], [0, 0.55, 4.5], colour, { gloss: 0.5 }, 0.12);
    b.box([2.1, 0.9, 0.06], [0, 2, 5.56], '#24303a', { gloss: 0.8 });
    b.box([2, 0.6, 12.6], [0, 0.45, -0.8], '#30373d', matt);
    for (const at of [4.4, 1.2, -4.4, -5.8]) b.rod(0.5, 2.46, [0, 0.5, at], 'x', '#1f2326', matt, 10);
  });
}

export function container(b: Builder, x: number, y: number, z: number, colour: string, long = 12, isAcross = false): void {
  b.block(isAcross ? [long, 2.55, 2.4] : [2.4, 2.55, long], [x, y, z], colour, { gloss: 0.3 }, 0.05);
}

/** A crane on rails that carries containers across. */
function crane(b: Builder, x: number, z: number, wide: number, colour: string): void {
  for (const side of [-1, 1]) for (const deep of [-4, 4]) b.box([0.8, 12, 0.8], [x + (side * wide) / 2, 0, z + deep], colour, { gloss: 0.4 });
  for (const deep of [-4, 4]) b.box([wide + 5, 1.1, 0.9], [x, 12, z + deep], colour, { gloss: 0.4 });
  for (const side of [-1, 1]) b.box([0.8, 0.8, 8.8], [x + (side * wide) / 2, 11.2, z], colour, { gloss: 0.4 });
  b.block([2.6, 1.4, 5], [x + 3, 13, z], '#2f3943', { gloss: 0.4 }, 0.06);
  for (const deep of [-1, 1]) b.box([0.08, 5.2, 0.08], [x + 3, 7.8, z + deep], '#2f3943', matt);
  container(b, x + 3, 5.3, z, boxes[3], 6);
}

/** How the hall stands and where its ramps are. At some of them, there is always a truck of somebody. */
function hallOf(kind: SpotKind) {
  const isSmall = kind === 'customer';
  const hasCrane = kind === 'port' || kind === 'rail';
  const [wide, high, deep, x] = isSmall ? [30, 6, 11, 0] : hasCrane ? [30, 7.5, 14, -15] : [54, kind === 'warehouse' ? 10.5 : 8, 16, 0];
  const front = footprints[kind].back + 1.5 + deep;
  const [docks, step] = [isSmall ? 3 : hasCrane ? 4 : 8, 5.4];
  const at = (i: number) => x + (i - (docks - 1) / 2) * step - (isSmall ? 4 : 0);
  return { isSmall, hasCrane, wide, high, deep, x, front, docks, step, at, busy: isSmall ? [1] : hasCrane ? [0, 2] : [0, 3, 4, 6] };
}
/** The places for trucks at a stop. */
function rowOf(kind: SpotKind) {
  const { left, right, back } = footprints[kind];
  if (kind === 'fuel') return { room: 2, z: -0.5, at: (i: number) => left + 3 + i * 4.4, busy: [] };
  const room = kind === 'services' ? 9 : kind === 'rest_area' ? 8 : Math.floor((right - left - 4) / 4.4);
  return { room, z: back + 9, at: (i: number) => left + 2 + (i + 0.5) * 4.4, busy: Array.from({ length: room }, (_, i) => i).filter((i) => (i * 5 + room) % 3 === 0) };
}
/** The free places for trucks that they can reach: the middle of each one. Everybody looks to the street, with the doors at the ramp. */
export const baysOf = (kind: SpotKind): { x: number; z: number }[] => freeOf(kind).filter(({ x }) => turningAt(footprints[kind], x));
function freeOf(kind: SpotKind): { x: number; z: number }[] {
  if (walls[kind]) {
    const { docks, at, front, busy } = hallOf(kind);
    return Array.from({ length: docks }, (_, i) => i).filter((i) => !busy.includes(i)).map((i) => ({ x: at(i), z: front + 7.6 }));
  }
  const { room, at, z, busy } = rowOf(kind);
  return Array.from({ length: room }, (_, i) => i).filter((i) => !busy.includes(i)).map((i) => ({ x: at(i), z }));
}

function loadingPlace(b: Builder, kind: SpotKind, nature: Nature): void {
  const foot = footprints[kind];
  const [wall, colour] = walls[kind]!;
  ground(b, foot);
  // The hall stands at the back, with its ramps to the front.
  const { isSmall, hasCrane, wide, high, deep, x, front, docks, step, at, busy } = hallOf(kind);
  b.block([wide, high, deep], [x, 0, front - deep / 2], wall, { gloss: 0.2 }, 0.06);
  b.block([wide + 0.3, 0.7, deep + 0.3], [x, high - 0.5, front - deep / 2], colour, { gloss: 0.4 }, 0.05);
  b.box([wide - 0.6, 0.04, deep - 0.6], [x, high + 0.22, front - deep / 2], '#87929b', matt);
  for (let i = -1; i <= 1; i++) roofUnit(b, [x + i * wide * 0.3, high + 0.24, front - deep * 0.65], 1.3);
  if (kind === 'warehouse') solarRoof(b, [x + 8, high + 0.24, front - 4], 5, 2);
  for (let i = 0; i < docks; i++) {
    rollerDoor(b, [at(i), 1.1, front], [3, 3.2], '#c8d2d9', i % 3 === 1 ? 0.6 : 0);
    b.box([3.6, 1.05, 0.5], [at(i), 0, front + 0.2], '#2f3943', matt);
    b.box([0.35, 0.35, 0.12], [at(i) + 2.15, 2.6, front + 0.02], '#3f8f5a', { gloss: 0.4, glow: '#5fe08a', glowPower: 0.8 });
    if (i % 2 === 0) wallLamp(b, [at(i) + 2.7, 5, front], 7);
  }
  lines(b, at(0) - step / 2, front + 8, docks, step, 14);
  // Some trucks stand at the ramps, with their doors to the hall.
  for (const i of busy) lorry(b, at(i), front + 7.6, 0, boxes[(i + 1) % boxes.length]!, i % 2 ? '#e6eaed' : boxes[(i + 4) % boxes.length]!);
  door(b, [x + wide / 2 - 1.2, 0, front], '#3f6c93');
  if (hasCrane) {
    for (let i = 0; i < 6; i++) for (let k = 0; k < 2; k++) for (let y = 0; y < 1 + ((i * 3 + k) % 3); y++) container(b, 7 + i * 3.2, y * 2.6, foot.back + 9 + k * 13, boxes[(i + k * 2 + y) % boxes.length]!);
    crane(b, 15.5, foot.back + 20, 24, kind === 'port' ? '#2f6fb0' : '#ffb81c');
  }
  if (kind === 'industrial') {
    for (const i of [0, 1, 2]) b.rod(2.3, 11, [foot.right - 4 - i * 5.2, 5.5, foot.back + 23], 'y', '#d5dce1', { gloss: 0.4, metal: 0.3 }, 16);
    for (const i of [0, 1]) b.rod(0.8, 9, [x - 18 + i * 4, high + 4, front - deep + 3], 'y', '#a2573f', matt, 12, 0.6);
  }
  if (kind === 'market') for (let i = 0; i < 5; i++) {
    b.block([4, 0.16, 3.2], [-26 + i * 5, 2.6, foot.front - 6], boxes[i % boxes.length]!, { gloss: 0.3 }, 0.04, { x: 8 });
    b.box([3.4, 1, 1.6], [-26 + i * 5, 0, foot.front - 6], '#a8713d', matt);
    for (const side of [-1.8, 1.8]) b.box([0.1, 2.6, 0.1], [-26 + i * 5 + side, 0, foot.front - 6], '#5b6873', matt);
  }
  if (isSmall) {
    for (const i of [0, 1, 2]) pane(b, [x + 8 + i * 2.4, 1.2, front], [2, 1.8], 0.8);
    b.block([8, 0.2, 2], [x + 10.4, 3.4, front + 1], colour, { gloss: 0.4 }, 0.04);
  }
  forklift(b, [at(docks - 1) + 4.4, 0, front + 4], 150);
  for (const i of [0, 1, 2]) pallet(b, [foot.right - 3 - i * 2, 0, foot.front - 3], 2 + i, boxes[i]!);
  for (const side of [-1, 1]) lampPost(b, [side * (foot.right - 1.5), 0, foot.front - 8], side > 0 ? 180 : 0);
  if (!hasCrane) tree(b, [foot.left + 3, 0, foot.front - 3], 1.1, 0, nature);
}

function stopPlace(b: Builder, kind: SpotKind, nature: Nature): void {
  const foot = footprints[kind];
  const { left, right, back, front, gate } = foot;
  ground(b, foot);
  if (kind === 'fuel') {
    b.place([3, 0, -3], {}, () => addBuilding(b, 'fuel', 2, nature));
    shop(b, 14, -7, 10, '#c9402f');
    price(b, right - 2, front - 2);
    return;
  }
  // Places for trucks along the back
  const { room, z, at, busy } = rowOf(kind);
  lines(b, left + 2, z, room, 4.4, 15);
  for (const i of busy) lorry(b, at(i), z, 0, boxes[(i + 2) % boxes.length]!, boxes[(i * 2 + 4) % boxes.length]!);
  for (const x of [left + 1.2, right - 1.2]) lampPost(b, [x, 0, front - 4], x < 0 ? 0 : 180);
  if (kind === 'services') {
    b.place([10, 0, -2], {}, () => addBuilding(b, 'fuel', 3, nature));
    shop(b, 32, -12, 20, '#3f8f5a');
    price(b, right - 2, front - 2);
    lines(b, 21, 2, 7, 2.7, 5);
  } else if (kind === 'rest_area') {
    // A hut with toilets, and tables under trees
    b.block([7, 3, 4], [14, 0, back + 6], '#d9c7a4', { gloss: 0.2 }, 0.05);
    b.block([8.2, 0.24, 5.2], [14, 3, back + 6], '#5b6873', matt, 0.04, { x: 4 });
    for (const x of [12.4, 15.6]) door(b, [x, 0, back + 8], '#3f6c93');
    for (const [x, zz] of [[22, back + 6], [28, back + 9], [22, back + 14]] as const) {
      b.box([1.8, 0.1, 0.8], [x, 0.75, zz], '#a8713d', matt);
      for (const side of [-0.75, 0.75]) b.box([1.8, 0.08, 0.32], [x, 0.45, zz + side], '#a8713d', matt);
      tree(b, [x + 2.6, 0, zz - 1.6], 1.2, (x * 7) % 1, nature);
    }
  }
  sign(b, gate + 6, front - 1.5);
}

function shop(b: Builder, x: number, z: number, wide: number, colour: string): void {
  b.block([wide, 4, 9], [x, 0, z], '#f0ece2', { gloss: 0.25 }, 0.06);
  b.block([wide + 0.8, 0.7, 10], [x, 3.8, z + 0.3], colour, { gloss: 0.4 }, 0.06);
  for (let at = -wide / 2 + 1.8; at < wide / 2 - 1; at += 2.4) pane(b, [x + at, 1, z + 4.5], [2, 2.2], 0.9);
  roofUnit(b, [x + wide * 0.2, 4.5, z - 2]);
  wallLamp(b, [x, 3.6, z + 4.5], 8);
}

/** The tall sign with the prices. */
function price(b: Builder, x: number, z: number): void {
  b.box([0.4, 8, 0.4], [x, 0, z], '#5b6873', { gloss: 0.4 });
  b.block([2.6, 4, 0.4], [x, 4.6, z], '#2f3943', { gloss: 0.4 }, 0.05);
  for (const y of [5, 6, 7]) b.box([1.9, 0.5, 0.06], [x, y, z + 0.22], '#ffd48a', { gloss: 0.4, glow: '#ffd48a', glowPower: 0.9 });
}

/** The blue P. */
function sign(b: Builder, x: number, z: number): void {
  b.rod(0.06, 3.4, [x, 1.7, z], 'y', '#c8d2d9', { gloss: 0.4 }, 8);
  b.block([1.3, 1.3, 0.1], [x, 2.7, z], '#1f5fae', { gloss: 0.5 }, 0.03);
  b.box([0.18, 0.9, 0.04], [x - 0.2, 2.9, z + 0.06], paint, matt);
  for (const [y, w] of [[3.62, 0.5], [3.2, 0.5]] as const) b.box([w, 0.16, 0.04], [x + 0.05, y, z + 0.06], paint, matt);
  b.box([0.16, 0.5, 0.04], [x + 0.3, 3.26, z + 0.06], paint, matt);
}

export function createSpot(kind: SpotKind, nature: Nature): Group {
  const b = new Builder();
  if (walls[kind]) loadingPlace(b, kind, nature);
  else stopPlace(b, kind, nature);
  return b.build();
}

/** Where a vehicle stands, in metres in the large frame, and where it looks. */
export interface Bay { x: number; y: number; z: number; turn: number }

/** So near, in metres from the camera, one is there. */
const [seenFrom, goneFrom] = [2100, 2700];

/** The way from the road to the gate, as a share of the way in. From further away than this, in metres, a vehicle comes in at the gate. */
export const fromRoad = 0.35;
const roadNear = 90;

export class Spots {
  readonly group = new Group();
  private sites = new Map<string, Site & { kind: SpotKind }>();
  private shown = new Map<string, Group>();
  /** One of each kind. All others share its corners. */
  private models = new Map<SpotKind, Group>();
  private foot = new BoxGeometry(1, 1, 1);

  constructor(private season: Season | undefined, private ground: Material) {}

  add(sites: readonly Site[]): void {
    for (const site of sites) if (!site.kind.startsWith('yard-') && !isBerth(site.kind) && !isLand(site.kind)) this.sites.set(site.id, { ...site, kind: site.kind as SpotKind });
  }

  /** Which place each vehicle has. It keeps it until it leaves. */
  private bays = new Map<number, { spot: string; bay: number }>();

  /** Gives every vehicle that stands somewhere a free place. */
  park(vehicles: readonly { id: number; spot: string | null }[]): void {
    const now = new Map(vehicles.flatMap(({ id, spot }) => (spot !== null && this.sites.has(spot) ? [[id, spot] as const] : [])));
    for (const [id, { spot }] of this.bays) if (now.get(id) !== spot) { this.bays.delete(id); this.poses.delete(id); }
    for (const [id, spot] of now) {
      if (this.bays.has(id)) continue;
      const taken = new Set([...this.bays.values()].flatMap((b) => (b.spot === spot ? [b.bay] : [])));
      const bay = baysOf(this.sites.get(spot)!.kind).findIndex((_, i) => !taken.has(i));
      if (bay >= 0) this.bays.set(id, { spot, bay });
    }
  }
  /** Where a vehicle is on its way in or out, from 0 at the gate to 1 in its place. Below 0, it comes from the road, which has to be near. */
  poseOf(id: number, share: number, road: { x: number; z: number }): Bay | null {
    const own = this.bays.get(id);
    const site = own && this.sites.get(own.spot);
    const bay = site && baysOf(site.kind)[own.bay];
    if (!site || !bay) return null;
    const { x, z, turn } = wayIn(footprints[site.kind], bay, share);
    const [cos, sin] = [Math.cos(site.turn), Math.sin(site.turn)];
    const pose = { x: site.x + x * cos + z * sin, y: site.high + 0.25, z: site.z - x * sin + z * cos, turn: site.turn + turn };
    if (share < 0) {
      const [dx, dz] = [pose.x - road.x, pose.z - road.z];
      if (Math.hypot(dx, dz) < roadNear) Object.assign(pose, { x: pose.x + (dx * share) / fromRoad, z: pose.z + (dz * share) / fromRoad });
    }
    this.poses.set(id, pose);
    return pose;
  }
  private poses = new Map<number, Bay>();
  /** Where it is now, for its sign. */
  placeOf(id: number): Bay | null {
    return this.bays.has(id) ? this.poses.get(id) ?? this.bayOf(id) : null;
  }
  bayOf(id: number): Bay | null {
    const own = this.bays.get(id);
    const site = own && this.sites.get(own.spot);
    const bay = site && baysOf(site.kind)[own.bay];
    if (!site || !bay) return null;
    const [cos, sin] = [Math.cos(site.turn), Math.sin(site.turn)];
    return { x: site.x + bay.x * cos + bay.z * sin, y: site.high + 0.25, z: site.z - bay.x * sin + bay.z * cos, turn: site.turn - Math.PI / 2 };
  }

  /** The middle of one, in metres in the large frame. */
  middleOf(id: string): { x: number; z: number } | null {
    const site = this.sites.get(id);
    if (!site) return null;
    const { left, right, back, front } = footprints[site.kind];
    const [x, z, cos, sin] = [(left + right) / 2, (back + front) / 2, Math.cos(site.turn), Math.sin(site.turn)];
    return { x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos };
  }

  /** Puts them on the land, at most one new kind in each picture. It says whether there is a new one or one less. */
  step(camera: { x: number; y: number; z: number }, base: { x: number; z: number }): boolean {
    let [isBusy, isNew] = [false, false];
    for (const [id, site] of this.sites) {
      const far = Math.hypot(site.x - base.x - camera.x, site.z - base.z - camera.z, site.high - camera.y);
      let shown = this.shown.get(id);
      if (far > (shown ? goneFrom : seenFrom)) {
        if (shown) { shown.removeFromParent(); this.shown.delete(id); isNew = true; }
        continue;
      }
      if (!shown) {
        let model = this.models.get(site.kind);
        if (!model) {
          if (isBusy) continue;
          isBusy = true;
          this.models.set(site.kind, model = createSpot(site.kind, natureOf(this.season)));
        }
        shown = copyOf(model);
        shown.rotation.y = site.turn;
        // On a slope, it stands on a foot of concrete, as a yard does.
        const { left, right, back, front } = footprints[site.kind];
        const high = Math.max(1, site.high - site.low + 2);
        const foot = new Mesh(this.foot, this.ground);
        foot.scale.set(right - left, high, front - back);
        foot.position.set((left + right) / 2, -high / 2 - 0.42, (front + back) / 2);
        foot.castShadow = foot.receiveShadow = true;
        shown.add(foot);
        this.shown.set(id, shown);
        this.group.add(shown);
        isNew = true;
      }
      shown.position.set(site.x - base.x, site.high + 0.25, site.z - base.z);
    }
    return isNew;
  }

  dispose(): void {
    for (const model of this.models.values()) model.traverse((o) => { if (o instanceof Mesh || o instanceof Points) o.geometry.dispose(); });
    this.foot.dispose();
    this.group.clear();
  }
}

/** With the same corners and materials. A copy by three.js would forget which triangles throw a shadow. */
function copyOf(model: Group): Group {
  const copy = new Group();
  for (const part of model.children) {
    const own = part.clone();
    own.onBeforeShadow = part.onBeforeShadow;
    own.onAfterShadow = part.onAfterShadow;
    copy.add(own);
  }
  return copy;
}
