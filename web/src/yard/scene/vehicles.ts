import { Group, type Mesh } from 'three';
import { createFairyLights } from '../models/christmas';
import { freeShapes } from '../models/kit';
import { parked, solid } from '../models/materials';
import { aheadOf, createPart, freeVehicle, type Part, partsOf } from '../models/vehicle';
import { type Places, samePlaces } from '../places';
import { plans, type YardPlan } from '../plan';
import type { Model, Models } from '../vehicle';
import { Crowd } from './crowd';
import { comingHome, type Drive, leavingHome, type PartPlace } from './drive';

interface Move { id: number; place: number; way: 'in' | 'out' }

/** What has to happen so that the vehicles stand in their new places. A place is left before the next one takes it. */
export function movesBetween(before: Places, after: Places): Move[] {
  const changed = (a: Places, b: Places, way: Move['way']): Move[] => [...a].filter(([id, place]) => b.get(id) !== place).map(([id, place]) => ({ id, place, way }));
  return [...changed(before, after, 'out'), ...changed(after, before, 'in')];
}

/** Parts with the same key look the same and share their shapes. */
const keyOf = (part: Part) => JSON.stringify(part);
const keysOf = (model: Model) => partsOf(model).map(keyOf);
const isSame = (a: Model, b: Model) => keysOf(a).join() === keysOf(b).join();

interface Shown { model: Model; parts: Group[] }

/** The vehicles of the player. One at a time drives in or out, and the others wait. Trailers that stand alone come and go at once. */
export class Vehicles {
  readonly group = new Group();
  readonly crowd = new Crowd();
  private isScattered = true;
  private shapes = new Map<string, Group>();
  private shown = new Map<number, Shown>();
  private models: Models = new Map();
  /** Where the vehicles stand when all of them have arrived. */
  private places: Places = new Map();
  private moves: Move[] = [];
  private seconds = 0;
  /** The way of the first move. */
  private line: Drive | null = null;
  private plan: YardPlan = plans.small;
  /** One string of lights for each kind of vehicle, which all of them share. */
  private fairyLights = new Map<string, Group>();
  private isChristmas = false;

  constructor(private onParked: (places: Places) => void) {}

  /** Has to be called before a picture is drawn. In a full yard, those that stand still are drawn as one. */
  gather(): void {
    if (!this.isScattered) return;
    this.isScattered = false;
    const [first] = this.moves;
    this.crowd.gather([...this.shown].filter(([id]) => this.places.has(id) && !this.moves.some((m) => m.id === id && (m.way === 'in' || m === first)))
      .map(([, shown]) => shown), { small: 0, medium: 0.3, large: 0.5 }[this.plan.size]);
  }

  private scatter(): void {
    if (this.isScattered) return;
    this.isScattered = true;
    this.crowd.scatter();
  }

  get isMoving(): boolean {
    return this.moves.length > 0;
  }

  /** True after the first metre of a way. Before that, a vehicle can still wait. */
  get isUnderWay(): boolean {
    return this.seconds > 0;
  }

  /** Builds the shapes for a vehicle before they are needed, because that takes some milliseconds. */
  prepare(model: Model): void {
    for (const part of partsOf(model)) if (!this.shapes.has(keyOf(part))) this.shapes.set(keyOf(part), createPart(part, this.plan.size === 'small' ? 512 : 256));
  }

  /** Hangs lights on all vehicles, or takes them down. Returns false when they are already as they should be. */
  setChristmas(isChristmas: boolean): boolean {
    if (isChristmas === this.isChristmas) return false;
    this.isChristmas = isChristmas;
    for (const [id, { model }] of [...this.shown]) this.repaint(id, model);
    if (!isChristmas) this.freeFairyLights();
    return true;
  }

  /** The lights for the last part of a vehicle. */
  private lightsFor(model: Model): Group | undefined {
    if (!this.isChristmas) return;
    const part = partsOf(model).at(-1)!;
    const key = [part.vehicle.model, part.vehicle.cargo].join();
    if (!this.fairyLights.has(key)) this.fairyLights.set(key, createFairyLights(part.vehicle));
    const lights = this.fairyLights.get(key)!.clone();
    lights.position.x = aheadOf(part);
    return lights;
  }

  private freeFairyLights(): void {
    for (const lights of this.fairyLights.values()) freeShapes(lights);
    this.fairyLights.clear();
  }

  /** Another yard, or the same one after it has grown. Its places have other numbers, so everybody is put there again. */
  setPlan(plan: YardPlan): void {
    this.plan = plan;
    this.moves = [];
    this.seconds = 0;
    this.line = null;
    this.places = new Map();
    for (const id of [...this.shown.keys()]) this.remove(id);
  }

  /** Returns false when nothing has changed. */
  setPlaces(places: Places, models: Models, mayDrive: boolean): boolean {
    this.models = models;
    // Who is on the way out keeps the look and the trailer that it left with.
    const isLeaving = (id: number) => !places.has(id) && this.moves.some((m) => m.id === id);
    const repainted = [...this.shown].filter(([id, { model }]) => models.has(id) && !isLeaving(id) && !isSame(models.get(id)!, model));
    for (const [id] of repainted) this.repaint(id, models.get(id)!);
    if (samePlaces(places, this.places)) return repainted.length > 0;
    const all = movesBetween(this.places, places);
    const isTrailer = ({ place }: Move) => this.plan.parking[place]!.kind === 'trailer';
    const next = all.filter((move) => !isTrailer(move));
    this.places = places;
    for (const { id, place, way } of all.filter(isTrailer)) {
      if (way === 'in') this.park(id, place);
      else this.remove(id);
    }
    // Nobody waits for a long line of vehicles, or for one that turns around in the gate.
    const isSimple = this.moves.length + next.length <= 2 && !next.some(({ id }) => this.moves.some((m) => m.id === id));
    if (mayDrive && isSimple) this.moves.push(...next);
    else this.settle();
    this.report();
    return true;
  }

  /** Puts every vehicle where it belongs, without driving. */
  settle(): void {
    this.moves = [];
    this.seconds = 0;
    this.line = null;
    for (const id of [...this.shown.keys()]) if (!this.places.has(id)) this.remove(id);
    for (const [id, place] of this.places) this.park(id, place);
    this.report();
  }

  /** Lets the first vehicle drive on. Returns the place where it has just arrived. */
  drive(seconds: number): number | undefined {
    const [move] = this.moves;
    if (!move) return;
    this.seconds += seconds;
    this.pose(move);
    if (this.seconds < this.line!.seconds) return;
    this.moves.shift();
    this.seconds = 0;
    this.line = null;
    if (move.way === 'in') this.park(move.id, move.place);
    else this.remove(move.id);
    this.report();
    return move.way === 'in' ? move.place : undefined;
  }

  dispose(): void {
    this.crowd.scatter();
    freeVehicle([...this.shapes.values()]);
    this.shapes.clear();
    this.freeFairyLights();
  }

  /** Puts the vehicle that drives where it is now. */
  private pose({ id, place, way }: Move): void {
    if (!this.line) this.scatter(); // it leaves the others
    this.line ??= (way === 'in' ? comingHome : leavingHome)(this.plan, place);
    const poses = this.line.at(this.seconds);
    this.partsOf(id).forEach((part, i) => {
      put(part, poses[i]!);
      switchLights(part, true);
    });
  }

  private park(id: number, place: number): void {
    this.scatter();
    for (const part of this.partsOf(id)) {
      put(part, this.plan.parking[place]!);
      switchLights(part, false);
    }
  }

  /** Tells which vehicles stand still. */
  private report(): void {
    this.onParked(new Map([...this.places].filter(([id]) => !this.moves.some((m) => m.id === id))));
  }

  private partsOf(id: number): Group[] {
    return (this.shown.get(id) ?? this.build(id, this.models.get(id)!)).parts;
  }

  private build(id: number, model: Model): Shown {
    this.scatter();
    this.prepare(model);
    const parts = keysOf(model).map((key) => this.shapes.get(key)!.clone());
    const lights = this.lightsFor(model);
    if (lights) parts.at(-1)!.add(lights);
    const shown = { model, parts };
    this.shown.set(id, shown);
    this.group.add(...parts);
    return shown;
  }

  /** Builds a vehicle again where it is, in its new look or with another trailer. */
  private repaint(id: number, model: Model): void {
    const old = this.shown.get(id)!;
    this.build(id, model);
    this.free(old); // now, because a part that has not changed is still needed
    const move = this.moves.find((m) => m.id === id);
    if (move && move === this.moves[0] && this.isUnderWay) this.pose(move);
    else this.park(id, move?.place ?? this.places.get(id)!);
  }

  private remove(id: number): void {
    const gone = this.shown.get(id);
    if (!gone) return;
    this.scatter();
    this.shown.delete(id);
    this.free(gone);
  }

  /** Takes a vehicle out of the scene, and frees the shapes that no other one has. */
  private free({ model, parts }: Shown): void {
    this.group.remove(...parts);
    const used = new Set([...this.shown.values()].flatMap((other) => keysOf(other.model)));
    for (const key of keysOf(model)) {
      if (used.has(key)) continue;
      freeVehicle([this.shapes.get(key)!]);
      this.shapes.delete(key);
    }
  }
}

function put(part: Group, { x, z, turn, above = 0, nod = 0 }: PartPlace): void {
  part.position.set(x, above, z);
  part.rotation.set(0, (turn * Math.PI) / 180, (nod * Math.PI) / 180);
}

/** Parked vehicles are dark at night. The first part of a model is its body, and the rest is the light around its lamps. Only fairy
 * lights and pictures, which are groups of their own, are always there. */
function switchLights(model: Group, isOn: boolean): void {
  const [body, ...glow] = model.children;
  (body as Mesh).material = isOn ? solid : parked;
  for (const part of glow) part.visible = isOn || part instanceof Group;
}
