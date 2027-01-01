import { chance } from '../ride/path';
import { placeOnMap } from '../ride/relief';
import { type FineRelief, steeper } from './fine';
import { fieldsOf, greenOf, leavesOf } from './palette';
import { type Box, type Points } from '../ride/tiles';
import { addRaised, deckOf, holeOf } from './bridges';
import { addCrossing, postOf } from './crossings';
import type { GateAt, Track } from './trains';
import { addJet, addTower, paintAirfield } from './airfields';
import type { Site } from './yards';
import { Grid } from './grid';
import { addBuilding, addCar, addHouse, addWagon } from './houses';
import { type Solid, SolidBuilder } from './solid';
import { type Building, type Ground, grounds, type Place, type Tile, type Way, type WayKind } from './tile';
import { coreOf, createTown, type House, type Lot, isRoad, rectangle, shifted, sideTracks, type Town, trackApart } from './town';
import { widthOf } from './widths';

// One block of land, ready to be drawn: its shape, a picture of its ground, its houses and its trees. A tile has eight blocks along each side.

export const perTile = 8;
/** Triangles along each side of a block. */
export const cells = 14;
const reach = (box: Box, more: number): Box => [box[0] - more, box[1] - more, box[2] + more, box[3] + more];
const touches = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Trees, ready for the graphics card: sixteen numbers for the place and the size of each one, and three for its colour. */
export interface Wood { places: Float32Array; tones: Float32Array }
export interface Trees { fir: Wood; leafy: Wood }
/** The graphics card counts with light, and not with what the eye sees. */
const light = (colour: string): number[] => [1, 3, 5].map((i) => (parseInt(colour.slice(i, i + 2), 16) / 255) ** 2.2);
export interface Block { size: number; heights: Float32Array; solid: Solid; trees: Trees }


export class TileMaker {
  readonly town: Town;
  private houses = new Map<number, House[]>();
  readonly places: Place[];
  readonly block: number;

  constructor(readonly tile: Tile, private x: number, private y: number, private relief: FineRelief, lots: readonly Lot[] = [], town?: Town) {
    this.town = town ?? createTown(tile, lots);
    this.places = tile.places;
    this.block = tile.size / perTile;
    for (const house of this.town.houses) {
      const key = Math.floor(house.x / this.block) * 100 + Math.floor(house.z / this.block);
      const list = this.houses.get(key);
      if (list) list.push(house);
      else this.houses.set(key, [house]);
    }
  }

  get houseList(): readonly House[] { return this.town.houses; }

  private boxOf(column: number, row: number): Box {
    return [column * this.block, row * this.block, (column + 1) * this.block, (row + 1) * this.block];
  }

  private highAt(x: number, z: number): number {
    return this.relief.heightAt(...placeOnMap({ left: this.x, top: this.y, size: this.tile.size }, x, z));
  }

  create(column: number, row: number, isNear: boolean): Block {
    const { block: size, tile } = this;
    const box = this.boxOf(column, row);
    const [x0, z0] = box;
    const wide = cells + 1;
    const heights = new Float32Array(wide * wide);
    for (let b = 0; b < wide; b++) for (let a = 0; a < wide; a++) heights[b * wide + a] = this.highAt(x0 + (a / cells) * size, z0 + (b / cells) * size);
    const landAt = (x: number, z: number) => heightIn(heights, (x - x0) / size, (z - z0) / size);
    const around = (points: Points): [low: number, middle: number] => {
      let [low, sum] = [Infinity, 0];
      for (let i = 0; i < points.length; i += 2) { const h = landAt(points[i]!, points[i + 1]!); low = Math.min(low, h); sum += h; }
      return [low, sum / (points.length / 2)];
    };

    const to = new SolidBuilder();
    for (const house of this.houses.get(column * 100 + row) ?? []) {
      const [low, middle] = around(rectangle(house.x, house.z, house.turn, house.width, house.depth));
      addHouse(to, house, low, middle, isNear);
    }
    for (const building of tile.buildings) {
      const [mx, mz] = middleOf(building);
      if (mx < box[0] || mz < box[1] || mx >= box[2] || mz >= box[3]) continue;
      const level = this.highAt(mx, mz);
      const ring = building.rings[0]!;
      let low = level;
      for (let i = 0; i < ring.length; i += 2) low = Math.min(low, this.highAt(ring[i]!, ring[i + 1]!));
      addBuilding(to, building, this.groundAt(mx, mz), this.isDense(mx, mz), low - 0.6, level, isNear);
    }
    // Cars beside the streets, which one sees only from near by
    if (isNear) for (const way of tile.ways) {
      if (way.kind !== 'street' || way.isBridge || way.isTunnel || !touches(way.box, box)) continue;
      for (let i = 2; i < way.points.length; i += 2) {
        const [ax, az, bx, bz] = [way.points[i - 2]!, way.points[i - 1]!, way.points[i]!, way.points[i + 1]!];
        const long = Math.hypot(bx - ax, bz - az);
        const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
        for (let s = 9; s < long - 9; s += 6.2) for (const side of [1, -1]) {
          const [x, z] = [ax + dx * s - dz * side * 2.5, az + dz * s + dx * side * 2.5];
          const luck = chance(x * 3, z * 3, 87);
          if (x < box[0] || z < box[1] || x >= box[2] || z >= box[3] || luck > 0.24 || this.groundAt(x, z) === 'forest' || this.groundAt(x, z) === 'field') continue;
          addCar(to, x, z, Math.atan2(-dz, dx) + (side > 0 ? 0 : Math.PI), landAt(x, z), luck * 4);
        }
      }
    }
    for (const [way, edges] of this.town.raised) if (touches(reach(way.box, 5), box)) addRaised(to, way, widthOf[way.kind], edges, box, (x, z) => this.highAt(x, z), isNear, (x, z, dx, dz, most) => this.roomBeside(x, z, dx, dz, most));
    if (isNear) for (const crossing of this.town.crossings) addCrossing(to, crossing, box, landAt);
    for (const wagon of this.town.wagons) if (wagon.x >= box[0] && wagon.x < box[2] && wagon.z >= box[1] && wagon.z < box[3]) addWagon(to, wagon, landAt(wagon.x, wagon.z));
    const isIn = ({ x, z }: { x: number; z: number }) => x >= box[0] && x < box[2] && z >= box[1] && z < box[3];
    for (const jet of this.town.airfield?.jets ?? []) if (isIn(jet)) addJet(to, jet, landAt(jet.x, jet.z));
    for (const tower of this.town.airfield?.towers ?? []) if (isIn(tower)) addTower(to, tower.x, tower.z, landAt(tower.x, tower.z));
    const solid = to.build();
    for (let i = 0; i < solid.position.length; i += 3) { solid.position[i] = solid.position[i]! - x0; solid.position[i + 2] = solid.position[i + 2]! - z0; }
    return { size, heights, solid, trees: this.treesIn(box, landAt) };
  }

  /** A road without its ways down into tunnels. */
  private onLand(way: Way): Way {
    const edges = this.town.raised.get(way);
    if (!edges?.some((e) => e.portal)) return way;
    const flat = edges.filter((e) => e.from > -0.3 || e.to > -0.3);
    return { ...way, points: flat.length ? [flat[0]!.ax, flat[0]!.az, ...flat.flatMap((e) => [e.bx, e.bz])] : [] };
  }

  /** How far one can go in a direction before there is another road, at most as far as told. */
  private roomBeside(x: number, z: number, dx: number, dz: number, most: number): number {
    for (let out = 0; out < most; out += 1.2) if (this.asphaltAt(x + dx * out, z + dz * out)) return Math.max(0.15, out - 1);
    return most;
  }

  private asphalt: Grid | null = null;
  /** Only the roads themselves, without their banks. */
  private asphaltAt(x: number, z: number): boolean {
    if (!this.asphalt) {
      this.asphalt = new Grid(this.tile.size, 1.5);
      for (const way of this.tile.ways) if (!way.isTunnel && !way.isBridge && isRoad(way.kind) && way.kind !== 'track') this.asphalt.line(way.points, widthOf[way.kind] / 2, 1);
    }
    return this.asphalt.at(x, z) === 1;
  }

  private groundAt(x: number, z: number): Ground {
    return grounds[this.town.ground.at(x, z)]!;
  }

  private isDense(x: number, z: number): boolean {
    return this.places.some((p) => !p.isPart && Math.hypot(p.x - x, p.z - z) < coreOf(p.people));
  }

  /** Large trees come first in a list, so that from far away one can draw only its beginning. */
  private treesIn(box: Box, landAt: (x: number, z: number) => number): Trees {
    const { taken, airfield } = this.town;
    const [fir, leafy]: [number[][], number[][]] = [[], []];
    const spread = (apart: number, seed: number, see: (x: number, z: number, luck: number, shade: number) => void) => {
      for (let a = Math.floor(box[0] / apart); a <= box[2] / apart; a++) for (let b = Math.floor(box[1] / apart); b <= box[3] / apart; b++) {
        const [x, z] = [(a + 0.1 + 0.8 * chance(a, b, seed)) * apart, (b + 0.1 + 0.8 * chance(a, b, seed + 1)) * apart];
        if (x >= box[0] && x < box[2] && z >= box[1] && z < box[3]) see(x, z, chance(a, b, seed + 2), chance(a, b, seed + 3));
      }
    };
    const isFree = (x: number, z: number, room: number) => airfield?.quiet.at(x, z) !== 1 && taken.at(x, z) === 0 && taken.at(x + room, z) === 0 && taken.at(x - room, z) === 0 && taken.at(x, z + room) === 0 && taken.at(x, z - room) === 0;
    const add = (to: number[][], x: number, z: number, wide: number, high: number, shade: number) => to.push([x - box[0], landAt(x, z), z - box[1], wide, high, shade]);
    spread(12.5, 11, (x, z, luck, shade) => {
      const ground = this.groundAt(x, z);
      if (ground !== 'forest' && ground !== 'scrub' || !isFree(x, z, 3)) return;
      if (ground === 'scrub') return void (luck < 0.35 && add(leafy, x, z, 4 + 3 * shade, 3.5 + 3 * shade, shade));
      const more = 0.8 + 0.5 * shade;
      const isFir = chance(Math.floor(x / 170), Math.floor(z / 170), 8) + 0.5 * (luck - 0.5) + Math.max(0, landAt(x, z) / steeper - 450) / 900 > 0.42;
      if (isFir) add(fir, x, z, 8.5 * more, 21 * more, luck);
      else add(leafy, x, z, 13 * more, 17 * more, luck);
    });
    spread(13, 31, (x, z, luck, shade) => {
      const ground = this.groundAt(x, z);
      const part = ground === 'park' ? 0.34 : ground === 'homes' ? 0.42 : ground === 'school' ? 0.25 : ground === 'none' ? 0.12 : ground === 'shops' || ground === 'works' ? 0.05 : ground === 'meadow' ? 0.035 : 0;
      // High up in the mountains, no tree grows any more.
      if ((ground === 'meadow' || ground === 'none') && airfield?.quiet.at(x, z)) return;
      if (luck > part || !isFree(x, z, 2.6) || landAt(x, z) > (1950 + 200 * shade) * steeper) return;
      const more = ground === 'homes' ? 0.55 + 0.5 * shade : 0.8 + 0.5 * shade;
      if (shade > 0.86) add(fir, x, z, 6 * more, 13 * more, luck * 2);
      else add(leafy, x, z, 8 * more, 9.5 * more, (luck * 9) % 1);
    });
    // Rows of trees along large roads, and single ones where two fields meet
    for (const way of this.tile.ways) {
      if ((way.kind !== 'primary' && way.kind !== 'secondary' && way.kind !== 'tertiary') || way.isTunnel || way.isBridge || !touches(reach(way.box, 12), box)) continue;
      const out = widthOf[way.kind] / 2 + 4.5;
      for (let i = 2; i < way.points.length; i += 2) {
        const [ax, az, bx, bz] = [way.points[i - 2]!, way.points[i - 1]!, way.points[i]!, way.points[i + 1]!];
        const long = Math.hypot(bx - ax, bz - az);
        for (let s = 6; s < long; s += 13) for (const side of [1, -1]) {
          const [x, z] = [ax + ((bx - ax) * s) / long - ((bz - az) / long) * out * side, az + ((bz - az) * s) / long + ((bx - ax) / long) * out * side];
          const luck = chance(x * 3, z * 3, 57);
          if (x < box[0] || z < box[1] || x >= box[2] || z >= box[3] || luck > 0.3 || taken.at(x, z) !== 0 || airfield?.quiet.at(x, z) === 1 || landAt(x, z) > 1750 * steeper) continue;
          add(leafy, x, z, 6 + 8 * luck, 7 + 10 * luck, (luck * 7) % 1);
        }
      }
    }
    for (const { ground, rings, box: b } of this.tile.areas) {
      if (ground !== 'field' || !touches(b, box)) continue;
      const ring = rings[0]!;
      for (let i = 0; i < ring.length; i += 2) {
        const [x, z] = [ring[i]!, ring[i + 1]!];
        const luck = chance(x, z, 21);
        if (luck < 0.3 && x > box[0] && z > box[1] && x < box[2] && z < box[3] && isFree(x, z, 2)) add(leafy, x, z, 6 + 12 * luck, 6 + 14 * luck, luck * 3);
      }
    }
    const own = leavesOf();
    const lights = { fir: own.fir.map(light), leafy: own.leafy.map(light) };
    const ready = (trees: number[][], kind: 'fir' | 'leafy'): Wood => {
      const order = trees.map((t) => [chance(t[0]!, t[2]!, 3), t] as const).sort((a, b) => a[0] - b[0]);
      const [places, tones] = [new Float32Array(order.length * 16), new Float32Array(order.length * 3)];
      order.forEach(([, [x, y, z, wide, high, luck]], i) => {
        const [cos, sin] = [Math.cos(luck! * 40) * wide!, Math.sin(luck! * 40) * wide!];
        places.set([cos, 0, -sin, 0, 0, high!, 0, 0, sin, 0, cos, 0, x!, y!, z!, 1], i * 16);
        const more = 0.82 + 0.36 * ((luck! * 13) % 1);
        tones.set(lights[kind][Math.floor(chance(i, luck! * 99) * lights[kind].length)]!.map((v) => v * more), i * 3);
      });
      return { places, tones };
    };
    return { fir: ready(fir, 'fir'), leafy: ready(leafy, 'leafy') };
  }

  /** The picture of the ground, seen straight from above. */
  paint(column: number, row: number, pixels: number, isByCard = false): ImageBitmap {
    const [green, fields] = [greenOf(), fieldsOf()];
    const box = this.boxOf(column, row);
    const canvas = new OffscreenCanvas(pixels, pixels);
    // Without a real graphics card, the processor has to paint it, or everything else would wait.
    const c = canvas.getContext('2d', { willReadFrequently: !isByCard })!;
    const scale = pixels / this.block;
    c.setTransform(scale, 0, 0, scale, -box[0] * scale, -box[1] * scale);
    c.lineJoin = 'round';
    c.fillStyle = green.none;
    c.fillRect(box[0], box[1], this.block, this.block);
    const trace = (rings: readonly Points[]) => {
      c.beginPath();
      for (const ring of rings) { for (let i = 0; i < ring.length; i += 2) c[i ? 'lineTo' : 'moveTo'](ring[i]!, ring[i + 1]!); c.closePath(); }
    };
    const isFine = scale > 0.9;

    for (const { ground, rings, box: b, shade } of this.tile.areas) {
      if (!touches(b, box)) continue;
      trace(rings);
      if (ground === 'field') {
        c.fillStyle = fields[Math.floor(shade * fields.length)]!;
        c.fill('evenodd');
        // Lines from the tractor
        c.save();
        c.clip('evenodd');
        const [turn, mx, mz, long] = [chance(b[0], b[1], 3) * Math.PI, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.hypot(b[2] - b[0], b[3] - b[1]) / 2];
        c.translate(mx, mz);
        c.rotate(turn);
        c.strokeStyle = shade * 7 % 1 > 0.5 ? 'rgba(60,50,20,0.13)' : 'rgba(255,250,210,0.13)';
        c.lineWidth = 3;
        c.beginPath();
        for (let at = -long; at < long; at += 12) { c.moveTo(-long, at); c.lineTo(long, at); }
        c.stroke();
        c.restore();
        continue;
      }
      c.fillStyle = green[ground];
      c.fill('evenodd');
      if (ground === 'water') { c.strokeStyle = 'rgba(70,95,70,0.55)'; c.lineWidth = 2.4; c.stroke(); }
    }
    // Gardens and yards are never one single green.
    for (let a = Math.floor(box[0] / 17) - 1; a <= box[2] / 17; a++) for (let b = Math.floor(box[1] / 17) - 1; b <= box[3] / 17; b++) {
      const [x, z, luck] = [(a + chance(a, b, 101)) * 17, (b + chance(a, b, 102)) * 17, chance(a, b, 103)];
      const ground = this.groundAt(x, z);
      if (ground === 'water' || ground === 'field' || ground === 'ice' || luck > 0.6) continue;
      const isHard = ground === 'works' || ground === 'shops' || ground === 'paved' || ground === 'rails';
      const kind = (luck * 5) % 1;
      const [wide, high] = [20 + 24 * chance(a, b, 104), 18 + 16 * luck];
      c.drawImage(spotOf(isHard ? (kind < 0.5 ? '120,117,108' : '215,212,202') : kind < 0.3 ? '182,170,132' : kind < 0.62 ? '96,122,66' : '178,192,120'), x - wide / 2, z - high / 2, wide, high);
    }

    // Bridges are not painted on the ground, only their shadow.
    const over = (w: Way) => w.isBridge && this.town.raised.has(w);
    const near = this.tile.ways.filter((w) => !w.isTunnel && touches(reach(w.box, 16), box));
    // Where a road goes down into a tunnel, nothing of it is painted on the land.
    const ways = near.filter((w) => !over(w)).map((w) => this.onLand(w));
    const stroke = (points: Points, width: number, colour: string, dash: number[] = [], shift = 0) => {
      c.lineWidth = width;
      c.strokeStyle = colour;
      c.setLineDash(dash);
      c.beginPath();
      if (!shift) for (let i = 0; i < points.length; i += 2) c[i ? 'lineTo' : 'moveTo'](points[i]!, points[i + 1]!);
      else for (let i = 0; i < points.length; i += 2) {
        const [a, b] = [Math.max(0, i - 2), Math.min(points.length - 2, i + 2)];
        const [dx, dz] = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!];
        const long = Math.hypot(dx, dz) || 1;
        c[i ? 'lineTo' : 'moveTo'](points[i]! - (dz / long) * shift, points[i + 1]! + (dx / long) * shift);
      }
      c.stroke();
    };
    const of = (...kinds: WayKind[]) => ways.filter((w) => kinds.includes(w.kind));
    c.lineCap = 'round';
    for (const { kind, points } of of('river', 'stream')) stroke(points, widthOf[kind], green.water);
    // Tracks on their stones
    c.lineCap = 'butt';
    // Single sleepers and rails only from near by
    const isClose = scale > 2;
    const view = reach(box, 12);
    const lay = (points: Points) => {
      stroke(points, 2.5, isClose ? '#786c60' : '#887d71', isClose ? [0.5, 0.8] : []);
      if (isClose) for (const side of [-0.75, 0.75]) stroke(points, 0.24, '#5b5650', [], side);
      else stroke(points, 1.1, '#6b635a');
    };
    const rails = of('rail');
    // Side tracks end before a road that crosses the railway.
    const crossed = this.town.crossings.map(({ ends: [a, b] }) => [(a.x + b.x) / 2, (a.z + b.z) / 2] as const).filter(([x, z]) => x > view[0] - 60 && z > view[1] - 60 && x < view[2] + 60 && z < view[3] + 60);
    const yards = this.tile.areas.filter((a) => a.ground === 'rails' && touches(a.box, box));
    if (yards.length) {
      c.save();
      c.beginPath();
      for (const { rings } of yards) for (const ring of rings) { for (let i = 0; i < ring.length; i += 2) c[i ? 'lineTo' : 'moveTo'](ring[i]!, ring[i + 1]!); c.closePath(); }
      c.clip('evenodd');
      for (const { points, isBridge } of rails) if (!isBridge) for (const track of sideTracks) for (const part of partsIn(shifted(points, track * trackApart), view)) for (const rest of awayFrom(part, crossed)) lay(rest);
      c.restore();
    }
    const main = rails.flatMap(({ points }) => partsIn(points, view));
    for (const points of main) stroke(points, 4.6, '#a2978a');
    for (const points of main) lay(points);
    c.lineCap = 'round';
    for (const { points } of of('track')) stroke(points, 2.8, '#b3a583');
    for (const { points } of of('path')) stroke(points, 4, '#c2beb2');
    // A race track: gravel beside it, and red and white kerbs
    const circuits = of('raceway').filter(({ box: b }) => Math.max(b[2] - b[0], b[3] - b[1]) > 150);
    for (const { points } of circuits) stroke(points, 46, 'rgba(206,193,158,0.55)');
    for (const { points } of circuits) { stroke(points, 17.5, '#eceae4'); c.lineCap = 'butt'; stroke(points, 17.5, '#c23b30', [4, 4]); c.lineCap = 'round'; }
    for (const { points } of of('raceway')) stroke(points, circuits.length ? 14 : 8, '#5d6267');
    if (this.town.airfield) paintAirfield(c, this.town.airfield, this.tile.areas.filter((a) => a.ground === 'airfield').map((a) => a.rings), isFine);
    const order: WayKind[] = ['street', 'ramp', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
    const isTownAt = (points: Points) => { const k = Math.floor(points.length / 4) * 2; return ['homes', 'shops', 'works', 'school'].includes(this.groundAt(points[k]!, points[k + 1]!)); };
    // All edges come first, so that no road has a line across it at a junction.
    for (const kind of order) for (const { points } of of(kind)) stroke(points, widthOf[kind] + (isTownAt(points) ? 4.4 : 2.2), isTownAt(points) ? '#c4c0b5' : '#a5a184');
    for (const kind of order) for (const { points } of of(kind)) stroke(points, widthOf[kind], kind === 'street' ? '#83878a' : kind === 'motorway' || kind === 'trunk' ? '#6b7177' : '#767b80');
    c.lineCap = 'butt';
    for (const { kind, points, isOneWay } of ways) {
      if (!isRoad(kind) || kind === 'street' || kind === 'track' || kind === 'path' || kind === 'raceway' || !isFine) continue;
      if (kind !== 'tertiary' && kind !== 'ramp') for (const side of [-1, 1]) stroke(points, 0.32, 'rgba(240,242,242,0.75)', [], side * (widthOf[kind] / 2 - 0.55));
      if (kind !== 'ramp' && (!isOneWay || kind === 'motorway' || kind === 'trunk')) stroke(points, 0.32, 'rgba(240,242,242,0.75)', [4, 6]);
    }
    // The rails go on through the road, between wide boards. Before them is a line where one has to stop.
    for (const { road, ends, rails: inRoad } of this.town.crossings) {
      if (ends.every((e) => e.x < view[0] - 30 || e.z < view[1] - 30 || e.x > view[2] + 30 || e.z > view[3] + 30)) continue;
      for (const points of inRoad) {
        stroke(points, 3.6, road.kind === 'track' ? '#9b8d74' : '#8d857a');
        stroke(points, isClose ? 0.26 : 0.5, '#4d4945', [], -0.75);
        stroke(points, isClose ? 0.26 : 0.5, '#4d4945', [], 0.75);
      }
      if (road.kind === 'track' || !isFine) continue;
      ends.forEach(({ x, z, dx, dz }, i) => { const way = i ? -1 : 1; const half = widthOf[road.kind] / 2; stroke([x, z, x - dz * way * (half - 0.4), z + dx * way * (half - 0.4)], 0.5, 'rgba(240,242,242,0.85)'); });
    }
    for (const { points } of of('tram')) for (const side of [-0.75, 0.75]) stroke(points, 0.34, 'rgba(70,72,74,0.9)', [], side);
    c.setLineDash([]);

    // Below the places of the game, and from their gates to the road
    c.fillStyle = '#83898d';
    for (const { ring, drive } of this.town.placed) for (const shape of [ring, drive]) { trace([shape]); c.fill(); }
    for (const { kind, points } of near.filter(over)) stroke(points, widthOf[kind] + 2, 'rgba(30,35,30,0.28)');
    // It is darker where a house touches the ground.
    for (const [more, strength] of [[3.4, 0.1], [1.4, 0.16]] as const) {
      c.fillStyle = `rgba(35,40,28,${strength})`;
      for (const [key, houses] of this.houses) {
        const [a, b] = [Math.floor(key / 100), key % 100];
        if (Math.abs(a - column) > 1 || Math.abs(b - row) > 1) continue;
        for (const { x, z, turn, width, depth } of houses) {
          if (x < box[0] - 40 || x > box[2] + 40 || z < box[1] - 40 || z > box[3] + 40) continue;
          trace([rectangle(x, z, turn, width + 2 * more, depth + 2 * more)]);
          c.fill();
        }
      }
      c.strokeStyle = c.fillStyle;
      c.lineWidth = 2 * more;
      for (const { rings, box: b } of this.tile.buildings) if (touches(reach(b, 6), box)) { trace(rings); c.stroke(); }
    }
    // Where a road goes down into a tunnel, the land has a hole.
    c.globalCompositeOperation = 'destination-out';
    c.lineCap = 'butt';
    c.setLineDash([]);
    c.strokeStyle = '#000';
    for (const [way, edges] of this.town.raised) {
      if (way.isTunnel || !touches(reach(way.box, 12), box)) continue;
      c.lineWidth = 2 * holeOf(way) + 0.5;
      for (const { ax, az, bx, bz, from, to } of edges) if (from < -0.25 || to < -0.25) { c.beginPath(); c.moveTo(ax, az); c.lineTo(bx, bz); c.stroke(); }
    }
    return canvas.transferToImageBitmap();
  }

  /** The places of the game in this tile, with the highest and the lowest land below each one. */
  sites(): Site[] {
    return this.town.placed.map(({ id, kind, x, z, turn, ring, out }) => {
      const heights = Array.from({ length: 25 }, (_, i) => { const [u, v] = [(i % 5) / 4, Math.floor(i / 5) / 4]; const at = (k: 0 | 1) => (ring[k]! * (1 - u) + ring[k + 2]! * u) * (1 - v) + (ring[k + 6]! * (1 - u) + ring[k + 4]! * u) * v; return this.highAt(at(0), at(1)); });
      return { id, kind, x, z, turn, high: Math.max(...heights), low: Math.min(...heights), ...(out !== undefined && { out }) };
    });
  }

  /** The main railways, for trains. */
  tracks(): Track[] {
    return this.tile.ways.filter((w) => w.kind === 'rail' && !w.isSiding).map((way) => {
      const edges = this.town.raised.get(way);
      if (!edges) return { points: new Float32Array(way.points), decks: null };
      const deck = deckOf(way, edges, (x, z) => this.highAt(x, z));
      return { points: new Float32Array(deck.flatMap((p) => [p.x, p.z])), decks: new Float32Array(deck.map((p) => (Math.abs(p.lift) > 0.2 ? p.y + 0.2 : NaN))) };
    });
  }

  /** Where barriers close when a train comes. */
  gates(): GateAt[] {
    return this.town.crossings.flatMap((c, id) => (c.road.kind === 'track' ? [] : [{ id: String(id), x: (c.ends[0].x + c.ends[1].x) / 2, z: (c.ends[0].z + c.ends[1].z) / 2, posts: [postOf(c, 0), postOf(c, 1)], long: widthOf[c.road.kind] / 2 + 1.4 }]));
  }

  /** Roads on which others drive, in metres from the corner of the tile. `decks` has the height above the sea where a road does not lie on the land. */
  lanes(): { kind: WayKind; points: Float32Array; decks: Float32Array | null; isOneWay: boolean; gates: { id: string; from: number; to: number }[] }[] {
    return this.tile.ways.filter((w) => ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'street', 'ramp'].includes(w.kind) && (!w.isTunnel || this.town.raised.has(w))).map((way) => {
      const edges = this.town.raised.get(way);
      const gates = this.town.crossings.flatMap((c, id) => (c.road === way ? [{ id: String(id), from: c.from, to: c.to }] : []));
      if (!edges) return { kind: way.kind, isOneWay: way.isOneWay, points: new Float32Array(way.points), decks: null, gates };
      const deck = deckOf(way, edges, (x, z) => this.highAt(x, z));
      return { gates, kind: way.kind, isOneWay: way.isOneWay, points: new Float32Array(deck.flatMap((p) => [p.x, p.z])), decks: new Float32Array(deck.map((p) => (p.lift > 0.2 ? p.y + 0.2 : p.lift < -0.2 ? p.y + 0.1 : NaN))) };
    });
  }
}

/** The parts of a line that are not close to any of some places. */
function awayFrom(points: Points, places: readonly (readonly [x: number, z: number])[], room = 46): Points[] {
  if (!places.length) return [points];
  const parts: Points[] = [];
  let part: Points = [];
  for (let i = 0; i + 3 < points.length || i === 0; i += 2) {
    const [ax, az, bx, bz] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
    const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 6));
    for (let k = i ? 1 : 0; k <= count; k++) {
      const [x, z] = [ax + ((bx - ax) * k) / count, az + ((bz - az) * k) / count];
      if (places.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < room * room)) { if (part.length > 2) parts.push(part); part = []; } else part.push(x, z);
    }
  }
  if (part.length > 2) parts.push(part);
  return parts;
}

/** The parts of a line that a box touches. */
function partsIn(points: Points, box: Box): Points[] {
  const parts: Points[] = [];
  let part: Points = [];
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    if (Math.max(ax, bx) < box[0] || Math.min(ax, bx) > box[2] || Math.max(az, bz) < box[1] || Math.min(az, bz) > box[3]) { if (part.length) parts.push(part); part = []; continue; }
    if (!part.length) part.push(ax, az);
    part.push(bx, bz);
  }
  if (part.length) parts.push(part);
  return parts;
}

/** A soft round spot of a colour, which is drawn only once. */
const spots = new Map<string, OffscreenCanvas>();
function spotOf(colour: string): OffscreenCanvas {
  let spot = spots.get(colour);
  if (!spot) {
    spots.set(colour, spot = new OffscreenCanvas(32, 32));
    const c = spot.getContext('2d')!;
    const soft = c.createRadialGradient(16, 16, 2, 16, 16, 16);
    soft.addColorStop(0, `rgba(${colour},0.34)`);
    soft.addColorStop(1, `rgba(${colour},0)`);
    c.fillStyle = soft;
    c.fillRect(0, 0, 32, 32);
  }
  return spot;
}

const middleOf = ({ box }: Building): [number, number] => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];

/** The height in a block at a place from 0 to 1 along both sides, exactly on its triangles. */
export function heightIn(heights: Float32Array, u: number, v: number, cells = 14): number {
  const wide = cells + 1;
  const [a, b] = [Math.max(0, Math.min(cells - 1, Math.floor(u * cells))), Math.max(0, Math.min(cells - 1, Math.floor(v * cells)))];
  const [s, t] = [u * cells - a, v * cells - b];
  const at = (i: number, k: number) => heights[(b + k) * wide + a + i]!;
  // The diagonal goes from the north west to the south east.
  return s > t ? at(0, 0) + (at(1, 0) - at(0, 0)) * s + (at(1, 1) - at(1, 0)) * t : at(0, 0) + (at(1, 1) - at(0, 1)) * s + (at(0, 1) - at(0, 0)) * t;
}
