import { BoxGeometry, type BufferGeometry, BufferGeometry as Geometry, CanvasTexture, Color, Euler, Float32BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import type { Season } from '../../yard/outside';
import type { Stop } from '../course';
import { coloursFor } from '../looks';
import { type Path, spotAt, step } from '../path';
import { MeshBuilder } from '../pieces';
import { around, type Clock, flashAt, type Mover, moverAt, type Placed, type PropName, slip } from '../stand';
import { Crowd, follow, Glow, Ground, type Origin } from './batches';
import { fitterAt } from '../helper';
import { Mechanic } from './driver';
import { Helper } from './helper';
import type { Materials } from './materials';
import { createProp } from './props';
import { createShape } from './shapes';

const colours = { blue: new Color('#2f6bff'), orange: new Color('#ff8a1c'), fire: new Color('#ff7a1e') };
const lampLight = new Color('#ffe9bd');
/** Lamps on posts: how high they are, and how far to both sides of the post. */
const posts: Partial<Record<PropName, [up: number, sides: readonly number[]]>> = { lampPost: [7.85, [1.2, -1.2]], mast: [6.4, [0]], spotlight: [2.95, [0]] };
/** How long buildings are along the road, in metres. */
const wide: Partial<Record<PropName, number>> = { workshop1: 12, workshop2: 12, workshop3: 12 };
const widths = { blue: 3.4, orange: 2, fire: 2.6 };
const warning = new Color('#ff9620');

interface Spot { x: number; y: number; z: number; turn: number }
interface Moving { prop: PropName; crowd: Crowd; movers: { mover: Mover; index: number }[] }

/** Everything around a stop: what stands there is one mesh, and what moves is one for each kind. */
export class StopScene {
  readonly group = new Group();
  private readonly still: Mesh;
  private readonly pad: Ground | null = null;
  private readonly moving: Moving[];
  private readonly flashes: Glow;
  private readonly display: Display | null = null;
  private readonly helper: Helper | null = null;
  private readonly fitter: Mechanic | null = null;
  private readonly base: Origin;
  private readonly circles: [x: number, z: number, reach: number][] = [];
  private readonly queue: number;
  /** Light on the ground below the lamps. */
  private readonly pools: Crowd;

  constructor(private path: Path, private stop: Stop, private heightAt: (at: number) => number, right: number, private ends: readonly [front: number, back: number], materials: Materials, season: Season | undefined) {
    const { layout, at } = stop;
    const { x, z } = spotAt(path, at);
    this.base = { x, z, y: 0 };
    this.still = new Mesh(this.merge(layout.props), materials.things);
    this.still.frustumCulled = false;
    this.group.add(this.still);
    if (layout.pad) {
      this.pad = new Ground(materials.road, season);
      this.pad.fill([{ x, z, mesh: this.pave(layout.pad, right) }], this.base);
      this.group.add(this.pad.mesh);
    }
    const kinds = [...new Set(layout.movers.map((m) => m.prop))];
    this.moving = kinds.map((prop) => ({ prop, crowd: new Crowd(createProp(prop), materials.things, prop === 'car' ? coloursFor('car') : ['#ffffff']), movers: layout.movers.flatMap((mover, index) => (mover.prop === prop ? { mover, index } : [])) }));
    this.pools = new Crowd(createShape('pool', true, false), materials.pool, ['#ffffff']);
    this.pools.fill([{ x: 0, z: 0, list: new Float32Array(layout.props.flatMap(({ prop, ahead, side }) => { const spot = this.place(ahead, side); return posts[prop] ? [spot.x - x, spot.y, spot.z - z, spot.turn, 1.5, 1, 1.5, 0.5] : []; })) }], { x: 0, z: 0 });
    this.pools.base = this.base;
    this.pools.mesh.renderOrder = 3;
    this.group.add(this.pools.mesh);
    this.queue = layout.movers.filter((m) => m.way === 'queue').length;
    this.flashes = new Glow(materials.beacon, 60);
    this.group.add(...this.moving.map((m) => m.crowd.mesh), this.flashes.mesh);
    if (layout.helper) this.group.add((this.helper = new Helper(layout.helper)).group);
    if (layout.fitter) this.group.add((this.fitter = new Mechanic({ face: 4711, age: 44 }, '#2f5d94')).group);
    if (layout.display) {
      this.display = new Display();
      this.group.add(this.display.group);
    }
  }

  /** A place in metres around the stop. Beside a workshop, the metres do not bend with the road, because a building and its mechanic belong to the truck. */
  private place(ahead: number, side: number): Spot {
    const { fitter } = this.stop.layout;
    if (!fitter) return this.along(ahead, side);
    const [from, to] = [this.along(0, fitter.side), this.along(3.5, fitter.side)];
    const long = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    const [dx, dz, across] = [(to.x - from.x) / long, (to.z - from.z) / long, side - fitter.side];
    return { x: from.x + dx * ahead - dz * across, y: this.along(ahead, side).y, z: from.z + dz * ahead + dx * across, turn: Math.atan2(-dz, dx) };
  }

  /** The same along the road, with all of its bends. */
  private along(ahead: number, side: number): Spot {
    const at = this.stop.at + ahead / step;
    const { x, z, dx, dz } = spotAt(this.path, at);
    return { x: x - dz * side, y: this.heightAt(Math.max(0, at)), z: z + dx * side, turn: Math.atan2(-dz, dx) };
  }

  private merge(props: readonly Placed[]): BufferGeometry {
    const shapes = new Map<PropName, BufferGeometry>();
    const [position, color, uv]: [number[], number[], number[]] = [[], [], []];
    for (const { prop, ahead, side, turn } of props) {
      if (!shapes.has(prop)) shapes.set(prop, createProp(prop));
      const spot = this.place(ahead, side);
      // The ground of a building is as steep as the road beside it.
      const lean = wide[prop] ? Math.atan2(this.place(ahead + wide[prop] / 2, side).y - this.place(ahead - wide[prop] / 2, side).y, wide[prop]) : 0;
      const shape = shapes.get(prop)!.clone().applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(0, spot.turn, lean, 'YZX')).multiply(new Matrix4().makeRotationY((turn * Math.PI) / 180)).setPosition(spot.x - this.base.x, spot.y + 0.03, spot.z - this.base.z));
      for (const [list, name] of [[position, 'position'], [color, 'color'], [uv, 'uv']] as const) for (const v of shape.getAttribute(name).array) list.push(v);
      shape.dispose();
    }
    for (const shape of shapes.values()) shape.dispose();
    const all = new Geometry();
    all.setAttribute('position', new Float32BufferAttribute(position, 3));
    all.setAttribute('color', new Float32BufferAttribute(color, 3));
    all.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    return all;
  }

  /** Asphalt beside the road, with a slip road at both ends and lines between the places. */
  private pave({ width, from, to }: NonNullable<Stop['layout']['pad']>, right: number) {
    const mesh = new MeshBuilder();
    const corner = (ahead: number, side: number, up: number) => {
      const { x, y, z } = this.along(ahead, side);
      return [x - this.base.x, y + up, z - this.base.z];
    };
    const long = width > 12 ? slip : 14;
    const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
    const edge = (ahead: number) => right - 0.05 + (width - right) * soft(ahead < 0 ? (ahead - from + long) / long : (to + long - ahead) / long);
    const strip = (a: number, b: number, inner: (at: number) => number, outer: (at: number) => number, tone: Parameters<MeshBuilder['quad']>[4], up: number, down = up) =>
      mesh.quad(corner(a, inner(a), up), corner(a, outer(a), down), corner(b, outer(b), down), corner(b, inner(b), up), tone);
    const every = 6;
    for (let a = from - long; a < to + long; a += every) {
      const b = Math.min(to + long, a + every);
      strip(a, b, () => right - 0.3, edge, 'asphalt', 0.025);
      strip(a, b, edge, (at) => edge(at) + 0.5, 'concrete', 0.03, 0.12);
      strip(a, b, (at) => edge(at) + 0.5, (at) => edge(at) + 9, 'bank', 0.12, -6);
      const { x, z } = this.along((a + b) / 2, (right + edge((a + b) / 2)) / 2);
      this.circles.push([x, z, (edge((a + b) / 2) - right) / 2 + 2.6]);
    }
    if (width > 12) {
      for (const side of [5.7, 12.2, 17.2]) for (let a = from + 6; a < to - 4; a += 8) strip(a, a + (side < 6 ? 4 : 8), () => side - 0.07, () => side + 0.07, 'line', 0.05);
    }
    return mesh.build();
  }

  /** Whether nothing else may stand at a place, because it is paved here. */
  covers(x: number, z: number): boolean {
    return this.circles.some(([a, b, reach]) => (a - x) ** 2 + (b - z) ** 2 < reach * reach);
  }

  /** `now` is in real seconds. `lights` tells how much the lamps of vehicles are on, and how large their glow is for the camera. */
  update(origin: Origin, clock: Clock, now: number, night: number, lights: { lamps: number; glow: number }): void {
    const size = 0.75 + 0.6 * night;
    const { layout } = this.stop;
    this.still.position.set(this.base.x - origin.x, -origin.y, this.base.z - origin.z);
    if (this.pad) follow(this.pad, origin);
    const poses = layout.movers.map((mover) => {
      const pose = moverAt(mover, clock, now, this.queue);
      return mover.way === 'queue' ? { ...pose, side: pose.side + around(layout, mover.ahead, pose.ahead) } : pose;
    });
    for (const { crowd, movers } of this.moving) {
      const list = movers.flatMap(({ mover, index }) => {
        const pose = poses[index]!;
        if (pose.size < 0.02) return [];
        const spot = this.place(pose.ahead, pose.side);
        return [spot.x - this.base.x, spot.y + 0.03 + (pose.up ?? 0), spot.z - this.base.z, spot.turn + (pose.turn * Math.PI) / 180, pose.size, pose.tall ?? pose.size, pose.size, (mover.order * 0.37 + mover.ahead * 0.013) % 1];
      });
      crowd.fill([{ x: 0, z: 0, list: new Float32Array(list) }], { x: 0, z: 0 });
      crowd.base = this.base;
      follow(crowd, origin);
    }
    this.flashes.base = this.base;
    this.flashes.clear();
    const shine = (ahead: number, side: number, up: number, colour: Color, width: number, bright: number) => {
      if (bright < 0.03) return;
      const spot = this.place(ahead, side);
      this.flashes.add(spot.x - this.base.x, spot.y + up, spot.z - this.base.z, width * size * (0.6 + 0.4 * bright), scaled.copy(colour).multiplyScalar(bright));
    };
    const scaled = new Color();
    for (const flash of layout.flashes) {
      const pose = flash.on === undefined ? null : poses[flash.on]!;
      if (pose && pose.size < 0.5) continue;
      shine(flash.ahead + (pose?.ahead ?? 0), flash.side + (pose?.side ?? 0), flash.up, colours[flash.colour], widths[flash.colour], flashAt(flash, now));
    }
    if (layout.hasWarning && clock.left === null) {
      const on = now % 0.9 < 0.48 ? 1 : 0;
      for (const [ahead, up] of [[this.ends[0] - 0.05, 0.95], [this.ends[1], 0.95]] as const) for (const side of [1.12, -1.12]) shine(ahead, layout.aside.side + side, up, warning, 1.1, on);
    }
    for (const { prop, ahead, side } of layout.props) for (const across of posts[prop]?.[1] ?? []) shine(ahead, side + across, posts[prop]![0], lampLight, 3.4, night);
    if (this.helper) {
      this.helper.group.position.set(this.base.x - origin.x, -origin.y, this.base.z - origin.z);
      this.helper.update(clock, (ahead, side) => { const spot = this.place(ahead, side); return { ...spot, x: spot.x - this.base.x, z: spot.z - this.base.z }; }, this.flashes, now, lights);
    }
    if (this.fitter) {
      const pose = fitterAt(layout.fitter!, clock);
      const { x, y, z, turn } = this.place(pose.ahead, pose.side);
      this.fitter.group.position.set(x - origin.x, y - origin.y + 0.03, z - origin.z);
      this.fitter.group.rotation.y = turn + (pose.turn * Math.PI) / 180;
      this.fitter.move(pose, now);
    }
    this.flashes.finish();
    follow(this.pools, origin);
    follow(this.flashes, origin);
    if (this.display && layout.display) {
      const { ahead, side, text, isBad } = layout.display;
      const spot = this.place(ahead, side);
      this.display.group.position.set(spot.x - origin.x, spot.y - origin.y, spot.z - origin.z);
      this.display.group.rotation.y = spot.turn + 0.62;
      this.display.show(clock.since > 2.5 ? text : '––– t', clock.since > 2.5 && isBad);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.still.geometry.dispose();
    this.pad?.dispose();
    for (const { crowd } of this.moving) crowd.dispose();
    this.flashes.dispose();
    this.pools.dispose();
    this.display?.dispose();
    this.helper?.dispose();
    this.fitter?.dispose();
  }
}

/** The display of a scale: large numbers of light on a dark plate, for the driver and for the house. */
class Display {
  readonly group = new Group();
  private readonly canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 112 });
  private readonly texture = new CanvasTexture(this.canvas);
  private readonly face = new MeshBasicMaterial({ map: this.texture });
  private readonly dark = new MeshBasicMaterial({ color: '#20272e' });
  private shown = '';

  constructor() {
    this.texture.colorSpace = SRGBColorSpace;
    const plate = new Mesh(new PlaneGeometry(3.4, 1.5).rotateY(-Math.PI / 2).translate(-0.1, 3.1, 0), this.face);
    const back = new Mesh(new PlaneGeometry(3.4, 1.5).rotateY(Math.PI / 2).translate(0, 3.1, 0), this.face);
    const post = new Mesh(new BoxGeometry(0.08, 2.6, 0.2).translate(-0.05, 1.2, 0), this.dark);
    this.group.add(plate, back, post);
  }

  show(text: string, isBad: boolean): void {
    if (this.shown === text + isBad) return;
    this.shown = text + isBad;
    const pen = this.canvas.getContext('2d')!;
    pen.fillStyle = '#12171c';
    pen.fillRect(0, 0, 256, 112);
    pen.fillStyle = isBad ? '#ff5a43' : '#6cf08b';
    pen.font = '700 74px "Sofia Sans Semi Condensed Variable", "Arial Narrow", Arial, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(text, 128, 60);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    for (const part of this.group.children) (part as Mesh).geometry.dispose();
    this.texture.dispose();
    this.face.dispose();
    this.dark.dispose();
  }
}
